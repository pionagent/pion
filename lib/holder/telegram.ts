import { getAddress, type Address } from "viem";
import { createRedis, redisConfig, type Redis } from "@/lib/redis-rest";
import { wholeBalance } from "./balance";
import { holderConfig, tierOf, type HolderConfig, type Tier } from "./config";
import { fromBase64Url, REFRESH_AFTER_SECONDS, TIER_TRUST_SECONDS, toBase64Url } from "./cookie";

// Telegram bot access for PION holders. The website gives a connected holder a link to the bot,
// t.me/<bot>?start=<code>. The code holds the wallet address and a 10-minute expiry, signed with the holder
// secret (HMAC-SHA256, Web Crypto), so the bot can trust it without a database lookup. The bot then remembers
// "this Telegram user = this wallet" (in Redis when it is connected, otherwise in memory) and reads the PION
// balance again at most once an hour. Selling below the Holder threshold ends the access at the next reading.
// The manual allowlist (TELEGRAM_ALLOWED_USER_IDS) keeps working as before.
//
//   TELEGRAM_BOT_USERNAME  the bot's username without @ (for the link). Unset: the website shows no bot button.

export const LINK_TTL_SECONDS = 10 * 60;
/** A link between a Telegram user and a wallet is forgotten after 30 days without use. */
export const LINK_KEEP_SECONDS = 30 * 24 * 60 * 60;

export function botUsername(env: Record<string, string | undefined> = process.env): string | null {
  const u = (env.TELEGRAM_BOT_USERNAME ?? "").trim().replace(/^@/, "");
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(u) ? u : null;
}

const encoder = new TextEncoder();
const key = (secret: string) =>
  crypto.subtle.importKey("raw", encoder.encode(`pion-telegram\u0000${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);

async function mac(secret: string, body: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), body)).slice(0, 12);
}

/** A start code: 20 bytes of address, 4 bytes of expiry, 12 bytes of signature = 48 characters (Telegram allows 64). */
export async function makeLinkCode(secret: string, address: Address, nowMs: number): Promise<string> {
  const body = new Uint8Array(24);
  const hex = address.slice(2);
  for (let i = 0; i < 20; i++) body[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  new DataView(body.buffer).setUint32(20, Math.floor(nowMs / 1000) + LINK_TTL_SECONDS);
  const out = new Uint8Array(36);
  out.set(body);
  out.set(await mac(secret, body), 24);
  return toBase64Url(out);
}

export type LinkCodeResult = { ok: true; address: Address } | { ok: false; reason: "bad-code" | "expired" };

export async function readLinkCode(secret: string, code: string, nowMs: number): Promise<LinkCodeResult> {
  const bytes = code.length === 48 ? fromBase64Url(code) : null;
  if (!bytes || bytes.length !== 36) return { ok: false, reason: "bad-code" };
  const body = bytes.slice(0, 24);
  const want = await mac(secret, body);
  let diff = 0;
  for (let i = 0; i < 12; i++) diff |= want[i] ^ bytes[24 + i];
  if (diff !== 0) return { ok: false, reason: "bad-code" };
  const expiry = new DataView(body.buffer).getUint32(20);
  if (expiry <= Math.floor(nowMs / 1000)) return { ok: false, reason: "expired" };
  const hex = Array.from(body.slice(0, 20), (b) => b.toString(16).padStart(2, "0")).join("");
  return { ok: true, address: getAddress(`0x${hex}`) };
}

// ---- Where the links live ----------------------------------------------------------------------------------

export type LinkRecord = { address: Address; tier: Tier; balance: number; checkedSec: number };

export interface LinkStore {
  get(userId: number): Promise<LinkRecord | null>;
  set(userId: number, rec: LinkRecord): Promise<void>;
  delete(userId: number): Promise<void>;
}

export class MemoryLinkStore implements LinkStore {
  private readonly map = new Map<number, LinkRecord>();
  async get(userId: number) {
    return this.map.get(userId) ?? null;
  }
  async set(userId: number, rec: LinkRecord) {
    if (!this.map.has(userId) && this.map.size >= 10_000) this.map.delete(this.map.keys().next().value as number);
    this.map.set(userId, rec);
  }
  async delete(userId: number) {
    this.map.delete(userId);
  }
}

const redisKey = (userId: number) => `pion:tg:${userId}`;

export class RedisLinkStore implements LinkStore {
  constructor(private readonly redis: Redis) {}
  async get(userId: number) {
    const raw = await this.redis.command(["GET", redisKey(userId)]);
    if (typeof raw !== "string") return null;
    try {
      const r = JSON.parse(raw) as LinkRecord;
      return /^0x[0-9a-fA-F]{40}$/.test(r.address) && ["free", "holder", "pro"].includes(r.tier) ? r : null;
    } catch {
      return null;
    }
  }
  async set(userId: number, rec: LinkRecord) {
    await this.redis.command(["SET", redisKey(userId), JSON.stringify(rec), "EX", LINK_KEEP_SECONDS]);
  }
  async delete(userId: number) {
    await this.redis.command(["DEL", redisKey(userId)]);
  }
}

// ---- Access ------------------------------------------------------------------------------------------------

export type LinkResult = { ok: true; address: Address; tier: Tier } | { ok: false; reason: "bad-code" | "expired" | "chain" };
export type AccessResult = { ok: true; address: Address; tier: Tier } | { ok: false; linked: boolean };

export type HolderAccess = {
  holderMin: number;
  proMin: number;
  link(userId: number, code: string): Promise<LinkResult>;
  access(userId: number): Promise<AccessResult>;
  /** Forgets the link; returns the wallet it pointed to, if any. */
  unlink(userId: number): Promise<Address | null>;
};

export function createHolderAccess(o: {
  config: Pick<HolderConfig, "holderMin" | "proMin" | "secret">;
  store: LinkStore;
  balance: (address: Address) => Promise<number>;
  now?: () => number;
}): HolderAccess {
  const now = o.now ?? Date.now;
  const read = async (address: Address): Promise<LinkRecord> => {
    const balance = await o.balance(address);
    return { address, balance, tier: tierOf(balance, o.config), checkedSec: Math.floor(now() / 1000) };
  };
  return {
    holderMin: o.config.holderMin,
    proMin: o.config.proMin,
    async link(userId, code) {
      const r = await readLinkCode(o.config.secret, code, now());
      if (!r.ok) return r;
      let rec: LinkRecord;
      try {
        rec = await read(r.address);
      } catch {
        return { ok: false, reason: "chain" };
      }
      await o.store.set(userId, rec);
      return { ok: true, address: rec.address, tier: rec.tier };
    },
    async access(userId) {
      let rec = await o.store.get(userId);
      if (!rec) return { ok: false, linked: false };
      const age = Math.floor(now() / 1000) - rec.checkedSec;
      if (age >= REFRESH_AFTER_SECONDS) {
        try {
          rec = await read(rec.address);
          await o.store.set(userId, rec);
        } catch {
          // The chain could not be read: the last reading counts for up to a day.
          if (age > TIER_TRUST_SECONDS) return { ok: false, linked: true };
        }
      }
      return rec.tier === "free" ? { ok: false, linked: true } : { ok: true, address: rec.address, tier: rec.tier };
    },
    async unlink(userId) {
      const rec = await o.store.get(userId);
      await o.store.delete(userId);
      return rec?.address ?? null;
    },
  };
}

/** The bot's holder access from the environment, or null when the PION token is not launched yet. */
export function holderAccessFromEnv(env: Record<string, string | undefined> = process.env): HolderAccess | null {
  const c = holderConfig(env);
  if (!c) return null;
  const r = redisConfig(env);
  return createHolderAccess({
    config: c,
    store: r ? new RedisLinkStore(createRedis(r)) : new MemoryLinkStore(),
    balance: (address) => wholeBalance(c.token, address),
  });
}

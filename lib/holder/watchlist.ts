import { getAddress, isAddress, type Address } from "viem";
import { createRedis, redisConfig, type Redis } from "@/lib/redis-rest";
import { holderConfig, type Tier } from "./config";
import { LINK_KEEP_SECONDS } from "./telegram";

// The watchlist of a PION holder: wallets they follow, and a private Telegram message when one of them launches
// a token on Pons. A list belongs to the connected wallet (the owner), not to a browser or a Telegram account, so
// the website and the bot show the same list. The alert run (lib/alerts/run.ts) already looks at every new Pons
// launch; for each one it asks who follows the creator and sends them a message in the chat linked to their
// wallet, after checking that the wallet still holds enough PION.
//
// Lists live in Redis only: serverless instances keep no memory between requests, so without Redis the watchlist
// is off (the memory store is for tests and the local bot).
//
//   pion:watch:<owner>      hash: followed wallet -> second it was added
//   pion:watchers:<wallet>  set: owners who follow this wallet
//   pion:watchlast:<wallet> second of the last launch seen by the alert run while someone followed it
//   pion:tgchat:<owner>     the Telegram user linked to this wallet (private chat id = user id)

/** How many wallets each tier may follow. */
export const WATCH_LIMIT: Record<Tier, number> = { free: 0, holder: 10, pro: 50 };
/** Last-launch markers are kept this long. */
export const WATCH_LAST_KEEP_SECONDS = 90 * 24 * 60 * 60;

export type WatchItem = { address: Address; addedSec: number; lastLaunchSec: number | null };

export interface WatchStore {
  list(owner: Address): Promise<WatchItem[]>;
  count(owner: Address): Promise<number>;
  has(owner: Address, wallet: Address): Promise<boolean>;
  add(owner: Address, wallet: Address, nowSec: number): Promise<void>;
  remove(owner: Address, wallet: Address): Promise<void>;
  /** Owners who follow this wallet. */
  watchers(wallet: Address): Promise<Address[]>;
  noteLaunch(wallet: Address, sec: number): Promise<void>;
  setChat(owner: Address, userId: number): Promise<void>;
  chatOf(owner: Address): Promise<number | null>;
  /** Forgets the chat of this owner, only if it is still this user (a newer link from another chat stays). */
  clearChat(owner: Address, userId: number): Promise<void>;
}

const low = (a: string) => a.toLowerCase();
const checksum = (a: string): Address | null => (isAddress(a, { strict: false }) ? getAddress(a) : null);

export class MemoryWatchStore implements WatchStore {
  readonly lists = new Map<string, Map<string, number>>();
  readonly last = new Map<string, number>();
  readonly chats = new Map<string, number>();
  async list(owner: Address) {
    const m = this.lists.get(low(owner)) ?? new Map<string, number>();
    return [...m].map(([w, addedSec]) => ({ address: getAddress(w), addedSec, lastLaunchSec: this.last.get(w) ?? null }));
  }
  async count(owner: Address) {
    return this.lists.get(low(owner))?.size ?? 0;
  }
  async has(owner: Address, wallet: Address) {
    return this.lists.get(low(owner))?.has(low(wallet)) ?? false;
  }
  async add(owner: Address, wallet: Address, nowSec: number) {
    const m = this.lists.get(low(owner)) ?? new Map<string, number>();
    if (!m.has(low(wallet))) m.set(low(wallet), nowSec);
    this.lists.set(low(owner), m);
  }
  async remove(owner: Address, wallet: Address) {
    this.lists.get(low(owner))?.delete(low(wallet));
  }
  async watchers(wallet: Address) {
    const out: Address[] = [];
    for (const [o, m] of this.lists) if (m.has(low(wallet))) out.push(getAddress(o));
    return out;
  }
  async noteLaunch(wallet: Address, sec: number) {
    this.last.set(low(wallet), sec);
  }
  async setChat(owner: Address, userId: number) {
    this.chats.set(low(owner), userId);
  }
  async chatOf(owner: Address) {
    return this.chats.get(low(owner)) ?? null;
  }
  async clearChat(owner: Address, userId: number) {
    if (this.chats.get(low(owner)) === userId) this.chats.delete(low(owner));
  }
}

const K = {
  list: (owner: string) => `pion:watch:${low(owner)}`,
  watchers: (wallet: string) => `pion:watchers:${low(wallet)}`,
  last: (wallet: string) => `pion:watchlast:${low(wallet)}`,
  chat: (owner: string) => `pion:tgchat:${low(owner)}`,
};

export class RedisWatchStore implements WatchStore {
  constructor(private readonly redis: Redis) {}
  async list(owner: Address) {
    const raw = await this.redis.command(["HGETALL", K.list(owner)]);
    const flat = Array.isArray(raw) ? raw.map(String) : [];
    const pairs: [Address, number][] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const a = checksum(flat[i]);
      if (a) pairs.push([a, Number(flat[i + 1]) || 0]);
    }
    if (pairs.length === 0) return [];
    const lasts = await this.redis.command(["MGET", ...pairs.map(([a]) => K.last(a))]);
    return pairs
      .map(([address, addedSec], i) => {
        const l = Array.isArray(lasts) ? Number(lasts[i]) : NaN;
        return { address, addedSec, lastLaunchSec: Number.isFinite(l) && l > 0 ? l : null };
      })
      .sort((a, b) => a.addedSec - b.addedSec);
  }
  async count(owner: Address) {
    return Number(await this.redis.command(["HLEN", K.list(owner)])) || 0;
  }
  async has(owner: Address, wallet: Address) {
    return Number(await this.redis.command(["HEXISTS", K.list(owner), low(wallet)])) === 1;
  }
  async add(owner: Address, wallet: Address, nowSec: number) {
    await this.redis.command(["HSETNX", K.list(owner), low(wallet), nowSec]);
    await this.redis.command(["SADD", K.watchers(wallet), low(owner)]);
  }
  async remove(owner: Address, wallet: Address) {
    await this.redis.command(["HDEL", K.list(owner), low(wallet)]);
    await this.redis.command(["SREM", K.watchers(wallet), low(owner)]);
  }
  async watchers(wallet: Address) {
    const raw = await this.redis.command(["SMEMBERS", K.watchers(wallet)]);
    return (Array.isArray(raw) ? raw : []).map((v) => checksum(String(v))).filter((a): a is Address => a !== null);
  }
  async noteLaunch(wallet: Address, sec: number) {
    await this.redis.command(["SET", K.last(wallet), sec, "EX", WATCH_LAST_KEEP_SECONDS]);
  }
  async setChat(owner: Address, userId: number) {
    await this.redis.command(["SET", K.chat(owner), userId, "EX", LINK_KEEP_SECONDS]);
  }
  async chatOf(owner: Address) {
    const n = Number(await this.redis.command(["GET", K.chat(owner)]));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  async clearChat(owner: Address, userId: number) {
    if ((await this.chatOf(owner)) === userId) await this.redis.command(["DEL", K.chat(owner)]);
  }
}

// ---- Adding and removing -------------------------------------------------------------------------------------

export type WatchChange =
  | { ok: true; count: number; limit: number; already?: boolean }
  | { ok: false; kind: "below-threshold" | "limit" | "bad-address"; limit: number };

/** Adds a wallet to an owner's list, within the tier's limit. Adding one already on the list changes nothing. */
export async function addWatch(store: WatchStore, owner: Address, tier: Tier, wallet: string, nowSec: number): Promise<WatchChange> {
  const limit = WATCH_LIMIT[tier];
  const target = checksum(wallet);
  if (!target) return { ok: false, kind: "bad-address", limit };
  if (limit === 0) return { ok: false, kind: "below-threshold", limit };
  if (await store.has(owner, target)) return { ok: true, count: await store.count(owner), limit, already: true };
  const count = await store.count(owner);
  if (count >= limit) return { ok: false, kind: "limit", limit };
  await store.add(owner, target, nowSec);
  return { ok: true, count: count + 1, limit };
}

export async function removeWatch(store: WatchStore, owner: Address, tier: Tier, wallet: string): Promise<WatchChange> {
  const limit = WATCH_LIMIT[tier];
  const target = checksum(wallet);
  if (!target) return { ok: false, kind: "bad-address", limit };
  await store.remove(owner, target);
  return { ok: true, count: await store.count(owner), limit };
}

/** True when the watchlist is on: the token is launched and Redis is connected. */
export const watchlistEnabled = (env: Record<string, string | undefined> = process.env) => holderConfig(env) !== null && redisConfig(env) !== null;

/** The watch store of the hosted site, or null when the token is not launched or Redis is not connected. */
export function watchStoreFromEnv(env: Record<string, string | undefined> = process.env): WatchStore | null {
  if (!holderConfig(env)) return null;
  const r = redisConfig(env);
  return r ? new RedisWatchStore(createRedis(r)) : null;
}

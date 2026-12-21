import { NextResponse } from "next/server";
import { getAddress, isAddress, recoverMessageAddress, type Address, type Hex } from "viem";
import { wholeBalance } from "./balance";
import { holderConfig, REPORTS_PER_WINDOW, tierOf, type HolderConfig, type Tier } from "./config";
import {
  cookieValue,
  HOLDER_COOKIE,
  HOLDER_NONCE_COOKIE,
  HOLDER_TTL_SECONDS,
  NONCE_TTL_SECONDS,
  newNonce,
  readChallenge,
  readHolder,
  REFRESH_AFTER_SECONDS,
  signChallenge,
  signHolder,
  trustedTier,
  type Holder,
} from "./cookie";
import { holderMessage, siteOf } from "./message";
import { botUsername, makeLinkCode } from "./telegram";
import { addWatch, removeWatch, WATCH_LIMIT, watchStoreFromEnv } from "./watchlist";
import { redisConfig } from "@/lib/redis-rest";

// The three steps behind the Connect wallet button (app/api/holder/*). Pion never asks for a transaction or an
// approval: the visitor signs a plain text message, Pion checks the signature and reads the PION balance.
//
//   status     GET    /api/holder            what the button shows; reads the balance again when it is over an hour old
//   challenge  POST   /api/holder/challenge  {address} -> the message to sign; sets the 5-minute challenge cookie
//   verify     POST   /api/holder/verify     {address, signature} -> checks it, reads the balance, sets the holder cookie
//   disconnect DELETE /api/holder            clears the holder cookie
//
// Answers carry a short `kind` code, never English text, so the button shows them in the page's language.

export type HolderStatus =
  | { enabled: false }
  | {
      enabled: true;
      holderMin: number;
      proMin: number;
      reports: Record<Tier, number>;
      /** True when the Telegram bot can be opened from the wallet panel (TELEGRAM_BOT_USERNAME is set). */
      bot: boolean;
      /** True when the watchlist is available (the database is connected). */
      watch: boolean;
      /** Wallets each tier may follow. */
      watchLimits: Record<Tier, number>;
      holder: null | { address: Address; tier: Tier; balance: number; checkedSec: number; checkedAgoSec: number };
    };

const COOKIE = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (kind: string, status: number) => json({ ok: false, kind }, status);

function statusBody(c: HolderConfig, h: Holder | null, nowMs: number): HolderStatus {
  return {
    enabled: true,
    holderMin: c.holderMin,
    proMin: c.proMin,
    reports: REPORTS_PER_WINDOW,
    bot: botUsername() !== null,
    watch: redisConfig() !== null,
    watchLimits: WATCH_LIMIT,
    holder: h
      ? { address: h.address, tier: h.tier, balance: h.balance, checkedSec: h.checkedSec, checkedAgoSec: Math.max(0, Math.floor(nowMs / 1000) - h.checkedSec) }
      : null,
  };
}

async function readBalance(c: HolderConfig, address: Address, nowMs: number): Promise<Omit<Holder, "expirySec">> {
  const balance = await wholeBalance(c.token, address);
  return { address, tier: tierOf(balance, c), balance, checkedSec: Math.floor(nowMs / 1000) };
}

export async function holderStatus(request: Request, nowMs = Date.now()): Promise<NextResponse> {
  const c = holderConfig();
  if (!c) return json({ enabled: false } satisfies HolderStatus);
  const h = await readHolder(c.secret, cookieValue(request.headers, HOLDER_COOKIE), nowMs);
  if (!h || Math.floor(nowMs / 1000) - h.checkedSec < REFRESH_AFTER_SECONDS) return json(statusBody(c, h, nowMs));
  try {
    const fresh = await readBalance(c, h.address, nowMs);
    const res = json(statusBody(c, { ...fresh, expirySec: h.expirySec }, nowMs));
    // Keeps the original expiry: a refresh does not extend the 7 days.
    res.cookies.set(HOLDER_COOKIE, await signHolder(c.secret, fresh, nowMs, h.expirySec), { ...COOKIE, maxAge: h.expirySec - Math.floor(nowMs / 1000) });
    return res;
  } catch {
    // The chain could not be read: show the last reading; the rate limit stops trusting it after a day.
    return json(statusBody(c, h, nowMs));
  }
}

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = (await request.json()) as unknown;
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const addressOf = (v: unknown): Address | null => (typeof v === "string" && isAddress(v, { strict: false }) ? getAddress(v) : null);

export async function holderChallenge(request: Request, nowMs = Date.now()): Promise<NextResponse> {
  const c = holderConfig();
  if (!c) return fail("disabled", 404);
  const address = addressOf((await body(request)).address);
  if (!address) return fail("bad-address", 400);
  const nonce = newNonce();
  const value = await signChallenge(c.secret, nonce, nowMs);
  const issuedSec = Math.floor(nowMs / 1000);
  const res = json({ ok: true, message: holderMessage({ site: siteOf(request.headers), address, nonce, issuedSec }) });
  res.cookies.set(HOLDER_NONCE_COOKIE, value, { ...COOKIE, sameSite: "strict", maxAge: NONCE_TTL_SECONDS });
  return res;
}

export async function holderVerify(request: Request, nowMs = Date.now()): Promise<NextResponse> {
  const c = holderConfig();
  if (!c) return fail("disabled", 404);
  const b = await body(request);
  const address = addressOf(b.address);
  const signature = typeof b.signature === "string" && /^0x[0-9a-fA-F]{130,}$/.test(b.signature) && b.signature.length <= 1000 ? (b.signature as Hex) : null;
  if (!address || !signature) return fail("bad-input", 400);
  const challenge = await readChallenge(c.secret, cookieValue(request.headers, HOLDER_NONCE_COOKIE), nowMs);
  if (!challenge) return fail("expired", 400);
  const message = holderMessage({ site: siteOf(request.headers), address, nonce: challenge.nonce, issuedSec: challenge.issuedSec });
  let signer: Address | null = null;
  try {
    signer = await recoverMessageAddress({ message, signature });
  } catch {
    signer = null;
  }
  if (!signer || signer.toLowerCase() !== address.toLowerCase()) return fail("bad-signature", 400);
  let holder: Omit<Holder, "expirySec">;
  try {
    holder = await readBalance(c, address, nowMs);
  } catch {
    return fail("chain", 502);
  }
  const res = json({ ok: true, ...statusBody(c, { ...holder, expirySec: 0 }, nowMs) });
  res.cookies.set(HOLDER_NONCE_COOKIE, "", { ...COOKIE, sameSite: "strict", maxAge: 0 });
  res.cookies.set(HOLDER_COOKIE, await signHolder(c.secret, holder, nowMs), { ...COOKIE, maxAge: HOLDER_TTL_SECONDS });
  return res;
}

/** POST /api/holder/telegram: a one-time link to the bot for a connected Holder or Pro (10 minutes). */
export async function holderTelegramLink(request: Request, nowMs = Date.now()): Promise<NextResponse> {
  const c = holderConfig();
  const bot = botUsername();
  if (!c || !bot) return fail("disabled", 404);
  const h = await readHolder(c.secret, cookieValue(request.headers, HOLDER_COOKIE), nowMs);
  if (!h) return fail("not-connected", 401);
  if (h.tier === "free") return fail("below-threshold", 403);
  return json({ ok: true, url: `https://t.me/${bot}?start=${await makeLinkCode(c.secret, h.address, nowMs)}` });
}

/**
 * /api/holder/watchlist: the connected wallet's watchlist.
 *   GET            -> {ok, items, count, limit, chat}
 *   POST {address} -> adds a wallet (Holder 10, Pro 50), then the same as GET
 *   DELETE {address} -> removes it, then the same as GET
 * `chat` says whether a Telegram chat is linked to this wallet, so the panel can say where the messages go.
 */
export async function holderWatchlist(request: Request, nowMs = Date.now()): Promise<NextResponse> {
  const c = holderConfig();
  const store = watchStoreFromEnv();
  if (!c || !store) return fail("disabled", 404);
  const h = await readHolder(c.secret, cookieValue(request.headers, HOLDER_COOKIE), nowMs);
  if (!h) return fail("not-connected", 401);
  const tier = trustedTier(h, nowMs);
  if (request.method === "POST" || request.method === "DELETE") {
    const address = (await body(request)).address;
    const r =
      request.method === "POST"
        ? await addWatch(store, h.address, tier, typeof address === "string" ? address : "", Math.floor(nowMs / 1000))
        : await removeWatch(store, h.address, tier, typeof address === "string" ? address : "");
    if (!r.ok) return json({ ok: false, kind: r.kind, limit: r.limit }, r.kind === "bad-address" ? 400 : 403);
  }
  const [items, chat] = await Promise.all([store.list(h.address), store.chatOf(h.address)]);
  return json({ ok: true, items, count: items.length, limit: WATCH_LIMIT[tier], chat: chat !== null, nowSec: Math.floor(nowMs / 1000) });
}

export function holderDisconnect(): NextResponse {
  const res = json({ ok: true });
  res.cookies.set(HOLDER_COOKIE, "", { ...COOKIE, maxAge: 0 });
  return res;
}

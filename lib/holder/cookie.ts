import { getAddress, type Address } from "viem";
import { TIERS, type Tier } from "./config";

// Two small signed cookies, Web Crypto only (HMAC-SHA256, checked in constant time by crypto.subtle.verify):
//
//  - the challenge cookie (HOLDER_NONCE_COOKIE), set when the visitor asks to connect: a random nonce and its
//    expiry, 5 minutes. The message the wallet signs carries this nonce, so an old signature cannot be replayed.
//  - the holder cookie (HOLDER_COOKIE), set after a valid signature: the address, its tier, its balance in whole
//    tokens, when the balance was read, and an expiry 7 days ahead. It holds no secret and no personal data.
//
// The two use different HMAC labels, so one can never pass as the other.

export const HOLDER_COOKIE = "pion_holder";
export const HOLDER_NONCE_COOKIE = "pion_holder_nonce";
export const HOLDER_TTL_SECONDS = 7 * 24 * 60 * 60;
export const NONCE_TTL_SECONDS = 5 * 60;
/** The balance is read again when the cookie's reading is older than this. */
export const REFRESH_AFTER_SECONDS = 60 * 60;
/** The rate limit trusts a tier only while its reading is younger than this (a page load refreshes it hourly). */
export const TIER_TRUST_SECONDS = 24 * 60 * 60;

const VERSION = "v1";
const encoder = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const key = (secret: string) =>
  crypto.subtle.importKey("raw", encoder.encode(`pion-holder\u0000${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

async function sign(secret: string, label: string, body: string): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(`${label}.${body}`)));
  return toBase64Url(sig);
}

async function verified(secret: string, label: string, body: string, sig: string): Promise<boolean> {
  const bytes = fromBase64Url(sig);
  if (!bytes || bytes.length !== 32) return false;
  try {
    return await crypto.subtle.verify("HMAC", await key(secret), bytes, encoder.encode(`${label}.${body}`));
  } catch {
    return false;
  }
}

// ---- Challenge ------------------------------------------------------------------------------------------

export type Challenge = { nonce: string; issuedSec: number; expirySec: number };

export function newNonce(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function signChallenge(secret: string, nonce: string, nowMs: number): Promise<string> {
  const expiry = Math.floor(nowMs / 1000) + NONCE_TTL_SECONDS;
  const body = `${VERSION}.${nonce}.${expiry}`;
  return `${body}.${await sign(secret, "nonce", body)}`;
}

export async function readChallenge(secret: string, value: string | undefined | null, nowMs: number): Promise<Challenge | null> {
  if (!value || value.length > 200) return null;
  const p = value.split(".");
  if (p.length !== 4 || p[0] !== VERSION || !/^[A-Za-z0-9_-]{16,32}$/.test(p[1]) || !/^\d{1,12}$/.test(p[2])) return null;
  const expirySec = Number(p[2]);
  const now = Math.floor(nowMs / 1000);
  if (expirySec <= now || expirySec > now + NONCE_TTL_SECONDS + 60) return null;
  if (!(await verified(secret, "nonce", p.slice(0, 3).join("."), p[3]))) return null;
  return { nonce: p[1], issuedSec: expirySec - NONCE_TTL_SECONDS, expirySec };
}

// ---- Holder -----------------------------------------------------------------------------------------------

export type Holder = { address: Address; tier: Tier; balance: number; checkedSec: number; expirySec: number };

export async function signHolder(secret: string, h: Omit<Holder, "expirySec">, nowMs: number, expirySec?: number): Promise<string> {
  const expiry = expirySec ?? Math.floor(nowMs / 1000) + HOLDER_TTL_SECONDS;
  const body = `${VERSION}.${h.address.toLowerCase()}.${h.tier}.${Math.floor(h.balance)}.${h.checkedSec}.${expiry}`;
  return `${body}.${await sign(secret, "holder", body)}`;
}

export async function readHolder(secret: string, value: string | undefined | null, nowMs: number): Promise<Holder | null> {
  if (!value || value.length > 300) return null;
  const p = value.split(".");
  if (p.length !== 7 || p[0] !== VERSION) return null;
  const [, addr, tier, bal, checked, exp, sig] = p;
  if (!/^0x[0-9a-f]{40}$/.test(addr) || !TIERS.includes(tier as Tier) || !/^\d{1,20}$/.test(bal) || !/^\d{1,12}$/.test(checked) || !/^\d{1,12}$/.test(exp)) {
    return null;
  }
  const now = Math.floor(nowMs / 1000);
  const expirySec = Number(exp);
  if (expirySec <= now || expirySec > now + HOLDER_TTL_SECONDS + 60) return null;
  if (!(await verified(secret, "holder", p.slice(0, 6).join("."), sig))) return null;
  return { address: getAddress(addr), tier: tier as Tier, balance: Number(bal), checkedSec: Number(checked), expirySec };
}

/** The tier the rate limit should use: the cookie's, while its balance reading is recent enough. */
export function trustedTier(h: Holder | null, nowMs: number): Tier {
  if (!h) return "free";
  return Math.floor(nowMs / 1000) - h.checkedSec <= TIER_TRUST_SECONDS ? h.tier : "free";
}

/** A cookie's value from a Cookie header, or null. */
export function cookieValue(headers: Headers, name: string): string | null {
  const raw = headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      return v ? v : null;
    }
  }
  return null;
}

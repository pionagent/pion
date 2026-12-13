// Session tokens and the password check for the access gate. Web Crypto only (globalThis.crypto.subtle), no
// Node imports, so this runs in the proxy, in route handlers and on the edge alike.
//
// Token format:  v1.<expiry in Unix seconds>.<HMAC-SHA256 signature, base64url>
// The signature covers the version and the expiry. The HMAC key is derived from PION_SESSION_SECRET and
// PION_ACCESS_PASSWORD together, so changing either one signs every existing session out.
// The token holds no user data: there is one shared password, so a valid signature is the whole claim.

export const SESSION_COOKIE = "pion_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Inputs longer than this are refused without hashing (a password field never needs more). */
export const MAX_PASSWORD_LENGTH = 1024;

const VERSION = "v1";
const encoder = new TextEncoder();

export type SessionKeys = { password: string; secret: string };

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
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

function hmacKey(keys: SessionKeys): Promise<CryptoKey> {
  // A NUL separator keeps ("ab", "c") and ("a", "bc") apart.
  return crypto.subtle.importKey("raw", encoder.encode(`${keys.secret}\u0000${keys.password}`), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

const signedText = (expiry: number) => encoder.encode(`pion-session.${VERSION}.${expiry}`);

/** A new session token valid for SESSION_TTL_SECONDS from nowMs. */
export async function signSession(keys: SessionKeys, nowMs: number): Promise<string> {
  const expiry = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(keys), signedText(expiry)));
  return `${VERSION}.${expiry}.${toBase64Url(signature)}`;
}

/**
 * True only for a token signed with these keys whose expiry is still ahead of nowMs. The signature is checked
 * with crypto.subtle.verify, which compares in constant time. Never throws.
 */
export async function verifySession(keys: SessionKeys, token: string | undefined, nowMs: number): Promise<boolean> {
  if (!token || token.length > 200) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION || !/^\d{1,12}$/.test(parts[1])) return false;
  const expiry = Number(parts[1]);
  const nowSeconds = Math.floor(nowMs / 1000);
  // Expired, or further ahead than any token this code signs: refuse both.
  if (expiry <= nowSeconds || expiry > nowSeconds + SESSION_TTL_SECONDS + 60) return false;
  const signature = fromBase64Url(parts[2]);
  if (!signature || signature.length !== 32) return false;
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(keys), signature, signedText(expiry));
  } catch {
    return false;
  }
}

/**
 * Constant-time password check: both sides are hashed with SHA-256 first, so the comparison always runs over
 * 32 bytes and its time does not depend on where the inputs differ or on their lengths.
 */
export async function passwordMatches(input: unknown, expected: string): Promise<boolean> {
  if (typeof input !== "string" || input.length === 0 || input.length > MAX_PASSWORD_LENGTH || expected.length === 0) {
    return false;
  }
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(input)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

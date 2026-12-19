import { createRedis, redisConfig, type Redis } from "@/lib/redis-rest";
import type { Band } from "@/lib/scoring/types";

// The last few wallets scored on this site, for the home page's "Recent checks" card. Only the address, its
// total score, its band and the time are kept (a capped Redis list, no visitor data). Without the database
// the card is simply left out; a failed write never affects the score answer.

export const RECENT_CHECKS_KEY = "pion:recent-checks";
/** Entries kept in the list (duplicates included); the card shows SHOWN distinct wallets. */
export const KEEP = 30;
export const SHOWN = 4;

export type RecentCheck = { address: string; score: number | null; band: Band; atMs: number };

function db(): Redis | null {
  const cfg = redisConfig();
  return cfg ? createRedis(cfg) : null;
}

/** Newest first, one entry per address, at most `n`. Ignores malformed entries. Pure. */
export function parseRecentChecks(raw: unknown, n = SHOWN): RecentCheck[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RecentCheck[] = [];
  for (const item of raw) {
    let v: unknown;
    try {
      v = JSON.parse(String(item));
    } catch {
      continue;
    }
    const c = v as Partial<RecentCheck>;
    if (typeof c.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(c.address) || typeof c.band !== "string" || typeof c.atMs !== "number") continue;
    const key = c.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ address: c.address, score: typeof c.score === "number" ? c.score : null, band: c.band as Band, atMs: c.atMs });
    if (out.length >= n) break;
  }
  return out;
}

/** Remembers one scored wallet. Never throws. */
export async function recordCheck(check: RecentCheck, redis: Redis | null = db()): Promise<void> {
  if (!redis) return;
  try {
    await redis.command(["LPUSH", RECENT_CHECKS_KEY, JSON.stringify(check)]);
    await redis.command(["LTRIM", RECENT_CHECKS_KEY, 0, KEEP - 1]);
  } catch {
    // Not important enough to fail the request.
  }
}

/** The latest distinct checks, or null when the database is not set up or cannot be read. Never throws. */
export async function readRecentChecks(redis: Redis | null = db()): Promise<RecentCheck[] | null> {
  if (!redis) return null;
  try {
    return parseRecentChecks(await redis.command(["LRANGE", RECENT_CHECKS_KEY, 0, KEEP - 1]));
  } catch {
    return null;
  }
}

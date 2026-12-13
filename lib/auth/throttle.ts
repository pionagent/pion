// Failed-login throttle, per client IP, kept in memory.
//
// After MAX_FAILURES failed attempts within BLOCK_MS, that IP is blocked for BLOCK_MS. While blocked, every
// attempt is refused, even with the right password. A successful login clears the IP's failures.
//
// Best effort: on serverless hosting (Vercel) each function instance has its own memory, instances start and
// stop at any time, and several can run at once. So the real limit can be higher than 5 per 15 minutes, and a
// block can end early. A strong password is still the main protection.

export const MAX_FAILURES = 5;
export const BLOCK_MS = 15 * 60 * 1000;
/** Above this many tracked IPs, expired entries are dropped (and, if still too many, the oldest). */
const MAX_TRACKED = 5000;

type Entry = { failures: number; firstFailureAt: number; blockedUntil: number };

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  /** Milliseconds left in this IP's block, or 0 if it may try now. */
  blockedFor(ip: string, nowMs: number): number {
    const e = this.entries.get(ip);
    return e && e.blockedUntil > nowMs ? e.blockedUntil - nowMs : 0;
  }

  /** Records one failed attempt. Returns true if this failure starts a block. */
  fail(ip: string, nowMs: number): boolean {
    let e = this.entries.get(ip);
    if (!e || (e.blockedUntil <= nowMs && nowMs - e.firstFailureAt > BLOCK_MS)) {
      e = { failures: 0, firstFailureAt: nowMs, blockedUntil: 0 };
    }
    e.failures += 1;
    let blocked = false;
    if (e.failures >= MAX_FAILURES) {
      e.blockedUntil = nowMs + BLOCK_MS;
      e.failures = 0;
      e.firstFailureAt = nowMs;
      blocked = true;
    }
    this.entries.delete(ip);
    this.entries.set(ip, e);
    this.prune(nowMs);
    return blocked;
  }

  succeed(ip: string): void {
    this.entries.delete(ip);
  }

  get size(): number {
    return this.entries.size;
  }

  private prune(nowMs: number): void {
    if (this.entries.size <= MAX_TRACKED) return;
    for (const [ip, e] of this.entries) {
      if (e.blockedUntil <= nowMs && nowMs - e.firstFailureAt > BLOCK_MS) this.entries.delete(ip);
    }
    // Map order is insertion order and fail() re-inserts, so the first keys are the least recently seen.
    for (const ip of this.entries.keys()) {
      if (this.entries.size <= MAX_TRACKED) break;
      this.entries.delete(ip);
    }
  }
}

/** One throttle per server instance (see the note at the top). */
export const loginThrottle = new LoginThrottle();

/**
 * The client IP as the host reports it: the first x-forwarded-for entry (Vercel sets this header itself), then
 * x-real-ip. "unknown" if neither is present, so all such clients share one bucket.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "";
  return /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : "unknown";
}

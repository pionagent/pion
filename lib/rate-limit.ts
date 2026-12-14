import { createHmac, randomBytes } from "node:crypto";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { clientIp } from "@/lib/auth/throttle";
import { MIN_SECRET_LENGTH } from "@/lib/auth/gate";
import { STATE } from "@/lib/ui/strings";

// Per-visitor rate limit for the API routes that read the chain (wallet and token reports, the search box's
// wallet-or-token lookup, the health probe). Static and cached pages are not limited: they never read the chain
// per visitor (the home page figures come from shared 5-minute caches, one refresh for everyone).
//
// How it works: a token bucket per visitor key. A bucket holds up to `capacity` requests (the burst allowance)
// and refills smoothly at `perWindow` requests per `windowMs`. Each chain-reading request takes `cost` from it.
// That gives a sliding limit: at most capacity + perWindow requests in any window, then a steady pace.
//
// Visitor keys: the session cookie (if any) and the client IP, both hashed with HMAC-SHA256 (keyed with the
// session secret, or a random per-instance key when there is none). Raw IPs and cookie values are never
// stored or logged. A request must fit BOTH buckets, so clearing cookies does not reset the limit: the IP
// bucket still applies. The IP bucket is larger, to be fair to several people behind one network.
//
// Best effort: entries live in memory only, per server instance, and expire once their bucket is full again.
// On Vercel several instances run at once, so the real limit can be higher. A shared store (for example
// Upstash Redis) can replace MemoryRateLimitStore later without changing any caller: it only has to implement
// RateLimitStore (consume all-or-nothing, refund).

/** A token bucket: `capacity` at once, refilled at `perWindow` per `windowMs`. Units are requests. */
export type LimitRule = { capacity: number; perWindow: number; windowMs: number };

const TEN_MINUTES = 10 * 60_000;

/** A wallet report makes 5 chain-reading requests (score, wallet, funding, launches, launch behavior). A token
 *  report makes one, which is charged the same so both kinds of report weigh the same. */
export const REQUESTS_PER_REPORT = 5;

/** Report loads per visitor: 20 reports per 10 minutes, with a burst of 8 reports at once. Opening a launch's
 *  details (early buyers, outcome) costs 1 request each on top. */
export const REPORT_RULE: LimitRule = { capacity: 8 * REQUESTS_PER_REPORT, perWindow: 20 * REQUESTS_PER_REPORT, windowMs: TEN_MINUTES };

/** Wallet-or-token lookups from the search box (and the health probe): 60 per 10 minutes, burst of 20. */
export const LOOKUP_RULE: LimitRule = { capacity: 20, perWindow: 60, windowMs: TEN_MINUTES };

/** The IP bucket is this many times larger than the visitor bucket: one network can hold several people. */
export const IP_RULE_FACTOR = 3;

/** Above this many tracked keys, full (expired) buckets are dropped first, then the least recently used. */
const MAX_TRACKED = 20_000;

/**
 * A bucket untouched for this long is full again under every rule above (each refills its whole capacity in
 * well under one window), so it is deleted. The Privacy page states this lifetime.
 */
export const ENTRY_LIFETIME_MS = TEN_MINUTES;
/** How often idle entries are swept (on use, and by an unref'd timer so an idle server drops them too). */
const SWEEP_EVERY_MS = 60_000;

export type LimitClass = "report" | "lookup";
const RULES: Record<LimitClass, LimitRule> = { report: REPORT_RULE, lookup: LOOKUP_RULE };

export const scaled = (r: LimitRule, f: number): LimitRule => ({ capacity: r.capacity * f, perWindow: r.perWindow * f, windowMs: r.windowMs });

export type BucketTake = { key: string; rule: LimitRule; cost: number };
export type ConsumeResult = { ok: true } | { ok: false; retryAfterMs: number };

/** Storage for the buckets. Swap the in-memory one for a shared store without touching callers. */
export interface RateLimitStore {
  /** Takes every cost, or none of them if any bucket lacks room; then says how long until all would fit. */
  consume(takes: BucketTake[], nowMs: number): ConsumeResult | Promise<ConsumeResult>;
  /** Gives back what consume took, for a request that turned out to read nothing from the chain. */
  refund(takes: BucketTake[], nowMs: number): void | Promise<void>;
}

type Bucket = { tokens: number; at: number };

const ratePerMs = (r: LimitRule) => r.perWindow / r.windowMs;

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, Bucket>();
  private lastSweep = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly opts: { timer?: boolean } = {}) {}

  /** Deletes every entry untouched for ENTRY_LIFETIME_MS. */
  sweep(nowMs: number): void {
    this.lastSweep = nowMs;
    for (const [k, b] of this.buckets) if (nowMs - b.at >= ENTRY_LIFETIME_MS) this.buckets.delete(k);
    if (this.buckets.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private startTimer(): void {
    if (this.timer || this.opts.timer === false) return;
    this.timer = setInterval(() => this.sweep(Date.now()), SWEEP_EVERY_MS);
    // Never keeps the process alive on its own.
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** The bucket's level now (full if unknown or expired). */
  private level(key: string, rule: LimitRule, nowMs: number): number {
    const b = this.buckets.get(key);
    if (!b) return rule.capacity;
    return Math.min(rule.capacity, b.tokens + Math.max(0, nowMs - b.at) * ratePerMs(rule));
  }

  private set(key: string, rule: LimitRule, tokens: number, nowMs: number): void {
    this.buckets.delete(key);
    // A full bucket is the same as no entry: drop it, so entries expire on their own.
    if (tokens >= rule.capacity) return;
    this.buckets.set(key, { tokens, at: nowMs });
    this.startTimer();
    this.prune(nowMs);
  }

  consume(takes: BucketTake[], nowMs: number): ConsumeResult {
    if (nowMs - this.lastSweep >= SWEEP_EVERY_MS) this.sweep(nowMs);
    let waitMs = 0;
    for (const t of takes) {
      const missing = t.cost - this.level(t.key, t.rule, nowMs);
      if (missing > 0) waitMs = Math.max(waitMs, t.cost > t.rule.capacity ? t.rule.windowMs : missing / ratePerMs(t.rule));
    }
    if (waitMs > 0) return { ok: false, retryAfterMs: Math.ceil(waitMs) };
    for (const t of takes) this.set(t.key, t.rule, this.level(t.key, t.rule, nowMs) - t.cost, nowMs);
    return { ok: true };
  }

  refund(takes: BucketTake[], nowMs: number): void {
    for (const t of takes) this.set(t.key, t.rule, Math.min(t.rule.capacity, this.level(t.key, t.rule, nowMs) + t.cost), nowMs);
  }

  /** For tests: the stored keys (hashed). */
  keys(): string[] {
    return [...this.buckets.keys()];
  }

  get size(): number {
    return this.buckets.size;
  }

  private prune(nowMs: number): void {
    if (this.buckets.size <= MAX_TRACKED) return;
    this.sweep(nowMs);
    for (const k of this.buckets.keys()) {
      if (this.buckets.size <= MAX_TRACKED) break;
      this.buckets.delete(k);
    }
  }
}

// ---- Visitor keys ------------------------------------------------------------------------------------------

/** The value of the session cookie in a Cookie header, or null. */
export function sessionCookieValue(headers: Headers): string | null {
  const raw = headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) {
      const v = part.slice(i + 1).trim();
      return v ? v : null;
    }
  }
  return null;
}

/** Hashed keys for one request: the session cookie's (if any) and the IP's. Never the raw values. */
export function visitorKeys(headers: Headers, hashKey: string): { session: string | null; ip: string } {
  const h = (kind: string, value: string) => `${kind}:${createHmac("sha256", hashKey).update(`${kind}\u0000${value}`).digest("base64url").slice(0, 32)}`;
  const cookie = sessionCookieValue(headers);
  return { session: cookie ? h("s", cookie) : null, ip: h("ip", clientIp(headers)) };
}

/** The HMAC key: the session secret when it is set, otherwise a random key that lives as long as the instance. */
function defaultHashKey(): string {
  const secret = process.env.PION_SESSION_SECRET ?? "";
  return secret.length >= MIN_SECRET_LENGTH ? `pion-rate-limit\u0000${secret}` : randomBytes(32).toString("hex");
}

// ---- The limiter used by the routes -----------------------------------------------------------------------

export type Usage = {
  /** Call when the answer came from a cache without any chain read: the request is then not counted. */
  noChainReads(): void;
};

export type LimitOptions = { class: LimitClass; cost?: number };

export function rateLimitedResponse(retryAfterMs: number): Response {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return Response.json(
    { ok: false, error: STATE.rateLimited, kind: "rate-limited" },
    { status: 429, headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" } },
  );
}

export function createVisitorLimiter(opts: { store?: RateLimitStore; hashKey?: string; now?: () => number } = {}) {
  const store = opts.store ?? new MemoryRateLimitStore();
  let hashKey = opts.hashKey;
  const now = opts.now ?? Date.now;

  function takesFor(request: Request, o: LimitOptions): BucketTake[] {
    hashKey ??= defaultHashKey();
    const rule = RULES[o.class];
    const cost = o.cost ?? 1;
    const keys = visitorKeys(request.headers, hashKey);
    const takes: BucketTake[] = [{ key: `${o.class}:${keys.ip}`, rule: scaled(rule, IP_RULE_FACTOR), cost }];
    if (keys.session) takes.push({ key: `${o.class}:${keys.session}`, rule, cost });
    return takes;
  }

  /**
   * Runs `handler` if this visitor has room, otherwise answers 429 with Retry-After. The cost is given back when
   * the handler reports that nothing was read from the chain, and for a 400 answer (input refused before any read).
   */
  async function run(request: Request, o: LimitOptions, handler: (usage: Usage) => Promise<Response>): Promise<Response> {
    const takes = takesFor(request, o);
    const result = await store.consume(takes, now());
    if (!result.ok) return rateLimitedResponse(result.retryAfterMs);
    let free = false;
    const response = await handler({ noChainReads: () => void (free = true) });
    if (free || response.status === 400) await store.refund(takes, now());
    return response;
  }

  return { run, store };
}

/** One limiter per server instance (see the note at the top). */
export const visitorLimiter = createVisitorLimiter();

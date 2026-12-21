import { createHmac, randomBytes } from "node:crypto";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { clientIp } from "@/lib/auth/throttle";
import { MIN_SECRET_LENGTH } from "@/lib/auth/gate";
import { createRedis, redisConfig, type Redis } from "@/lib/redis-rest";
import { withRpcUsage } from "@/lib/rpc-usage";
import { cuOf, utcDay } from "@/lib/tools/token-budget";
import { STATE } from "@/lib/ui/strings";
import { holderConfig, REPORTS_PER_WINDOW, type Tier } from "@/lib/holder/config";
import { cookieValue, HOLDER_COOKIE, readHolder, trustedTier } from "@/lib/holder/cookie";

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
// Where the buckets live: in the site's Redis database (Upstash) when it is connected, so every server instance
// shares one count, and they expire there once their bucket is full again. Without a database, or when it
// cannot be reached, each server instance keeps its own buckets in memory (best effort: on Vercel several
// instances run at once, so the real limit can then be higher).
//
// Daily ceiling: all chain-reading API requests together may use SITE_DAILY_CU_BUDGET Alchemy compute units
// per UTC day (default DEFAULT_SITE_DAILY_CU). The methods each request sends are counted (lib/rpc-usage.ts).
// Once the day's total reaches the ceiling, new requests get 503 until 00:00 UTC. The alert channel has its own,
// separate ceiling (lib/alerts), so a busy site never stops the alerts.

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
/** The site's daily compute-unit total: refuse new requests once `key` holds `ceiling` or more. */
export type DailyCeiling = { key: string; ceiling: number };
export type ConsumeResult = { ok: true } | { ok: false; retryAfterMs: number } | { ok: false; dailyLimit: true };

/** Storage for the buckets and the daily total. */
export interface RateLimitStore {
  /**
   * Takes every cost, or none of them if any bucket lacks room; then says how long until all would fit. With a
   * ceiling, takes nothing and says so when the day's total has reached it.
   */
  consume(takes: BucketTake[], nowMs: number, daily?: DailyCeiling): ConsumeResult | Promise<ConsumeResult>;
  /** Gives back what consume took, for a request that turned out to read nothing from the chain. */
  refund(takes: BucketTake[], nowMs: number): void | Promise<void>;
  /** Adds compute units to the day's total. */
  addUsage(key: string, cu: number): void | Promise<void>;
}

/** Default daily ceiling of compute units for the whole site (the alert channel's 400,000 come on top). */
export const DEFAULT_SITE_DAILY_CU = 600_000;
/** How long a day's total is kept: two days, so the key outlives its UTC day. */
const USAGE_TTL_SECONDS = 2 * 24 * 60 * 60;

export function siteDailyCeiling(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.SITE_DAILY_CU_BUDGET ?? "").trim();
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n > 0 ? n : DEFAULT_SITE_DAILY_CU;
}

export const usageKey = (nowMs: number) => `pion:site:cu:${utcDay(nowMs)}`;

type Bucket = { tokens: number; at: number };

const ratePerMs = (r: LimitRule) => r.perWindow / r.windowMs;

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, Bucket>();
  private readonly usage = new Map<string, number>();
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

  consume(takes: BucketTake[], nowMs: number, daily?: DailyCeiling): ConsumeResult {
    if (nowMs - this.lastSweep >= SWEEP_EVERY_MS) this.sweep(nowMs);
    if (daily && (this.usage.get(daily.key) ?? 0) >= daily.ceiling) return { ok: false, dailyLimit: true };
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

  addUsage(key: string, cu: number): void {
    // Only today's and yesterday's totals matter; keep the map from growing on a long-lived instance.
    if (!this.usage.has(key) && this.usage.size >= 2) this.usage.delete(this.usage.keys().next().value as string);
    this.usage.set(key, (this.usage.get(key) ?? 0) + cu);
  }

  /** For tests: the day's total. */
  usageOf(key: string): number {
    return this.usage.get(key) ?? 0;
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

// ---- Shared store (Redis) ---------------------------------------------------------------------------------

// One script call per request: checks the day's total, then takes from every bucket or from none. A bucket is
// a hash {t: tokens left, at: time of last change} that expires once it would be full again.
const CONSUME_SCRIPT = `
local now = tonumber(ARGV[1])
local n = tonumber(ARGV[2])
local ceiling = tonumber(ARGV[3])
if ceiling > 0 then
  local used = tonumber(redis.call('GET', KEYS[n + 1]) or '0')
  if used >= ceiling then return {-1, 0} end
end
local wait = 0
local levels = {}
for i = 1, n do
  local b = 3 + (i - 1) * 4
  local cap = tonumber(ARGV[b + 1])
  local rate = tonumber(ARGV[b + 2])
  local cost = tonumber(ARGV[b + 3])
  local window = tonumber(ARGV[b + 4])
  local v = redis.call('HMGET', KEYS[i], 't', 'at')
  local level = cap
  if v[1] and v[2] then level = math.min(cap, tonumber(v[1]) + math.max(0, now - tonumber(v[2])) * rate) end
  levels[i] = level
  local missing = cost - level
  if missing > 0 then
    local w = missing / rate
    if cost > cap then w = window end
    if w > wait then wait = w end
  end
end
if wait > 0 then return {0, math.ceil(wait)} end
for i = 1, n do
  local b = 3 + (i - 1) * 4
  redis.call('HSET', KEYS[i], 't', tostring(levels[i] - tonumber(ARGV[b + 3])), 'at', tostring(now))
  redis.call('PEXPIRE', KEYS[i], tonumber(ARGV[b + 4]))
end
return {1, 0}
`;

const REFUND_SCRIPT = `
local now = tonumber(ARGV[1])
for i = 1, #KEYS do
  local b = 1 + (i - 1) * 4
  local cap = tonumber(ARGV[b + 1])
  local rate = tonumber(ARGV[b + 2])
  local cost = tonumber(ARGV[b + 3])
  local v = redis.call('HMGET', KEYS[i], 't', 'at')
  if v[1] and v[2] then
    local level = math.min(cap, tonumber(v[1]) + math.max(0, now - tonumber(v[2])) * rate + cost)
    if level >= cap then redis.call('DEL', KEYS[i]) else
      redis.call('HSET', KEYS[i], 't', tostring(level), 'at', tostring(now))
      redis.call('PEXPIRE', KEYS[i], tonumber(ARGV[b + 4]))
    end
  end
end
return 1
`;

const USAGE_SCRIPT = `
local total = redis.call('INCRBY', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[2])
return total
`;

const REDIS_PREFIX = "pion:rl:";
const bucketArgs = (t: BucketTake) => [t.rule.capacity, ratePerMs(t.rule), t.cost, t.rule.windowMs];

/**
 * Buckets and the daily total in Redis, shared by every server instance. When the database cannot be reached,
 * that request falls back to the in-memory store of this instance (and a line is logged, without details).
 */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly fallback: MemoryRateLimitStore;
  private warned = false;

  constructor(
    private readonly redis: Redis,
    fallback?: MemoryRateLimitStore,
  ) {
    this.fallback = fallback ?? new MemoryRateLimitStore();
  }

  private failed(): void {
    if (this.warned) return;
    this.warned = true;
    console.warn("[rate-limit] The database could not be used; this server instance counts in memory for now.");
  }

  async consume(takes: BucketTake[], nowMs: number, daily?: DailyCeiling): Promise<ConsumeResult> {
    const keys = takes.map((t) => REDIS_PREFIX + t.key);
    if (daily) keys.push(daily.key);
    try {
      const r = (await this.redis.command([
        "EVAL",
        CONSUME_SCRIPT,
        keys.length,
        ...keys,
        nowMs,
        takes.length,
        daily ? daily.ceiling : 0,
        ...takes.flatMap(bucketArgs),
      ])) as unknown;
      this.warned = false;
      const [code, wait] = Array.isArray(r) ? r.map(Number) : [NaN, 0];
      if (code === 1) return { ok: true };
      if (code === -1) return { ok: false, dailyLimit: true };
      if (code === 0) return { ok: false, retryAfterMs: Math.max(1, wait) };
      throw new Error("unexpected answer");
    } catch {
      this.failed();
      return this.fallback.consume(takes, nowMs, daily);
    }
  }

  async refund(takes: BucketTake[], nowMs: number): Promise<void> {
    try {
      await this.redis.command(["EVAL", REFUND_SCRIPT, takes.length, ...takes.map((t) => REDIS_PREFIX + t.key), nowMs, ...takes.flatMap(bucketArgs)]);
    } catch {
      this.failed();
      this.fallback.refund(takes, nowMs);
    }
  }

  async addUsage(key: string, cu: number): Promise<void> {
    try {
      await this.redis.command(["EVAL", USAGE_SCRIPT, 1, key, Math.round(cu), USAGE_TTL_SECONDS]);
    } catch {
      this.failed();
      this.fallback.addUsage(key, cu);
    }
  }
}

/** The store the routes use: Redis when it is configured, otherwise memory. */
export function defaultStore(env: Record<string, string | undefined> = process.env): RateLimitStore {
  const config = redisConfig(env);
  return config ? new RedisRateLimitStore(createRedis(config)) : new MemoryRateLimitStore();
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

/**
 * The report rule for a tier: PION holders get more reports per 10 minutes (lib/holder/config.ts). A holder is
 * counted in one bucket per wallet instead of the IP bucket, so sharing the cookie shares the same allowance.
 */
export function reportRuleFor(tier: Tier): LimitRule {
  return scaled(REPORT_RULE, REPORTS_PER_WINDOW[tier] / REPORTS_PER_WINDOW.free);
}

/** The visitor's tier from the holder cookie ("free" without one, or when the feature is off). */
export async function visitorTier(headers: Headers, nowMs: number, env: Record<string, string | undefined> = process.env): Promise<Tier> {
  const c = holderConfig(env);
  if (!c) return "free";
  return trustedTier(await readHolder(c.secret, cookieValue(headers, HOLDER_COOKIE), nowMs), nowMs);
}

export function rateLimitedResponse(retryAfterMs: number): Response {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return Response.json(
    { ok: false, error: STATE.rateLimited, kind: "rate-limited" },
    { status: 429, headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" } },
  );
}

export function dailyLimitResponse(): Response {
  return Response.json(
    { ok: false, error: STATE.dailyLimit, kind: "paused" },
    { status: 503, headers: { "Retry-After": "3600", "Cache-Control": "no-store" } },
  );
}

export function createVisitorLimiter(
  opts: { store?: RateLimitStore; hashKey?: string; now?: () => number; dailyCeiling?: number | null } = {},
) {
  const store = opts.store ?? new MemoryRateLimitStore();
  // null: no daily ceiling (tests); undefined: from the environment.
  const ceiling = opts.dailyCeiling === undefined ? siteDailyCeiling() : opts.dailyCeiling;
  let hashKey = opts.hashKey;
  const now = opts.now ?? Date.now;

  async function takesFor(request: Request, o: LimitOptions): Promise<BucketTake[]> {
    hashKey ??= defaultHashKey();
    const rule = RULES[o.class];
    const cost = o.cost ?? 1;
    const keys = visitorKeys(request.headers, hashKey);
    const tier = o.class === "report" ? await visitorTier(request.headers, now()) : "free";
    if (tier !== "free") {
      // A holder is counted by their holder cookie (one bucket per wallet) instead of the IP bucket.
      const wallet = cookieValue(request.headers, HOLDER_COOKIE) ?? "";
      const holderKey = `h:${createHmac("sha256", hashKey).update(`h\u0000${wallet.split(".")[1] ?? ""}`).digest("base64url").slice(0, 32)}`;
      return [{ key: `${o.class}:${holderKey}`, rule: reportRuleFor(tier), cost }];
    }
    const takes: BucketTake[] = [{ key: `${o.class}:${keys.ip}`, rule: scaled(rule, IP_RULE_FACTOR), cost }];
    if (keys.session) takes.push({ key: `${o.class}:${keys.session}`, rule, cost });
    return takes;
  }

  /**
   * Runs `handler` if this visitor has room, otherwise answers 429 with Retry-After. The cost is given back when
   * the handler reports that nothing was read from the chain, and for a 400 answer (input refused before any read).
   */
  async function run(request: Request, o: LimitOptions, handler: (usage: Usage) => Promise<Response>): Promise<Response> {
    const takes = await takesFor(request, o);
    const day = usageKey(now());
    const result = await store.consume(takes, now(), ceiling ? { key: day, ceiling } : undefined);
    if (!result.ok) return "dailyLimit" in result ? dailyLimitResponse() : rateLimitedResponse(result.retryAfterMs);
    let free = false;
    const { value: response, methods } = await withRpcUsage(() => handler({ noChainReads: () => void (free = true) }));
    if (free || response.status === 400) await store.refund(takes, now());
    const cu = methods.reduce((sum, m) => sum + cuOf(m), 0);
    if (cu > 0) await store.addUsage(day, cu);
    return response;
  }

  return { run, store };
}

/** The limiter of the API routes: shared buckets in Redis when it is configured (see the note at the top). */
export const visitorLimiter = createVisitorLimiter({ store: defaultStore() });

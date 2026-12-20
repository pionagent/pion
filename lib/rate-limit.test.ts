import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createVisitorLimiter,
  DEFAULT_SITE_DAILY_CU,
  defaultStore,
  ENTRY_LIFETIME_MS,
  IP_RULE_FACTOR,
  LOOKUP_RULE,
  MemoryRateLimitStore,
  REPORT_RULE,
  RedisRateLimitStore,
  REQUESTS_PER_REPORT,
  scaled,
  siteDailyCeiling,
  usageKey,
  sessionCookieValue,
  visitorKeys,
  type LimitRule,
} from "@/lib/rate-limit";
import type { Redis } from "@/lib/redis-rest";
import { noteRpcBody } from "@/lib/rpc-usage";
import { STATE } from "@/lib/ui/strings";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const MIN = 60_000;
const IP_A = "203.0.113.7";
const IP_B = "198.51.100.23";

const req = (ip: string, cookie?: string) =>
  new Request("https://pion.test/api/x", { headers: { "x-forwarded-for": ip, ...(cookie ? { cookie: `theme=day; pion_session=${cookie}` } : {}) } });

function setup() {
  let now = Date.parse("2026-12-14T12:00:00Z");
  const store = new MemoryRateLimitStore({ timer: false });
  const limiter = createVisitorLimiter({ store, hashKey: "test-key-0123456789abcdef0123456789", now: () => now });
  let handled = 0;
  const ok = async () => {
    handled++;
    return Response.json({ ok: true });
  };
  return {
    store,
    limiter,
    ok,
    handled: () => handled,
    advance: (ms: number) => (now += ms),
    now: () => now,
  };
}

/** How many cost-1 report requests pass in a row. */
async function passes(t: ReturnType<typeof setup>, make: () => Request, max = 1000) {
  let n = 0;
  while (n < max && (await t.limiter.run(make(), { class: "report" }, t.ok)).status === 200) n++;
  return n;
}

describe("token bucket", () => {
  const rule: LimitRule = { capacity: 4, perWindow: 10, windowMs: 10 * MIN };

  it("allows the burst at once, then refuses with the time until one more fits", () => {
    const s = new MemoryRateLimitStore({ timer: false });
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) expect(s.consume([{ key: "k", rule, cost: 1 }], t0)).toEqual({ ok: true });
    expect(s.consume([{ key: "k", rule, cost: 1 }], t0)).toEqual({ ok: false, retryAfterMs: MIN });
    // Refills at 10 per 10 minutes: one per minute.
    expect(s.consume([{ key: "k", rule, cost: 1 }], t0 + MIN - 1).ok).toBe(false);
    expect(s.consume([{ key: "k", rule, cost: 1 }], t0 + MIN).ok).toBe(true);
  });

  it("a sliding limit: at most capacity + perWindow in any window", () => {
    const s = new MemoryRateLimitStore({ timer: false });
    let passed = 0;
    for (let ms = 0; ms < 10 * MIN; ms += 1000) if (s.consume([{ key: "k", rule, cost: 1 }], ms).ok) passed++;
    expect(passed).toBe(rule.capacity + rule.perWindow - 1); // the last refill lands exactly at 10:00
  });

  it("takes all buckets or none", () => {
    const s = new MemoryRateLimitStore({ timer: false });
    const small: LimitRule = { capacity: 1, perWindow: 1, windowMs: MIN };
    expect(s.consume([{ key: "a", rule: small, cost: 1 }], 0).ok).toBe(true);
    // b has room, a does not: nothing is taken from b.
    expect(s.consume([{ key: "b", rule: small, cost: 1 }, { key: "a", rule: small, cost: 1 }], 0).ok).toBe(false);
    expect(s.consume([{ key: "b", rule: small, cost: 1 }], 0).ok).toBe(true);
  });

  it("a cost larger than the bucket waits a whole window", () => {
    const s = new MemoryRateLimitStore({ timer: false });
    expect(s.consume([{ key: "k", rule, cost: 5 }], 0)).toEqual({ ok: false, retryAfterMs: rule.windowMs });
  });
});

describe("expiry", () => {
  it("every rule refills fully within the entry lifetime, so dropping idle entries changes nothing", () => {
    for (const r of [REPORT_RULE, LOOKUP_RULE, scaled(REPORT_RULE, IP_RULE_FACTOR), scaled(LOOKUP_RULE, IP_RULE_FACTOR)]) {
      expect((r.capacity / r.perWindow) * r.windowMs).toBeLessThanOrEqual(ENTRY_LIFETIME_MS);
    }
  });

  it("entries untouched for the lifetime are deleted; full buckets are not kept at all", () => {
    const s = new MemoryRateLimitStore({ timer: false });
    s.consume([{ key: "k", rule: LOOKUP_RULE, cost: 1 }], 0);
    expect(s.size).toBe(1);
    s.sweep(ENTRY_LIFETIME_MS - 1);
    expect(s.size).toBe(1);
    s.sweep(ENTRY_LIFETIME_MS);
    expect(s.size).toBe(0);
    // A refund that fills the bucket again removes the entry right away.
    s.consume([{ key: "k", rule: LOOKUP_RULE, cost: 1 }], 0);
    s.refund([{ key: "k", rule: LOOKUP_RULE, cost: 1 }], 0);
    expect(s.size).toBe(0);
  });

  it("using the store sweeps idle entries of other visitors", () => {
    const s = new MemoryRateLimitStore({ timer: false });
    s.consume([{ key: "old", rule: LOOKUP_RULE, cost: 1 }], 0);
    s.consume([{ key: "new", rule: LOOKUP_RULE, cost: 1 }], ENTRY_LIFETIME_MS + 1);
    expect(s.keys()).toEqual(["new"]);
  });
});

describe("the limiter in front of the routes", () => {
  it("answers 429 with Retry-After and a neutral message, without running the handler", async () => {
    const t = setup();
    const n = await passes(t, () => req(IP_A, "cookie-1"));
    expect(n).toBe(REPORT_RULE.capacity); // 8 wallet reports of 5 requests at once
    const before = t.handled();
    const res = await t.limiter.run(req(IP_A, "cookie-1"), { class: "report" }, t.ok);
    expect(t.handled()).toBe(before);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: false, error: STATE.rateLimited, kind: "rate-limited" });
  });

  it("recovers at the steady pace", async () => {
    const t = setup();
    await passes(t, () => req(IP_A, "c"));
    t.advance((REPORT_RULE.windowMs / REPORT_RULE.perWindow) * REQUESTS_PER_REPORT); // time for one more report
    expect(await passes(t, () => req(IP_A, "c"))).toBe(REQUESTS_PER_REPORT);
  });

  it("a token report costs as much as a wallet report", async () => {
    const t = setup();
    let n = 0;
    while ((await t.limiter.run(req(IP_A, "c"), { class: "report", cost: REQUESTS_PER_REPORT }, t.ok)).status === 200) n++;
    expect(n).toBe(REPORT_RULE.capacity / REQUESTS_PER_REPORT);
  });

  it("searches have their own bucket", async () => {
    const t = setup();
    await passes(t, () => req(IP_A, "c"));
    expect((await t.limiter.run(req(IP_A, "c"), { class: "lookup" }, t.ok)).status).toBe(200);
  });

  it("clearing cookies does not reset the limit: the IP bucket still applies (3 times larger)", async () => {
    const t = setup();
    let total = 0;
    for (let i = 0; i < 100; i++) {
      const n = await passes(t, () => req(IP_A, `fresh-cookie-${i}`));
      total += n;
      if (n === 0) break;
    }
    expect(total).toBe(REPORT_RULE.capacity * IP_RULE_FACTOR);
    // Without any cookie as well.
    expect(await passes(t, () => req(IP_A))).toBe(0);
    // Another network is not affected.
    expect(await passes(t, () => req(IP_B))).toBe(REPORT_RULE.capacity * IP_RULE_FACTOR);
  });

  it("changing networks does not reset the limit: the session bucket still applies", async () => {
    const t = setup();
    expect(await passes(t, () => req(IP_A, "same-cookie"))).toBe(REPORT_RULE.capacity);
    expect(await passes(t, () => req(IP_B, "same-cookie"))).toBe(0);
    expect(await passes(t, () => req(IP_B, "other-cookie"))).toBe(REPORT_RULE.capacity);
  });

  it("answers without chain reads, and refused input, are not counted", async () => {
    const t = setup();
    for (let i = 0; i < 3 * REPORT_RULE.capacity; i++) {
      const res = await t.limiter.run(req(IP_A, "c"), { class: "report" }, async (usage) => {
        usage.noChainReads();
        return Response.json({ ok: true, rpcCalls: 0 });
      });
      expect(res.status).toBe(200);
    }
    for (let i = 0; i < 3 * REPORT_RULE.capacity; i++) {
      const res = await t.limiter.run(req(IP_A, "c"), { class: "report" }, async () => Response.json({ ok: false }, { status: 400 }));
      expect(res.status).toBe(400);
    }
    expect(t.store.size).toBe(0);
    expect(await passes(t, () => req(IP_A, "c"))).toBe(REPORT_RULE.capacity);
  });
});

describe("visitor keys", () => {
  it("reads the session cookie from the Cookie header", () => {
    expect(sessionCookieValue(new Headers({ cookie: "a=1; pion_session=v1.123.abc; b=2" }))).toBe("v1.123.abc");
    expect(sessionCookieValue(new Headers({ cookie: "a=1" }))).toBeNull();
    expect(sessionCookieValue(new Headers())).toBeNull();
  });

  it("stores only hashed keys: never the raw IP or cookie", async () => {
    const t = setup();
    const cookie = "v1.1799999999.c2lnbmF0dXJlLXZhbHVl";
    await t.limiter.run(req(IP_A, cookie), { class: "report" }, t.ok);
    await t.limiter.run(new Request("https://pion.test/", { headers: { "x-forwarded-for": "2001:db8::1" } }), { class: "lookup" }, t.ok);
    const keys = t.store.keys();
    expect(keys).toHaveLength(3);
    for (const k of keys) {
      expect(k).toMatch(/^(report|lookup):(ip|s):[A-Za-z0-9_-]{32}$/);
      for (const raw of [IP_A, "203.0.113", "2001:db8", cookie, "c2lnbmF0dXJl"]) expect(k).not.toContain(raw);
    }
  });

  it("hashes depend on the key, so they cannot be matched to an IP without it", () => {
    const h = new Headers({ "x-forwarded-for": IP_A });
    expect(visitorKeys(h, "key-one").ip).not.toBe(visitorKeys(h, "key-two").ip);
    expect(visitorKeys(h, "key-one").ip).toBe(visitorKeys(h, "key-one").ip);
    expect(visitorKeys(h, "key-one").session).toBeNull();
  });
});

describe("wiring and wording", () => {
  const CHAIN_ROUTES = ["wallet", "score", "funding", "launches", "creator-behavior", "early-buyers", "outcome", "token", "address-kind", "health"];

  it("every chain-reading API route goes through the limiter; sign-in routes do not", () => {
    const dir = (r: string) => (r === "health" ? "app/api/health/route.ts" : `app/api/${r}/${["early-buyers", "outcome"].includes(r) ? "[token]" : "[address]"}/route.ts`);
    for (const r of CHAIN_ROUTES) expect(read(dir(r)), r).toContain("visitorLimiter.run(request");
    for (const r of ["login", "logout"]) expect(read(`app/api/${r}/route.ts`), r).not.toContain("visitorLimiter");
    // Cached answers are refunded where the tool reports its chain reads.
    for (const r of ["funding", "launches", "creator-behavior", "early-buyers", "outcome", "token", "address-kind"]) expect(read(dir(r)), r).toContain("usage.noChainReads()");
    expect(read("app/api/token/[address]/route.ts")).toContain("cost: REQUESTS_PER_REPORT");
  });

  it("the UI shows a neutral note on 429: report sections, token report and the search box", () => {
    expect(read("app/[lang]/wallet/[address]/ui.tsx")).toContain("if (isRateLimited(status)) return <BusyNote onRetry={onRetry} />;");
    expect(read("app/[lang]/token/[address]/token-report.tsx")).toContain("<BusyNote onRetry={reload} />");
    expect(read("app/address-form.tsx")).toContain("setError(STATE.rateLimited)");
    expect(read("app/globals.css")).toContain(".busy-note {");
  });

  it("Privacy, Docs and FAQ describe the counter", () => {
    const privacy = read("app/page-content/privacy.tsx");
    expect(privacy).toContain("A short-lived request counter.");
    expect(privacy).toContain("hashed form of your session cookie and of your IP address, never the");
    expect(privacy).toContain("It is kept in the site&apos;s own database");
    expect(privacy).toContain("not logged and not shared");
    expect(privacy).toContain("one total per day");
    expect(read("app/page-content/docs.tsx")).toContain("asks you to wait a minute");
    expect(read("app/page-content/faq.tsx")).toContain("Why does Pion ask me to wait a minute?");
  });

  it("the new wording is friendly and uses no forbidden word", () => {
    expect(STATE.rateLimited).toBe("You are checking quite fast. Please wait a minute and try again.");
    const FORBIDDEN = /scam|rug|fraud|risky/i;
    for (const t of [STATE.rateLimited, read("lib/rate-limit.ts"), read("app/page-content/privacy.tsx"), read("app/page-content/faq.tsx"), read("app/page-content/docs.tsx")]) {
      expect(t.match(FORBIDDEN)?.[0]).toBeUndefined();
    }
  });
});

describe("daily ceiling for the whole site", () => {
  const T0 = Date.parse("2026-12-14T12:00:00Z");

  function daily(ceiling: number) {
    let now = T0;
    const store = new MemoryRateLimitStore({ timer: false });
    const limiter = createVisitorLimiter({ store, hashKey: "test-key-0123456789abcdef0123456789", now: () => now, dailyCeiling: ceiling });
    let handled = 0;
    // A handler that sends one transfers page (120 CU) and one eth_call (26 CU), as lib/chain.ts reports them.
    const reads = async () => {
      handled++;
      noteRpcBody(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "alchemy_getAssetTransfers", params: [{ toAddress: "0xabc" }] }));
      noteRpcBody(JSON.stringify([{ method: "eth_call" }]));
      return Response.json({ ok: true });
    };
    return { store, limiter, reads, handled: () => handled, setNow: (ms: number) => (now = ms) };
  }

  it("counts the compute units of the RPC methods each request sends, per UTC day", async () => {
    const t = daily(10_000);
    expect((await t.limiter.run(req(IP_A), { class: "report" }, t.reads)).status).toBe(200);
    expect(t.store.usageOf(usageKey(T0))).toBe(146);
    expect(usageKey(T0)).toBe("pion:site:cu:2026-12-14");
  });

  it("answers 503 with a neutral message once the day's total reaches the ceiling, without running the handler", async () => {
    const t = daily(146 * 2);
    for (let i = 0; i < 2; i++) expect((await t.limiter.run(req(IP_A), { class: "report" }, t.reads)).status).toBe(200);
    const res = await t.limiter.run(req(IP_B), { class: "report" }, t.reads);
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("3600");
    expect(await res.json()).toEqual({ ok: false, error: STATE.dailyLimit, kind: "paused" });
    expect(t.handled()).toBe(2);
    // A new UTC day starts from zero.
    t.setNow(Date.parse("2026-12-15T00:00:01Z"));
    expect((await t.limiter.run(req(IP_B), { class: "report" }, t.reads)).status).toBe(200);
  });

  it("answers from the cache cost nothing toward the ceiling", async () => {
    const t = daily(10_000);
    await t.limiter.run(req(IP_A), { class: "report" }, async () => Response.json({ ok: true }));
    expect(t.store.usageOf(usageKey(T0))).toBe(0);
  });

  it("the ceiling comes from SITE_DAILY_CU_BUDGET, with a safe default", () => {
    expect(siteDailyCeiling({})).toBe(DEFAULT_SITE_DAILY_CU);
    expect(siteDailyCeiling({ SITE_DAILY_CU_BUDGET: "250000" })).toBe(250_000);
    for (const bad of ["", "abc", "-5", "0", "1.5"]) expect(siteDailyCeiling({ SITE_DAILY_CU_BUDGET: bad }), bad).toBe(DEFAULT_SITE_DAILY_CU);
  });

  it("the wording is neutral and uses no forbidden word", () => {
    expect(STATE.dailyLimit).toBe("Pion has used today's data allowance. Checks start again at 00:00 UTC.");
    expect(STATE.dailyLimit.match(/scam|rug|fraud|risky/i)).toBeNull();
  });
});

describe("shared store in Redis", () => {
  const rule: LimitRule = { capacity: 4, perWindow: 10, windowMs: 10 * MIN };

  function fakeRedis(answer: (args: string[]) => unknown) {
    const calls: string[][] = [];
    const redis: Redis = {
      async command(args) {
        const a = args.map(String);
        calls.push(a);
        return answer(a);
      },
    };
    return { redis, calls };
  }

  it("one script call per request, with only hashed bucket keys and the day's key", async () => {
    const f = fakeRedis(() => [1, 0]);
    const s = new RedisRateLimitStore(f.redis);
    expect(await s.consume([{ key: "report:ip:abc", rule, cost: 5 }], 1000, { key: "pion:site:cu:2026-12-14", ceiling: 600_000 })).toEqual({ ok: true });
    expect(f.calls).toHaveLength(1);
    const [cmd, , numkeys, k1, k2] = f.calls[0];
    expect([cmd, numkeys, k1, k2]).toEqual(["EVAL", "2", "pion:rl:report:ip:abc", "pion:site:cu:2026-12-14"]);
    expect(f.calls[0].slice(5)).toEqual(["1000", "1", "600000", "4", String(10 / (10 * MIN)), "5", String(10 * MIN)]);
  });

  it("reads the script's answers: wait, daily limit", async () => {
    expect(await new RedisRateLimitStore(fakeRedis(() => [0, 1234]).redis).consume([{ key: "k", rule, cost: 1 }], 0)).toEqual({ ok: false, retryAfterMs: 1234 });
    expect(await new RedisRateLimitStore(fakeRedis(() => [-1, 0]).redis).consume([{ key: "k", rule, cost: 1 }], 0, { key: "d", ceiling: 1 })).toEqual({
      ok: false,
      dailyLimit: true,
    });
  });

  it("adds the day's usage with one call that also sets an expiry", async () => {
    const f = fakeRedis(() => 146);
    await new RedisRateLimitStore(f.redis).addUsage("pion:site:cu:2026-12-14", 146);
    expect(f.calls[0][0]).toBe("EVAL");
    expect(f.calls[0].slice(2)).toEqual(["1", "pion:site:cu:2026-12-14", "146", String(2 * 24 * 60 * 60)]);
  });

  it("falls back to this instance's memory when the database fails, so the site keeps working", async () => {
    const fallback = new MemoryRateLimitStore({ timer: false });
    const s = new RedisRateLimitStore(
      fakeRedis(() => {
        throw new Error("down");
      }).redis,
      fallback,
    );
    for (let i = 0; i < 4; i++) expect(await s.consume([{ key: "k", rule, cost: 1 }], 0)).toEqual({ ok: true });
    expect(await s.consume([{ key: "k", rule, cost: 1 }], 0)).toEqual({ ok: false, retryAfterMs: MIN });
    await s.addUsage("d", 50);
    expect(fallback.usageOf("d")).toBe(50);
    // A strange answer counts as a failure too.
    const odd = new RedisRateLimitStore(fakeRedis(() => "OK").redis, new MemoryRateLimitStore({ timer: false }));
    expect(await odd.consume([{ key: "k", rule, cost: 1 }], 0)).toEqual({ ok: true });
  });

  it("the routes use Redis when it is connected, memory otherwise", () => {
    expect(defaultStore({ KV_REST_API_URL: "https://example.upstash.io", KV_REST_API_TOKEN: "t" })).toBeInstanceOf(RedisRateLimitStore);
    expect(defaultStore({})).toBeInstanceOf(MemoryRateLimitStore);
    expect(defaultStore({ KV_REST_API_URL: "http://insecure", KV_REST_API_TOKEN: "t" })).toBeInstanceOf(MemoryRateLimitStore);
  });
});

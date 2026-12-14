import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createVisitorLimiter,
  ENTRY_LIFETIME_MS,
  IP_RULE_FACTOR,
  LOOKUP_RULE,
  MemoryRateLimitStore,
  REPORT_RULE,
  REQUESTS_PER_REPORT,
  scaled,
  sessionCookieValue,
  visitorKeys,
  type LimitRule,
} from "@/lib/rate-limit";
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
    expect(read("app/wallet/[address]/ui.tsx")).toContain("if (isRateLimited(status)) return <BusyNote onRetry={onRetry} />;");
    expect(read("app/token/[address]/token-report.tsx")).toContain("<BusyNote onRetry={reload} />");
    expect(read("app/address-form.tsx")).toContain("setError(STATE.rateLimited)");
    expect(read("app/globals.css")).toContain(".busy-note {");
  });

  it("Privacy, Docs and FAQ describe the counter", () => {
    const privacy = read("app/page-content/privacy.tsx");
    expect(privacy).toContain("A short-lived request counter.");
    expect(privacy).toContain("hashed form of your session cookie and of your IP address, never the");
    expect(privacy).toContain("It is kept in memory only");
    expect(privacy).toContain("not written to disk, not logged and not shared");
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

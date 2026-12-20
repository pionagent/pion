import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPublicSite } from "@/lib/public-site";
import { ALERTS_PATH, decideAccess, gateMode, isAlertsRunRequest, isPublicPath, isWebhookRequest, MIN_SECRET_LENGTH, safeNextPath, WEBHOOK_PATH, type GateMode } from "@/lib/auth/gate";
import { ALERTS_RUN_PATH } from "@/lib/alerts/logic";
import { passwordMatches, SESSION_COOKIE, SESSION_TTL_SECONDS, signSession, verifySession } from "@/lib/auth/session";
import { BLOCK_MS, clientIp, LoginThrottle, loginThrottle, MAX_FAILURES } from "@/lib/auth/throttle";

// Test values only: not real credentials.
const PASSWORD = "test-password-not-real";
const SECRET = "x".repeat(MIN_SECRET_LENGTH);
const KEYS = { password: PASSWORD, secret: SECRET };
const ON: GateMode = { kind: "on", ...KEYS };
const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

describe("gate mode", () => {
  it("is open in local development without a password", () => {
    expect(gateMode({ NODE_ENV: "development" })).toEqual({ kind: "open" });
    expect(gateMode({ NODE_ENV: "development", PION_ACCESS_PASSWORD: "  " })).toEqual({ kind: "open" });
    expect(gateMode({})).toEqual({ kind: "open" });
  });

  it("fails closed in production without a password", () => {
    expect(gateMode({ NODE_ENV: "production" })).toEqual({ kind: "closed" });
    expect(gateMode({ NODE_ENV: "production", PION_SESSION_SECRET: SECRET })).toEqual({ kind: "closed" });
  });

  it("fails closed on Vercel without a password, whatever NODE_ENV says", () => {
    expect(gateMode({ VERCEL: "1", NODE_ENV: "development" })).toEqual({ kind: "closed" });
  });

  it("fails closed when the password is set but the secret is missing or short", () => {
    expect(gateMode({ NODE_ENV: "production", PION_ACCESS_PASSWORD: PASSWORD })).toEqual({ kind: "closed" });
    expect(gateMode({ NODE_ENV: "development", PION_ACCESS_PASSWORD: PASSWORD, PION_SESSION_SECRET: "short" })).toEqual({ kind: "closed" });
  });

  it("is on when both are set, in production and in development", () => {
    for (const NODE_ENV of ["production", "development"]) {
      expect(gateMode({ NODE_ENV, PION_ACCESS_PASSWORD: PASSWORD, PION_SESSION_SECRET: SECRET })).toEqual(ON);
    }
  });
});

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");

describe("public site (PION_PUBLIC)", () => {
  it("only 1 or true (any case, spaces ignored) makes the site public", () => {
    for (const v of ["1", "true", " TRUE ", "True"]) expect(isPublicSite({ PION_PUBLIC: v }), v).toBe(true);
    for (const v of [undefined, "", "0", "false", "yes", "on", "2"]) expect(isPublicSite({ PION_PUBLIC: v }), String(v)).toBe(false);
  });

  it("wins over every other setting: a public site needs no password and never fails closed", () => {
    expect(gateMode({ PION_PUBLIC: "1", NODE_ENV: "production" })).toEqual({ kind: "public" });
    expect(gateMode({ PION_PUBLIC: "1", VERCEL: "1", PION_ACCESS_PASSWORD: PASSWORD, PION_SESSION_SECRET: SECRET })).toEqual({ kind: "public" });
    expect(gateMode({ PION_PUBLIC: "0", NODE_ENV: "production" })).toEqual({ kind: "closed" });
  });

  it("allows every page and API route without a session, and sends /login to the home page", () => {
    const pub: GateMode = { kind: "public" };
    for (const p of ["/", "/wallet/0x1", "/method", "/api/score/0x1", "/api/wallet/0x1", "/api/health", "/api/telegram/webhook", "/api/login"]) {
      expect(decideAccess(p, pub, false), p).toEqual({ action: "allow" });
    }
    expect(decideAccess("/login", pub, false)).toEqual({ action: "home" });
    expect(read("proxy.ts")).toContain('decision.action === "home"');
    expect(read("app/api/login/route.ts")).toContain('mode.kind === "open" || mode.kind === "public"');
  });

  it("robots.txt, the noindex header and the Sign out button follow the setting", async () => {
    const robots = (await import("@/app/robots")).default;
    const before = process.env.PION_PUBLIC;
    try {
      delete process.env.PION_PUBLIC;
      expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
      process.env.PION_PUBLIC = "1";
      expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/", disallow: "/api/" } });
    } finally {
      if (before === undefined) delete process.env.PION_PUBLIC;
      else process.env.PION_PUBLIC = before;
    }
    expect(read("lib/security-headers.ts")).toContain('...(isPublicSite() ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow" }])');
    expect(read("app/[lang]/layout.tsx")).toContain("robots: isPublicSite() ?");
    expect(read("app/[lang]/layout.tsx")).toContain("const showSignOut = !isPublicSite() &&");
  });
});

describe("access decisions", () => {
  const pages = ["/", "/wallet/0xab2f7579a94275e6d6904c6db83aecc1fa4e4557", "/method", "/anything"];
  const apis = ["/api/score/0x1", "/api/wallet/0x1", "/api/health", "/api/outcome/0x1", "/api"];
  const open = ["/login", "/api/login", "/api/logout", "/robots.txt", "/icon.svg", "/pion-logo.svg", "/pion-logo-day.svg", "/_next/static/chunks/a.js"];

  it("allows everything when the gate is open (local development)", () => {
    for (const p of [...pages, ...apis]) expect(decideAccess(p, { kind: "open" }, false)).toEqual({ action: "allow" });
  });

  it("allows pages and API routes with a valid session", () => {
    for (const p of [...pages, ...apis]) expect(decideAccess(p, ON, true)).toEqual({ action: "allow" });
  });

  it("sends pages to the login page and answers 401 for API routes without a session", () => {
    for (const p of pages) expect(decideAccess(p, ON, false)).toEqual({ action: "login", error: null });
    for (const p of apis) expect(decideAccess(p, ON, false)).toEqual({ action: "unauthorized" });
  });

  it("fails closed: in closed mode even a 'valid' flag does not let anyone in", () => {
    for (const p of pages) expect(decideAccess(p, { kind: "closed" }, true)).toEqual({ action: "login", error: "config" });
    for (const p of apis) expect(decideAccess(p, { kind: "closed" }, true)).toEqual({ action: "unauthorized" });
  });

  it("always allows the login page, its routes, robots.txt and static assets", () => {
    for (const p of open) {
      expect(isPublicPath(p), p).toBe(true);
      expect(decideAccess(p, { kind: "closed" }, false)).toEqual({ action: "allow" });
    }
    for (const p of ["/loginx", "/login/x", "/api/loginx", "/api/score", "/_next/data/x.json", "/wallet/robots.txt"]) {
      expect(isPublicPath(p), p).toBe(false);
    }
  });

  it("accepts only same-site paths after login", () => {
    expect(safeNextPath("/wallet/0xab?x=1")).toBe("/wallet/0xab?x=1");
    for (const bad of ["https://example.com", "//example.com", "/\\example.com", "javascript:alert(1)", "", null, 5, "/login", "/api/score/0x1", "/a\nb"]) {
      expect(safeNextPath(bad), String(bad)).toBe("/");
    }
  });
});

describe("session tokens", () => {
  it("a fresh token verifies until it expires after 7 days", async () => {
    const token = await signSession(KEYS, NOW);
    expect(token).toMatch(/^v1\.\d+\.[A-Za-z0-9_-]+$/);
    expect(await verifySession(KEYS, token, NOW)).toBe(true);
    expect(await verifySession(KEYS, token, NOW + (SESSION_TTL_SECONDS - 1) * 1000)).toBe(true);
    expect(await verifySession(KEYS, token, NOW + SESSION_TTL_SECONDS * 1000)).toBe(false);
    expect(SESSION_TTL_SECONDS).toBe(7 * 24 * 60 * 60);
  });

  it("refuses a token signed with another secret or before the password changed", async () => {
    const token = await signSession(KEYS, NOW);
    expect(await verifySession({ ...KEYS, secret: "y".repeat(MIN_SECRET_LENGTH) }, token, NOW)).toBe(false);
    expect(await verifySession({ ...KEYS, password: "another-password" }, token, NOW)).toBe(false);
  });

  it("refuses tampered, malformed and far-future tokens", async () => {
    const token = await signSession(KEYS, NOW);
    const [v, exp, sig] = token.split(".");
    const later = `${v}.${Number(exp) + 3600}.${sig}`;
    const flipped = `${v}.${exp}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    for (const bad of [later, flipped, "", undefined, "v1.abc.def", "v2." + exp + "." + sig, `${v}.${exp}`, token + ".x", "v1.1.!!!!"]) {
      expect(await verifySession(KEYS, bad, NOW), String(bad)).toBe(false);
    }
    // A correctly signed token whose expiry is beyond what signSession ever issues.
    const future = await signSession(KEYS, NOW + 30 * 24 * 3600 * 1000);
    expect(await verifySession(KEYS, future, NOW)).toBe(false);
  });

  it("checks the password exactly", async () => {
    expect(await passwordMatches(PASSWORD, PASSWORD)).toBe(true);
    for (const bad of [PASSWORD + " ", PASSWORD.toUpperCase(), "", undefined, null, 123, "x".repeat(2000)]) {
      expect(await passwordMatches(bad, PASSWORD), String(bad).slice(0, 20)).toBe(false);
    }
    expect(await passwordMatches("", "")).toBe(false);
  });
});

describe("login throttle", () => {
  it("blocks an IP for 15 minutes after 5 failures, even for the right password", () => {
    const t = new LoginThrottle();
    for (let i = 1; i < MAX_FAILURES; i++) {
      expect(t.fail("1.2.3.4", NOW + i)).toBe(false);
      expect(t.blockedFor("1.2.3.4", NOW + i)).toBe(0);
    }
    expect(t.fail("1.2.3.4", NOW + 10)).toBe(true);
    expect(t.blockedFor("1.2.3.4", NOW + 11)).toBeGreaterThan(0);
    expect(t.blockedFor("1.2.3.4", NOW + 10 + BLOCK_MS - 1)).toBeGreaterThan(0);
    expect(t.blockedFor("1.2.3.4", NOW + 10 + BLOCK_MS)).toBe(0);
    expect(t.blockedFor("5.6.7.8", NOW + 11)).toBe(0);
    expect(BLOCK_MS).toBe(15 * 60 * 1000);
  });

  it("a success clears the failures; old failures fall out of the window", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < MAX_FAILURES - 1; i++) t.fail("ip", NOW);
    t.succeed("ip");
    expect(t.fail("ip", NOW + 1)).toBe(false);
    for (let i = 0; i < MAX_FAILURES - 2; i++) t.fail("ip", NOW + 2);
    // 4 failures so far; the 5th comes after the 15-minute window, so counting starts again.
    expect(t.fail("ip", NOW + BLOCK_MS + 10)).toBe(false);
    expect(t.blockedFor("ip", NOW + BLOCK_MS + 11)).toBe(0);
  });

  it("keeps a bounded number of IPs", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 6000; i++) t.fail(`10.0.${Math.floor(i / 256)}.${i % 256}`, NOW);
    expect(t.size).toBeLessThanOrEqual(5000);
  });

  it("reads the client IP from the forwarding headers", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(clientIp(new Headers({ "x-forwarded-for": "<script>" }))).toBe("unknown");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

// The real proxy and login route, with the environment stubbed per test.
describe("proxy and login route", () => {
  const ORIGIN = "https://pion.test";
  let ipCounter = 0;
  const freshIp = () => `198.51.100.${++ipCounter}`;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("VERCEL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const gateOn = () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PION_ACCESS_PASSWORD", PASSWORD);
    vi.stubEnv("PION_SESSION_SECRET", SECRET);
  };

  async function run(pathname: string, cookie?: string) {
    const { proxy } = await import("@/proxy");
    const headers = new Headers(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {});
    return proxy(new NextRequest(`${ORIGIN}${pathname}`, { headers }));
  }

  async function login(password: string, ip: string, next = "/wallet/0xab") {
    const { POST } = await import("@/app/api/login/route");
    const body = new URLSearchParams({ password, next });
    return POST(
      new NextRequest(`${ORIGIN}/api/login`, {
        method: "POST",
        body,
        headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip },
      }),
    );
  }

  it("fails closed in production without PION_ACCESS_PASSWORD", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PION_ACCESS_PASSWORD", "");
    const page = await run("/wallet/0xab");
    expect(page.status).toBe(307);
    expect(new URL(page.headers.get("location")!).pathname).toBe("/login");
    expect(new URL(page.headers.get("location")!).searchParams.get("error")).toBe("config");
    const api = await run("/api/score/0xab");
    expect(api.status).toBe(401);
    expect((await api.json()).ok).toBe(false);
    expect(new URL((await run("/login")).headers.get("x-middleware-rewrite")!).pathname).toBe("/en/login");
    const res = await login(PASSWORD, freshIp());
    expect(new URL(res.headers.get("location")!).searchParams.get("error")).toBe("config");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("lets everything through in local development without a password", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PION_ACCESS_PASSWORD", "");
    // Pages are let through as a rewrite to their language copy (/en/...); API routes pass straight on.
    for (const p of ["/", "/wallet/0xab"]) {
      expect(new URL((await run(p)).headers.get("x-middleware-rewrite")!).pathname, p).toBe(p === "/" ? "/en" : `/en${p}`);
    }
    expect((await run("/api/score/0xab")).headers.get("x-middleware-next")).toBe("1");
  });

  it("blocks without a cookie, allows with the cookie the login route sets", async () => {
    gateOn();
    expect((await run("/api/score/0xab")).status).toBe(401);
    const page = await run("/wallet/0xab?x=1");
    expect(page.status).toBe(307);
    expect(new URL(page.headers.get("location")!).searchParams.get("next")).toBe("/wallet/0xab?x=1");

    const res = await login(PASSWORD, freshIp());
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/wallet/0xab");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toMatch(new RegExp(`Max-Age=${SESSION_TTL_SECONDS}`));
    const token = /pion_session=([^;]+)/.exec(setCookie)?.[1];
    expect(token).toBeTruthy();

    const allowed = await run("/api/score/0xab", token);
    expect(allowed.headers.get("x-middleware-next")).toBe("1");
    expect(allowed.headers.get("x-frame-options")).toBe("DENY");
    expect((await run("/api/score/0xab", "v1.1.forged")).status).toBe(401);
  });

  it("a wrong password sets no cookie; the 5th failure blocks the IP", async () => {
    gateOn();
    const ip = freshIp();
    for (let i = 1; i < MAX_FAILURES; i++) {
      const res = await login("wrong", ip);
      expect(new URL(res.headers.get("location")!).searchParams.get("error")).toBe("wrong");
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    const fifth = await login("wrong", ip);
    expect(new URL(fifth.headers.get("location")!).searchParams.get("error")).toBe("blocked");
    const right = await login(PASSWORD, ip);
    expect(new URL(right.headers.get("location")!).searchParams.get("error")).toBe("blocked");
    expect(right.headers.get("set-cookie")).toBeNull();
    // Another IP is not affected.
    expect((await login(PASSWORD, freshIp())).headers.get("set-cookie")).toMatch(/pion_session=/);
    loginThrottle.succeed(ip);
  });

  it("logout clears the cookie", async () => {
    const { POST } = await import("@/app/api/logout/route");
    const res = await POST(new NextRequest(`${ORIGIN}/api/logout`, { method: "POST" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toMatch(/pion_session=;.*Max-Age=0/i);
  });
});

describe("wording of the new pages and routes", () => {
  it("uses no forbidden word", () => {
    const FORBIDDEN = /scam|rug|fraud|risky/i;
    const files = [
      "proxy.ts",
      "lib/auth/gate.ts",
      "lib/auth/session.ts",
      "lib/auth/throttle.ts",
      "lib/api/deadline.ts",
      "lib/security-headers.ts",
      "app/[lang]/login/page.tsx",
      "app/api/login/route.ts",
      "app/api/logout/route.ts",
      "app/robots.ts",
    ];
    for (const f of files) {
      expect(readFileSync(path.join(process.cwd(), f), "utf8").match(FORBIDDEN)?.[0], f).toBeUndefined();
    }
  });
});

// The Telegram webhook is the only gate exception besides the login page: one exact path, POST only.
describe("Telegram webhook and the gate", () => {
  const MODES: [string, GateMode][] = [
    ["on", { kind: "on", password: PASSWORD, secret: SECRET }],
    ["closed", { kind: "closed" }],
  ];
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

  /** Every API route in the app, with [params] filled in. */
  function apiPaths(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name === "route.ts") {
          const rel = path.relative(path.join(process.cwd(), "app"), dir).split(path.sep).join("/");
          out.push("/" + rel.replace(/\[[^\]]+\]/g, "0xab2f7579a94275e6d6904c6db83aecc1fa4e4557"));
        }
      }
    };
    walk(path.join(process.cwd(), "app", "api"));
    return out;
  }

  it("lets only POST to the exact webhook path through without a session", () => {
    for (const [, mode] of MODES) {
      expect(decideAccess(WEBHOOK_PATH, mode, false, "POST")).toEqual({ action: "allow" });
      for (const m of METHODS.filter((x) => x !== "POST")) expect(decideAccess(WEBHOOK_PATH, mode, false, m), m).toEqual({ action: "unauthorized" });
    }
    expect(isWebhookRequest("/api/telegram/webhook", "POST")).toBe(true);
    for (const near of ["/api/telegram", "/api/telegram/", "/api/telegram/webhook/", "/api/telegram/webhookx", "/api/telegram/webhook/x", "/API/telegram/webhook", "/api/Telegram/webhook", "/api/telegram//webhook", "/api/telegram/webhook%2F", "/x/api/telegram/webhook"]) {
      expect(isWebhookRequest(near, "POST"), near).toBe(false);
      for (const [, mode] of MODES) expect(decideAccess(near, mode, false, "POST"), near).not.toEqual({ action: "allow" });
    }
    expect(isWebhookRequest(WEBHOOK_PATH, "post")).toBe(false);
  });

  it("lets only POST to the exact alert-run path through without a session", () => {
    expect(ALERTS_PATH).toBe(ALERTS_RUN_PATH);
    for (const [, mode] of MODES) {
      expect(decideAccess(ALERTS_PATH, mode, false, "POST")).toEqual({ action: "allow" });
      for (const m of METHODS.filter((x) => x !== "POST")) expect(decideAccess(ALERTS_PATH, mode, false, m), m).toEqual({ action: "unauthorized" });
    }
    for (const near of ["/api/alerts", "/api/alerts/", "/api/alerts/run/", "/api/alerts/runx", "/api/alerts/run/x", "/API/alerts/run", "/api/alerts//run", "/x/api/alerts/run"]) {
      expect(isAlertsRunRequest(near, "POST"), near).toBe(false);
      for (const [, mode] of MODES) expect(decideAccess(near, mode, false, "POST"), near).not.toEqual({ action: "allow" });
    }
    expect(isAlertsRunRequest(ALERTS_PATH, "post")).toBe(false);
  });

  it("every other API route still needs a session, for every method", () => {
    const paths = apiPaths();
    expect(paths).toContain(WEBHOOK_PATH);
    expect(paths.length).toBeGreaterThan(10);
    for (const p of paths) {
      if (p === "/api/login" || p === "/api/logout") continue; // the sign-in routes, public by design
      for (const [name, mode] of MODES) {
        for (const m of METHODS) {
          if ((p === WEBHOOK_PATH || p === ALERTS_PATH) && m === "POST") continue;
          expect(decideAccess(p, mode, false, m), `${name} ${m} ${p}`).toEqual({ action: "unauthorized" });
        }
      }
    }
  });

  it("the real proxy: webhook POST passes, GET and any other path answer 401", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PION_ACCESS_PASSWORD", PASSWORD);
    vi.stubEnv("PION_SESSION_SECRET", SECRET);
    try {
      const { proxy } = await import("@/proxy");
      const call = (pathname: string, method: string) => proxy(new NextRequest(`https://pion.test${pathname}`, { method }));
      const pass = await call(WEBHOOK_PATH, "POST");
      expect(pass.status).toBe(200);
      expect(pass.headers.get("x-middleware-next")).toBe("1");
      expect((await call(WEBHOOK_PATH, "GET")).status).toBe(401);
      expect((await call("/api/telegram/webhook/", "POST")).status).toBe(401);
      expect((await call("/api/wallet/0xab2f7579a94275e6d6904c6db83aecc1fa4e4557", "POST")).status).toBe(401);
      expect((await call("/api/token/0xab2f7579a94275e6d6904c6db83aecc1fa4e4557", "GET")).status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the webhook is not linked anywhere and not indexed", async () => {
    // Only the route itself, the gate and the bot's own files name the path: no page, link or other route.
    const allowed = new Set(["app/api/telegram/webhook/route.ts", "lib/auth/gate.ts"]);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|css|md|txt)$/.test(name)) {
          const rel = path.relative(process.cwd(), p).split(path.sep).join("/");
          // Tests are not served; the bot's own files may name it.
          if (rel.startsWith("lib/bot/") || rel.endsWith(".test.ts") || allowed.has(rel)) continue;
          if (readFileSync(p, "utf8").includes("/api/telegram")) hits.push(rel);
        }
      }
    };
    for (const d of ["app", "lib", "public"]) walk(path.join(process.cwd(), d));
    expect(hits).toEqual([]);
    const robots = (await import("@/app/robots")).default();
    expect(robots.rules).toEqual({ userAgent: "*", disallow: "/" });
  });
});

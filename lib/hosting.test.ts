import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routeDeadlineMs, timeLimitMessage, timeLimitResponse, withDeadline } from "@/lib/api/deadline";
import { JsonChainStore, resolveCacheDir } from "@/lib/tools/json-store";
import * as STRINGS from "@/lib/ui/strings";

const root = process.cwd();
const FORBIDDEN = /scam|rug|fraud|risky/i;

describe("cache folder", () => {
  const cwd = path.join(path.sep, "project");
  const tmp = path.join(path.sep, "tmp");

  it("uses PION_CACHE_DIR first, then the temp folder on Vercel, then <project>/.cache", () => {
    expect(resolveCacheDir({ PION_CACHE_DIR: "/data/pion", VERCEL: "1" }, cwd, tmp)).toBe("/data/pion");
    expect(resolveCacheDir({ PION_CACHE_DIR: "  ", VERCEL: "1" }, cwd, tmp)).toBe(path.join(tmp, "pion-cache"));
    expect(resolveCacheDir({ VERCEL: "1" }, cwd, tmp)).toBe(path.join(tmp, "pion-cache"));
    expect(resolveCacheDir({}, cwd, tmp)).toBe(path.join(cwd, ".cache"));
    expect(resolveCacheDir({ VERCEL: "" }, cwd, tmp)).toBe(path.join(cwd, ".cache"));
  });

  it("never points inside the project folder on Vercel", () => {
    const dir = resolveCacheDir({ VERCEL: "1" }, cwd, tmp);
    expect(path.relative(cwd, dir).startsWith("..")).toBe(true);
  });

  describe("missing or empty cache", () => {
    let dir = "";
    afterEach(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
      dir = "";
    });

    const store = (filePath: string, warn: (m: string) => void) =>
      new JsonChainStore<number>({
        filePath,
        chainId: 1,
        label: "test cache",
        isKey: () => true,
        isValue: (v): v is number => typeof v === "number",
        warn,
      });

    it("a missing folder and file mean an empty store; the first write creates them", async () => {
      dir = mkdtempSync(path.join(tmpdir(), "pion-hosting-"));
      const file = path.join(dir, "not", "there", "cache.json");
      const warn = vi.fn();
      const s = store(file, warn);
      expect(s.size).toBe(0);
      s.set("a", 1);
      await s.flush();
      expect(existsSync(file)).toBe(true);
      expect(warn).not.toHaveBeenCalled();
    });

    it("an empty file means an empty store, without a warning", async () => {
      dir = mkdtempSync(path.join(tmpdir(), "pion-hosting-"));
      const file = path.join(dir, "cache.json");
      writeFileSync(file, "");
      const warn = vi.fn();
      const s = store(file, warn);
      expect(s.size).toBe(0);
      s.set("a", 1);
      await s.flush();
      expect(JSON.parse(readFileSync(file, "utf8")).chains["1"]).toEqual({ a: 1 });
      expect(warn).not.toHaveBeenCalled();
    });
  });
});

describe("hosted time limit", () => {
  it("applies only on Vercel (55 s, before the 60 s stop) or when set explicitly", () => {
    expect(routeDeadlineMs({})).toBeNull();
    expect(routeDeadlineMs({ VERCEL: "1" })).toBe(55_000);
    expect(routeDeadlineMs({ PION_ROUTE_DEADLINE_MS: "1500" })).toBe(1500);
    expect(routeDeadlineMs({ VERCEL: "1", PION_ROUTE_DEADLINE_MS: "abc" })).toBe(55_000);
  });

  it("answers with a clear 504 message when the work runs too long", async () => {
    const res = await withDeadline("wallet score", () => new Promise<Response>((r) => setTimeout(() => r(Response.json({ ok: true })), 500)), 20);
    expect(res.status).toBe(504);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, kind: "time_limit" });
    expect(body.error).toContain("wallet score");
    expect(body.error).toContain("60 seconds");
  });

  it("passes the work's own answer through when it finishes in time, or when there is no limit", async () => {
    expect((await withDeadline("x", async () => Response.json({ ok: true }), 1000)).status).toBe(200);
    expect((await withDeadline("x", async () => Response.json({ ok: true }), null)).status).toBe(200);
  });

  it("every long route sets maxDuration = 60 and uses the deadline", () => {
    const routes = ["wallet", "score", "launches", "funding", "creator-behavior"].map((r) => `app/api/${r}/[address]/route.ts`);
    routes.push("app/api/early-buyers/[token]/route.ts", "app/api/outcome/[token]/route.ts");
    for (const r of routes) {
      const text = readFileSync(path.join(root, r), "utf8");
      expect(text, r).toMatch(/^export const maxDuration = 60;$/m);
      expect(text, r).toContain("withDeadline(");
    }
    expect(readFileSync(path.join(root, "app/[lang]/wallet/[address]/page.tsx"), "utf8")).toMatch(/^export const maxDuration = 60;$/m);
  });

  it("the time-limit and sign-in messages use no forbidden word", async () => {
    expect(timeLimitMessage("wallet score")).not.toMatch(FORBIDDEN);
    expect(JSON.stringify(await timeLimitResponse("x").json())).not.toMatch(FORBIDDEN);
    expect(JSON.stringify([STRINGS.LOGIN, STRINGS.STATE.timeLimit, STRINGS.STATE.signedOut])).not.toMatch(FORBIDDEN);
  });
});

describe("hosting boundary", () => {
  // Follows every import from the files Next.js builds (app/, proxy.ts, next.config.ts) and checks that the
  // forward test and the scripts are never reached, so `next build` never bundles them. The Telegram bot is
  // reached only through its webhook route (app/api/telegram/webhook/route.ts), never from a page or another route.
  function resolveImport(from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(root, spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
    else return null;
    for (const ext of ["", ".ts", ".tsx", ".mts", "/index.ts", "/index.tsx"]) {
      const p = base + ext;
      if (existsSync(p) && statSync(p).isFile()) return p;
    }
    return null;
  }

  function entryFiles(): string[] {
    const out = [path.join(root, "proxy.ts"), path.join(root, "next.config.ts")];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = path.join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts")) out.push(p);
      }
    };
    walk(path.join(root, "app"));
    return out;
  }

  it("the build never copies local cache, env files, scripts or docs into route bundles", () => {
    const config = readFileSync(path.join(root, "next.config.ts"), "utf8");
    for (const glob of ["./.cache/**/*", "./.env*", "./scripts/**/*", "./docs/**/*"]) expect(config).toContain(`"${glob}"`);
    expect(config).toContain('"/*":');
    expect(config).toContain('"next-server":');
  });

  function reachedFrom(entries: string[]): string[] {
    const seen = new Set<string>();
    const queue = [...entries];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
        const target = resolveImport(file, m[1]);
        if (target) queue.push(target);
      }
    }
    return [...seen].map((f) => path.relative(root, f).split(path.sep).join("/"));
  }

  it("only the webhook route reaches lib/bot; nothing reaches lib/forward or scripts/", () => {
    const webhook = path.join(root, "app/api/telegram/webhook/route.ts");
    const others = entryFiles().filter((f) => f !== webhook);
    const fromOthers = reachedFrom(others);
    expect(fromOthers.filter((f) => f.startsWith("lib/bot/"))).toEqual([]);
    const fromAll = reachedFrom(entryFiles());
    expect(fromAll.filter((f) => f.startsWith("lib/forward/") || f.startsWith("scripts/"))).toEqual([]);
    expect(fromAll).toContain("lib/bot/webhook.ts");
    expect(fromAll.filter((f) => f.endsWith(".test.ts"))).toEqual([]);
  });

  it("app code never imports lib/forward or scripts/ (full import graph)", () => {
    const seen = new Set<string>();
    const queue = entryFiles();
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
        const target = resolveImport(file, m[1]);
        if (target) queue.push(target);
      }
    }
    const rel = [...seen].map((f) => path.relative(root, f).split(path.sep).join("/"));
    expect(rel.length).toBeGreaterThan(30);
    expect(rel).toContain("lib/tools/json-store.ts");
    const reached = rel.filter((f) => f.startsWith("lib/forward/") || f.startsWith("scripts/"));
    expect(reached).toEqual([]);
  });
});

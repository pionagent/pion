import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Stage 19: the shared caches, the unavailable states, and source checks for the explorer layout.

// Every chain read fails: the RPC is unreachable.
const failing = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/chain", () => ({
  CHAIN_ID: 4663,
  isRpcConfigured: true,
  getPublicClient: () => {
    failing.calls++;
    const fail = () => Promise.reject(new Error("connect ECONNREFUSED"));
    return { getBlock: fail, getGasPrice: fail, getBlockNumber: fail, request: fail, getTransactionReceipt: fail };
  },
}));

const { sharedCache, withTimeout } = await import("@/lib/tools/shared-cache");
const { getNetworkStats } = await import("@/lib/tools/network-stats");
const { getRecentLaunches, launchTxsInWindow } = await import("@/lib/tools/recent-launches");
const { StatusBarView } = await import("@/app/explorer/status-bar");
const { LatestLaunchesView, StatCardsView } = await import("@/app/explorer/home-explorer");

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

afterEach(() => vi.useRealTimers());

describe("shared cache", () => {
  it("loads once per TTL, shares one load between concurrent readers, and serves stale values without waiting", async () => {
    let t = 0;
    let loads = 0;
    let release: (v: number) => void = () => {};
    const cache = sharedCache({
      ttlMs: 1000,
      now: () => t,
      load: () => {
        loads++;
        return new Promise<number>((r) => (release = r));
      },
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const a = cache.read();
    const b = cache.read();
    await tick();
    release(1);
    expect((await a).value).toBe(1);
    expect((await b).value).toBe(1);
    expect(loads).toBe(1);

    t = 500;
    expect((await cache.read()).value).toBe(1);
    expect(loads).toBe(1);

    // Stale: a refresh starts, but the old value is returned at once.
    t = 1500;
    const stale = await cache.read();
    expect(stale.value).toBe(1);
    await tick();
    expect(loads).toBe(2);
    release(2);
    await tick();
    expect((await cache.read()).value).toBe(2);
    expect(loads).toBe(2);
  });

  it("keeps the last good value when a refresh fails, and does not retry before the TTL", async () => {
    let t = 0;
    let loads = 0;
    let fail = false;
    const cache = sharedCache({
      ttlMs: 1000,
      now: () => t,
      load: async () => {
        loads++;
        if (fail) throw new Error("down");
        return "good";
      },
    });
    expect((await cache.read()).value).toBe("good");
    fail = true;
    t = 2000;
    await cache.read();
    await new Promise((r) => setTimeout(r, 0));
    const after = await cache.read();
    expect(after).toMatchObject({ value: "good", lastLoadFailed: true });
    t = 2500;
    await cache.read();
    expect(loads).toBe(2);
  });

  it("times out slow reads", async () => {
    vi.useFakeTimers();
    const slow = withTimeout(new Promise(() => {}), 4000);
    const check = expect(slow).rejects.toThrow("Timed out");
    await vi.advanceTimersByTimeAsync(4000);
    await check;
  });
});

describe("unavailable states", () => {
  it("a failing chain gives null values, never a throw", async () => {
    const stats = await getNetworkStats();
    expect(stats).toMatchObject({ value: null, lastLoadFailed: true });
    const launches = await getRecentLaunches();
    expect(launches).toMatchObject({ value: null, lastLoadFailed: true });
    expect(failing.calls).toBeGreaterThan(0);

    // A second visitor right after does not cause another chain read.
    const before = failing.calls;
    await getNetworkStats();
    await getRecentLaunches();
    expect(failing.calls).toBe(before);

    expect(html(createElement(StatusBarView, { state: { kind: "unavailable" } }))).toContain("Network data unavailable");
    const cards = html(createElement(StatCardsView, { stats, launches, nowMs: Date.now() }));
    expect(cards).toContain("—");
    expect(cards).toContain("Launch data unavailable right now.");
    expect(html(createElement(LatestLaunchesView, { launches, nowMs: Date.now() }))).toContain("Launch data unavailable right now.");
  });

  it("an empty window says so", () => {
    const now = Date.now();
    const launches = { value: { timesMs: [], capped: false, launches: [], missingDetails: 0 }, loadedAt: now, lastLoadFailed: false };
    expect(html(createElement(LatestLaunchesView, { launches, nowMs: now }))).toContain("No launches found in the last 24 hours.");
  });

  it("the status bar shows block, average block time and gas", () => {
    const out = html(createElement(StatusBarView, { state: { kind: "ok", stats: { chainId: 4663, latestBlock: 23998199, avgBlockTimeS: 0.24, gasPriceWei: "100000000" } } }));
    expect(out).toContain("Block #23,998,199");
    expect(out).toContain("Avg block time 0.2 s");
    expect(out).toContain("Gas 0.10 gwei");
    expect(out).toContain("chain 4663");
  });
});

describe("latest launches", () => {
  it("keeps unique launch transactions inside the window, newest first", () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    const row = (hash: string, iso: string) => ({ hash, from: "0x0", to: null, blockNum: "0x1", metadata: { blockTimestamp: iso } });
    const out = launchTxsInWindow(
      [
        row("0xAA", "2026-12-14T11:00:00Z"),
        row("0xbb", "2026-12-14T11:30:00Z"),
        row("0xaa", "2026-12-14T11:00:00Z"),
        row("0xcc", "2026-12-13T11:00:00Z"),
        row("0xdd", "not a time"),
      ],
      now,
    );
    expect(out.map((o) => o.txHash)).toEqual(["0xbb", "0xaa"]);
  });

  it("rows show facts only: addresses, time and a link to the creator's report", () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    const token = "0x1234567890abcdef1234567890abcdef1234abcd" as const;
    const creator = "0xab2f7579a94275e6d6904c6db83aecc1fa4e4557" as const;
    const launches = {
      value: { timesMs: [now - 12 * 60_000], capped: false, launches: [{ txHash: "0x1", token, creator, launchedAtMs: now - 12 * 60_000 }], missingDetails: 0 },
      loadedAt: now,
      lastLoadFailed: false,
    };
    const out = html(createElement(LatestLaunchesView, { launches, nowMs: now }));
    expect(out).toContain("0x1234…abcd");
    expect(out).toContain("0xab2f…4557");
    expect(out).toContain("12 min ago");
    expect(out).toContain(`href="/wallet/${creator}"`);
    expect(out).toContain("Listing a launch is not an assessment of it.");
    // No assessment, band, flag, label or price.
    expect(out).not.toMatch(/unusual|caution|established|neutral|weak|insufficient|confidence|score|band|flag|USD|\$|price/i);
  });
});

describe("explorer source checks", () => {
  const explorer = readdirSync(path.join(process.cwd(), "app/explorer")).map((f) => `app/explorer/${f}`);
  const newText = [...explorer, "lib/tools/network-stats.ts", "lib/tools/recent-launches.ts", "lib/tools/shared-cache.ts", "lib/ui/explorer-format.ts", "app/[lang]/page.tsx", "app/page-content/privacy.tsx"];

  it("new text uses neutral wording", () => {
    for (const f of newText) expect(read(f), f).not.toMatch(/\b(scam|rug|fraud|risky)/i);
  });

  it("the launch list and stat cards attach no assessment labels and no price", () => {
    const src = read("app/explorer/home-explorer.tsx");
    expect(src).not.toMatch(/@\/lib\/scoring|behaviorLabel|\bband|\bflag|unusual|usd|tokenPrice/i);
  });

  it("page components only read the chain through the cached functions", () => {
    const pageFiles = [...explorer, "app/[lang]/page.tsx", "app/[lang]/layout.tsx", "app/hero.tsx", "app/address-form.tsx"];
    for (const f of pageFiles) {
      const src = read(f);
      expect(src, f).not.toMatch(/getPublicClient|loadNetworkStats|loadRecentLaunches|launch-discovery|alchemy_|from "viem"/);
    }
    // The home page shows only launch activity; block, block time and gas are in the status bar.
    expect(read("app/explorer/home-explorer.tsx")).not.toMatch(/getNetworkStats\(\)/);
    expect(read("app/explorer/home-explorer.tsx")).toMatch(/getRecentLaunches\(\)/);
    expect(read("app/explorer/status-bar.tsx")).toMatch(/getNetworkStats\(\)/);
    // The loaders run only inside sharedCache.
    expect(read("lib/tools/network-stats.ts")).toContain("sharedCache({ ttlMs: STATS_TTL_MS, load: loadNetworkStats })");
    expect(read("lib/tools/recent-launches.ts")).toContain("sharedCache({ ttlMs: LAUNCHES_TTL_MS, load: () => loadRecentLaunches() })");
  });

  it("refresh intervals match the budget: stats 5 minutes, launches 10 minutes, 4 second reads", async () => {
    const { STATS_TTL_MS } = await import("@/lib/tools/network-stats");
    const { LAUNCHES_TTL_MS, RECEIPT_CANDIDATES } = await import("@/lib/tools/recent-launches");
    expect(STATS_TTL_MS).toBe(5 * 60_000);
    expect(LAUNCHES_TTL_MS).toBe(10 * 60_000);
    // Fallback without the explorer key: one transfer-index call per Pons launcher (2 x 120 CU) plus at most
    // RECEIPT_CANDIDATES receipts (20 CU each) stays under 640 CU per refresh (about 92,000 CU a day).
    expect(2 * 120 + RECEIPT_CANDIDATES * 20).toBeLessThanOrEqual(640);
    expect(read("lib/tools/shared-cache.ts")).toContain("ms = 4_000");
    expect(read("lib/tools/recent-launches.ts")).not.toContain("eth_getLogs\"");
  });

  it("the server-only RPC settings never reach client components", () => {
    for (const f of explorer) {
      const src = read(f);
      if (src.startsWith('"use client"')) expect(src, f).not.toMatch(/@\/lib\/chain|@\/lib\/tools|process\.env/);
    }
  });

  it("the chessboard background is unchanged in the layout", () => {
    expect(read("app/[lang]/layout.tsx")).toContain(`<div className="bg-layer" aria-hidden="true">
          <div className="bg-stage">
            <div className="board" />`);
  });

  it("the rail reuses the Pion logo exactly", () => {
    expect(read("app/explorer/side-rail.tsx")).toContain(`<Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />`);
  });
});

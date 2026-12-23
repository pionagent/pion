import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { clockHourBuckets, HOUR_MS } from "@/lib/ui/explorer-format";
import { graduationsFromLogs, type RecentLaunch } from "@/lib/tools/recent-launches";
import { TOPICS } from "@/lib/tools/launchpads";
import { LaunchesListView, PAGE_SIZE, parseLaunchesQuery } from "@/app/explorer/launches-list";
import { StatCardsView } from "@/app/explorer/home-explorer";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const addr = (i: number) => getAddress(`0x${i.toString(16).padStart(40, "0")}`);

describe("launches per clock hour", () => {
  it("puts each launch in its clock hour, the current hour last", () => {
    const now = Date.UTC(2026, 11, 23, 8, 30);
    const { counts, firstStartMs } = clockHourBuckets([now - 60_000, now - 31 * 60_000, now - 23 * HOUR_MS, now - 30 * HOUR_MS, now + 60_000], now);
    expect(counts).toHaveLength(24);
    expect(firstStartMs).toBe(Date.UTC(2026, 11, 22, 9, 0));
    expect(counts[23]).toBe(1); // 08:29
    expect(counts[22]).toBe(1); // 07:59
    expect(counts[0]).toBe(1); // 09:30 yesterday
    expect(counts.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe("graduations", () => {
  it("reads token and time, one per token, newest first", () => {
    const topic = (a: string) => `0x000000000000000000000000${a.slice(2)}`;
    const body = {
      status: "1",
      result: [
        { topics: [TOPICS.poolGraduated, topic(addr(1))], timeStamp: "0x10" },
        { topics: [TOPICS.poolGraduated, topic(addr(2))], timeStamp: "32" },
        { topics: ["0xother", topic(addr(3))], timeStamp: "40" },
      ],
    };
    expect(graduationsFromLogs(body, TOPICS.poolGraduated)).toEqual([
      { token: addr(2), graduatedAtMs: 32_000 },
      { token: addr(1), graduatedAtMs: 16_000 },
    ]);
    expect(graduationsFromLogs({ status: "0", message: "No logs found" }, TOPICS.poolGraduated)).toEqual([]);
    expect(graduationsFromLogs({ status: "0", message: "rate limit" }, TOPICS.poolGraduated)).toBeNull();
  });
});

describe("/launches page", () => {
  it("parses tab and page safely", () => {
    expect(parseLaunchesQuery({})).toEqual({ tab: "all", page: 1 });
    expect(parseLaunchesQuery({ tab: "graduated", page: "3" })).toEqual({ tab: "graduated", page: 3 });
    expect(parseLaunchesQuery({ tab: "x", page: "-1" })).toEqual({ tab: "all", page: 1 });
    expect(parseLaunchesQuery({ page: ["2", "9"] })).toEqual({ tab: "all", page: 2 });
  });

  const now = Date.UTC(2026, 11, 23, 8, 0);
  const all: RecentLaunch[] = Array.from({ length: 120 }, (_, i) => ({ txHash: `0x${i}`, token: addr(i + 1), creator: addr(1000 + i), launchedAtMs: now - i * 60_000 }));

  it("lists 50 launches per page with Older and Newer links", () => {
    const out = html(createElement(LaunchesListView, { lang: "en", query: { tab: "all", page: 2 }, all, graduations: [{ token: all[0].token, graduatedAtMs: now }], loaded: true, capped: false, names: {}, nowMs: now }));
    expect(out.match(/class="launch-row"/g)).toHaveLength(PAGE_SIZE);
    expect(out).toContain("All launches · 120");
    expect(out).toContain("Graduated · 1");
    expect(out).toContain("Showing 51–100 of 120");
    expect(out).toContain('href="/launches?page=3"');
    expect(out).toContain('href="/launches"');
  });

  it("the graduated tab shows the creator when the launch is known, else a token check", () => {
    const outside = addr(9999);
    const out = html(
      createElement(LaunchesListView, {
        lang: "en",
        query: { tab: "graduated", page: 1 },
        all,
        graduations: [{ token: all[3].token, graduatedAtMs: now - 5 * 60_000 }, { token: outside, graduatedAtMs: now - 2 * HOUR_MS }],
        loaded: true,
        capped: false,
        names: { [all[3].token.toLowerCase()]: { name: "Gold Frog", symbol: "GFROG" } },
        nowMs: now,
      }),
    );
    expect(out).toContain("Gold Frog");
    expect(out).toContain(`/wallet/${all[3].creator}`);
    expect(out).toContain(`/token/${outside}`);
    expect(out).toContain("Check token");
    expect(out).toContain("5 min ago");
  });

  it("says when the data is unavailable", () => {
    const out = html(createElement(LaunchesListView, { lang: "en", query: { tab: "all", page: 1 }, all: [], graduations: [], loaded: false, capped: false, names: {}, nowMs: now }));
    expect(out).toContain("Launch data unavailable right now.");
  });

  it("the home cards link to both lists and the chart bars are buttons", () => {
    const launches = { value: { timesMs: [now - 60_000], capped: false, launches: all.slice(0, 1), missingDetails: 0, graduatedCount: 1 }, loadedAt: now, lastLoadFailed: false };
    const out = html(createElement(StatCardsView, { launches, nowMs: now }));
    expect(out).toContain('href="/launches"');
    expect(out).toContain('href="/launches?tab=graduated"');
    expect(out.match(/class="hbar-btn/g)).toHaveLength(24);
    expect(out).toContain("Tap a bar");
    // The current hour's count is shown before any tap.
    expect(out).toContain('class="hbars-tip"');
    expect(out).toContain('aria-pressed="true"');
  });
});

describe("explorer failures", () => {
  it("keeps the last full 24 hours instead of the thin fallback, and names are read a few at a time", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    process.env.BLOCKSCOUT_API_KEY = "test-key";
    let fail = false;
    let inFlight = 0;
    let maxInFlight = 0;
    const now = Date.now();
    const factory = (await import("@/lib/tools/launchpads")).LAUNCHPADS[0].factory;
    const launchedTopic = (await import("@/lib/tools/launchpads")).TOPICS.tokenLaunched;
    const pad = (a: string) => `0x000000000000000000000000${a.slice(2)}`;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (fail) return new Response("busy", { status: 503 });
      if (url.includes("getblocknobytime")) return Response.json({ status: "1", result: { blockNumber: "100" } });
      if (url.includes("getLogs") && url.includes(launchedTopic))
        return Response.json({
          status: "1",
          result: Array.from({ length: 30 }, (_, i) => ({
            address: factory,
            topics: [launchedTopic, pad(addr(i + 1)), pad(addr(500)), pad(addr(1000 + i))],
            transactionHash: `0x${i.toString(16)}`,
            timeStamp: String(Math.floor((now - i * 60_000) / 1000)),
          })),
        });
      if (url.includes("getLogs")) return Response.json({ status: "0", message: "No logs found" });
      if (url.includes("getToken")) return Response.json({ status: "1", result: { name: "Tok", symbol: "TOK" } });
      return new Response("?", { status: 404 });
    });
    try {
      const mod = await import("@/lib/tools/recent-launches");
      const good = await mod.loadRecentLaunches(now);
      expect(good.all).toHaveLength(30);
      expect(maxInFlight).toBeLessThanOrEqual(2);
      fail = true;
      await expect(mod.loadRecentLaunches(now + 600_000)).rejects.toThrow("keeping the last full result");
      fail = false;
      const names = await mod.namesForTokens(Array.from({ length: 30 }, (_, i) => addr(i + 1)));
      expect(Object.keys(names).length).toBeLessThanOrEqual(8 + mod.NEW_NAMES_PER_VIEW);
    } finally {
      spy.mockRestore();
      delete process.env.BLOCKSCOUT_API_KEY;
    }
  });
});

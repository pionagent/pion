import { describe, expect, it } from "vitest";
import { parseCoinPrice } from "@/lib/tools/network-stats";
import { graduatedFromLogs, tokenNameFromAnswer } from "@/lib/tools/recent-launches";
import { TOPICS } from "@/lib/tools/launchpads";
import { parseRecentChecks, readRecentChecks, recordCheck } from "@/lib/recent-checks";

describe("home page data (solid theme)", () => {
  it("reads the ETH price from the explorer's coinprice or ethprice answer", () => {
    expect(parseCoinPrice({ status: "1", result: { coin_usd: "2285.39" } })).toBe(2285.39);
    expect(parseCoinPrice({ status: "1", result: { ethusd: "1561.2" } })).toBe(1561.2);
    expect(parseCoinPrice({ status: "0", result: "error" })).toBeNull();
    expect(parseCoinPrice(null)).toBeNull();
  });

  it("collects graduated tokens from PoolGraduated logs", () => {
    const token = "0x00000000000000000000000012345678901234567890123456789012345678ab".slice(0, 66);
    const body = { status: "1", result: [{ topics: [TOPICS.poolGraduated, token] }, { topics: ["0xother", token] }] };
    expect(graduatedFromLogs(body, TOPICS.poolGraduated)).toEqual([`0x${token.slice(26)}`.toLowerCase()]);
    expect(graduatedFromLogs({ status: "0", message: "No logs found" }, TOPICS.poolGraduated)).toEqual([]);
    expect(graduatedFromLogs({ status: "0", message: "rate limit" }, TOPICS.poolGraduated)).toBeNull();
  });

  it("reads a token's name and symbol, trimmed and without control characters", () => {
    expect(tokenNameFromAnswer({ result: { name: " Hood\u0007Cat ", symbol: "HCAT" } })).toEqual({ name: "HoodCat", symbol: "HCAT" });
    expect(tokenNameFromAnswer({ result: { name: "", symbol: "" } })).toBeNull();
    expect(tokenNameFromAnswer({ result: null })).toBeNull();
  });

  it("recent checks: newest first, one per address, malformed entries skipped", () => {
    const a = "0x65467c70eb9456bb266b623839d029df89f0e7d7";
    const b = "0xe2b03c5e7fa25927f92e27a9331e7daf5b72c029";
    const raw = [
      JSON.stringify({ address: a, score: 82, band: "established", atMs: 3 }),
      "not json",
      JSON.stringify({ address: a.toUpperCase().replace("0X", "0x"), score: 10, band: "caution", atMs: 2 }),
      JSON.stringify({ address: b, score: null, band: "insufficient history", atMs: 1 }),
      JSON.stringify({ address: "0x1", score: 1, band: "neutral", atMs: 0 }),
    ];
    expect(parseRecentChecks(raw)).toEqual([
      { address: a, score: 82, band: "established", atMs: 3 },
      { address: b, score: null, band: "insufficient history", atMs: 1 },
    ]);
  });

  it("recordCheck and readRecentChecks never throw, and do nothing without a database", async () => {
    const calls: (string | number)[][] = [];
    const ok = { command: async (args: (string | number)[]) => (calls.push(args), args[0] === "LRANGE" ? [] : 1) };
    await recordCheck({ address: "0x65467c70eb9456bb266b623839d029df89f0e7d7", score: 50, band: "neutral", atMs: 1 }, ok);
    expect(calls.map((c) => c[0])).toEqual(["LPUSH", "LTRIM"]);
    const broken = { command: async () => Promise.reject(new Error("down")) };
    await expect(recordCheck({ address: "0x65467c70eb9456bb266b623839d029df89f0e7d7", score: 50, band: "neutral", atMs: 1 }, broken)).resolves.toBeUndefined();
    expect(await readRecentChecks(broken)).toBeNull();
    expect(await readRecentChecks(null)).toBeNull();
    expect(await readRecentChecks(ok)).toEqual([]);
  });
});

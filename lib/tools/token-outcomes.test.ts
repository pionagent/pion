import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTokenRows, type ParsedRow } from "@/lib/tools/early-buyers-parse";
import { curveOf, launchReceipt, MONTRA } from "@/lib/tools/launch-test-helpers";
import { UNISWAP_V4 } from "@/lib/tools/launchpads";
import {
  applyTransfers,
  emptyState,
  isGraduated,
  PONS_GRADUATION_OUT,
  PONS_VIRTUAL_TOKENS,
  priceMultiple,
  sellsOf,
  summarizePrice,
  summarizeSupply,
  type OutcomeState,
} from "@/lib/tools/token-outcomes-parse";

// A fake Robinhood Chain RPC with one Pons launch of TOKEN by CREATOR at block 1000 (one block per second):
//   launch: supply minted to the token's bonding curve, creator's first buy of 10M; B1 buys 100M (block 1001);
//   B2 buys 50M at +10 min (peak: 160M out); B1 sells all 100M back at +11:40;
//   the creator moves 5M to another wallet at +16:40; B2 sells 20M through a router at +2 h.
const ROUTER = UNISWAP_V4.universalRouters[0];
const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const TOKEN = a(0x7171), CREATOR = a(0xc0), B1 = a(0xb1), B2 = a(0xb2), FAR = a(0xfa);
const CURVE = getAddress(curveOf(TOKEN));
const ZERO = "0x0000000000000000000000000000000000000000";
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const SUPPLY = BigInt(10) ** BigInt(27);
const M = BigInt(10) ** BigInt(24); // one million tokens
const V = PONS_VIRTUAL_TOKENS; // the curve's virtual token reserve

let launchTime = "2026-11-01T00:00:00.000Z";
let endless = false; // every page is full and has a next page
let poolOutNow: bigint | null = M * BigInt(40); // tokens out of the curve according to its balance now

const row = (from: string, to: string, amount: bigint, block: number, tx: number, log: number) => ({
  hash: h(tx),
  from: from.toLowerCase(),
  to: to.toLowerCase(),
  blockNum: `0x${block.toString(16)}`,
  uniqueId: `${h(tx)}:log:${log}`,
  category: "erc20",
  rawContract: { value: `0x${amount.toString(16)}`, address: TOKEN.toLowerCase() },
  metadata: { blockTimestamp: new Date(Date.parse(launchTime) + (block - 1000) * 1000).toISOString() },
});

function allRows() {
  const base = [
    row(ZERO, CURVE, SUPPLY, 1000, 1, 1),
    row(CURVE, CREATOR, M * BigInt(10), 1000, 1, 5),
    row(CURVE, B1, M * BigInt(100), 1001, 2, 1),
    row(CURVE, B2, M * BigInt(50), 1600, 3, 1),
    row(B1, CURVE, M * BigInt(100), 1700, 4, 1),
    row(CREATOR, FAR, M * BigInt(5), 2000, 5, 1),
    row(B2, ROUTER, M * BigInt(20), 1000 + 7200, 6, 1),
    row(ROUTER, CURVE, M * BigInt(20), 1000 + 7200, 6, 2),
  ];
  if (!endless) return base;
  return [...base, ...Array.from({ length: 6000 }, (_, i) => row(FAR, a(0x9000 + i), BigInt(1), 9000 + i, 100 + i, 1))];
}

const client = {
  request: vi.fn(async ({ params }: { method: string; params: unknown[] }) => {
    const p = params[0] as { fromBlock: string; pageKey?: string };
    const from = Number(BigInt(p.fromBlock));
    const rows = allRows().filter((r) => Number(BigInt(r.blockNum)) >= from);
    const start = p.pageKey ? Number(p.pageKey) : 0;
    const page = rows.slice(start, start + 1000);
    return start + 1000 < rows.length ? { transfers: page, pageKey: String(start + 1000) } : { transfers: page };
  }),
  multicall: vi.fn(async () =>
    poolOutNow === null ? [{ status: "failure", error: new Error("x") }] : [{ status: "success", result: SUPPLY - poolOutNow }],
  ),
  getTransactionReceipt: vi.fn(async ({ hash }: { hash: string }) => {
    const r = launchReceipt({ txHash: hash, creator: CREATOR, token: TOKEN, blockNumber: 1000, firstBuyTokens: M * BigInt(10) });
    return { ...r, blockNumber: BigInt(r.blockNumber) };
  }),
};

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/chain", () => ({
  CHAIN_ID: 4663,
  NATIVE_SYMBOL: "ETH",
  isRpcConfigured: true,
  getPublicClient: () => client,
}));

let dir: string;
async function startServer() {
  vi.resetModules();
  return import("@/lib/tools/token-outcomes");
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-outcome-"));
  process.env.PION_CACHE_DIR = dir;
  launchTime = "2026-11-01T00:00:00.000Z";
  endless = false;
  poolOutNow = M * BigInt(40);
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.PION_CACHE_DIR;
  rmSync(dir, { recursive: true, force: true });
});

// ---- Pure math -----------------------------------------------------------------------------------------------

const CTX = (complete: boolean, nowIso = "2026-12-12T00:00:00.000Z") => ({
  launchedAt: launchTime,
  poolManager: CURVE,
  tradingContracts: [CURVE, ...UNISWAP_V4.universalRouters, MONTRA.launcher],
  complete,
  nowIso,
});
const parsed = (): ParsedRow[] => parseTokenRows(allRows());

describe("applyTransfers", () => {
  it("rebuilds the pool balance, the true peak, sells and moves", () => {
    const s = applyTransfers(emptyState(1000), parsed(), CTX(true));
    expect(s.depositedRaw).toBe(SUPPLY.toString());
    expect(BigInt(s.peakOutRaw)).toBe(M * BigInt(160));
    expect(s.peakBlock).toBe(1600);
    expect(SUPPLY - BigInt(s.poolBalanceRaw)).toBe(M * BigInt(40));
    expect(s.cursorBlock).toBe(8200);
    expect(s.transfersApplied).toBe(8);
    expect(s.senders[B1.toLowerCase()]).toEqual({ soldRaw: (M * BigInt(100)).toString(), movedRaw: "0", sells: 1 });
    expect(s.senders[CREATOR.toLowerCase()]).toEqual({ soldRaw: "0", movedRaw: (M * BigInt(5)).toString(), sells: 0 });
    // The mint (from the zero address) and the pool's own outflows are not sells.
    expect(s.senders[ZERO]).toBeUndefined();
    expect(s.senders[CURVE.toLowerCase()]).toBeUndefined();
  });

  it("samples each horizon at the last transfer before it, and the rest at 'now' once complete", () => {
    const s = applyTransfers(emptyState(1000), parsed(), CTX(true));
    expect(BigInt(s.horizonsOutRaw["1h"]!)).toBe(M * BigInt(60)); // before B2's sell at +2 h
    for (const id of ["6h", "24h", "7d"] as const) expect(BigInt(s.horizonsOutRaw[id]!)).toBe(M * BigInt(40));
  });

  it("keeps the peak up to each horizon, not a later one", () => {
    // A later, higher peak after day 7 must not change the day-7 peak.
    const late = parseTokenRows([...allRows(), row(CURVE, FAR, M * BigInt(500), 1000 + 8 * 86400, 7, 1)]);
    const s = applyTransfers(emptyState(1000), late, CTX(true));
    expect(BigInt(s.horizonsPeak["7d"]!.outRaw)).toBe(M * BigInt(160));
    expect(BigInt(s.peakOutRaw)).toBe(M * BigInt(540));
    const p = summarizePrice(s, V, launchTime);
    const d7 = p.horizons.find((x) => x.id === "7d")!;
    expect(d7.peakSoFarMultiple).toBeCloseTo(priceMultiple(M * BigInt(160), V)!, 3);
    expect(d7.minutesToPeakSoFar).toBe(10);
    expect(p.peakMultiple!).toBeGreaterThan(d7.peakSoFarMultiple!);
  });

  it("does not set horizons that have not passed yet", () => {
    const now = new Date(Date.parse(launchTime) + 3 * 3600 * 1000).toISOString();
    const s = applyTransfers(emptyState(1000), parsed(), CTX(true, now));
    expect(Object.keys(s.horizonsOutRaw).sort()).toEqual(["1h"]);
    const p = summarizePrice(s, V, launchTime);
    expect(p.horizons.map((x) => x.status)).toEqual(["sampled", "not reached yet", "not reached yet", "not reached yet"]);
    expect(p.horizons[1].multiple).toBeNull();
  });

  it("holds back the last block when the read is not complete, and sets no horizon from 'now'", () => {
    const s = applyTransfers(emptyState(1000), parsed(), CTX(false));
    expect(s.cursorBlock).toBe(2000); // block 8200 (maybe cut off by the page limit) waits for the next call
    expect(s.transfersApplied).toBe(6);
    expect(Object.keys(s.horizonsOutRaw)).toEqual([]);
  });

  it("gives the same state when continued in pieces as in one pass", () => {
    const rows = parsed();
    const one = applyTransfers(emptyState(1000), rows, CTX(true));
    let s: OutcomeState = emptyState(1000);
    for (const cut of [2, 4, 6]) s = applyTransfers(s, rows.slice(0, cut), CTX(false));
    // Overlapping rows (already applied) are ignored by block number.
    s = applyTransfers(s, rows, CTX(true));
    expect(s).toEqual(one);
  });
});

describe("graduation", () => {
  it("treats the curve's sweep into the Uniswap pool as graduation, not as a buy or a sell", () => {
    const PM = UNISWAP_V4.poolManager;
    const rest = SUPPLY - PONS_GRADUATION_OUT;
    const rows = parseTokenRows([
      row(ZERO, CURVE, SUPPLY, 1000, 1, 1),
      row(CURVE, B1, PONS_GRADUATION_OUT, 1001, 2, 1),
      row(CURVE, PM, rest, 1001, 2, 2),
    ]);
    const s = applyTransfers(emptyState(1000), rows, { ...CTX(true), sweepTargets: [PM] });
    expect(isGraduated(s)).toBe(true);
    expect(BigInt(s.sweptRaw ?? "0")).toBe(rest);
    expect(s.senders[CURVE.toLowerCase()]).toBeUndefined();
    const p = summarizePrice(s, V, launchTime);
    expect(p.peakMultiple!).toBeCloseTo(12.25, 2);
    expect(p.nowMultiple!).toBeCloseTo(12.25, 2);
  });
});

describe("price and supply summaries", () => {
  it("turns tokens out of the pool into multiples of the launch price", () => {
    expect(priceMultiple(BigInt(0), V)).toBe(1);
    expect(priceMultiple(M * BigInt(160), V)!).toBeGreaterThan(priceMultiple(M * BigInt(60), V)!);
    expect(priceMultiple(SUPPLY * BigInt(10), V)).toBeNull(); // beyond the curve
    // Graduation at 5/7 of the supply sold: (7/2)^2 = 12.25x the launch price; nothing beyond it.
    expect(priceMultiple(PONS_GRADUATION_OUT, V)!).toBeCloseTo(12.25, 3);
    expect(priceMultiple(PONS_GRADUATION_OUT + BigInt(1), V)).toBeNull();
  });

  it("reports the peak, the fall from it, the floor and supply shares", () => {
    const s = applyTransfers(emptyState(1000), parsed(), CTX(true));
    const p = summarizePrice(s, V, launchTime);
    const peak = priceMultiple(M * BigInt(160), V)!;
    const now = priceMultiple(M * BigInt(40), V)!;
    expect(p.peakMultiple).toBeCloseTo(peak, 3);
    expect(p.nowMultiple).toBeCloseTo(now, 3);
    expect(p.minutesFromLaunchToPeak).toBe(10);
    expect(p.changeFromPeakPct).toBeCloseTo(((now - peak) / peak) * 100, 1);
    expect(p.largestPossibleFallPct).toBeCloseTo((1 / peak - 1) * 100, 1);
    expect(p.horizons[0].vsPeakPct).toBeLessThan(0);
    expect(summarizeSupply(s, SUPPLY)).toEqual({ boughtAtPeakPctOfSupply: 16, boughtNowPctOfSupply: 4, stillHeldPctOfPeak: 25 });
    expect(sellsOf(s, [B1, B2, B1.toLowerCase()], SUPPLY)).toEqual({ soldPctOfSupply: 12, movedPctOfSupply: 0, sells: 2 });
    expect(sellsOf(s, [CREATOR], SUPPLY)).toEqual({ soldPctOfSupply: 0, movedPctOfSupply: 0.5, sells: 0 });
  });

  it("has no peak and no held share before anything was bought", () => {
    const s = emptyState(1000);
    expect(summarizeSupply(s, SUPPLY).stillHeldPctOfPeak).toBeNull();
    expect(summarizePrice(s, V, launchTime).peakAt).toBeNull();
  });
});

// ---- Module: RPC, cache, partial results ---------------------------------------------------------------------

describe("getTokenOutcomeForToken", () => {
  it("computes an outcome in 3 calls and confirms it with the curve's balance", async () => {
    const o = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(o.status).toBe("complete");
    expect(o.rpcCalls).toBe(3); // first transfer page, launch receipt, curve balance
    expect(o.cached).toBe(false);
    expect(o.launch).toMatchObject({ creator: CREATOR, block: 1000, launchedAt: "2026-11-01T00:00:00Z" });
    expect(o.price.check.status).toBe("agrees");
    expect(o.supply.stillHeldPctOfPeak).toBe(25);
    expect(o.creator.movedPctOfSupply).toBe(0.5);
    expect(o.earlyBuyers).toMatchObject({ status: "not-available" });
    expect(o.price.horizons.every((x) => x.status === "sampled")).toBe(true);
    expect(o.limitations.join(" ")).toContain("samples at fixed times, not the peak");
    expect(o.limitations.join(" ")).toContain("1 - 1/peak");
  });

  it("caches the state on disk; a restart reads only new transfers", async () => {
    const first = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(existsSync(path.join(dir, "token-outcomes.json"))).toBe(true);
    client.request.mockClear();
    const again = await (await startServer()).getTokenOutcomeForToken(TOKEN.toLowerCase(), { earlyBuyers: "skip" });
    expect(again.cached).toBe(true);
    expect(again.rpcCalls).toBe(2); // one page from the next block on, and the curve balance (the receipt is cached)
    const p = (client.request.mock.calls[0][0] as { params: { fromBlock: string }[] }).params[0];
    expect(Number(BigInt(p.fromBlock))).toBe(8201);
    expect(again.price).toEqual(first.price);
    expect(again.supply).toEqual(first.supply);

    const { cachedOutcome } = await startServer();
    expect(cachedOutcome(TOKEN)).toMatchObject({ stillHeldPctOfPeak: 25, launchedAt: "2026-11-01T00:00:00Z" });
    expect(cachedOutcome(a(0x1234))).toBeNull();
    expect(cachedOutcome("not an address")).toBeNull();
  });

  it("ignores entries from an older cache schema without reporting the file as damaged, and rebuilds them", async () => {
    await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    const file = path.join(dir, "token-outcomes.json");
    const data = JSON.parse(readFileSync(file, "utf8"));
    const entry = data.chains["4663"][TOKEN];
    entry.schemaVersion = 1;
    delete entry.state.horizonsPeak;
    writeFileSync(file, JSON.stringify(data));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await startServer();
    expect(mod.cachedOutcome(TOKEN)).toBeNull();
    const again = await mod.getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(again.cached).toBe(false);
    expect(again.price.horizons.find((x) => x.id === "7d")?.peakSoFarMultiple).not.toBeNull();
    expect(warn.mock.calls.join(" ")).not.toContain("corrupted");
    warn.mockRestore();
  });

  it("stores only the horizons that have passed for a young launch, and says so", async () => {
    launchTime = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const o = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(o.price.horizons.map((x) => x.status)).toEqual(["sampled", "not reached yet", "not reached yet", "not reached yet"]);
    expect(o.limitations.join(" ")).toContain("younger than 6 hours");
    const file = JSON.parse(readFileSync(path.join(dir, "token-outcomes.json"), "utf8"));
    expect(JSON.stringify(file)).not.toContain('"6h"');
  });

  it("is partial when the transfers do not fit in one request, and continues on the next", async () => {
    endless = true;
    const first = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(first.status).toBe("partial");
    expect(first.coverage.readToChainHead).toBe(false);
    expect(first.price.check.status).toBe("not-checked");
    expect(first.limitations.join(" ")).toContain("Call again to continue");
    const second = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(second.status).toBe("complete");
    expect(second.coverage.transfersApplied).toBe(8 + 6000);
    expect(second.supply.stillHeldPctOfPeak).toBe(25);
  });

  it("is partial when the curve's balance does not match the rebuilt one", async () => {
    poolOutNow = M * BigInt(300);
    const o = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "skip" });
    expect(o.status).toBe("partial");
    expect(o.price.check.status).toBe("differs");
    expect(o.price.check.note).toContain("not confirmed");
  });

  it("does not compute early buyers in cached-only mode and says how to get them", async () => {
    const o = await (await startServer()).getTokenOutcomeForToken(TOKEN, { earlyBuyers: "cached-only" });
    expect(o.earlyBuyers.status).toBe("not-available");
    expect(o.rpcCalls).toBe(3);
  });

  it("rejects an invalid address and a token that is not a launch", async () => {
    const mod = await startServer();
    await expect(mod.getTokenOutcomeForToken("0x123")).rejects.toMatchObject({ name: "InvalidAddressError" }); // 400 in the route
    client.getTransactionReceipt.mockResolvedValueOnce({ transactionHash: h(1), blockNumber: BigInt(1000), from: CREATOR, to: FAR, status: "success", logs: [] } as never);
    await expect(mod.getTokenOutcomeForToken(TOKEN)).rejects.toMatchObject({ status: 404 });
  });
});

describe("GET /api/outcome/[token]", () => {
  const call = async (token: string) => {
    vi.resetModules();
    const { GET } = await import("@/app/api/outcome/[token]/route");
    return GET(new Request(`http://localhost/api/outcome/${token}`), { params: Promise.resolve({ token }) });
  };

  it("returns 200 with the outcome", async () => {
    const res = await call(TOKEN);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, status: "complete", token: TOKEN });
  });

  it("returns 400 for an invalid address and 404 for a token that is not a launch, without secrets", async () => {
    expect((await call("0x123")).status).toBe(400);
    client.getTransactionReceipt.mockResolvedValueOnce({ transactionHash: h(1), blockNumber: BigInt(1000), from: CREATOR, to: FAR, status: "success", logs: [] } as never);
    const res = await call(TOKEN);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ ok: false });
  });

  it("returns a safe 502-style error when the RPC fails", async () => {
    client.request.mockRejectedValueOnce(new Error("HTTP request failed. URL: https://rpc.example/v2/SECRETKEY1234567890123456789"));
    const res = await call(TOKEN);
    expect(res.status).toBeGreaterThanOrEqual(500);
    const text = await res.text();
    expect(text).not.toContain("SECRETKEY");
    expect(text).not.toContain("rpc.example");
  });
});

// ---- Wording -------------------------------------------------------------------------------------------------

describe("outcome wording", () => {
  it("uses neutral words in limitations and notes", async () => {
    poolOutNow = M * BigInt(300);
    launchTime = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    endless = true;
    const mod = await startServer();
    const partial = await mod.getTokenOutcomeForToken(TOKEN, { earlyBuyers: "cached-only" });
    const done = await mod.getTokenOutcomeForToken(TOKEN, { earlyBuyers: "cached-only" });
    const text = JSON.stringify([partial, done]).toLowerCase();
    for (const word of ["scam", "rug", "fraud", "risky"]) expect(text).not.toContain(word);
  });
});

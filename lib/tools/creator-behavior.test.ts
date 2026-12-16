import { beforeEach, describe, expect, it, vi } from "vitest";

// Loader: launch selection, call budget, partial results. Discovery and early buyers are faked.

const NOW = Date.parse("2026-12-11T12:00:00Z");
const CREATOR = "0x0000000000000000000000000000000000000abc";

type Rec = { token: string; txHash: string; blockNumber: number; txFrom: string; mintedSupplyRaw: string; creatorFirstBuyTokensRaw: string; timestamp: string; path: string };
const state: { records: Rec[]; pending: string[]; found: { hash: string; timestamp: string }[]; truncated: boolean; signedComplete: boolean; callsPerLaunch: number; cached: Set<string> } = {
  records: [],
  pending: [],
  found: [],
  truncated: false,
  signedComplete: true,
  callsPerLaunch: 60,
  cached: new Set(),
};

vi.mock("@/lib/chain", () => ({ CHAIN_ID: 4663,
  NATIVE_SYMBOL: "ETH", isRpcConfigured: true, getPublicClient: () => ({}) }));
vi.mock("@/lib/tools/launches", () => ({
  LaunchDataError: class LaunchDataError extends Error {},
  discoverLaunchRecords: vi.fn(async (ctx: { calls: number }) => {
    ctx.calls += 2;
    return {
      found: state.found,
      records: state.records,
      pending: state.pending,
      notLaunches: 0,
      discoveryTruncated: state.truncated,
      signedCoverage: { complete: state.signedComplete, scannedThroughBlock: 1, error: null },
    };
  }),
}));
vi.mock("@/lib/tools/early-buyers", () => ({
  EARLY_WINDOW_SECONDS: 3600,
  EarlyBuyersError: class EarlyBuyersError extends Error {},
  getEarlyBuyers: vi.fn(async (l: { token: string }) => {
    const cached = state.cached.has(l.token);
    state.cached.add(l.token);
    return {
      status: "complete",
      cached,
      rpcCalls: cached ? 0 : state.callsPerLaunch,
      coverage: { selection: "early-window-ended" },
      counts: { earlyBuyers: 1, otherBuyers: 0, linkedToCreator: 0, fundedByCreator: 0, sharingCreatorFunder: 0, boughtInTransactionSignedByCreator: 0 },
      sharesOfSupplyPct: { allEarlyBuyers: 0.0002, linkedToCreator: 0, launchOrNextBlockBuyers: 0, creator: 0.0002 },
    };
  }),
}));

const { getCreatorBehavior } = await import("@/lib/tools/creator-behavior");

function rec(i: number, hoursAgo: number): Rec {
  return {
    token: `0x${(i + 1).toString(16).padStart(40, "0")}`,
    txHash: `0x${(i + 1).toString(16).padStart(64, "0")}`,
    blockNumber: 1000 - i,
    txFrom: CREATOR,
    mintedSupplyRaw: "1000000000000000000000000000",
    creatorFirstBuyTokensRaw: "2000000000000000000000",
    timestamp: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    path: "direct",
  };
}

beforeEach(() => {
  state.records = Array.from({ length: 12 }, (_, i) => rec(i, i + 2));
  state.found = state.records.map((r) => ({ hash: r.txHash, timestamp: r.timestamp }));
  state.pending = [];
  state.truncated = false;
  state.signedComplete = true;
  state.callsPerLaunch = 60;
  state.cached = new Set();
});

describe("getCreatorBehavior", () => {
  it("checks the most recent N launches older than one hour, newest first", async () => {
    state.records.unshift(rec(99, 0.5)); // 30 minutes old: still in the early window
    state.cached = new Set(state.records.map((r) => r.token));
    const r = await getCreatorBehavior(CREATOR, { recent: 5, now: NOW });
    expect(r.launches.map((l) => l.txHash)).toEqual(state.records.slice(1, 6).map((x) => x.txHash));
    expect(r.coverage).toMatchObject({ launchesConfirmed: 13, launchesTooRecent: 1, launchesSelected: 5, launchesMeasured: 5 });
    expect(r.launches[0].creatorFirstBuyPct).toBe(0.0002);
    expect(r.assessment.confidence).toBe("medium");
    expect(r.rpcCalls).toBe(2);
  });

  it("stops computing cold launches when the call budget is spent, then continues from the cache", async () => {
    const first = await getCreatorBehavior(CREATOR, { recent: 10, now: NOW });
    // Budget 150, 60 calls per cold launch: 3 launches computed (60, 120, 180 >= 150), 7 left for later.
    expect(first.coverage).toMatchObject({ launchesMeasured: 3, launchesNotComputedYet: 7 });
    expect(first.status).toBe("partial");
    expect(first.assessment.confidence).toBe("low");
    expect(first.launches[5].note).toContain("call budget");
    expect(first.rpcCalls).toBe(2 + 180);

    const second = await getCreatorBehavior(CREATOR, { recent: 10, now: NOW });
    expect(second.coverage).toMatchObject({ launchesMeasured: 6, launchesNotComputedYet: 4 });
    const fourth = await getCreatorBehavior(CREATOR, { recent: 10, now: NOW });
    void fourth;
    const last = await getCreatorBehavior(CREATOR, { recent: 10, now: NOW });
    expect(last.status).toBe("complete");
    expect(last.coverage.launchesMeasured).toBe(10);
    expect(last.assessment.confidence).toBe("medium");
  });

  it("unread launch transactions newer than the checked ones mean incomplete discovery", async () => {
    state.cached = new Set(state.records.map((r) => r.token));
    const newer = { hash: `0x${"f".repeat(64)}`, timestamp: new Date(NOW - 1.5 * 3_600_000).toISOString() };
    state.found = [newer, ...state.found];
    state.pending = [newer.hash];
    const r = await getCreatorBehavior(CREATOR, { recent: 5, now: NOW });
    expect(r.coverage.discoveryComplete).toBe(false);
    expect(r.assessment.confidence).toBe("low");
  });

  it("unread older launch transactions only make the count approximate", async () => {
    state.cached = new Set(state.records.map((r) => r.token));
    const older = { hash: `0x${"e".repeat(64)}`, timestamp: new Date(NOW - 500 * 3_600_000).toISOString() };
    state.found = [...state.found, older];
    state.pending = [older.hash];
    const r = await getCreatorBehavior(CREATOR, { recent: 5, now: NOW });
    expect(r.coverage).toMatchObject({ discoveryComplete: true, launchTransactionsNotRead: 1 });
    expect(r.limitations.join(" ")).toContain("approximate");
    expect(r.assessment.confidence).toBe("medium");
  });

  it("validates n and the address", async () => {
    await expect(getCreatorBehavior(CREATOR, { recent: 0 })).rejects.toThrow("n must be a whole number from 1 to 25.");
    await expect(getCreatorBehavior(CREATOR, { recent: 26 })).rejects.toThrow("n must be");
    await expect(getCreatorBehavior("0x123")).rejects.toThrow();
  });
});

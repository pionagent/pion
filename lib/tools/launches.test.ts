import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAddress, pad, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchReceipt, MONTRA } from "@/lib/tools/launch-test-helpers";

// A fake Elysium RPC with LAUNCH_COUNT Montra launches by CREATOR.
const CREATOR = getAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
let launchCount = 3;
const hashOf = (i: number) => pad(`0x${(i + 1).toString(16)}`, { size: 32 });
const tokenOf = (i: number) => getAddress(pad(`0x${(i + 0x1000).toString(16)}`, { size: 20 }));

const client = {
  request: vi.fn(async ({ params }: { method: string; params: [Record<string, unknown>] }) => {
    const p = params[0];
    if (p.toAddress === MONTRA.launcher && p.fromAddress === CREATOR) {
      return {
        transfers: Array.from({ length: launchCount }, (_, i) => ({
          hash: hashOf(i),
          from: CREATOR.toLowerCase(),
          to: MONTRA.launcher.toLowerCase(),
          blockNum: `0x${(1000 + i).toString(16)}`,
          metadata: { blockTimestamp: "2026-12-01T00:00:00.000Z" },
        })),
      };
    }
    return { transfers: [] }; // creator outflow and holder scans: nothing
  }),
  getTransactionReceipt: vi.fn(async ({ hash }: { hash: string }) => {
    const i = Number(BigInt(hash)) - 1;
    const r = launchReceipt({ txHash: hash, creator: CREATOR, token: tokenOf(i), blockNumber: 1000 + i, firstBuyTokens: BigInt(10) ** BigInt(22) });
    return { ...r, blockNumber: BigInt(r.blockNumber) };
  }),
  multicall: vi.fn(async ({ contracts }: { contracts: { functionName: string }[] }) =>
    contracts.map((c) => ({
      status: "success",
      result:
        c.functionName === "name" ? "Test" :
        c.functionName === "symbol" ? "TST" :
        c.functionName === "decimals" ? 18 :
        c.functionName === "getSlot0" ? [BigInt("385347186040862417447779051563590"), 169800, 0, 0] :
        BigInt(0),
    })),
  ),
};

vi.mock("@/lib/chain", () => ({
  ELYSIUM_CHAIN_ID: 99901,
  isRpcConfigured: true,
  getPublicClient: () => client,
}));

let dir: string;
async function startServer() {
  vi.resetModules();
  return import("@/lib/tools/launches");
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-launches-"));
  process.env.PION_CACHE_DIR = dir;
  launchCount = 3;
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.PION_CACHE_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("findLaunchesByCreator coverage", () => {
  it("is never presented as complete: other launchpads are always listed as not checked", async () => {
    const r = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(r.launchCount).toBe(3);
    expect(r.coverage.completeForCheckedLaunchpads).toBe(true);
    expect(r.coverage.allLaunchpadsChecked).toBe(false);
    expect(r.launchpadsNotChecked.length).toBeGreaterThan(0);
    expect(r.limitations[0]).toMatch(/not the wallet's complete launch history/);
    expect(r.launches.every((l) => l.source === "rpc-full-history")).toBe(true);
  });

  it("marks the list partial when there are more launches than one request reads, then completes it", async () => {
    launchCount = 151; // one more than the per-request receipt budget
    const launches = await startServer();

    const first = await launches.findLaunchesByCreator(CREATOR);
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(150);
    expect(first.launchCount).toBe(150);
    expect(first.coverage).toMatchObject({ completeForCheckedLaunchpads: false, launchTransactionsFound: 151, launchesPending: 1 });
    expect(first.pendingTxHashes).toHaveLength(1);
    expect(first.limitations.join(" ")).toMatch(/1 launch transaction\(s\) were found but not read.*partial/);

    vi.clearAllMocks();
    const second = await launches.findLaunchesByCreator(CREATOR);
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(1); // only the missing one
    expect(second.launchCount).toBe(151);
    expect(second.coverage.completeForCheckedLaunchpads).toBe(true);
    expect(second.limitations.join(" ")).not.toMatch(/were found but not read/);
  });
});

describe("launch cache", () => {
  it("stores launch receipts and token metadata on disk and reuses them after a restart", async () => {
    const cold = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(3);
    expect(cold.launches[0]).toMatchObject({ symbol: "TST", name: "Test" });

    const saved = JSON.parse(readFileSync(path.join(dir, "launch-receipts.json"), "utf8"));
    expect(Object.keys(saved.chains["99901"])).toHaveLength(3);
    expect(existsSync(path.join(dir, "token-metadata.json"))).toBe(true);

    vi.clearAllMocks();
    const warm = await (await startServer()).findLaunchesByCreator(CREATOR.toLowerCase());
    expect(client.getTransactionReceipt).not.toHaveBeenCalled();
    expect(warm.launchCount).toBe(3);
    expect(warm.launches[0]).toMatchObject({ symbol: "TST", creatorFirstBuy: { shareOfSupplyPct: 0.001 } });
    // Discovery always runs (new launches can appear); everything else that never changes is cached.
    const multicallContracts = client.multicall.mock.calls.flatMap((c) => c[0].contracts as { functionName: string }[]);
    expect(multicallContracts.some((c) => c.functionName === "name")).toBe(false);
    expect(warm.rpcCalls).toBeLessThan(cold.rpcCalls);
  });

  it("returns no launches for a wallet that never called the launchpad", async () => {
    const other = getAddress("0x00000000000000000000000000000000000000cc") as Address;
    const r = await (await startServer()).findLaunchesByCreator(other);
    expect(r.launchCount).toBe(0);
    expect(r.coverage.launchTransactionsFound).toBe(0);
  });
});

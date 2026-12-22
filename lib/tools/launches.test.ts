import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAddress, pad, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchReceipt, PONS } from "@/lib/tools/launch-test-helpers";

// A fake Robinhood Chain RPC and explorer with LAUNCH_COUNT direct Pons launches by CREATOR, plus launches made
// through another address (contractLaunches): the signer's transaction reaches Pons through `caller`, which is
// named as the deployer in TokenLaunched.
const CREATOR = getAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
let launchCount = 3;
const hashOf = (i: number) => pad(`0x${(i + 1).toString(16)}`, { size: 32 });
const tokenOf = (i: number) => getAddress(pad(`0x${(i + 0x1000).toString(16)}`, { size: 20 }));
const HEAD = 100_000;

type ContractLaunch = { hash: string; signer: Address; caller: Address; callerCodeSize: number; token: Address; block: number; callerTokens: bigint };
let contractLaunches: ContractLaunch[] = [];
let explorerFails = false;
const explorerUrls: string[] = [];

const row = (hash: string, from: string, to: string, block: number, category: string) => ({
  hash,
  from: from.toLowerCase(),
  to: to.toLowerCase(),
  blockNum: `0x${block.toString(16)}`,
  category,
  // One second per block, so newer blocks have later timestamps.
  metadata: { blockTimestamp: new Date(Date.UTC(2026, 11, 1) + block * 1000).toISOString() },
});
const inRange = (p: Record<string, unknown>, block: number) =>
  block >= Number(p.fromBlock ?? "0x0") && (p.toBlock === undefined || p.toBlock === "latest" || block <= Number(p.toBlock));

const client = {
  request: vi.fn(async ({ method, params }: { method: string; params: unknown[] }) => {
    if (method === "eth_call") {
      const words = ((params[0] as { data: string }).data.slice(2 + 78).match(/.{64}/g) ?? []).map((w) => getAddress(`0x${w.slice(24)}`));
      return `0x${words.map((a) => (contractLaunches.find((c) => c.caller === a)?.callerCodeSize ?? 0).toString(16).padStart(64, "0")).join("")}`;
    }
    const p = params[0] as Record<string, unknown>;
    const from = p.fromAddress ? getAddress(p.fromAddress as string) : null;
    if (p.toAddress === PONS.launcher && from) {
      // Path 1: ETH sent into the launcher by this address (direct, or internal when it is a contract/7702 wallet).
      const direct = from === CREATOR ? Array.from({ length: launchCount }, (_, i) => row(hashOf(i), CREATOR, PONS.launcher, 1000 + i, "external")) : [];
      const internal = contractLaunches.filter((c) => c.caller === from).map((c) => row(c.hash, c.caller, PONS.launcher, c.block, "internal"));
      return { transfers: [...direct, ...internal] };
    }
    if (p.toAddress === PONS.launcher) {
      // Chain-wide index of internal transfers into the launcher.
      return { transfers: contractLaunches.filter((c) => inRange(p, c.block)).map((c) => row(c.hash, c.caller, PONS.launcher, c.block, "internal")) };
    }
    return { transfers: [] }; // creator outflow and holder scans: nothing
  }),
  getBlockNumber: vi.fn(async () => BigInt(HEAD)),
  getTransactionReceipt: vi.fn(async ({ hash }: { hash: string }) => {
    const c = contractLaunches.find((x) => x.hash === hash);
    if (c) {
      const r = launchReceipt({
        txHash: hash,
        creator: c.signer,
        deployer: c.caller,
        firstBuyRecipient: c.caller,
        token: c.token,
        blockNumber: c.block,
        firstBuyTokens: c.callerTokens,
        firstBuyNative: BigInt(10) ** BigInt(18),
      });
      return { ...r, from: c.signer, to: c.caller, blockNumber: BigInt(r.blockNumber) };
    }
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
  CHAIN_ID: 4663,
  NATIVE_SYMBOL: "ETH",
  isRpcConfigured: true,
  getPublicClient: () => client,
}));

let dir: string;
async function startServer() {
  vi.resetModules();
  return import("@/lib/tools/launches");
}

// The explorer's txlist: the asked wallet's own transactions (launch calls to the Pons router).
const explorerTx = (hash: string, from: string, block: number) => ({
  hash,
  from: from.toLowerCase(),
  to: PONS.launcher.toLowerCase(),
  input: "0xf85f8e41",
  isError: "0",
  txreceipt_status: "1",
  blockNumber: String(block),
  timeStamp: String(Math.floor((Date.UTC(2026, 11, 1) + block * 1000) / 1000)),
});
const fetchMock = vi.fn(async (url: string) => {
  explorerUrls.push(url);
  if (explorerFails) return { ok: false, status: 500, json: async () => ({ message: "upstream https://example.invalid/SECRETKEY1234567890" }) };
  const who = (new URL(url).searchParams.get("address") ?? "").toLowerCase();
  const txs = [
    ...Array.from({ length: launchCount }, (_, i) => explorerTx(hashOf(i), CREATOR, 1000 + i)),
    ...contractLaunches.map((c) => explorerTx(c.hash, c.signer, c.block)),
  ].filter((t) => t.from === who);
  return { ok: true, status: 200, json: async () => (txs.length ? { status: "1", message: "OK", result: txs } : { status: "0", message: "No transactions found", result: [] }) };
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-launches-"));
  process.env.PION_CACHE_DIR = dir;
  process.env.BLOCKSCOUT_API_KEY = "test-key";
  launchCount = 3;
  contractLaunches = [];
  explorerFails = false;
  explorerUrls.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  delete process.env.PION_CACHE_DIR;
  delete process.env.BLOCKSCOUT_API_KEY;
  vi.unstubAllGlobals();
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
    expect(first.limitations.join(" ")).toMatch(/1 launch transaction was found but not read.*partial/);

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
    expect(Object.keys(saved.chains["4663"])).toHaveLength(3);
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

// Launches made through another address.
const SIGNER = getAddress("0x9b237131572f8da2e89980199a22203ec7a4b119");
const VIA = getAddress("0x5b766499569cb19a22cbfff0035f4f5f856dfeeb");
const E18 = BigInt(10) ** BigInt(18);
const viaContract: ContractLaunch = {
  hash: pad("0x4f52", { size: 32 }),
  signer: SIGNER,
  caller: VIA,
  callerCodeSize: 23,
  token: getAddress("0x710634fe1c98a6b0d86a51c32c19705c853fe0d1"),
  block: 6000,
  callerTokens: BigInt(10_000_000) * E18,
};

describe("discovery paths", () => {
  it("finds launches from the explorer's transaction index and calls the list complete", async () => {
    const r = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(r.launchCount).toBe(3);
    expect(r.coverage.completeForCheckedLaunchpads).toBe(true);
    expect(r.coverage.launchesByPath).toEqual({ direct: 3 });
    expect(explorerUrls[0]).toMatch(/^https:\/\/api\.blockscout\.com\/4663\/api\?module=account&action=txlist&address=0xab2f7579/i);
    expect(r.limitations.join(" ")).toMatch(/explorer's transaction index/);
    // No transfer-index call was needed to find them.
    const calls = client.request.mock.calls.map((c) => c[0] as { params: Record<string, unknown>[] });
    expect(calls.some((c) => c.params[0]?.toAddress === PONS.launcher)).toBe(false);
  });

  it("does not find a launch another wallet signed through this contract, and says so", async () => {
    contractLaunches = [viaContract];
    const r = await (await startServer()).findLaunchesByCreator(VIA);
    expect(r.launchCount).toBe(0);
    expect(r.limitations.join(" ")).toMatch(/Still not found: launches this address made through another contract/);
  });

  it("falls back to ETH sent into Pons without the explorer key, and never calls that list complete", async () => {
    delete process.env.BLOCKSCOUT_API_KEY;
    const r = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(r.launchCount).toBe(3);
    expect(explorerUrls).toHaveLength(0);
    expect(r.coverage.completeForCheckedLaunchpads).toBe(false);
    const text = r.limitations.join(" ");
    expect(text).toMatch(/slower fallback was used/);
    expect(text).toMatch(/Launches signed through another contract are not checked/);
  });

  it("falls back when the explorer fails, and leaks no secret", async () => {
    explorerFails = true;
    const r = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(r.launchCount).toBe(3);
    const text = JSON.stringify(r);
    expect(text).toMatch(/slower fallback was used/);
    expect(text).not.toContain("SECRETKEY");
    expect(text).not.toContain("test-key");
    expect(text).not.toContain("example.invalid");
  });
});

describe("discoverLaunchRecords", () => {
  it("with readNewest, reads receipts only for the newest launch transactions and leaves older ones pending", async () => {
    launchCount = 12;
    const { discoverLaunchRecords } = await startServer();
    const ctx = { calls: 0 };
    const r = await discoverLaunchRecords(ctx, CREATOR, { maxNewReceipts: 30, newestFirst: true, readNewest: 4 });
    expect(r.found).toHaveLength(12);
    expect(r.records.map((x) => x.blockNumber)).toEqual([1011, 1010, 1009, 1008]);
    expect(r.pending).toHaveLength(8);
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(4);
  });

  it("with newestFirst and a small budget, the newest receipts are read first", async () => {
    launchCount = 6;
    const { discoverLaunchRecords } = await startServer();
    const r = await discoverLaunchRecords({ calls: 0 }, CREATOR, { maxNewReceipts: 2, newestFirst: true });
    expect(r.records.map((x) => x.blockNumber)).toEqual([1005, 1004]);
    expect(r.pending).toHaveLength(4);
  });

  it("keeps the receipts it could read when the RPC refuses some, and leaves the rest for the next request", async () => {
    launchCount = 6;
    const { discoverLaunchRecords } = await startServer();
    const real = client.getTransactionReceipt.getMockImplementation()!;
    let n = 0;
    client.getTransactionReceipt.mockImplementation(async (a: { hash: string }) => {
      if (++n === 3) throw new Error("HTTP request failed. Status: 429");
      return real(a);
    });
    const r = await discoverLaunchRecords({ calls: 0 }, CREATOR, { maxNewReceipts: 30, newestFirst: true });
    expect(r.rpcBusy).toBe(true);
    expect(r.records.length).toBeGreaterThan(0);
    expect(r.records.length + r.pending.length).toBe(6);

    client.getTransactionReceipt.mockImplementation(real);
    const again = await discoverLaunchRecords({ calls: 0 }, CREATOR, { maxNewReceipts: 30, newestFirst: true });
    expect(again.rpcBusy).toBe(false);
    expect(again.records).toHaveLength(6);
  });

  it("still fails when no receipt can be read and nothing is cached", async () => {
    const { discoverLaunchRecords, LaunchDataError } = await startServer();
    const real = client.getTransactionReceipt.getMockImplementation()!;
    client.getTransactionReceipt.mockImplementation(async () => {
      throw new Error("HTTP request failed.");
    });
    try {
      await expect(discoverLaunchRecords({ calls: 0 }, CREATOR, { maxNewReceipts: 30 })).rejects.toBeInstanceOf(LaunchDataError);
    } finally {
      client.getTransactionReceipt.mockImplementation(real);
    }
  });
});

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAddress, pad, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchReceipt, MONTRA } from "@/lib/tools/launch-test-helpers";

// A fake Elysium RPC with LAUNCH_COUNT direct Montra launches by CREATOR, plus launches made through another
// address (contractLaunches): the signer's transaction reaches the launcher through `caller`.
const CREATOR = getAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
let launchCount = 3;
const hashOf = (i: number) => pad(`0x${(i + 1).toString(16)}`, { size: 32 });
const tokenOf = (i: number) => getAddress(pad(`0x${(i + 0x1000).toString(16)}`, { size: 20 }));
const HEAD = 100_000;

type ContractLaunch = { hash: string; signer: Address; caller: Address; callerCodeSize: number; token: Address; block: number; callerTokens: bigint };
let contractLaunches: ContractLaunch[] = [];
let signedScanTruncated = false;
let signedScanFails = false;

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
    if (p.toAddress === MONTRA.launcher && from) {
      // Path 1: HYPE sent into the launcher by this address (direct, or internal when it is a contract/7702 wallet).
      const direct = from === CREATOR ? Array.from({ length: launchCount }, (_, i) => row(hashOf(i), CREATOR, MONTRA.launcher, 1000 + i, "external")) : [];
      const internal = contractLaunches.filter((c) => c.caller === from).map((c) => row(c.hash, c.caller, MONTRA.launcher, c.block, "internal"));
      return { transfers: [...direct, ...internal] };
    }
    if (p.toAddress === MONTRA.launcher) {
      // Chain-wide index of internal transfers into the launcher.
      return { transfers: contractLaunches.filter((c) => inRange(p, c.block)).map((c) => row(c.hash, c.caller, MONTRA.launcher, c.block, "internal")) };
    }
    if (from && p.excludeZeroValue === false) {
      // Every transaction the wallet signed.
      if (signedScanFails) throw new Error("upstream https://example.invalid/v2/SECRETKEY1234567890123456789");
      const rows = contractLaunches.filter((c) => c.signer === from && inRange(p, c.block)).map((c) => row(c.hash, from, c.caller, c.block, "external"));
      if (signedScanTruncated) return { transfers: [...rows, row(pad("0xdead", { size: 32 }), from, from, 5000, "external")], pageKey: "more" };
      return { transfers: rows };
    }
    return { transfers: [] }; // creator outflow and holder scans: nothing
  }),
  getBlockNumber: vi.fn(async () => BigInt(HEAD)),
  getTransactionReceipt: vi.fn(async ({ hash }: { hash: string }) => {
    const c = contractLaunches.find((x) => x.hash === hash);
    if (c) {
      const r = launchReceipt({ txHash: hash, creator: c.caller, token: c.token, blockNumber: c.block, firstBuyTokens: c.callerTokens, firstBuyHype: BigInt(10) ** BigInt(18) });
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
  contractLaunches = [];
  signedScanTruncated = false;
  signedScanFails = false;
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

// Stage 8: launches made through another address.
const SIGNER = getAddress("0x63abdbeaa0601300d04879f9df3c741f587d72ae");
const WALLET_7702 = getAddress("0x34a876700d971ec0ecf64fe07c04ef12ea792754");
const ROUTER = getAddress("0x00000000000000000000000000000000000000c7");
const OWN_7702 = getAddress("0x00000000000000000000000000000000000000d7");
const E18 = BigInt(10) ** BigInt(18);
const viaWallet: ContractLaunch = {
  hash: pad("0x4f52", { size: 32 }),
  signer: SIGNER,
  caller: WALLET_7702,
  callerCodeSize: 23,
  token: getAddress("0x74f811f35134d73221e5491135e4c8f963316953"),
  block: 6062131 % HEAD,
  callerTokens: BigInt(10_000_000) * E18,
};

describe("discovery paths", () => {
  it("regression 0x63ab: finds a launch signed by the wallet and sent through its EIP-7702 wallet", async () => {
    contractLaunches = [viaWallet];
    const r = await (await startServer()).findLaunchesByCreator(SIGNER);
    expect(r.launchCount).toBe(1);
    expect(r.launches[0].token).toBe(viaWallet.token);
    expect(r.launches[0].discovery).toMatchObject({
      path: "signed-via-7702-wallet",
      creatorDefinition: "signer",
      signer: SIGNER,
      launcherCaller: WALLET_7702,
      otherAddressFirstBuy: { address: WALLET_7702, tokens: "10000000", shareOfSupplyPct: 1 },
    });
    expect(r.launches[0].creatorFirstBuy).toBeNull(); // the signer itself received no tokens
    expect(r.coverage.launchesByPath).toEqual({ "signed-via-7702-wallet": 1 });
    expect(r.coverage.completeForCheckedLaunchpads).toBe(true);
  });

  it("finds the same launch from the 7702 wallet's side, with the caller as creator", async () => {
    contractLaunches = [viaWallet];
    const r = await (await startServer()).findLaunchesByCreator(WALLET_7702);
    expect(r.launches[0].discovery).toMatchObject({ path: "called-by-this-address", creatorDefinition: "caller", signer: SIGNER, launcherCaller: WALLET_7702 });
    expect(r.launches[0].creatorFirstBuy).toMatchObject({ tokens: "10000000", shareOfSupplyPct: 1, quoteSpent: "1" });
  });

  it("labels a launch through a contract, and merges the two paths for the wallet's own 7702 code", async () => {
    contractLaunches = [
      { ...viaWallet, hash: pad("0xc1", { size: 32 }), caller: ROUTER, callerCodeSize: 9000, token: tokenOf(0x500), block: 2000 },
      { ...viaWallet, hash: pad("0xd1", { size: 32 }), signer: OWN_7702, caller: OWN_7702, token: tokenOf(0x501), block: 2001 },
    ];
    const viaRouter = await (await startServer()).findLaunchesByCreator(SIGNER);
    expect(viaRouter.launches.map((l) => l.discovery.path)).toEqual(["signed-via-contract"]);

    // OWN_7702 both signed the transaction and called the launcher: found by both paths, listed once.
    const own = await (await startServer()).findLaunchesByCreator(OWN_7702);
    expect(own.launchCount).toBe(1);
    expect(own.coverage.launchTransactionsFound).toBe(1);
    expect(own.launches[0].discovery).toMatchObject({ path: "own-7702-code", creatorDefinition: "signer and caller", otherAddressFirstBuy: null });
  });

  it("lists direct and signed-through-contract launches together, without duplicates", async () => {
    contractLaunches = [{ ...viaWallet, signer: CREATOR, hash: pad("0xe1", { size: 32 }), block: 3000 }];
    const r = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(r.launchCount).toBe(4);
    expect(r.coverage.launchesByPath).toEqual({ direct: 3, "signed-via-7702-wallet": 1 });
    expect(new Set(r.launches.map((l) => l.txHash)).size).toBe(4);
  });

  it("caches the chain-wide index and the wallet's scan; later requests read only new blocks", async () => {
    contractLaunches = [viaWallet];
    await (await startServer()).findLaunchesByCreator(SIGNER);
    expect(existsSync(path.join(dir, "launcher-internal-calls.json"))).toBe(true);
    expect(existsSync(path.join(dir, "wallet-signed-launches.json"))).toBe(true);

    vi.clearAllMocks();
    const warm = await (await startServer()).findLaunchesByCreator(SIGNER);
    expect(warm.launchCount).toBe(1);
    expect(client.getTransactionReceipt).not.toHaveBeenCalled();
    const calls = client.request.mock.calls.map((c) => c[0] as { params: Record<string, unknown>[] });
    const indexCall = calls.find((c) => c.params[0]?.toAddress === MONTRA.launcher && !c.params[0]?.fromAddress);
    expect(Number(indexCall?.params[0].fromBlock)).toBe(HEAD - 100 + 1); // only blocks after the cached ones
    // No launch through a contract happened in the new blocks, so the wallet's own list is not read again.
    expect(calls.some((c) => c.params[0]?.excludeZeroValue === false)).toBe(false);
  });

  it("never presents a partial signed-transaction scan as complete, and says what is still missed", async () => {
    contractLaunches = [viaWallet];
    signedScanTruncated = true;
    const r = await (await startServer()).findLaunchesByCreator(SIGNER);
    expect(r.coverage.completeForCheckedLaunchpads).toBe(false);
    expect(r.coverage.discoveryPaths.signedByThisAddress.complete).toBe(false);
    const text = r.limitations.join(" ");
    expect(text).toMatch(/Two discovery paths are checked/);
    expect(text).toMatch(/Still not found: launches where this address neither signed the transaction nor called the launcher/);
    expect(text).toMatch(/checked through block \d+ only .*partial/);
  });

  it("keeps direct launches when the signed path fails, marks the list partial, and leaks no secret", async () => {
    signedScanFails = true;
    contractLaunches = [{ ...viaWallet, signer: CREATOR, hash: pad("0xe2", { size: 32 }), block: 3000 }];
    const r = await (await startServer()).findLaunchesByCreator(CREATOR);
    expect(r.launchCount).toBe(3);
    expect(r.coverage.completeForCheckedLaunchpads).toBe(false);
    const text = JSON.stringify(r);
    expect(text).toMatch(/Launches signed through a contract could not be checked/);
    expect(text).not.toContain("SECRETKEY");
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
});

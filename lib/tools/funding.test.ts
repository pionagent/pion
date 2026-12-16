import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A fake Robinhood Chain RPC: WALLET was first funded by FUNDER (an EOA that funded many wallets);
// SELF_DEPOSIT was funded from the parent chain by its own address; EMPTY never received ETH.
const WALLET = getAddress("0xfd51023d2c9d2e97f783ffa81d4993a2eb6227b7");
const WALLET2 = getAddress("0x00000000000000000000000000000000000000c2");
const FUNDER = getAddress("0x0729e2a4716d9f7dd17858d5d504426d228697f7");
const SIGNER = getAddress("0xabb2acd3be814a80e502575d6c1dc5f789e9cd10");
const SELF_DEPOSIT = getAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
const SELF_ALIAS = "0xbc407579a94275e6d6904c6db83aecc1fa4e5668";
const EMPTY = getAddress("0xbc6c8367edec58c56577ff3f2909c927081f844a");
const GRANDFUNDER = "0x8f10b468b06c6fd214b65f87778827f7d113f996";
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const transfer = (from: string, to: string, wei: bigint, block: number, category = "external") => ({
  hash: hash(block),
  from: from.toLowerCase(),
  to: to.toLowerCase(),
  blockNum: `0x${block.toString(16)}`,
  category,
  rawContract: { value: `0x${wei.toString(16)}`, address: null },
  metadata: { blockTimestamp: "2026-12-10T15:20:59.000Z" },
});
const ETH = BigInt(10) ** BigInt(18);

const client = {
  request: vi.fn(async ({ method, params }: { method: string; params: [Record<string, unknown>] }) => {
    if (method === "eth_getTransactionByHash") {
      const h = params[0] as unknown as string;
      if (h === hash(3894642)) return { type: "0x64", from: SELF_ALIAS }; // parent-chain deposit (type 100)
      return { type: "0x2", from: SIGNER };
    }
    const p = params[0];
    const to = String(p.toAddress ?? "").toLowerCase();
    const from = String(p.fromAddress ?? "").toLowerCase();
    if (to === WALLET.toLowerCase() || to === WALLET2.toLowerCase()) {
      return { transfers: [transfer(FUNDER, to, (ETH * BigInt(23)) / BigInt(10), 21734518, "internal")] };
    }
    if (to === SELF_DEPOSIT.toLowerCase()) return { transfers: [transfer(SELF_ALIAS, to, ETH / BigInt(50), 3894642, "internal")] };
    if (to === FUNDER.toLowerCase()) return { transfers: [transfer(GRANDFUNDER, FUNDER, ETH / BigInt(5), 54989, "internal")] };
    if (from === FUNDER.toLowerCase()) {
      return {
        transfers: Array.from({ length: 1000 }, (_, i) => transfer(FUNDER, `0x${(i % 523 + 1).toString(16).padStart(40, "0")}`, ETH, 100 + i)),
        pageKey: "next",
      };
    }
    return { transfers: [] };
  }),
  getCode: vi.fn(async ({ address }: { address: string }) => (address === FUNDER ? "0x6080604052" : "0x")),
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
  return import("@/lib/tools/funding");
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-funding-"));
  process.env.PION_CACHE_DIR = dir;
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.PION_CACHE_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("findFundingSource", () => {
  it("reports the first funder, the transaction signer, funder type, fan-out and one hop back", async () => {
    const r = await (await startServer()).findFundingSource(WALLET);
    expect(r.status).toBe("found");
    expect(r.funding).toMatchObject({
      funder: FUNDER,
      amountNative: "2.3",
      block: 21734518,
      transferKind: "internal",
      txType: 2,
      txFrom: SIGNER,
      parentChain: null,
      funderType: "contract",
      funderFanOut: { distinctRecipients: 523, transfersScanned: 1000, isLowerBound: true, high: true },
    });
    expect(r.funderFirstFunding).toMatchObject({ from: getAddress(GRANDFUNDER), amountNative: "0.2", block: 54989 });
    expect(r.firstLargerFunding).toBeNull();
    expect(r.cached).toBe(false);
    expect(r.rpcCalls).toBe(5);
  });

  it("bounds the funder hop at the funding block so the cached answer cannot change", async () => {
    await (await startServer()).findFundingSource(WALLET);
    const hopCall = client.request.mock.calls.find(([a]) => String(a.params[0].toAddress).toLowerCase() === FUNDER.toLowerCase());
    expect(hopCall?.[0].params[0].toBlock).toBe(`0x${(21734518).toString(16)}`);
  });

  it("caches history on disk and re-reads only code and fan-out after a restart", async () => {
    const first = await (await startServer()).findFundingSource(WALLET);
    const file = path.join(dir, "wallet-funding.json");
    expect(existsSync(file)).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8")).chains["4663"])).toEqual([WALLET]);

    vi.clearAllMocks();
    const again = await (await startServer()).findFundingSource(WALLET); // fresh module = restart
    expect(again.cached).toBe(true);
    expect(again.rpcCalls).toBe(2);
    expect(client.getCode).toHaveBeenCalledTimes(1);
    expect(client.request.mock.calls.some(([a]) => a.method === "eth_getTransactionByHash")).toBe(false);
    expect({ ...again, cached: false, rpcCalls: 0, fetchedAt: "" }).toEqual({ ...first, rpcCalls: 0, fetchedAt: "" });
  });

  it("treats a corrupted cache file as empty and reads from the RPC", async () => {
    writeFileSync(path.join(dir, "wallet-funding.json"), "{not json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await (await startServer()).findFundingSource(WALLET);
    expect(r.cached).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("handles a wallet with no incoming transfer: one call, not cached, neutral wording", async () => {
    const r = await (await startServer()).findFundingSource(EMPTY);
    expect(r.status).toBe("no-incoming-transfer");
    expect(r.funding).toBeNull();
    expect(r.funderFirstFunding).toBeNull();
    expect(r.rpcCalls).toBe(1);
    expect(existsSync(path.join(dir, "wallet-funding.json"))).toBe(false);
    expect(r.limitations.join(" ")).toMatch(/No incoming ETH transfer was found/);
    expect(r.limitations.join(" ")).toMatch(/not a risk by itself/);
  });

  it("explains a parent-chain deposit from the wallet's own address", async () => {
    const r = await (await startServer()).findFundingSource(SELF_DEPOSIT);
    expect(r.funding?.parentChain).toEqual({ txType: 100, description: "parent-chain deposit", parentChainSender: SELF_DEPOSIT, sameAddressAsRecipient: true });
    expect(r.funding?.funderType).toBe("eoa");
    expect(r.limitations.join(" ")).toMatch(/this wallet's own address/);
  });

  it("does not name a separate signer when the funder signed the transaction itself", async () => {
    const r = await (await startServer()).findFundingSource(SELF_DEPOSIT);
    expect(r.limitations.join(" ")).not.toMatch(/signed by/);
  });

  it("limitations state facts without labels or accusations", async () => {
    const r = await (await startServer()).findFundingSource(WALLET);
    const text = r.limitations.join(" ");
    expect(text).toMatch(/Only native ETH/);
    expect(text).toMatch(/signed by 0x/); // contract-sent funds: signer named separately
    expect(text).toMatch(/at least 523 different addresses/);
    expect(text).toMatch(/says little about common ownership/);
    expect(text).not.toMatch(/\b(scam|sybil|suspicious|malicious|fraud|exchange hot wallet)\b/i);
  });

  it("rejects an invalid address before any RPC call", async () => {
    const m = await startServer();
    await expect(m.findFundingSource("0x123")).rejects.toThrow();
    expect(client.request).not.toHaveBeenCalled();
  });
});

describe("findSharedFunders", () => {
  it("groups wallets by shared funder and reads funder facts once per shared funder", async () => {
    const r = await (await startServer()).findSharedFunders([WALLET, WALLET2, SELF_DEPOSIT, EMPTY]);
    expect(r.sharedFunders).toHaveLength(1);
    expect(r.sharedFunders[0]).toMatchObject({
      funder: FUNDER,
      funderType: "contract",
      parentChainSender: null,
      wallets: [{ wallet: WALLET, via: "first funding" }, { wallet: WALLET2, via: "first funding" }],
    });
    expect(r.walletsWithoutFunding).toEqual([EMPTY]);
    expect(client.getCode).toHaveBeenCalledTimes(1);
    expect(r.limitations[0]).toMatch(/not proof that the wallets have the same owner/);
  });

  it("uses the cache for wallets already looked up", async () => {
    const m = await startServer();
    await m.findSharedFunders([WALLET, WALLET2]);
    vi.clearAllMocks();
    const r = await m.findSharedFunders([WALLET, WALLET2]);
    expect(r.rpcCalls).toBe(2); // code + fan-out of the one shared funder
  });

  it("refuses more than the maximum number of wallets", async () => {
    const m = await startServer();
    const many = Array.from({ length: m.MAX_COMPARE_WALLETS + 1 }, (_, i) => getAddress(`0x${(i + 1).toString(16).padStart(40, "0")}`));
    await expect(m.findSharedFunders(many)).rejects.toMatchObject({ status: 400 });
  });
});

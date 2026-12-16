import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAddress, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { curveOf, launchReceipt, PONS } from "@/lib/tools/launch-test-helpers";

// A fake Robinhood Chain RPC with one Pons launch of TOKEN by CREATOR (block 1000) and four early buyers:
//  B1 (launch block) and B2 (next block) first funded by BUSY, which sent ETH to 500 addresses;
//  a buy through contract AGG signed by S3, first funded by SMALL, which also funded the creator;
//  B4, first funded by early buyer B1. The creator sent ETH to B2 before B2 bought.
const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const TOKEN = a(0x7070), CREATOR = a(0xc0), B1 = a(0xb1), B2 = a(0xb2), S3 = a(0x53), B4 = a(0xb4), AGG = a(0xa9);
const BUSY = a(0xbb), SMALL = a(0x5a), FAR = a(0xfa);
// The token's bonding curve: it holds the supply and sells to buyers.
const CURVE = getAddress(curveOf(TOKEN));
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const SUPPLY = BigInt(10) ** BigInt(27);
const M = BigInt(10) ** BigInt(24); // one million tokens

let launchTime = "2026-12-01T00:00:00.000Z";
let endlessNonBuys = false; // every page is full of non-buy transfers and has a next page
let fundingFails = false;

const tokenRow = (from: string, to: string, amount: bigint, block: number, tx: number, log: number) => ({
  hash: h(tx),
  from: from.toLowerCase(),
  to: to.toLowerCase(),
  blockNum: `0x${block.toString(16)}`,
  uniqueId: `${h(tx)}:log:${log}`,
  category: "erc20",
  rawContract: { value: `0x${amount.toString(16)}`, address: TOKEN.toLowerCase() },
  metadata: { blockTimestamp: new Date(Date.parse(launchTime) + (block - 1000) * 1000).toISOString() },
});
const native = (from: string, to: string, block: number) => ({
  hash: h(5000 + block),
  from: from.toLowerCase(),
  to: to.toLowerCase(),
  blockNum: `0x${block.toString(16)}`,
  category: "external",
  rawContract: { value: "0xde0b6b3a7640000", address: null },
  metadata: { blockTimestamp: "2026-11-30T00:00:00.000Z" },
});

function tokenRows() {
  if (endlessNonBuys) {
    return Array.from({ length: 1000 }, (_, i) => tokenRow(FAR, a(0x9000 + i), BigInt(1), 1000 + i, 100 + i, 1));
  }
  return [
    tokenRow("0x0000000000000000000000000000000000000000", CURVE, SUPPLY, 1000, 1, 1),
    tokenRow(CURVE, CREATOR, M * BigInt(10), 1000, 1, 5),
    tokenRow(CURVE, B1, M * BigInt(100), 1000, 2, 9),
    tokenRow(CURVE, B2, M * BigInt(50), 1001, 3, 1),
    tokenRow(CURVE, AGG, M * BigInt(40), 1500, 4, 1),
    tokenRow(AGG, S3, M * BigInt(40), 1500, 4, 2),
    tokenRow(CURVE, B4, M * BigInt(30), 1600, 5, 1),
    tokenRow(CURVE, B1, M * BigInt(7), 1700, 6, 1), // B1 again: no new lookup
    tokenRow(CURVE, a(0xee), M, 1000 + 7200, 7, 1), // two hours later: not early
  ];
}

const signers: Record<string, Address> = { [h(1)]: CREATOR, [h(2)]: B1, [h(3)]: B2, [h(4)]: S3, [h(5)]: B4 };
const firstFunder: Record<string, Address> = { [CREATOR]: SMALL, [B1]: BUSY, [B2]: BUSY, [S3]: SMALL, [B4]: B1 };

const client = {
  request: vi.fn(async ({ method, params }: { method: string; params: unknown[] }) => {
    if (method === "eth_getTransactionByHash") {
      const hash = params[0] as string;
      return { from: signers[hash] ?? FAR, to: hash === h(4) ? AGG : PONS.launcher, type: "0x2" };
    }
    if (method === "eth_call") {
      const data = (params[0] as { data: string }).data.slice(2 + 78);
      const words = data.match(/.{64}/g) ?? [];
      const sizes = words.map((w) => (BigInt(`0x${w}`) === BigInt(AGG) ? (9000).toString(16) : "0").padStart(64, "0"));
      return `0x${sizes.join("")}`;
    }
    const p = params[0] as Record<string, unknown>;
    if (p.contractAddresses) {
      const rows = tokenRows();
      return endlessNonBuys ? { transfers: rows, pageKey: "next" } : { transfers: rows };
    }
    const to = p.toAddress ? getAddress(p.toAddress as string) : null;
    const from = p.fromAddress ? getAddress(p.fromAddress as string) : null;
    if (to) {
      if (fundingFails) throw new Error("upstream failure https://example.invalid/v2/SECRETKEY1234567890123456789");
      return { transfers: firstFunder[to] ? [native(firstFunder[to], to, 10)] : [] };
    }
    if (from === BUSY) return { transfers: Array.from({ length: 1000 }, (_, i) => native(BUSY, a(0x10000 + (i % 500)), 20 + i)), pageKey: "next" };
    if (from === SMALL) return { transfers: [native(SMALL, CREATOR, 10), native(SMALL, S3, 10)] };
    if (from === CREATOR) return { transfers: [native(CREATOR, B2, 999)] };
    return { transfers: [] };
  }),
  getTransactionReceipt: vi.fn(async ({ hash }: { hash: string }) => {
    const r = launchReceipt({ txHash: hash, creator: CREATOR, token: TOKEN, blockNumber: 1000, firstBuyTokens: M * BigInt(10) });
    return { ...r, blockNumber: BigInt(r.blockNumber) };
  }),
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
  return import("@/lib/tools/early-buyers");
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-early-"));
  process.env.PION_CACHE_DIR = dir;
  launchTime = "2026-12-01T00:00:00.000Z";
  endlessNonBuys = false;
  fundingFails = false;
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.PION_CACHE_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("getEarlyBuyersForToken", () => {
  it("lists early buyers with signer, contract, timing and link facts", async () => {
    const r = await (await startServer()).getEarlyBuyersForToken(TOKEN);
    expect(r.status).toBe("complete");
    expect(r.launch).toMatchObject({ creator: CREATOR, block: 1000, supply: "1000000000" });
    expect(r.buyers.map((b) => b.wallet)).toEqual([CREATOR, B1, B2, S3, B4]);
    expect(r.coverage.selection).toBe("early-window-ended");
    const viaContract = r.buyers[3];
    expect(viaContract).toMatchObject({ wallet: S3, recipient: AGG, recipientType: "contract", signer: S3, deliveredTo: S3 });
    expect(r.buyers[1].firstBuy).toMatchObject({ blocksAfterLaunch: 0, tokens: "100000000", shareOfSupplyPct: 10 });
    expect(r.counts).toMatchObject({ earlyBuyers: 5, creatorIsEarlyBuyer: true, fundedByCreator: 1, sharingCreatorFunder: 1, fundedByOtherEarlyBuyer: 1, sharedHighVolumeFunders: 1, boughtInLaunchBlock: 1, boughtInNextBlock: 1 });
    expect(r.sharedFunders.find((s) => s.funder === BUSY)?.classification).toBe("shared high-volume funder (not a link)");
    expect(r.limitations.join(" ")).toContain("do not show that wallets have the same owner");
  });

  it("caches a complete result of an old launch on disk; a restart serves it with 0 calls", async () => {
    const first = await (await startServer()).getEarlyBuyersForToken(TOKEN);
    expect(first.cached).toBe(false);
    expect(first.rpcCalls).toBeGreaterThan(5);
    expect(existsSync(path.join(dir, "early-buyers.json"))).toBe(true);

    client.request.mockClear();
    const again = await (await startServer()).getEarlyBuyersForToken(TOKEN.toLowerCase());
    expect(again.cached).toBe(true);
    expect(again.rpcCalls).toBe(0);
    expect(client.request).not.toHaveBeenCalled();
    expect(again.buyers).toEqual(first.buyers);
  });

  it("does not cache a launch that is still in its first hour, and says so", async () => {
    launchTime = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const r = await (await startServer()).getEarlyBuyersForToken(TOKEN);
    expect(r.status).toBe("partial");
    expect(r.coverage.launchStillInEarlyWindow).toBe(true);
    expect(r.limitations.join(" ")).toContain("less than one hour old");
    const file = path.join(dir, "early-buyers.json");
    expect(existsSync(file) ? readFileSync(file, "utf8") : "").not.toContain(TOKEN);
  });

  it("marks a result partial, and does not cache it, when the funding checks fail; no secret leaks", async () => {
    fundingFails = true;
    const r = await (await startServer()).getEarlyBuyersForToken(TOKEN);
    expect(r.status).toBe("partial");
    expect(r.coverage.fundingNotChecked).toBe(5);
    expect(r.counts.fundingNotChecked).toBe(5);
    const text = JSON.stringify(r);
    expect(text).toContain("Link counts are lower bounds");
    expect(text).not.toContain("SECRETKEY");
    expect(text).not.toContain("example.invalid");
    expect(existsSync(path.join(dir, "early-buyers.json"))).toBe(false);
  });
});

describe("getEarlyBuyers", () => {
  it("stops at the scan budget and reports a partial list instead of a complete one", async () => {
    endlessNonBuys = true;
    const { getEarlyBuyers } = await startServer();
    const r = await getEarlyBuyers({ token: TOKEN, txHash: h(1), blockNumber: 1000, txFrom: CREATOR, mintedSupplyRaw: SUPPLY.toString(), curve: CURVE });
    expect(r.status).toBe("partial");
    expect(r.coverage.selection).toBe("scan-budget-reached");
    expect(r.coverage.transfersScanned).toBe(3000);
    expect(r.limitations.join(" ")).toContain("The buyer list is partial");
  });

  it("stops at N buyers", async () => {
    const { getEarlyBuyers } = await startServer();
    const r = await getEarlyBuyers({ token: TOKEN, txHash: h(1), blockNumber: 1000, txFrom: CREATOR, mintedSupplyRaw: SUPPLY.toString(), curve: CURVE }, { maxBuyers: 2 });
    expect(r.buyers.map((b) => b.wallet)).toEqual([CREATOR, B1]);
    expect(r.coverage.selection).toBe("first-n-buyers-found");
    expect(r.coverage.signerLookups).toBe(2);
  });
});

describe("cachedEarlyBuyerSummary", () => {
  it("costs no calls: a summary when cached, a link otherwise", async () => {
    const mod = await startServer();
    expect(mod.cachedEarlyBuyerSummary(TOKEN).status).toBe("not-loaded");
    await mod.getEarlyBuyersForToken(TOKEN);
    client.request.mockClear();
    const s = mod.cachedEarlyBuyerSummary(TOKEN);
    expect(s).toMatchObject({ status: "cached", earlyBuyers: 5, linkedToCreator: 2, details: `/api/early-buyers/${TOKEN}` });
    expect(client.request).not.toHaveBeenCalled();
  });
});

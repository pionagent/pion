import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A fake Elysium RPC: the test wallet sends its first transaction in block FIRST_BLOCK.
const WALLET = "0xBc6C8367Edec58C56577fF3f2909C927081F844a";
const FIRST_BLOCK = 400;
const LATEST = 1000;
const TX_HASH = `0x${"ab".repeat(32)}`;

let chainId = 99901;
let walletNonceAt: (block: number) => number = () => 0;

const client = {
  getBlockNumber: vi.fn(async () => BigInt(LATEST)),
  getTransactionCount: vi.fn(async ({ blockNumber }: { blockNumber: bigint }) => walletNonceAt(Number(blockNumber))),
  getBlock: vi.fn(async ({ blockNumber }: { blockNumber: bigint }) => ({
    timestamp: BigInt(Date.parse("2026-10-23T08:45:52Z") / 1000),
    transactions: Number(blockNumber) === FIRST_BLOCK ? [{ from: WALLET, nonce: 0, hash: TX_HASH }] : [],
  })),
};

vi.mock("@/lib/chain", () => ({
  get ELYSIUM_CHAIN_ID() {
    return chainId;
  },
  isRpcConfigured: true,
  getPublicClient: () => client,
}));

let dir: string;
const cacheFile = () => path.join(dir, "wallet-first-sent.json");
const rpcCallCount = () =>
  client.getBlockNumber.mock.calls.length + client.getTransactionCount.mock.calls.length + client.getBlock.mock.calls.length;

/** Simulates a server start: a fresh module instance that loads the cache file from disk. */
async function startServer() {
  vi.resetModules();
  return import("@/lib/tools/wallet-age");
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-walletage-"));
  process.env.PION_CACHE_DIR = dir;
  chainId = 99901;
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.PION_CACHE_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("wallet first-sent cache", () => {
  it("saves a found result and serves it after a restart with 0 RPC calls", async () => {
    walletNonceAt = (b) => (b >= FIRST_BLOCK ? 1 : 0);

    const first = await (await startServer()).findFirstSentActivity(WALLET);
    expect(first.status).toBe("found");
    expect(first.fromCache).toBe(false);
    expect(rpcCallCount()).toBeGreaterThan(0);

    const saved = JSON.parse(readFileSync(cacheFile(), "utf8"));
    expect(saved.chains["99901"][WALLET]).toEqual({
      firstSentBlock: FIRST_BLOCK,
      firstSentTxHash: TX_HASH,
      firstSentAt: "2026-10-23T08:45:52Z",
    });

    vi.clearAllMocks();
    const again = await (await startServer()).findFirstSentActivity(WALLET.toLowerCase());
    expect(again).toMatchObject({ status: "found", firstSentBlock: FIRST_BLOCK, fromCache: true, rpcCalls: 0 });
    expect(rpcCallCount()).toBe(0);
  });

  it("keeps chains separate: an entry saved for one chain is not used for another", async () => {
    walletNonceAt = (b) => (b >= FIRST_BLOCK ? 1 : 0);
    await (await startServer()).findFirstSentActivity(WALLET);

    chainId = 1;
    vi.clearAllMocks();
    const other = await (await startServer()).findFirstSentActivity(WALLET);
    expect(other.fromCache).toBe(false);
    expect(rpcCallCount()).toBeGreaterThan(0);

    const saved = JSON.parse(readFileSync(cacheFile(), "utf8"));
    expect(Object.keys(saved.chains).sort()).toEqual(["1", "99901"]);
  });

  it('never caches "no sent transactions" (nonce 0) on disk', async () => {
    walletNonceAt = () => 0;
    const age = await startServer();

    const result = await age.findFirstSentActivity(WALLET);
    expect(result.status).toBe("never-sent");
    expect(existsSync(cacheFile())).toBe(false);

    // The wallet then sends its first transaction; after a restart it must be looked up again and found.
    walletNonceAt = (b) => (b >= FIRST_BLOCK ? 1 : 0);
    vi.clearAllMocks();
    const later = await (await startServer()).findFirstSentActivity(WALLET);
    expect(later).toMatchObject({ status: "found", firstSentBlock: FIRST_BLOCK, fromCache: false });
    expect(rpcCallCount()).toBeGreaterThan(0);
  });

  it("recovers from a corrupted cache file by looking the wallet up again", async () => {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(cacheFile(), "{ not json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    walletNonceAt = (b) => (b >= FIRST_BLOCK ? 1 : 0);

    const result = await (await startServer()).findFirstSentActivity(WALLET);
    expect(result).toMatchObject({ status: "found", fromCache: false });
    expect(warn.mock.calls[0][0]).toMatch(/corrupted/);
    expect(JSON.parse(readFileSync(cacheFile(), "utf8")).chains["99901"][WALLET].firstSentBlock).toBe(FIRST_BLOCK);
    warn.mockRestore();
  });
});

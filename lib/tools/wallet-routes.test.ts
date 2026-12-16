import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/wallet and /api/score must work without Bitquery. Fake RPC (Alchemy) for the wallet; fake fetch for
// Bitquery, which answers 429, empty data, or times out.

const WALLET = getAddress("0xbc6c8367edec58c56577ff3f2909c927081f844a");
const TOKEN = "test-bitquery-token-0123456789abcdefghijklmnop";
const DAY_MS = 86_400_000;
const WINDOW_START_BLOCK = 21_000_000;

const client = {
  getBalance: vi.fn(async () => BigInt(5) * BigInt(10) ** BigInt(17)),
  getTransactionCount: vi.fn(async ({ blockNumber }: { blockNumber?: bigint }) => (blockNumber === undefined ? 27 : 25)),
  getCode: vi.fn(async () => "0x"),
  getTransactionReceipt: vi.fn(async () => ({ contractAddress: "0x00000000000000000000000000000000000000d1" })),
  request: vi.fn(async ({ params }: { params: [Record<string, unknown>] }) => {
    const p = params[0];
    if (p.fromAddress) {
      // Two sent transactions in the window: one ordinary, one contract deployment (no recipient).
      return {
        transfers: [
          { hash: `0x${"a".repeat(64)}`, from: WALLET.toLowerCase(), to: "0x00000000000000000000000000000000000000ff", blockNum: "0x1406f41", metadata: { blockTimestamp: new Date().toISOString() } },
          { hash: `0x${"b".repeat(64)}`, from: WALLET.toLowerCase(), to: "", blockNum: "0x1406f40", metadata: { blockTimestamp: new Date().toISOString() } },
        ],
      };
    }
    return { transfers: [{ hash: `0x${"c".repeat(64)}`, from: "0x00000000000000000000000000000000000000ee", to: WALLET.toLowerCase(), blockNum: "0x1406f3f", metadata: { blockTimestamp: new Date().toISOString() } }] };
  }),
};

vi.mock("@/lib/chain", () => ({ CHAIN_ID: 4663,
  NATIVE_SYMBOL: "ETH", isRpcConfigured: true, getPublicClient: () => client }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/tools/wallet-age", () => ({
  findFirstSentActivity: async () => ({
    status: "found",
    firstSentAt: new Date(Date.now() - 48 * DAY_MS).toISOString(),
    firstSentBlock: 4185,
    firstSentTxHash: `0x${"d".repeat(64)}`,
    ageDays: 48,
    rpcCalls: 0,
    fromCache: true,
  }),
}));
vi.mock("@/lib/tools/active-days", () => ({
  countActiveDays: async () => ({ activeDays: 6, activeDaysMin: 6, activeDaysMax: 6, daysSinceFirstSent: 49, source: "rpc-historical-state", note: null, rpcCalls: 0 }),
  estimateActiveDays: () => {
    throw new Error("not used");
  },
  dayStartBlockFor: async () => ({ block: WINDOW_START_BLOCK, latestBlock: WINDOW_START_BLOCK + 1000, rpcCalls: 0 }),
}));

type Mode = "429" | "empty" | "timeout";
function stubBitquery(mode: Mode) {
  const fetchMock = vi.fn(async () => {
    if (mode === "429") return new Response("points limit: usage quota reached for " + TOKEN, { status: 429 });
    if (mode === "empty") return new Response(JSON.stringify({ data: { EVM: { window: [], latest: [], sentByType: [], createdCount: [] } } }), { status: 200 });
    throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function call(route: "wallet" | "score") {
  vi.resetModules(); // fresh modules: no Bitquery backoff left from another test
  const mod = route === "wallet" ? await import("@/app/api/wallet/[address]/route") : await import("@/app/api/score/[address]/route");
  const res = await mod.GET(new Request(`http://localhost/api/${route}/${WALLET}`), { params: Promise.resolve({ address: WALLET }) });
  return { status: res.status, text: await res.clone().text(), body: await res.json() };
}

beforeEach(() => {
  process.env.BITQUERY_TOKEN = TOKEN;
  process.env.BITQUERY_NETWORK = "robinhood";
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.BITQUERY_TOKEN;
  delete process.env.BITQUERY_NETWORK;
  vi.unstubAllGlobals();
});

// The page shows limitations, so they describe the optional source in plain words and never name it.
const REASONS: Record<Mode, RegExp> = {
  "429": /An optional data source was unavailable; the rest of this result does not use it\./,
  empty: /An optional data source returned no data for this wallet; the rest of this result does not use it\./,
  timeout: /An optional data source was unavailable; the rest of this result does not use it\./,
};

describe.each(["429", "empty", "timeout"] as Mode[])("Bitquery %s", (mode) => {
  it("/api/wallet returns 200 with RPC data and a clear limitation", async () => {
    const fetchMock = stubBitquery(mode);
    const { status, body, text } = await call("wallet");
    expect(status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body.ok).toBe(true);
    expect(body.bitquery.status).toBe(mode === "empty" ? "empty" : "unavailable");
    expect(body.bitquery.reason).not.toMatch(/bitquery/i);
    expect(body.limitations.join(" ")).toMatch(REASONS[mode]);
    expect(body.limitations.join(" ")).not.toMatch(/bitquery|contractsCreated|incomingTransferCountInWindow|transactionCount/i);
    // RPC data is all there.
    expect(body.nonce).toBe(27);
    expect(body.transactionCountInWindow).toBe(2);
    expect(body.sentBeforeWindow).toBe(25);
    expect(body.contractsCreatedCount).toBe(1);
    expect(body.contractsCreated[0]).toMatchObject({ method: "direct", address: getAddress("0x00000000000000000000000000000000000000d1") });
    expect(body.incomingTransferCountInWindow).toBe(1);
    // No token and no raw upstream text in the output.
    expect(text).not.toContain(TOKEN);
    expect(text).not.toMatch(/points limit|operation was aborted/);
  });

  it("/api/score returns 200 with a score, and Bitquery is not a missing signal", async () => {
    stubBitquery(mode);
    const { status, body, text } = await call("score");
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(typeof body.totalScore).toBe("number");
    expect(body.confidence).toBe("medium"); // capped only by the not-yet-scored signals
    expect(body.missingSignals).not.toContain("contract deployments");
    expect(body.limitations.join(" ")).toMatch(REASONS[mode]);
    expect(text).not.toContain(TOKEN);
  });
});

describe("Bitquery quota backoff", () => {
  it("does not call Bitquery again right after a quota error", async () => {
    const fetchMock = stubBitquery("429");
    vi.resetModules();
    const { getBitqueryEnrichment } = await import("@/lib/tools/bitquery-enrichment");
    expect((await getBitqueryEnrichment(WALLET.toLowerCase())).status).toBe("unavailable");
    const second = await getBitqueryEnrichment(WALLET.toLowerCase());
    expect(second.status).toBe("skipped");
    expect(second.reason).toMatch(/quota reached \(not retried for \d+ more minutes?\)/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports not-configured without any request when there is no token", async () => {
    delete process.env.BITQUERY_TOKEN;
    const fetchMock = stubBitquery("429");
    const { body } = await call("wallet");
    expect(body.bitquery.status).toBe("not-configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("RPC failure for the window's sent transactions", () => {
  it("still scores, lists contract deployments in missingSignals and lowers confidence", async () => {
    stubBitquery("429");
    client.request.mockImplementation(async ({ params }: { params: [Record<string, unknown>] }) => {
      if (params[0].fromAddress) throw new Error("upstream down");
      return { transfers: [] };
    });
    const { status, body } = await call("score");
    expect(status).toBe(200);
    expect(body.missingSignals).toContain("contract deployments");
    expect(body.confidence).toBe("low");
    expect(typeof body.totalScore).toBe("number");
  });
});

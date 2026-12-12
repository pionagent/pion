import path from "node:path";
import { getAddress, isAddress, parseAbi, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { parseTokenRows, type ParsedRow, type TokenRow } from "@/lib/tools/early-buyers-parse";
import { getEarlyBuyers, peekCachedEarlyBuyers, type EarlyBuyersResult } from "@/lib/tools/early-buyers";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";
import { fmtUnits, type LaunchRecord } from "@/lib/tools/launch-parse";
import { loadLaunchRecord } from "@/lib/tools/launches";
import { LAUNCHPADS, MULTICALL3, UNISWAP_V4 } from "@/lib/tools/launchpads";
import { safeRpcReason } from "@/lib/tools/rpc-errors";
import { parseAddress } from "@/lib/tools/wallet-history";
import {
  applyTransfers,
  emptyState,
  HORIZONS,
  multipleFromSqrtPrice,
  pctOf,
  sellsOf,
  summarizePrice,
  summarizeSupply,
  type OutcomeState,
  type PriceSummary,
  type SellSummary,
  type SupplySummary,
} from "@/lib/tools/token-outcomes-parse";

// What happened to a token after its Montra launch: price path (true peak and sampled horizons), how much of
// the supply traders bought and still hold, and how much the creator and the early buyers sold.
// Source: the token's transfers from the provider's full-history transfer index, applied incrementally (see
// token-outcomes-parse.ts), plus one getSlot0 read to cross-check the rebuilt price. Read-only.

const ROWS_PER_PAGE = 1000;
/** Transfer pages read per request; a token with more transfers continues on the next request. */
export const MAX_PAGES_PER_REQUEST = 5;
/** Rebuilt and pool prices may differ this much (relative) before the price is marked as not confirmed. */
const PRICE_CHECK_TOLERANCE = 0.02;

export class TokenOutcomeError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "TokenOutcomeError";
    this.status = status;
  }
}

type Ctx = { calls: number };

type StoredLaunch = {
  token: Address;
  txHash: string;
  block: number;
  launchedAt: string;
  creator: Address;
  launcherCaller: Address | null;
  supplyRaw: string;
  decimals: number;
  sqrtPrice0: string;
};
type Stored = { schemaVersion: number; launch: StoredLaunch; state: OutcomeState; updatedAt: string };

/** Bump when the stored shape or the computation changes: older entries are then ignored and rebuilt. */
const SCHEMA_VERSION = 2; // 2: per-horizon peaks (Stage 14)

const isStored = (v: unknown): v is Stored => {
  const s = v as Stored;
  return (
    typeof s === "object" && s !== null && typeof s.schemaVersion === "number" &&
    typeof s.launch?.token === "string" && typeof s.launch.launchedAt === "string" && typeof s.launch.sqrtPrice0 === "string" &&
    typeof s.state?.cursorBlock === "number" && typeof s.state.depositedRaw === "string" && typeof s.state.senders === "object"
  );
};

// Entries from an older schema stay valid in the file (so it is not reported as damaged), but they are not
// used: the token is rebuilt from its first transfer on the next request.
const currentEntry = (s: Stored | undefined): Stored | undefined => (s && s.schemaVersion === SCHEMA_VERSION && typeof s.state.horizonsPeak === "object" ? s : undefined);

const store = new JsonChainStore<Stored>({
  filePath: path.join(cacheDir(), "token-outcomes.json"),
  chainId: ELYSIUM_CHAIN_ID,
  label: "Token outcome cache",
  isKey: (k) => isAddress(k, { strict: true }),
  isValue: isStored,
});

export type TokenOutcome = {
  token: Address;
  chainId: number;
  launch: { txHash: string; block: number; launchedAt: string; creator: Address; supply: string };
  status: "complete" | "partial";
  method: string;
  price: PriceSummary & {
    check: { status: "agrees" | "differs" | "not-checked"; poolMultipleNow: number | null; note: string };
  };
  supply: SupplySummary;
  creator: SellSummary;
  earlyBuyers:
    | ({ status: "computed"; buyers: number; boughtPctOfSupply: number | null; soldPctOfTheirBuys: number | null; earlyBuyerResultStatus: "complete" | "partial" } & SellSummary)
    | { status: "not-available"; reason: string };
  coverage: { transfersApplied: number; readToChainHead: boolean; throughBlock: number; pagesThisRequest: number };
  limitations: string[];
  /** True when earlier progress came from the disk cache (only new transfers were read). */
  cached: boolean;
  rpcCalls: number;
  fetchedAt: string;
};

export type OutcomeOptions = {
  /** compute: use cached early buyers or compute them (20-50 calls once); cached-only: no extra calls; skip. */
  earlyBuyers?: "compute" | "cached-only" | "skip";
  /** Read getSlot0 now to cross-check the rebuilt price (one call). Default true. */
  checkPrice?: boolean;
  maxPages?: number;
  now?: () => Date;
};

const tradingContracts = [UNISWAP_V4.poolManager, ...UNISWAP_V4.universalRouters, ...LAUNCHPADS.map((p) => p.launcher)];

async function transferPage(ctx: Ctx, token: Address, fromBlock: number, pageKey?: string): Promise<{ rows: TokenRow[]; pageKey?: string }> {
  ctx.calls++;
  const res = (await getPublicClient().request({
    // Provider-specific method (Alchemy); not in viem's standard method types.
    method: "alchemy_getAssetTransfers" as "eth_chainId",
    params: [
      {
        fromBlock: `0x${fromBlock.toString(16)}`,
        toBlock: "latest",
        contractAddresses: [token],
        category: ["erc20"],
        order: "asc",
        maxCount: `0x${ROWS_PER_PAGE.toString(16)}`,
        withMetadata: true,
        ...(pageKey ? { pageKey } : {}),
      },
    ] as unknown as undefined,
  })) as unknown as { transfers?: TokenRow[]; pageKey?: string };
  return { rows: res.transfers ?? [], pageKey: res.pageKey };
}

const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);

async function poolSqrtPriceNow(ctx: Ctx, poolId: `0x${string}`): Promise<bigint | null> {
  ctx.calls++;
  const [r] = await getPublicClient().multicall({
    contracts: [{ address: UNISWAP_V4.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [poolId] }],
    multicallAddress: MULTICALL3,
    allowFailure: true,
    batchSize: 0,
  });
  return r.status === "success" ? (r.result as readonly [bigint, number, number, number])[0] : null;
}

/** Reads up to maxPages of new transfers after the stored cursor. */
async function readNewTransfers(ctx: Ctx, token: Address, fromBlock: number, maxPages: number, firstPage?: { rows: TokenRow[]; pageKey?: string }) {
  const rows: ParsedRow[] = [];
  let page = firstPage ?? (await transferPage(ctx, token, fromBlock));
  let pages = 1;
  rows.push(...parseTokenRows(page.rows));
  while (page.pageKey && pages < maxPages) {
    page = await transferPage(ctx, token, fromBlock, page.pageKey);
    pages++;
    rows.push(...parseTokenRows(page.rows));
  }
  return { rows: rows.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex), complete: !page.pageKey, pages };
}

function launchFromRecord(r: LaunchRecord, launchedAt: string): StoredLaunch {
  return {
    token: r.token,
    txHash: r.txHash,
    block: r.blockNumber,
    launchedAt,
    creator: r.txFrom,
    launcherCaller: r.launcherCaller ?? null,
    supplyRaw: r.mintedSupplyRaw,
    decimals: 18,
    sqrtPrice0: r.initialSqrtPriceX96,
  };
}

/**
 * Outcome of one launch. Continues from the disk cache when the token was seen before, so a refresh of an
 * old launch usually costs one transfer page plus the price check.
 */
export async function getTokenOutcome(
  record: LaunchRecord,
  opts: OutcomeOptions = {},
  /** First transfer page already read from block 0 (its rows start at the launch); saves one call. */
  firstPage?: { rows: TokenRow[]; pageKey?: string },
): Promise<TokenOutcome> {
  if (!isRpcConfigured) throw new TokenOutcomeError("ELYSIUM_RPC_URL is not set.", 503);
  if (record.tokenIsCurrency0) {
    throw new TokenOutcomeError("This pool lists the token as its first currency; outcomes are only computed for Montra's usual layout.", 422);
  }
  const ctx: Ctx = { calls: 0 };
  const now = (opts.now ?? (() => new Date()))();
  const token = getAddress(record.token);
  const prior = currentEntry(store.get(token));
  const usable = prior && prior.launch.txHash === record.txHash ? prior : null;

  let launch = usable?.launch ?? null;
  let state = usable?.state ?? emptyState(record.blockNumber);
  let read: Awaited<ReturnType<typeof readNewTransfers>>;
  try {
    // A page key only works with the query that made it: when the first page (read from block 0) is reused,
    // later pages use block 0 too. Rows at or before the cursor are ignored by applyTransfers.
    const reuse = usable ? undefined : firstPage;
    read = await readNewTransfers(ctx, token, reuse ? 0 : state.cursorBlock + 1, opts.maxPages ?? MAX_PAGES_PER_REQUEST, reuse);
  } catch (err) {
    throw new TokenOutcomeError(`Could not read the token's transfers from the RPC: ${safeRpcReason(err)}`);
  }
  if (!launch) {
    const launchRow = read.rows.find((r) => r.txHash === record.txHash.toLowerCase());
    if (!launchRow?.time) throw new TokenOutcomeError("The launch transaction was not found among the token's transfers.", 404);
    launch = launchFromRecord(record, launchRow.time);
  }
  state = applyTransfers(state, read.rows, {
    launchedAt: launch.launchedAt,
    poolManager: UNISWAP_V4.poolManager,
    tradingContracts,
    complete: read.complete,
    nowIso: now.toISOString(),
  });
  store.set(token, { schemaVersion: SCHEMA_VERSION, launch, state, updatedAt: now.toISOString() });
  await store.flush();

  return buildOutcome(ctx, record, launch, state, read, now, usable !== null, opts);
}

async function buildOutcome(
  ctx: Ctx,
  record: LaunchRecord,
  launch: StoredLaunch,
  state: OutcomeState,
  read: { complete: boolean; pages: number },
  now: Date,
  fromCache: boolean,
  opts: OutcomeOptions,
): Promise<TokenOutcome> {
  const supply = BigInt(launch.supplyRaw);
  const s0 = BigInt(launch.sqrtPrice0);
  const price = summarizePrice(state, s0, launch.launchedAt);
  const limitations: string[] = [];
  let partial = !read.complete;

  // Cross-check: the pool's own price now against the rebuilt one.
  let check: TokenOutcome["price"]["check"] = { status: "not-checked", poolMultipleNow: null, note: "Not checked in this request." };
  if (opts.checkPrice !== false && read.complete) {
    try {
      const sq = await poolSqrtPriceNow(ctx, record.poolId as `0x${string}`);
      const pool = sq === null ? null : multipleFromSqrtPrice(sq, s0);
      const rebuilt = price.nowMultiple;
      const agrees = pool !== null && rebuilt !== null && Math.abs(pool - rebuilt) / Math.max(rebuilt, 1e-9) <= PRICE_CHECK_TOLERANCE;
      check = {
        status: agrees ? "agrees" : "differs",
        poolMultipleNow: pool === null ? null : Math.round(pool * 1000) / 1000,
        note: agrees
          ? "The pool's current price matches the price rebuilt from transfers."
          : "The pool's current price does not match the price rebuilt from transfers (for example a second pool for this token, or a pool outside its launch range). The price figures are not confirmed.",
      };
      if (!agrees) partial = true;
    } catch (err) {
      check = { status: "not-checked", poolMultipleNow: null, note: `The pool price could not be read (${safeRpcReason(err)}).` };
    }
  }

  // Early buyers: cached list, or computed once, or skipped.
  let earlyBuyers: TokenOutcome["earlyBuyers"] = { status: "not-available", reason: "Not requested." };
  if (opts.earlyBuyers !== "skip") {
    let eb: Pick<EarlyBuyersResult, "status" | "buyers"> | null = peekCachedEarlyBuyers(launch.token);
    if (!eb && opts.earlyBuyers !== "cached-only") {
      try {
        const r = await getEarlyBuyers({ token: launch.token, txHash: launch.txHash, blockNumber: launch.block, txFrom: launch.creator, mintedSupplyRaw: launch.supplyRaw });
        ctx.calls += r.rpcCalls;
        eb = r;
      } catch (err) {
        earlyBuyers = { status: "not-available", reason: `Early buyers could not be loaded (${safeRpcReason(err)}).` };
      }
    }
    if (eb) {
      const others = eb.buyers.filter((b) => !b.isCreator);
      const addresses = others.flatMap((b) => [b.wallet, b.recipient, ...(b.deliveredTo ? [b.deliveredTo] : [])]);
      const bought = others.reduce((s, b) => s + parseUnitsSafe(b.firstBuy.tokens, launch.decimals), BigInt(0));
      const sells = sellsOf(state, addresses, supply);
      const soldRaw = (sells.soldPctOfSupply ?? 0) > 0 ? soldRawOf(state, addresses) : BigInt(0);
      earlyBuyers = {
        status: "computed",
        buyers: others.length,
        boughtPctOfSupply: pctOf(bought, supply),
        soldPctOfTheirBuys: bought > BigInt(0) ? Math.min(100, pctOf(soldRaw, bought) ?? 0) : null,
        earlyBuyerResultStatus: eb.status,
        ...sells,
      };
      if (eb.status === "partial") partial = true;
    } else if (opts.earlyBuyers === "cached-only" && earlyBuyers.status === "not-available") {
      earlyBuyers = { status: "not-available", reason: "Early buyers are not in the cache yet; open the launch's early buyers first." };
    }
  }

  const creatorAddresses = [launch.creator, ...(launch.launcherCaller ? [launch.launcherCaller] : [])];

  limitations.push(
    "Prices are rebuilt from the pool's token balance after every transfer (Montra's single launch range), so the peak is the highest price after any transfer; a peak inside a single transaction is not seen.",
    `Horizons (${HORIZONS.map((h) => h.label).join(", ")} after launch) are samples at fixed times, not the peak: on Montra most peaks happen within minutes and are gone within seconds.`,
    "On Montra the launch price is the lowest possible price, so the price can fall back to the launch price but not below it: the largest possible fall from a peak is 1 - 1/peak (for example 90% only after a peak above 10x).",
    "Bought supply counts tokens out of the pool, including the creator's own buys. Sells are transfers to the pool, Uniswap routers or the launcher; tokens moved to another wallet or an aggregator are counted as moved, not sold, and are not followed.",
    "Prices are in HYPE, not USD. Outcomes describe what happened to the token, not why.",
  );
  if (!read.complete) {
    limitations.push(`This token has more transfers than one request reads (${MAX_PAGES_PER_REQUEST * ROWS_PER_PAGE}); the figures run up to block ${state.cursorBlock}. Call again to continue.`);
  }
  if (earlyBuyers.status === "computed" && earlyBuyers.earlyBuyerResultStatus === "partial") {
    limitations.push("The early-buyer list is partial (the launch may be less than one hour old), so early-buyer sells may be incomplete.");
  }
  const youngest = HORIZONS.find((h) => Date.parse(launch.launchedAt) + h.seconds * 1000 > now.getTime());
  if (youngest) limitations.push(`The launch is younger than ${youngest.label}: later horizons are not reached yet and are not stored.`);

  return {
    token: launch.token,
    chainId: ELYSIUM_CHAIN_ID,
    launch: { txHash: launch.txHash, block: launch.block, launchedAt: launch.launchedAt, creator: launch.creator, supply: fmtUnits(supply, launch.decimals) },
    status: partial ? "partial" : "complete",
    method: "pool balance rebuilt from the token's transfers, checked against the pool's current price",
    price: { ...price, check },
    supply: summarizeSupply(state, supply),
    creator: sellsOf(state, creatorAddresses, supply),
    earlyBuyers,
    coverage: { transfersApplied: state.transfersApplied, readToChainHead: read.complete, throughBlock: state.cursorBlock, pagesThisRequest: read.pages },
    limitations,
    cached: fromCache,
    rpcCalls: ctx.calls,
    fetchedAt: now.toISOString(),
  };
}

function soldRawOf(state: OutcomeState, addresses: readonly string[]): bigint {
  let sold = BigInt(0);
  for (const a of new Set(addresses.map((x) => x.toLowerCase()))) sold += BigInt(state.senders[a]?.soldRaw ?? "0");
  return sold;
}

/** "1234.5" with `decimals` -> raw units; 0 for anything unreadable. */
function parseUnitsSafe(value: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) return BigInt(0);
  const frac = (m[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(m[1]) * BigInt(10) ** BigInt(decimals) + BigInt(frac || "0");
}

/** Outcome from the token address alone (its first transfer is the launch). */
export async function getTokenOutcomeForToken(input: string, opts: OutcomeOptions = {}): Promise<TokenOutcome> {
  const token = parseAddress(input);
  if (!isRpcConfigured) throw new TokenOutcomeError("ELYSIUM_RPC_URL is not set.", 503);
  const ctx: Ctx = { calls: 0 };
  let record: Awaited<ReturnType<typeof loadLaunchRecord>>;
  let first: { rows: TokenRow[]; pageKey?: string } | undefined;
  const prior = currentEntry(store.get(token));
  try {
    if (prior) {
      record = await loadLaunchRecord(ctx, prior.launch.txHash);
    } else {
      first = await transferPage(ctx, token, 0);
      const firstRow = first.rows[0];
      if (!firstRow) throw new TokenOutcomeError("No transfers of this token were found; it is not a token launched on a checked launchpad.", 404);
      record = await loadLaunchRecord(ctx, firstRow.hash);
    }
  } catch (err) {
    if (err instanceof TokenOutcomeError) throw err;
    throw new TokenOutcomeError(`Could not read the token's launch from the RPC: ${safeRpcReason(err)}`);
  }
  if (record.kind !== "launch" || getAddress(record.token) !== token) {
    throw new TokenOutcomeError(
      `This token was not launched on a checked launchpad (${LAUNCHPADS.map((p) => p.name).join(", ")}): its first transfer is not a launch.`,
      404,
    );
  }
  const outcome = await getTokenOutcome(record, opts, first);
  return { ...outcome, rpcCalls: outcome.rpcCalls + ctx.calls };
}

export type CachedOutcome = { peakMultiple: number | null; nowMultiple: number | null; stillHeldPctOfPeak: number | null; launchedAt: string };

/** Cache only, no RPC call: the outcome as last read, or null when the token was never read. */
export function cachedOutcome(token: string): CachedOutcome | null {
  if (!isAddress(token, { strict: false })) return null;
  const s = currentEntry(store.get(getAddress(token)));
  if (!s) return null;
  const price = summarizePrice(s.state, BigInt(s.launch.sqrtPrice0), s.launch.launchedAt);
  return {
    peakMultiple: price.peakMultiple,
    nowMultiple: price.nowMultiple,
    stillHeldPctOfPeak: summarizeSupply(s.state, BigInt(s.launch.supplyRaw)).stillHeldPctOfPeak,
    launchedAt: s.launch.launchedAt,
  };
}

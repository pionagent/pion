import path from "node:path";
import { erc20Abi, getAddress, isAddress, type Address } from "viem";
import { CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { parseTokenRows, type ParsedRow, type TokenRow } from "@/lib/tools/early-buyers-parse";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";
import { fmtUnits } from "@/lib/tools/launch-parse";
import { holdersHeadline, type HoldersHeadline } from "@/lib/ui/token-headline";
import { cachedTokenMeta, loadLaunchRecord, saveTokenMeta, type TokenMeta } from "@/lib/tools/launches";
import { LAUNCHPADS, MULTICALL3, UNISWAP_V4 } from "@/lib/tools/launchpads";
import { safeRpcReason } from "@/lib/tools/rpc-errors";
import { nameAddresses, type AddressName } from "@/lib/tools/address-names";
import { getSourceCode, type SourceCode } from "@/lib/tools/source-code";
import { findUniswapPools } from "@/lib/tools/uniswap-pools";
import { cuOf, TokenChecksPausedError, tokenBudget, type CuBudget } from "@/lib/tools/token-budget";
import {
  activitySeries,
  applyReplay,
  crossCheck,
  emptyReplay,
  holderLabels,
  isPartial,
  partialLine,
  replayedSupply,
  summarizeHolders,
  TOP_N,
  ZERO,
  CURVE_LABEL,
  type ClosedBucket,
  type CrossCheck,
  type ReplayState,
} from "@/lib/tools/token-check-parse";
import { parseAddress } from "@/lib/tools/wallet-history";

// The token check behind /token/<address>: basic facts, transfer activity and holders of a token launched on
// Pons. Read-only, server only, facts only (no price, no assessment).
//
// One source for everything: the token's transfers from the provider's full-history transfer index (1,000 per
// call), replayed from the launch into balances and activity buckets (token-check-parse.ts). The launch receipt
// and the token's name, symbol and decimals come from the existing disk caches. One batched read at the block
// the replay reached gives the total supply and the largest holders' balances, to cross-check the replay.
//
// Cost (Alchemy CU): a first check is usually 120 (one transfer page) + 20 (receipt, cached forever) + 26 (the
// batched read) = 166; a token with more than 1,000 transfers adds 120 per further 1,000, at most 5 pages per
// request (MAX_PAGES), and continues on the next check. Replay state is stored on disk only for tokens someone
// checks; a complete result is reused from memory for 5 minutes. Every request is metered against the daily
// ceiling in token-budget.ts.

const ROWS_PER_PAGE = 1000;
export const MAX_PAGES = 5;
export const RESULT_TTL_MS = 5 * 60_000;
/** A contract that is not a Pons launch is remembered this long, so asking again costs nothing. */
const NOT_MONTRA_TTL_MS = 60 * 60_000;
const MAX_MEMORY_ENTRIES = 500;

export class TokenCheckError extends Error {
  readonly status: number;
  readonly kind: "not-montra" | "paused" | "rpc" | "config";
  constructor(message: string, kind: TokenCheckError["kind"], status: number) {
    super(message);
    this.name = "TokenCheckError";
    this.kind = kind;
    this.status = status;
  }
}

export const NOT_MONTRA_MESSAGE = "This address is not a token launched on Pons.";

type StoredLaunch = { txHash: string; block: number; launchedAt: string; creator: Address; launcherCaller: Address | null; mintedRaw: string; curve: Address };
type Stored = { schemaVersion: number; launch: StoredLaunch; state: ReplayState; updatedAt: string };
const SCHEMA_VERSION = 2; // 2: Pons on Robinhood Chain (curve)

const isStored = (v: unknown): v is Stored => {
  const s = v as Stored;
  return (
    typeof s === "object" && s !== null && s.schemaVersion === SCHEMA_VERSION &&
    typeof s.launch?.txHash === "string" && typeof s.launch.launchedAt === "string" && typeof s.launch.creator === "string" && typeof s.launch.curve === "string" &&
    typeof s.state?.cursorBlock === "number" && typeof s.state.balances === "object" && Array.isArray(s.state.days)
  );
};

const store = new JsonChainStore<Stored>({
  filePath: path.join(cacheDir(), "token-checks.json"),
  chainId: CHAIN_ID,
  label: "Token check cache",
  isKey: (k) => isAddress(k, { strict: true }),
  isValue: isStored,
});

/** True when this token was checked before (its replay is stored): it is a Pons token, at no cost. */
export function isKnownToken(token: Address): boolean {
  return store.get(token) !== undefined;
}

export type HolderRow = { address: Address; label: string | null; balance: string; pctOfSupply: number | null };

export type TokenCheck = {
  token: Address;
  chainId: number;
  name: string | null;
  symbol: string | null;
  decimals: number;
  /** Total supply from the token contract at the block the replay reached; null if it could not be read. */
  totalSupply: string | null;
  launch: { launchpad: string; txHash: string; block: number; launchedAt: string; creator: Address; launcherCaller: Address | null; minted: string };
  activity: { transfers: number; lastTransferAt: string | null; hours: ClosedBucket[]; days: ClosedBucket[] };
  holders: {
    count: number;
    top: HolderRow[];
    /** Null until every transfer is read and the cross-check agrees. */
    topNPctOutsidePool: number | null;
    /** The same holders' share of the total supply; null while partial. */
    topNPctOfSupply: number | null;
    poolPctOfSupply: number | null;
    outsidePoolPctOfSupply: number | null;
    /** The holders headline, built by lib/ui/token-headline (the page shows it as is). */
    headline: HoldersHeadline;
    topN: number;
    outsidePool: string;
    burned: string;
  };
  check: CrossCheck & { block: number };
  /** Whether the token's source code is published on the Robinhood Chain explorer (lib/tools/source-code.ts; no CU). */
  sourceCode: SourceCode;
  /** Names for unlabelled top holders that are known or published contracts (lib/tools/address-names.ts). */
  names: Record<string, AddressName>;
  status: "complete" | "partial";
  coverage: { transfersApplied: number; readToChainHead: boolean; throughBlock: number; throughTime: string | null; pagesThisRequest: number };
  limitations: string[];
  cached: boolean;
  rpcCalls: number;
  cuUsed: number;
  fetchedAt: string;
};

type Ctx = { calls: number; cu: number; budget: CuBudget };

function spend(ctx: Ctx, method: string) {
  ctx.budget.spend(method);
  ctx.calls++;
  ctx.cu += cuOf(method);
}

async function transferPage(ctx: Ctx, token: Address, fromBlock: number, pageKey?: string): Promise<{ rows: TokenRow[]; pageKey?: string }> {
  spend(ctx, "alchemy_getAssetTransfers");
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

async function readPages(ctx: Ctx, token: Address, fromBlock: number, first?: { rows: TokenRow[]; pageKey?: string }) {
  const rows: ParsedRow[] = [];
  let page = first ?? (await transferPage(ctx, token, fromBlock));
  let pages = first ? 0 : 1;
  rows.push(...parseTokenRows(page.rows));
  while (page.pageKey && pages < MAX_PAGES) {
    page = await transferPage(ctx, token, fromBlock, page.pageKey);
    pages++;
    rows.push(...parseTokenRows(page.rows));
  }
  return { rows: rows.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex), complete: !page.pageKey, pages: first ? pages + 1 : pages };
}

/** Finds the launch from the token's first transfer, or throws "not a Pons token". */
async function findLaunch(ctx: Ctx, token: Address) {
  const first = await transferPage(ctx, token, 0);
  const firstRow = first.rows[0];
  if (!firstRow) throw new TokenCheckError(NOT_MONTRA_MESSAGE, "not-montra", 404);
  const scratch = { calls: 0 };
  const record = await loadLaunchRecord(scratch, firstRow.hash);
  // loadLaunchRecord counts a receipt read only when the receipt was not cached.
  for (let i = 0; i < scratch.calls; i++) spend(ctx, "eth_getTransactionReceipt");
  if (record.kind !== "launch" || getAddress(record.token) !== token) throw new TokenCheckError(NOT_MONTRA_MESSAGE, "not-montra", 404);
  const time = firstRow.metadata?.blockTimestamp?.replace(".000Z", "Z");
  if (!time) throw new TokenCheckError("The launch time of this token could not be read.", "rpc", 502);
  const launch: StoredLaunch = {
    txHash: record.txHash,
    block: record.blockNumber,
    launchedAt: time,
    creator: getAddress(record.txFrom),
    launcherCaller: record.launcherCaller ? getAddress(record.launcherCaller) : null,
    mintedRaw: record.mintedSupplyRaw,
    curve: getAddress(record.curve),
  };
  return { launch, first };
}

type BatchResult = { meta: TokenMeta | null; totalSupply: bigint | null; balances: Record<string, bigint | null> };

/** One batched read (one eth_call through Multicall3) at the replay's block. */
async function batchedRead(ctx: Ctx, token: Address, block: number, addresses: string[], needMeta: boolean): Promise<BatchResult> {
  const metaCalls = needMeta
    ? ([
        { address: token, abi: erc20Abi, functionName: "name" },
        { address: token, abi: erc20Abi, functionName: "symbol" },
        { address: token, abi: erc20Abi, functionName: "decimals" },
      ] as const)
    : [];
  const contracts = [
    ...metaCalls,
    { address: token, abi: erc20Abi, functionName: "totalSupply" } as const,
    ...addresses.map((a) => ({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [getAddress(a)] }) as const),
  ];
  spend(ctx, "eth_call");
  const res = await getPublicClient().multicall({ contracts, multicallAddress: MULTICALL3, allowFailure: true, batchSize: 0, blockNumber: BigInt(block) });
  const val = (i: number) => (res[i]?.status === "success" ? res[i].result : null);
  let meta: TokenMeta | null = null;
  if (needMeta) {
    const [name, symbol, decimals] = [val(0), val(1), val(2)];
    if (typeof decimals === "number") meta = { name: typeof name === "string" ? name : null, symbol: typeof symbol === "string" ? symbol : null, decimals };
  }
  const o = metaCalls.length;
  const ts = val(o);
  const balances: Record<string, bigint | null> = {};
  addresses.forEach((a, i) => {
    const b = val(o + 1 + i);
    balances[a] = typeof b === "bigint" ? b : null;
  });
  return { meta, totalSupply: typeof ts === "bigint" ? ts : null, balances };
}

const PAD = LAUNCHPADS[0];
const LABELS = holderLabels({
  poolManager: UNISWAP_V4.poolManager,
  launcher: PAD.launcher,
  routers: UNISWAP_V4.universalRouters,
  others: [{ address: PAD.factory, label: "Pons factory" }, { address: PAD.hook, label: "Pons hook" }, ...PAD.contracts],
});

async function compute(token: Address, budget: CuBudget, now: Date): Promise<TokenCheck> {
  const ctx: Ctx = { calls: 0, cu: 0, budget };
  // Asked in parallel with the RPC work; it never throws and gives "unknown" after 4 seconds at most.
  const sourceCodeP = getSourceCode(token);
  // Uniswap v2/v3 pools of this token, from the official factories' events (no CU; never throws).
  const poolsP = findUniswapPools(token);
  const prior = store.get(token);
  let launch: StoredLaunch;
  let state: ReplayState;
  let read: Awaited<ReturnType<typeof readPages>>;
  try {
    if (prior) {
      launch = prior.launch;
      state = prior.state;
      read = await readPages(ctx, token, state.cursorBlock + 1);
    } else {
      const found = await findLaunch(ctx, token);
      launch = found.launch;
      state = emptyReplay(launch.block);
      // A page key only works with the query that made it: later pages continue the block-0 query.
      read = await readPages(ctx, token, 0, found.first);
    }
  } catch (err) {
    if (err instanceof TokenCheckError || err instanceof TokenChecksPausedError) throw err;
    throw new TokenCheckError(`Could not read the token's transfers from the RPC: ${safeRpcReason(err)}`, "rpc", 502);
  }
  state = applyReplay(state, read.rows, { complete: read.complete, launchedAt: launch.launchedAt });
  store.set(token, { schemaVersion: SCHEMA_VERSION, launch, state, updatedAt: now.toISOString() });
  await store.flush();

  const minted = BigInt(launch.mintedRaw);
  const supplyForShares = replayedSupply(state) > BigInt(0) ? replayedSupply(state) : minted;
  const firstSummary = summarizeHolders(state, supplyForShares, LABELS);

  let meta = cachedTokenMeta(token);
  let check: CrossCheck;
  let totalSupplyRaw: bigint | null = null;
  try {
    const batch = await batchedRead(ctx, token, state.cursorBlock, firstSummary.checkAddresses, meta === null);
    if (batch.meta) {
      meta = batch.meta;
      await saveTokenMeta(token, batch.meta);
    }
    totalSupplyRaw = batch.totalSupply;
    check = crossCheck(state, batch);
  } catch (err) {
    if (err instanceof TokenChecksPausedError) throw err;
    check = { status: "not-checked", reason: `The token contract could not be read (${safeRpcReason(err)}).` };
  }
  await budget.flush();

  const decimals = meta?.decimals ?? 18;
  const supply = totalSupplyRaw ?? supplyForShares;
  const pools = await poolsP;
  const labels = { ...pools.pools, ...LABELS, [launch.curve.toLowerCase()]: CURVE_LABEL };
  const summary = summarizeHolders(state, supply, labels);
  const partial = isPartial(read.complete, check);
  const limitations: string[] = [];
  if (!read.complete) limitations.push(partialLine(state.cursorBlock, state.lastTransferAt, MAX_PAGES * ROWS_PER_PAGE));
  if (check.status === "differs") {
    limitations.push(
      "The balances read from the token contract do not match the balances rebuilt from its transfers, so the holder figures are not confirmed. A token that changes balances without transfers would cause this.",
    );
  } else if (check.status === "not-checked") {
    limitations.push(`${check.reason} The holder figures are rebuilt from transfers only and are not confirmed.`);
  }
  if (!pools.complete) {
    limitations.push("Uniswap v2 and v3 pools of this token could not all be looked up on the Robinhood Chain explorer, so such a pool may be counted as an ordinary holder.");
  }
  if (meta === null) limitations.push("The token's name, symbol and decimals could not be read; amounts assume 18 decimals.");
  limitations.push(
    "Balances are rebuilt from every transfer of the token since its launch. Labelled addresses (the Uniswap v4 pool, Uniswap v2 and v3 pools of this token, the Pons router, Uniswap routers, the zero and burn addresses) are listed but left out of the holder count and the concentration figure.",
    "An address is counted as one holder; one person or service may control several addresses, and one address (such as an exchange) may hold for many people.",
    "Activity counts every transfer, including transfers to and from the pool, by UTC hour for the first 72 hours after the launch and by UTC day.",
    "Source code status comes from the Robinhood Chain explorer (robinhoodchain.blockscout.com). Many launchpad tokens do not publish their source code there; published code shows what the contract does, but is not an audit.",
    "No price is shown, and nothing here is an assessment of the token.",
  );

  const sourceCode = await sourceCodeP;
  const names = await nameAddresses(summary.top.filter((h) => !h.label).map((h) => h.address));
  const burnedRaw = BigInt(state.balances[ZERO] ?? "0") + BigInt(state.balances["0x000000000000000000000000000000000000dead"] ?? "0");
  const series = activitySeries(state);
  const outsidePool = fmtUnits(summary.outsidePoolRaw, decimals);
  const shares = {
    topNPctOutsidePool: partial ? null : summary.topNPctOutsidePool,
    topNPctOfSupply: partial ? null : summary.topNPctOfSupply,
    poolPctOfSupply: summary.poolPctOfSupply,
    outsidePoolPctOfSupply: summary.outsidePoolPctOfSupply,
  };
  const headline = holdersHeadline({ complete: !partial, topN: TOP_N, ...shares, outsidePool, holderCount: summary.holderCount });
  return {
    token,
    chainId: CHAIN_ID,
    name: meta?.name ?? null,
    symbol: meta?.symbol ?? null,
    decimals,
    totalSupply: totalSupplyRaw === null ? null : fmtUnits(totalSupplyRaw, decimals),
    launch: { launchpad: LAUNCHPADS[0].name, ...launch, minted: fmtUnits(minted, decimals) },
    activity: { transfers: state.transfersApplied, lastTransferAt: state.lastTransferAt, hours: series.hours, days: series.days },
    holders: {
      count: summary.holderCount,
      top: summary.top.map((h) => ({ address: getAddress(h.address), label: h.label, balance: fmtUnits(h.balanceRaw, decimals), pctOfSupply: h.pctOfSupply })),
      ...shares,
      headline,
      topN: TOP_N,
      outsidePool,
      burned: fmtUnits(burnedRaw, decimals),
    },
    check: { ...check, block: state.cursorBlock },
    sourceCode,
    names,
    status: partial ? "partial" : "complete",
    coverage: { transfersApplied: state.transfersApplied, readToChainHead: read.complete, throughBlock: state.cursorBlock, throughTime: state.lastTransferAt, pagesThisRequest: read.pages },
    limitations,
    cached: prior !== undefined,
    rpcCalls: ctx.calls,
    cuUsed: ctx.cu,
    fetchedAt: now.toISOString(),
  };
}

// ---- Memory cache: a complete result for 5 minutes; a partial one is continued on every request -----------

const results = new Map<string, { value: TokenCheck; at: number }>();
const notPons = new Map<string, number>();
const inflight = new Map<string, Promise<TokenCheck>>();

function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_MEMORY_ENTRIES) map.delete(map.keys().next().value as string);
}

/** The token check for `input`. Throws InvalidAddressError, TokenCheckError or TokenChecksPausedError. */
export async function getTokenCheck(input: string, opts: { now?: () => Date; budget?: CuBudget } = {}): Promise<TokenCheck> {
  const token = parseAddress(input);
  if (!isRpcConfigured) throw new TokenCheckError("ROBINHOOD_RPC_URL is not set.", "config", 503);
  const now = (opts.now ?? (() => new Date()))();
  const hit = results.get(token);
  if (hit && now.getTime() - hit.at < RESULT_TTL_MS) return { ...hit.value, cached: true, rpcCalls: 0, cuUsed: 0 };
  const no = notPons.get(token);
  if (no !== undefined && now.getTime() - no < NOT_MONTRA_TTL_MS) throw new TokenCheckError(NOT_MONTRA_MESSAGE, "not-montra", 404);

  const running = inflight.get(token);
  if (running) return running;
  const budget = opts.budget ?? tokenBudget();
  if (!budget.canStart()) throw new TokenChecksPausedError();
  const work = compute(token, budget, now)
    .then((r) => {
      if (r.status === "complete") remember(results, token, { value: r, at: now.getTime() });
      else results.delete(token);
      return r;
    })
    .catch(async (err) => {
      if (err instanceof TokenCheckError && err.kind === "not-montra") remember(notPons, token, now.getTime());
      await budget.flush();
      throw err;
    })
    .finally(() => inflight.delete(token));
  inflight.set(token, work);
  return work;
}

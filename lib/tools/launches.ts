import path from "node:path";
import { plural } from "@/lib/plural";
import { erc20Abi, getAddress, parseAbi, type Address } from "viem";
import { CHAIN_ID, getPublicClient, isRpcConfigured, NATIVE_SYMBOL } from "@/lib/chain";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";
import {
  fmtUnits,
  holderConcentration,
  parseLaunchReceipt,
  rebuildBalances,
  sharePct,
  summarizeCreatorOutflow,
  type HolderConcentration,
  type LaunchReceipt,
  type LaunchRecord,
  type NotALaunch,
} from "@/lib/tools/launch-parse";
import {
  classifyPath,
  DIRECT_PAGE_LIMIT,
  findFromThisAddress,
  findSignedByThisAddress,
  INDEX_LAG,
  mergeFound,
  PATH_INFO,
  SIGNED_SCAN_PAGE_LIMIT,
  type CreatorDefinition,
  type DiscoveryPath,
  type FoundLaunchTx,
  type SignedPathCoverage,
} from "@/lib/tools/launch-discovery";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED, MULTICALL3, PONS, UNISWAP_V4, ZERO_ADDRESS } from "@/lib/tools/launchpads";
import { safeRpcReason } from "@/lib/tools/rpc-errors";
import { parseAddress } from "@/lib/tools/wallet-history";

// Token launches created by a wallet, with basic outcome data. Read-only; RPC only.
//
// Discovery (full history, no Bitquery): see launch-discovery.ts. Every direct Pons launch sends ETH to the
// router or factory, so the provider's transfer index (alchemy_getAssetTransfers) finds the launches the
// wallet sent itself. A full-history eth_getLogs scan would need too many calls on the free plan.
//
// Details: the launch transaction's receipt (TokenLaunched, mint, first curve buy), cached on disk forever.
// Live data: one batched Multicall3 read for each curve's raised quote and unsold tokens, creator balances and token metadata,
// the creator's later token transfers (sells), and holder balances for the newest launches.

/** Launch receipts read per request; more are listed as pending and the result is marked partial. */
const MAX_NEW_RECEIPTS = 150;
/** Receipts read at the same time: kept low so a free RPC plan does not refuse a burst. */
const RECEIPT_CONCURRENCY = 4;
/** Holder concentration is rebuilt from transfers for the newest N launches only. */
const HOLDER_LAUNCH_LIMIT = 5;
/** ...and only when the token has at most this many transfer pages of 1,000. */
const HOLDER_MAX_PAGES = 2;
const MULTICALL_CHUNK = 150;
const NATIVE_DECIMALS = 18;

/** Shown when some launch receipts could not be read because the RPC was busy. */
export const RPC_BUSY_NOTE = "The RPC was busy, so some launch transactions were left for the next request. Try again in a moment for the full list.";

export class LaunchDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LaunchDataError";
  }
}

export type TokenMeta = { name: string | null; symbol: string | null; decimals: number };
type CacheEntry = LaunchRecord | NotALaunch;

const isTxHash = (k: string) => /^0x[0-9a-f]{64}$/.test(k);
const isChecksummed = (k: string) => {
  try {
    return getAddress(k) === k;
  } catch {
    return false;
  }
};

function isCacheEntry(v: unknown): v is CacheEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  if (e.kind === "not-launch") return typeof e.txHash === "string" && typeof e.reason === "string";
  if (e.kind !== "launch") return false;
  const strings = ["launchpad", "txHash", "txFrom", "token", "curve", "deployer", "quoteCurrency", "graduationThresholdRaw", "mintedSupplyRaw", "creatorFirstBuyTokensRaw", "creatorFirstBuyQuoteRaw"];
  return (
    strings.every((k) => typeof e[k] === "string") &&
    typeof e.blockNumber === "number" &&
    (e.launcherCaller === undefined || (typeof e.launcherCaller === "string" && isChecksummed(e.launcherCaller))) &&
    (e.callerReceivedRaw === undefined || typeof e.callerReceivedRaw === "string") &&
    (e.launchSwapsQuoteRaw === undefined || typeof e.launchSwapsQuoteRaw === "string")
  );
}

function isTokenMeta(v: unknown): v is TokenMeta {
  if (typeof v !== "object" || v === null) return false;
  const m = v as Record<string, unknown>;
  return (
    (m.name === null || typeof m.name === "string") &&
    (m.symbol === null || typeof m.symbol === "string") &&
    typeof m.decimals === "number"
  );
}

// Facts that never change: a mined receipt, and a standard token's name/symbol/decimals.
const receiptStore = new JsonChainStore<CacheEntry>({
  filePath: path.join(cacheDir(), "launch-receipts.json"),
  chainId: CHAIN_ID,
  label: "Launch receipt cache",
  isKey: isTxHash,
  isValue: isCacheEntry,
});
const metaStore = new JsonChainStore<TokenMeta>({
  filePath: path.join(cacheDir(), "token-metadata.json"),
  chainId: CHAIN_ID,
  label: "Token metadata cache",
  isKey: isChecksummed,
  isValue: isTokenMeta,
});

export type LaunchInfo = {
  token: Address;
  name: string | null;
  symbol: string | null;
  launchpad: string;
  launchedAt: string | null;
  launchBlock: number;
  txHash: string;
  /** The token's Pons bonding curve. */
  curve: Address;
  /** Where this launch was found: the full-history transaction index of our RPC provider. */
  source: "rpc-full-history";
  /** Wallet that sent the launch transaction (equals the requested address for direct launches). */
  txFrom: Address;
  /** How this launch was found, and which address counts as its creator. */
  discovery: {
    path: DiscoveryPath;
    creatorDefinition: CreatorDefinition;
    description: string;
    /** Wallet that signed the launch transaction. */
    signer: Address;
    /** Address that sent ETH to the launcher (the signer for direct launches). */
    launcherCaller: Address;
    /** Tokens the other of the two (signer or caller) received in the launch transaction, when they differ. */
    otherAddressFirstBuy: { address: Address; tokens: string; shareOfSupplyPct: number | null } | null;
  };
  /** Total supply minted at launch (token units). */
  supply: string;
  creatorFirstBuy: { tokens: string; quoteSpent: string; quoteSymbol: string; shareOfSupplyPct: number | null } | null;
  creatorAfterLaunch: {
    /** Tokens sent to the pool or a Uniswap router (sells). */
    soldTokens: string;
    soldShareOfFirstBuyPct: number | null;
    sellCount: number;
    firstSellAt: string | null;
    /** Tokens sent to any other address (could be another wallet of the creator). */
    movedOutTokens: string;
    currentBalance: string | null;
    currentShareOfSupplyPct: number | null;
  } | null;
  /** The bonding curve now: quote raised toward graduation, and whether the token has graduated. */
  curveState: {
    quoteSymbol: string;
    raised: string;
    threshold: string;
    progressPct: number | null;
    /** True when the curve holds no tokens and no quote any more: it graduated to its Uniswap v4 pool. */
    graduated: boolean;
  } | null;
  holders:
    | ({ status: "computed"; transfersScanned: number } & HolderConcentration)
    | { status: "skipped" | "too-many-transfers" | "unavailable"; reason: string };
};

export type LaunchesResult = {
  address: Address;
  chainId: number;
  launchpadsChecked: string[];
  launchpadsNotChecked: string[];
  coverage: {
    /** True only when every launch transaction found on the checked launchpads was read in full. */
    completeForCheckedLaunchpads: boolean;
    /** Always false for now: other Robinhood Chain launchpads are not checked yet. */
    allLaunchpadsChecked: boolean;
    source: "rpc-full-history";
    /** Bitquery is not used: its window is a few days and the full RPC index already covers it. */
    bitqueryWindowUsed: false;
    launchTransactionsFound: number;
    /** Discovery paths checked, and whether each read everything it needed. */
    discoveryPaths: {
      fromThisAddress: { complete: boolean; description: string };
      signedByThisAddress: SignedPathCoverage & { description: string };
    };
    launchesByPath: Partial<Record<DiscoveryPath, number>>;
    launchesDetailed: number;
    launchesPending: number;
  };
  launchCount: number;
  launches: LaunchInfo[];
  /** Launch transactions found but not read yet in this request (budget); call again to fill them in. */
  pendingTxHashes: string[];
  rpcCalls: number;
  limitations: string[];
  fetchedAt: string;
};

type AssetTransfer = {
  hash: string;
  from: string;
  to: string | null;
  blockNum: string;
  rawContract?: { value: string | null; address: string | null };
  metadata?: { blockTimestamp?: string };
};

type Ctx = { calls: number };

async function getAssetTransfers(
  ctx: Ctx,
  params: Record<string, unknown>,
  maxPages: number,
): Promise<{ transfers: AssetTransfer[]; truncated: boolean }> {
  const client = getPublicClient();
  const transfers: AssetTransfer[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    ctx.calls++;
    const res = (await client.request({
      // Provider-specific method (Alchemy); not in viem's standard method types.
      method: "alchemy_getAssetTransfers" as "eth_chainId",
      params: [{ fromBlock: "0x0", toBlock: "latest", maxCount: "0x3e8", withMetadata: true, ...params, ...(pageKey ? { pageKey } : {}) }] as unknown as undefined,
    })) as unknown as { transfers: AssetTransfer[]; pageKey?: string };
    transfers.push(...res.transfers);
    pageKey = res.pageKey;
    if (!pageKey) return { transfers, truncated: false };
  }
  return { transfers, truncated: true };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function readReceipt(ctx: Ctx, hash: string): Promise<LaunchReceipt> {
  ctx.calls++;
  const r = await getPublicClient().getTransactionReceipt({ hash: hash as `0x${string}` });
  return {
    transactionHash: r.transactionHash.toLowerCase(),
    blockNumber: Number(r.blockNumber),
    from: r.from,
    to: r.to,
    status: r.status,
    logs: r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })),
  };
}

const multicallEthAbi = parseAbi(["function getEthBalance(address addr) view returns (uint256 balance)"]);

type Read = { address: Address; abi: typeof erc20Abi | typeof multicallEthAbi; functionName: string; args?: readonly unknown[] };

/** Batched reads through Multicall3; failures come back as null per call. */
async function multicall(ctx: Ctx, reads: Read[]): Promise<(unknown | null)[]> {
  const client = getPublicClient();
  const results: (unknown | null)[] = [];
  for (let i = 0; i < reads.length; i += MULTICALL_CHUNK) {
    const chunk = reads.slice(i, i + MULTICALL_CHUNK);
    ctx.calls++;
    const res = await client.multicall({
      contracts: chunk as Parameters<typeof client.multicall>[0]["contracts"],
      multicallAddress: MULTICALL3,
      allowFailure: true,
      batchSize: 0, // one eth_call per chunk
    });
    for (const r of res) results.push(r.status === "success" ? r.result : null);
  }
  return results;
}

/**
 * The launch made by one transaction, from the receipt cache or one receipt read (then cached). The creator
 * is the wallet that signed the transaction. Returns NotALaunch when the transaction did not launch a token
 * on a checked launchpad. Used by early-buyers.ts to find a launch from its token. Throws on RPC failure.
 */
export async function loadLaunchRecord(ctx: { calls: number }, txHash: string): Promise<LaunchRecord | NotALaunch> {
  const hash = txHash.toLowerCase();
  const hit = receiptStore.get(hash);
  if (hit) return hit;
  const receipt = await readReceipt(ctx, hash);
  let entry: LaunchRecord | NotALaunch = { kind: "not-launch", txHash: hash, reason: "no checked launchpad" };
  for (const pad of LAUNCHPADS) {
    entry = parseLaunchReceipt(receipt, pad, getAddress(receipt.from));
    if (entry.kind === "launch") break;
  }
  receiptStore.set(hash, entry);
  await receiptStore.flush();
  return entry;
}

/** Token name, symbol and decimals from the metadata cache only (no call); null when unknown. */
export function cachedTokenMeta(token: Address): TokenMeta | null {
  return metaStore.get(token) ?? null;
}

/** Saves a standard token's name, symbol and decimals (they never change) to the metadata cache. */
export async function saveTokenMeta(token: Address, meta: TokenMeta): Promise<void> {
  metaStore.set(token, meta);
  await metaStore.flush();
}

/** Token decimals from the metadata cache only (no call); null when unknown. */
export function cachedTokenDecimals(token: Address): number | null {
  return metaStore.get(token)?.decimals ?? null;
}

export type DiscoveredLaunch = LaunchRecord & { timestamp: string | null; padName: string; found: FoundLaunchTx; path: DiscoveryPath };

export type DiscoveredLaunches = {
  /** Every launch transaction found (some may turn out not to be launches once read). */
  found: FoundLaunchTx[];
  /** Launches read from receipts (cache or RPC), newest first. */
  records: DiscoveredLaunch[];
  /** Launch transactions found but not read in this request (receipt budget). */
  pending: string[];
  /** True when some receipts were left in `pending` because the RPC refused or dropped the request. */
  rpcBusy: boolean;
  notLaunches: number;
  discoveryTruncated: boolean;
  signedCoverage: SignedPathCoverage;
  /** explorer-logs: TokenLaunched events naming this wallet as deployer; transfers: ETH sent into Pons (fallback). */
  discoverySource: "explorer-logs" | "transfers";
};

/**
 * Steps 1-2 of findLaunchesByCreator: discovery over full history, then launch details from receipts (cached
 * forever). With `newestFirst`, uncached receipts are read newest first, so a small budget covers the latest
 * launches; with `readNewest`, only receipts among the newest K launch transactions are read at all (older
 * unread ones are left in `pending`). Throws LaunchDataError on RPC failure.
 */
export async function discoverLaunchRecords(
  ctx: Ctx,
  address: Address,
  opts: { maxNewReceipts: number; newestFirst?: boolean; readNewest?: number },
): Promise<DiscoveredLaunches> {
  // 1. Discovery (full history): transfers from this address into the launcher, and launch transactions this
  // address signed that reached the launcher through another address. Duplicates are merged by hash.
  let direct: { found: FoundLaunchTx[]; truncated: boolean; source: "explorer-logs" | "transfers" };
  try {
    direct = await findFromThisAddress(ctx, address);
  } catch (err) {
    throw new LaunchDataError(`Could not list the wallet's launch transactions from the RPC: ${safeRpcReason(err)}`);
  }
  // The explorer's logs name the deployer, so launches this wallet made through a contract are already in them.
  const signed =
    direct.source === "explorer-logs"
      ? {
          found: [],
          coverage: { complete: true, transactionsScanned: 0, scannedThroughBlock: -1, launcherIndexRows: 0, launcherIndexCheckedThroughBlock: -1, error: null },
        }
      : await findSignedByThisAddress(ctx, address);
  const found = mergeFound(direct.found, signed.found);
  const discoveryTruncated = direct.truncated;

  // Receipts are parsed for the signer and, when another address called the launcher, for that caller too.
  const needsRead = (f: FoundLaunchTx) => {
    const e = receiptStore.get(f.hash);
    if (!e) return true;
    if (e.kind !== "launch") return false;
    const caller = f.caller;
    return caller !== e.txFrom && e.launcherCaller !== caller;
  };

  // 2. Launch details from receipts (cached forever), within a per-request budget.
  const uncached = found.filter(needsRead);
  if (opts.newestFirst) uncached.sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? ""));
  const newest =
    opts.readNewest === undefined
      ? null
      : new Set([...found].sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? "")).slice(0, opts.readNewest).map((f) => f.hash));
  const eligible = newest ? uncached.filter((f) => newest.has(f.hash)) : uncached;
  const toRead = eligible.slice(0, opts.maxNewReceipts);
  const reading = new Set(toRead.map((f) => f.hash));
  const pending = uncached.filter((f) => !reading.has(f.hash)).map((f) => f.hash);
  // A receipt that cannot be read (a busy or rate-limited RPC) does not fail the whole section: it is left in
  // `pending`, the result is marked partial, and the next request reads it. After the first failure no new reads
  // start, since the RPC is likely to refuse them too. Only when nothing could be read and nothing is cached is
  // the section an error.
  let firstError: unknown = null;
  let readOk = 0;
  await mapLimit(toRead, RECEIPT_CONCURRENCY, async (f) => {
    if (firstError !== null) return void pending.push(f.hash);
    try {
      const receipt = await readReceipt(ctx, f.hash);
      receiptStore.set(f.hash, parseLaunchReceipt(receipt, f.pad, getAddress(receipt.from), f.caller));
      readOk++;
    } catch (err) {
      firstError ??= err;
      pending.push(f.hash);
    }
  });
  await receiptStore.flush();
  if (firstError !== null && readOk === 0 && !found.some((f) => receiptStore.get(f.hash))) {
    throw new LaunchDataError(`Could not read launch transactions from the RPC: ${safeRpcReason(firstError)}`);
  }

  const records: DiscoveredLaunch[] = [];
  let notLaunches = 0;
  for (const f of found) {
    const entry = receiptStore.get(f.hash);
    if (!entry || (entry.kind === "launch" && pending.includes(f.hash))) continue;
    if (entry.kind === "launch") {
      records.push({ ...entry, timestamp: f.timestamp, padName: f.pad.name, found: f, path: classifyPath(f, entry.txFrom, address) });
    } else notLaunches++;
  }
  records.sort((a, b) => b.blockNumber - a.blockNumber);

  return { found, records, pending, rpcBusy: firstError !== null, notLaunches, discoveryTruncated, signedCoverage: signed.coverage, discoverySource: direct.source };
}

const quoteSymbolOf = (quote: Address) => (quote === ZERO_ADDRESS ? NATIVE_SYMBOL : quote);

/** Finds the token launches created by `input` on the checked launchpads. Throws LaunchDataError on RPC failure. */
export async function findLaunchesByCreator(input: string): Promise<LaunchesResult> {
  const address = parseAddress(input);
  if (!isRpcConfigured) throw new LaunchDataError("ROBINHOOD_RPC_URL is not set.");
  const ctx: Ctx = { calls: 0 };
  const limitations: string[] = [];
  const { found, records, pending, rpcBusy, notLaunches, discoveryTruncated, signedCoverage: signed, discoverySource } = await discoverLaunchRecords(ctx, address, {
    maxNewReceipts: MAX_NEW_RECEIPTS,
  });

  // 3. One batched read: token metadata (if not cached), current pool price, creator's current balance.
  const needMeta = [...new Set(records.map((r) => r.token))].filter((t) => !metaStore.get(t));
  const reads: Read[] = [];
  for (const t of needMeta) {
    reads.push({ address: t, abi: erc20Abi, functionName: "name" });
    reads.push({ address: t, abi: erc20Abi, functionName: "symbol" });
    reads.push({ address: t, abi: erc20Abi, functionName: "decimals" });
  }
  for (const r of records) {
    reads.push({ address: r.token, abi: erc20Abi, functionName: "balanceOf", args: [address] });
    // The curve's raised quote (native ETH through Multicall3, or the quote token) and its unsold tokens.
    reads.push(
      r.quoteCurrency === ZERO_ADDRESS
        ? { address: MULTICALL3, abi: multicallEthAbi, functionName: "getEthBalance", args: [r.curve] }
        : { address: r.quoteCurrency, abi: erc20Abi, functionName: "balanceOf", args: [r.curve] },
    );
    reads.push({ address: r.token, abi: erc20Abi, functionName: "balanceOf", args: [r.curve] });
  }
  let readResults: (unknown | null)[] = [];
  let liveReadsOk = true;
  try {
    readResults = await multicall(ctx, reads);
  } catch (err) {
    liveReadsOk = false;
    limitations.push(`Current prices, balances and token names could not be read (${safeRpcReason(err)}).`);
  }
  if (liveReadsOk) {
    needMeta.forEach((t, i) => {
      const [name, symbol, decimals] = readResults.slice(i * 3, i * 3 + 3);
      if (typeof decimals === "number") {
        metaStore.set(t, { name: typeof name === "string" ? name : null, symbol: typeof symbol === "string" ? symbol : null, decimals });
      }
    });
    await metaStore.flush();
  }
  const liveOffset = needMeta.length * 3;

  // 4. The creator's later transfers of the launched tokens (sells), full history.
  const outflowByToken = new Map<string, (AssetTransfer & { rawValue: bigint })[]>();
  let outflowOk = records.length === 0;
  if (records.length > 0) {
    try {
      const tokens = [...new Set(records.map((r) => r.token))];
      let truncated = false;
      for (let i = 0; i < tokens.length; i += 100) {
        const res = await getAssetTransfers(
          ctx,
          { fromAddress: address, contractAddresses: tokens.slice(i, i + 100), category: ["erc20"] },
          3,
        );
        truncated ||= res.truncated;
        for (const t of res.transfers) {
          const token = t.rawContract?.address ? getAddress(t.rawContract.address) : null;
          if (!token || !t.to) continue;
          const list = outflowByToken.get(token) ?? [];
          list.push({ ...t, rawValue: BigInt(t.rawContract?.value ?? "0x0") });
          outflowByToken.set(token, list);
        }
      }
      outflowOk = true;
      if (truncated) limitations.push("The creator has more token transfers than one request reads; sells may be undercounted.");
    } catch (err) {
      limitations.push(`The creator's later token transfers could not be read (${safeRpcReason(err)}), so sells are unknown.`);
    }
  }

  // 5. Holder concentration for the newest launches only (rebuilt from every transfer of the token).
  const holdersByToken = new Map<string, LaunchInfo["holders"]>();
  for (const r of records.slice(0, HOLDER_LAUNCH_LIMIT)) {
    try {
      const res = await getAssetTransfers(ctx, { contractAddresses: [r.token], category: ["erc20"] }, HOLDER_MAX_PAGES);
      if (res.truncated) {
        holdersByToken.set(r.token, {
          status: "too-many-transfers",
          reason: `More than ${HOLDER_MAX_PAGES * 1000} transfers; holders are not rebuilt to keep RPC calls low.`,
        });
        continue;
      }
      const balances = rebuildBalances(
        res.transfers
          .filter((t) => t.to)
          .map((t) => ({ from: t.from, to: t.to as string, rawValue: BigInt(t.rawContract?.value ?? "0x0") })),
      );
      const pad = LAUNCHPADS.find((p) => p.id === r.launchpad);
      holdersByToken.set(r.token, {
        status: "computed",
        transfersScanned: res.transfers.length,
        ...holderConcentration(
          balances,
          BigInt(r.mintedSupplyRaw),
          [r.curve, UNISWAP_V4.poolManager, ...(pad ? [pad.hook, ...pad.launchers, ...pad.contracts.map((c) => c.address)] : [])],
          UNISWAP_V4.poolManager,
        ),
      });
    } catch (err) {
      holdersByToken.set(r.token, { status: "unavailable", reason: safeRpcReason(err) });
    }
  }

  // 6. Assemble.
  const tradingContracts = [UNISWAP_V4.poolManager, ...UNISWAP_V4.universalRouters, ...LAUNCHPADS.flatMap((p) => [...p.launchers, ...p.contracts.map((c) => c.address)])];
  const launches: LaunchInfo[] = records.map((r, i) => {
    const meta = metaStore.get(r.token);
    const decimals = meta?.decimals ?? 18;
    const supply = BigInt(r.mintedSupplyRaw);
    const info = PATH_INFO[r.path];
    const caller = r.found.caller;
    const signerTokens = BigInt(r.creatorFirstBuyTokensRaw);
    const callerTokens = caller !== r.txFrom && r.callerReceivedRaw !== undefined ? BigInt(r.callerReceivedRaw) : BigInt(0);
    // The creator is the caller only for "called-by-this-address"; otherwise the signer.
    const creatorIsCaller = info.creatorDefinition === "caller";
    const firstBuy = creatorIsCaller ? callerTokens : signerTokens;
    const quoteRaw = creatorIsCaller ? BigInt(r.launchSwapsQuoteRaw ?? "0") : BigInt(r.creatorFirstBuyQuoteRaw);
    const other = caller === r.txFrom ? null : creatorIsCaller ? { address: r.txFrom, raw: signerTokens } : { address: caller, raw: callerTokens };
    const quoteSymbol = quoteSymbolOf(r.quoteCurrency);
    const quoteDecimals = r.quoteCurrency === ZERO_ADDRESS ? NATIVE_DECIMALS : 18;

    const balance = liveReadsOk ? (readResults[liveOffset + i * 3] as bigint | null) : null;
    const raised = liveReadsOk ? (readResults[liveOffset + i * 3 + 1] as bigint | null) : null;
    const curveTokens = liveReadsOk ? (readResults[liveOffset + i * 3 + 2] as bigint | null) : null;
    const threshold = BigInt(r.graduationThresholdRaw);

    const outflow = outflowOk
      ? summarizeCreatorOutflow(
          (outflowByToken.get(r.token) ?? [])
            .filter((t) => t.hash.toLowerCase() !== r.txHash)
            .map((t) => ({ from: t.from, to: t.to as string, rawValue: t.rawValue, timestamp: t.metadata?.blockTimestamp ?? null })),
          [...tradingContracts, r.curve],
        )
      : null;

    return {
      token: r.token,
      name: meta?.name ?? null,
      symbol: meta?.symbol ?? null,
      launchpad: r.padName,
      launchedAt: r.timestamp,
      launchBlock: r.blockNumber,
      txHash: r.txHash,
      curve: r.curve,
      source: "rpc-full-history",
      txFrom: r.txFrom,
      discovery: {
        path: r.path,
        creatorDefinition: info.creatorDefinition,
        description: info.description,
        signer: r.txFrom,
        launcherCaller: caller,
        otherAddressFirstBuy: other ? { address: other.address, tokens: fmtUnits(other.raw, decimals), shareOfSupplyPct: sharePct(other.raw, supply) } : null,
      },
      supply: fmtUnits(supply, decimals),
      creatorFirstBuy:
        firstBuy > BigInt(0)
          ? {
              tokens: fmtUnits(firstBuy, decimals),
              quoteSpent: fmtUnits(quoteRaw, quoteDecimals),
              quoteSymbol,
              shareOfSupplyPct: sharePct(firstBuy, supply),
            }
          : null,
      creatorAfterLaunch: outflow
        ? {
            soldTokens: fmtUnits(outflow.soldRaw, decimals),
            soldShareOfFirstBuyPct: firstBuy > BigInt(0) ? sharePct(outflow.soldRaw, firstBuy) : null,
            sellCount: outflow.sellCount,
            firstSellAt: outflow.firstSellAt?.replace(".000Z", "Z") ?? null,
            movedOutTokens: fmtUnits(outflow.movedOutRaw, decimals),
            currentBalance: typeof balance === "bigint" ? fmtUnits(balance, decimals) : null,
            currentShareOfSupplyPct: typeof balance === "bigint" ? sharePct(balance, supply) : null,
          }
        : null,
      curveState:
        raised === null || curveTokens === null
          ? null
          : {
              quoteSymbol,
              raised: fmtUnits(raised, quoteDecimals),
              threshold: fmtUnits(threshold, quoteDecimals),
              progressPct: threshold > BigInt(0) ? Math.min(100, sharePct(raised, threshold) ?? 0) : null,
              graduated: raised === BigInt(0) && curveTokens === BigInt(0),
            },
      holders:
        holdersByToken.get(r.token) ??
        ({ status: "skipped", reason: `Holder concentration is only computed for the ${HOLDER_LAUNCH_LIMIT} newest launches, to keep RPC calls low.` } as const),
    };
  });

  // Coverage and limitations: never present a partial list as complete.
  const sc = signed;
  const complete = !discoveryTruncated && pending.length === 0 && sc.complete;
  const byPath: Partial<Record<DiscoveryPath, number>> = {};
  for (const r of records) byPath[r.path] = (byPath[r.path] ?? 0) + 1;
  limitations.unshift(
    `Only ${LAUNCHPADS.map((p) => p.name).join(", ")} (V2) is checked. Launches on other Robinhood Chain launchpads (${LAUNCHPADS_NOT_CHECKED.join(", ")}) are not included, so this is not the wallet's complete launch history.`,
    ...(discoverySource === "explorer-logs"
      ? [
          "Launches are found over full chain history from the transactions this address sent to the Pons router or factory to launch a token (read from the Robinhood Chain explorer's transaction index).",
          "Still not found: launches this address made through another contract (an aggregator, a bot or a smart wallet), and launches another wallet of the same person made (each wallet is checked on its own).",
        ]
      : [
          `Launches are found over full chain history from the ${NATIVE_SYMBOL} this address sent into the Pons router or factory (every direct Pons launch carries ${NATIVE_SYMBOL}). The explorer's log index was not available, so this slower fallback was used.`,
          "Still not found: launches this address made through another contract (an aggregator, a bot or a smart wallet), and launches another wallet of the same person made (each wallet is checked on its own).",
        ]),
  );
  if (discoveryTruncated) {
    limitations.push(
      discoverySource === "explorer-logs"
        ? "The wallet has more transactions than one request reads from the explorer; its oldest launches may be missing. The list is partial."
        : `The wallet has more than ${DIRECT_PAGE_LIMIT} transfers into the launchpad; only the first ${DIRECT_PAGE_LIMIT} were read. The list is partial.`,
    );
  }
  if (discoverySource === "explorer-logs") {
    limitations.push("Launches from the last few seconds may only appear on the next request, because the explorer indexes new blocks with a short delay.");
  } else if (sc.error) {
    limitations.push(`${sc.error} The list is partial.`);
  } else if (!sc.complete) {
    limitations.push(
      `Launches signed through a contract were checked through block ${sc.scannedThroughBlock} only (at most ${SIGNED_SCAN_PAGE_LIMIT} signed transactions per request). The list is partial; call again to continue.`,
    );
  } else {
    limitations.push(`Launches made through a contract in the last ~${INDEX_LAG} blocks (a few seconds) may only appear on the next request.`);
  }
  if (pending.length > 0) {
    limitations.push(
      `${plural(pending.length, "launch transaction")} ${pending.length === 1 ? "was" : "were"} found but not read in this request (limit ${MAX_NEW_RECEIPTS} per request). The list is partial; call again and the cached part grows until it is complete.`,
    );
  }
  if (rpcBusy) limitations.push(RPC_BUSY_NOTE);
  if (notLaunches > 0) {
    limitations.push(`${plural(notLaunches, "transaction")} to the launchpad ${notLaunches === 1 ? "was not a launch" : "were not launches"} (failed, or an ordinary buy) and ${notLaunches === 1 ? "is" : "are"} excluded.`);
  }
  limitations.push(
    `Share of supply uses the amount minted at launch (1 billion tokens on Pons). The first buy is what the creator bought on the bonding curve in the launch transaction, fees included; amounts are in ${NATIVE_SYMBOL} (or the curve's quote token), not USD.`,
    `Curve progress is the quote the bonding curve holds now, against the amount that graduates the token to its Uniswap v4 pool (${PONS.graduationEth} ${NATIVE_SYMBOL} for ${NATIVE_SYMBOL}-quoted tokens). A curve with no tokens and no quote left is shown as graduated.`,
    "After the launch, the creator's transfers to the token's bonding curve, the Uniswap pool, Uniswap routers or the Pons contracts count as sells. Tokens the creator moved to another wallet may be sold from there and are not followed.",
    "An optional data source that covers only a few recent days is not used here; the full-history RPC index is used instead.",
  );

  return {
    address,
    chainId: CHAIN_ID,
    launchpadsChecked: LAUNCHPADS.map((p) => p.name),
    launchpadsNotChecked: LAUNCHPADS_NOT_CHECKED,
    coverage: {
      completeForCheckedLaunchpads: complete,
      allLaunchpadsChecked: false,
      source: "rpc-full-history",
      bitqueryWindowUsed: false,
      launchTransactionsFound: found.length,
      discoveryPaths: {
        fromThisAddress: {
          complete: !discoveryTruncated,
          description:
            discoverySource === "explorer-logs"
              ? "launch transactions this address sent to the Pons router or factory (explorer transaction index)"
              : `${NATIVE_SYMBOL} sent into the Pons router or factory by this address`,
        },
        signedByThisAddress: { ...sc, description: "launch transactions signed by this address in which another address called the launcher" },
      },
      launchesByPath: byPath,
      launchesDetailed: records.length,
      launchesPending: pending.length,
    },
    launchCount: records.length,
    launches,
    pendingTxHashes: pending,
    rpcCalls: ctx.calls,
    limitations,
    fetchedAt: new Date().toISOString(),
  };
}

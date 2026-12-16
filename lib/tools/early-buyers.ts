import path from "node:path";
import { plural } from "@/lib/plural";

/** "2026-12-11T18:27:41.505Z" -> "11 Dec 2026, 18:27 UTC" (plain text for limitations). */
function utcText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "earlier";
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}
import { formatUnits, getAddress, type Address } from "viem";
import { CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import {
  analyzeLinks,
  classifyBuy,
  codeSizeCallData,
  extractBuys,
  needsCodeSize,
  parseCodeSizes,
  parseTokenRows,
  sharedFunderCandidates,
  type BuyerDraft,
  type BuyerLinks,
  type FanOut,
  type ParsedRow,
  type RecipientType,
  type SharedFunder,
  type TokenRow,
  type TxSigner,
  type WalletFunders,
  NOT_A_LINK,
} from "@/lib/tools/early-buyers-parse";
import { fmtNative, HIGH_FAN_OUT } from "@/lib/tools/funding-parse";
import { flushFirstFunders, getFirstFunders, getFunderFanOut, getNativeRecipientsUntil, hasCachedFirstFunders, type Ctx } from "@/lib/tools/funding";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";
import { cachedTokenDecimals, loadLaunchRecord } from "@/lib/tools/launches";
import { LAUNCHPADS, MULTICALL3, UNISWAP_V4 } from "@/lib/tools/launchpads";
import { safeRpcReason } from "@/lib/tools/rpc-errors";
import { parseAddress } from "@/lib/tools/wallet-history";

// Early buyers of a token launch, and whether they are linked to the creator. Read-only; RPC only; facts only.
//
// Buyers: the token's transfers from the Uniswap v4 PoolManager (one indexed call per 1,000 transfers, from
// the launch block). A buy's recipient is the buyer when it is a wallet; when it is a contract (router,
// aggregator, smart wallet) the buyer is the wallet that signed the transaction. Signers: one transaction read
// per distinct buy transaction. Contract or wallet: one batched code-size read for all unclear recipients.
//
// Links (cheap calls only, all reused from the funding module and its disk caches):
//  - each wallet's first ETH funder (1 call per wallet, cached forever),
//  - the creator's outgoing ETH up to the last early buy (1 call),
//  - fan-out of funders shared by 2+ wallets (1 call each), so busy funders (bridges, exchanges, routers that
//    sent ETH to 100+ addresses) are reported as "shared high-volume funder (not a link)".
//
// A complete result for a launch older than the early window never changes, so it is cached on disk.

export const DEFAULT_MAX_BUYERS = 20;
/** Buys later than this after the launch are not "early". Launches younger than this are never cached. */
export const EARLY_WINDOW_SECONDS = 3600;
const ROWS_PER_PAGE = 1000;
const MAX_SCAN_PAGES = 3;
const MAX_SIGNER_LOOKUPS = 40;
const LOOKUP_CONCURRENCY = 8;
const MAX_FUNDING_LOOKUPS = 25;
const MAX_FANOUT_LOOKUPS = 10;

export class EarlyBuyersError extends Error {
  /** HTTP status for the API: 400 bad request, 404 not a launch, 502 RPC failure, 503 not configured. */
  readonly status: 400 | 404 | 502 | 503;
  constructor(message: string, status: 400 | 404 | 502 | 503 = 502) {
    super(message);
    this.status = status;
    this.name = "EarlyBuyersError";
  }
}

/** What getEarlyBuyers needs about a launch (a LaunchRecord from launches.ts has all of it). */
export type EarlyBuyerLaunch = {
  token: Address;
  txHash: string;
  blockNumber: number;
  /** Wallet that signed the launch transaction. */
  txFrom: Address;
  mintedSupplyRaw: string;
  /** The token's Pons bonding curve: buys are transfers out of it (and, after graduation, out of the pool). */
  curve: Address;
};

export type EarlyBuyer = {
  rank: number;
  /** The buyer: the recipient when it is a wallet, or the transaction signer when the recipient is a contract. */
  wallet: Address;
  isCreator: boolean;
  firstBuy: {
    txHash: string;
    block: number;
    blocksAfterLaunch: number;
    time: string | null;
    secondsAfterLaunch: number | null;
    /** Tokens the buyer received in its first buy transaction. */
    tokens: string;
    shareOfSupplyPct: number | null;
  };
  /** Address the pool sent the tokens to, and what it is. */
  recipient: Address;
  recipientType: RecipientType;
  recipientLabel: string | null;
  /** Wallet that signed the buy transaction (differs from `wallet` when a contract was used or someone else paid). */
  signer: Address;
  /** Where a contract recipient forwarded the tokens in the same transaction. */
  deliveredTo: Address | null;
  funding:
    | { status: "found"; firstFunder: Address; firstFundingNative: string; firstLargerFunder: Address | null }
    | { status: "no-incoming-native" | "not-checked" };
  links: BuyerLinks;
};

export type EarlyBuyersResult = {
  token: Address;
  chainId: number;
  launch: { txHash: string; block: number; launchedAt: string | null; creator: Address; supply: string };
  definition: { maxBuyers: number; earlyWindowSeconds: number; highFanOutThreshold: number };
  status: "complete" | "partial";
  coverage: {
    /** Why the buyer list ends: N buyers found, the early window ended, or every transfer so far was read. */
    selection: "first-n-buyers-found" | "early-window-ended" | "all-transfers-read" | "scan-budget-reached" | "signer-budget-reached";
    launchStillInEarlyWindow: boolean;
    transfersScanned: number;
    signerLookups: number;
    recipientsWithUnknownType: number;
    fundingChecked: number;
    fundingNotChecked: number;
    creatorNativeTransfersChecked: boolean;
    creatorNativeTransfersIsLowerBound: boolean;
    fanOutChecked: number;
    fanOutNotChecked: number;
  };
  counts: ReturnType<typeof analyzeLinks>["counts"];
  sharesOfSupplyPct: ReturnType<typeof analyzeLinks>["sharesOfSupplyPct"];
  buyers: EarlyBuyer[];
  sharedFunders: SharedFunder[];
  observations: string[];
  limitations: string[];
  source: "rpc-full-history";
  cached: boolean;
  rpcCalls: number;
  fetchedAt: string;
};

/** Bump when the stored shape or the analysis changes: older cache entries are then ignored and recomputed. */
const SCHEMA_VERSION = 1;
type Stored = Omit<EarlyBuyersResult, "cached" | "rpcCalls" | "fetchedAt"> & { computedAt: string; schemaVersion: number };

const isChecksummed = (k: string) => {
  try {
    return getAddress(k) === k;
  } catch {
    return false;
  }
};

function isStored(v: unknown): v is Stored {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return (
    s.schemaVersion === SCHEMA_VERSION &&
    typeof s.token === "string" &&
    s.status === "complete" &&
    Array.isArray(s.buyers) &&
    Array.isArray(s.sharedFunders) &&
    Array.isArray(s.observations) &&
    Array.isArray(s.limitations) &&
    typeof s.counts === "object" && s.counts !== null &&
    typeof s.sharesOfSupplyPct === "object" && s.sharesOfSupplyPct !== null &&
    typeof s.launch === "object" && s.launch !== null &&
    typeof s.computedAt === "string"
  );
}

const store = new JsonChainStore<Stored>({
  filePath: path.join(cacheDir(), "early-buyers.json"),
  chainId: CHAIN_ID,
  label: "Early-buyer cache",
  isKey: isChecksummed,
  isValue: isStored,
});

const KNOWN_CONTRACTS = new Map<string, string>([
  [UNISWAP_V4.poolManager.toLowerCase(), "Uniswap v4 PoolManager"],
  ...UNISWAP_V4.universalRouters.map((r) => [r.toLowerCase(), "Uniswap UniversalRouter"] as [string, string]),
  ...LAUNCHPADS.flatMap((p) => [
    [p.launcher.toLowerCase(), `${p.name} router`] as [string, string],
    [p.factory.toLowerCase(), `${p.name} factory`] as [string, string],
    [p.hook.toLowerCase(), `${p.name} hook`] as [string, string],
    ...p.contracts.map((c) => [c.address.toLowerCase(), c.label] as [string, string]),
  ]),
  [MULTICALL3.toLowerCase(), "Multicall3"],
]);

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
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

type Page = { rows: TokenRow[]; pageKey?: string };

async function tokenTransfers(ctx: Ctx, token: Address, fromBlock: number, pageKey?: string): Promise<Page> {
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

async function txSigner(ctx: Ctx, hash: string): Promise<TxSigner> {
  ctx.calls++;
  const tx = (await getPublicClient().request({ method: "eth_getTransactionByHash", params: [hash as `0x${string}`] })) as
    | { from?: string; to?: string | null }
    | null;
  if (!tx?.from) throw new Error("transaction not found");
  return { from: getAddress(tx.from), to: tx.to ? getAddress(tx.to) : null };
}

async function codeSizes(ctx: Ctx, addresses: Address[]): Promise<Map<Address, number> | null> {
  ctx.calls++;
  try {
    const result = (await getPublicClient().request({
      method: "eth_call",
      params: [{ data: codeSizeCallData(addresses) }, "latest"],
    })) as string;
    const sizes = parseCodeSizes(result, addresses.length);
    return sizes ? new Map(addresses.map((a, i) => [a, sizes[i]])) : null;
  } catch {
    return null;
  }
}

const secondsBetween = (a: string | null, b: string | null) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 1000) : null);

/** Collects the first N distinct buyers. Reads more transfer pages, signers and code sizes only as needed. */
async function collectBuyers(ctx: Ctx, launch: EarlyBuyerLaunch, maxBuyers: number, firstPage: Page | null) {
  const creator = launch.txFrom;
  const excluded = [UNISWAP_V4.poolManager, ...LAUNCHPADS.flatMap((p) => [p.hook, ...p.launchers, ...p.contracts.map((c) => c.address)])];
  const rows: ParsedRow[] = [];
  let pageKey: string | undefined;
  let pages = 0;
  let transfersScanned = 0;
  const addPage = (p: Page) => {
    pages++;
    transfersScanned += p.rows.length;
    rows.push(...parseTokenRows(p.rows));
    rows.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    pageKey = p.pageKey;
  };
  addPage(firstPage ?? (await tokenTransfers(ctx, launch.token, launch.blockNumber)));

  const launchRow = rows.find((r) => r.txHash === launch.txHash);
  const launchedAt = launchRow?.time ?? null;
  const windowEndMs = launchedAt ? Date.parse(launchedAt) + EARLY_WINDOW_SECONDS * 1000 : null;

  const txs = new Map<string, TxSigner>();
  const sizes = new Map<Address, number>();
  const checkedForCode = new Set<Address>();
  let signerLookups = 0;
  const buyers = new Map<Address, BuyerDraft>();
  let selection: EarlyBuyersResult["coverage"]["selection"] | null = null;
  let idx = 0;

  while (!selection) {
    const buys = extractBuys(rows, launch.curve, excluded);
    for (; idx < buys.length && !selection; idx++) {
      if (buyers.size >= maxBuyers) {
        selection = "first-n-buyers-found";
        break;
      }
      const b = buys[idx];
      if (windowEndMs !== null && b.time && Date.parse(b.time) > windowEndMs) {
        selection = "early-window-ended";
        break;
      }
      // A wallet that already bought: no lookup needed (only its first buy is reported).
      const known = buyers.get(b.recipient);
      if (known && known.recipientType !== "contract") {
        if (known.txHash === b.txHash) known.amountRaw += b.amountRaw;
        continue;
      }
      if (!txs.has(b.txHash)) {
        // Read the transactions of the next buys that can still add a buyer (at most what is still missing).
        const want: string[] = [];
        let candidates = 0;
        for (let j = idx; j < buys.length && candidates < maxBuyers - buyers.size && want.length < LOOKUP_CONCURRENCY; j++) {
          const h = buys[j].txHash;
          const holder = buyers.get(buys[j].recipient);
          if (holder && holder.recipientType !== "contract") continue;
          candidates++;
          if (!txs.has(h) && !want.includes(h)) want.push(h);
        }
        const allowed = want.slice(0, Math.max(0, MAX_SIGNER_LOOKUPS - signerLookups));
        if (!allowed.length) {
          selection = "signer-budget-reached";
          break;
        }
        signerLookups += allowed.length;
        const got = await mapLimit(allowed, LOOKUP_CONCURRENCY, (h) => txSigner(ctx, h));
        allowed.forEach((h, i) => txs.set(h, got[i]));
        // One code-size read for every recipient of these transactions that is not plainly the signer.
        const unclear = [
          ...new Set(
            buys
              .slice(idx)
              .filter((x) => txs.has(x.txHash) && needsCodeSize(x.recipient, txs.get(x.txHash) as TxSigner, KNOWN_CONTRACTS))
              .map((x) => x.recipient)
              .filter((a) => !checkedForCode.has(a)),
          ),
        ].slice(0, 200);
        if (unclear.length) {
          unclear.forEach((a) => checkedForCode.add(a));
          const res = await codeSizes(ctx, unclear);
          res?.forEach((v, k) => sizes.set(k, v));
        }
      }
      const tx = txs.get(b.txHash) as TxSigner;
      const c = classifyBuy(b.recipient, tx, sizes.get(b.recipient), KNOWN_CONTRACTS);
      const existing = buyers.get(c.wallet);
      if (existing) {
        if (existing.txHash === b.txHash) existing.amountRaw += b.amountRaw;
        continue;
      }
      buyers.set(c.wallet, {
        wallet: c.wallet,
        isCreator: c.wallet === creator,
        recipient: b.recipient,
        recipientType: c.recipientType,
        recipientLabel: c.recipientLabel,
        signer: tx.from,
        deliveredTo: b.deliveredTo,
        txHash: b.txHash,
        block: b.block,
        time: b.time,
        amountRaw: b.amountRaw,
      });
    }
    if (selection) break;
    if (buyers.size >= maxBuyers) selection = "first-n-buyers-found";
    else if (!pageKey) selection = "all-transfers-read";
    else if (pages >= MAX_SCAN_PAGES) selection = "scan-budget-reached";
    else addPage(await tokenTransfers(ctx, launch.token, launch.blockNumber, pageKey));
  }

  const launchStillInEarlyWindow = windowEndMs === null ? true : Date.now() < windowEndMs;
  return { buyers: [...buyers.values()], selection, launchedAt, launchStillInEarlyWindow, transfersScanned, signerLookups };
}

/**
 * Early buyers of one launch and their links to the creator. Never throws for link-check failures (they
 * become limitations); throws EarlyBuyersError when the token's transfers cannot be read.
 */
export async function getEarlyBuyers(launch: EarlyBuyerLaunch, opts: { maxBuyers?: number } = {}): Promise<EarlyBuyersResult> {
  if (!isRpcConfigured) throw new EarlyBuyersError("ROBINHOOD_RPC_URL is not set.", 503);
  return compute({ calls: 0 }, launch, opts.maxBuyers ?? DEFAULT_MAX_BUYERS, null);
}

function served(hit: Stored, ctx: Ctx): EarlyBuyersResult {
  const { computedAt, schemaVersion, ...rest } = hit;
  void schemaVersion;
  return {
    ...rest,
    limitations: [...rest.limitations, `Served from the disk cache (computed ${utcText(computedAt)}); the early buys of a launch older than one hour do not change.`],
    cached: true,
    rpcCalls: ctx.calls,
    fetchedAt: new Date().toISOString(),
  };
}

async function compute(ctx: Ctx, launch: EarlyBuyerLaunch, maxBuyers: number, firstPage: Page | null): Promise<EarlyBuyersResult> {
  const useCache = maxBuyers === DEFAULT_MAX_BUYERS;
  const hit = useCache ? store.get(launch.token) : undefined;
  if (hit) return served(hit, ctx);

  const creator = launch.txFrom;
  const supplyRaw = BigInt(launch.mintedSupplyRaw);
  const decimalsCached = cachedTokenDecimals(launch.token);
  const decimals = decimalsCached ?? 18;
  const limitations: string[] = [];

  let collected: Awaited<ReturnType<typeof collectBuyers>>;
  try {
    collected = await collectBuyers(ctx, launch, maxBuyers, firstPage);
  } catch (err) {
    throw new EarlyBuyersError(`Could not read the token's early transfers from the RPC: ${safeRpcReason(err)}`);
  }
  const { buyers, selection } = collected;

  // Funding of the creator and every buyer: cached lookups are free; at most MAX_FUNDING_LOOKUPS new ones.
  const wallets = [...new Set([creator, ...buyers.map((b) => b.wallet)])];
  const funders = new Map<Address, WalletFunders>();
  let budget = MAX_FUNDING_LOOKUPS;
  const toLookUp = wallets.filter((w) => hasCachedFirstFunders(w) || budget-- > 0);
  wallets.filter((w) => !toLookUp.includes(w)).forEach((w) => funders.set(w, "not-checked"));
  let fundingErrors = 0;
  await mapLimit(toLookUp, LOOKUP_CONCURRENCY, async (w) => {
    try {
      funders.set(w, await getFirstFunders(ctx, w));
    } catch {
      fundingErrors++;
      funders.set(w, "not-checked");
    }
  });
  await flushFirstFunders();

  // The creator's direct ETH transfers up to the last early buy.
  let creatorRecipients: Map<string, number> | null = null;
  let creatorLowerBound = false;
  const lastBuyBlock = buyers.reduce((m, b) => Math.max(m, b.block), launch.blockNumber);
  if (buyers.some((b) => !b.isCreator)) {
    try {
      const r = await getNativeRecipientsUntil(ctx, creator, lastBuyBlock);
      creatorRecipients = r.firstBlockByRecipient;
      creatorLowerBound = r.isLowerBound;
    } catch {
      limitations.push("The creator's ETH transfers could not be read, so direct funding by the creator is only checked through first funders.");
    }
  } else {
    creatorRecipients = new Map();
  }

  // Fan-out of shared funders, so busy funders are not counted as links.
  const candidates = sharedFunderCandidates(buyers, creator, funders);
  const fanOut = new Map<Address, FanOut | "not-checked">();
  candidates.slice(MAX_FANOUT_LOOKUPS).forEach((f) => fanOut.set(f, "not-checked"));
  await mapLimit(candidates.slice(0, MAX_FANOUT_LOOKUPS), LOOKUP_CONCURRENCY, async (f) => {
    try {
      const fo = await getFunderFanOut(ctx, f);
      fanOut.set(f, { distinctRecipients: fo.distinctRecipients, isLowerBound: fo.isLowerBound, high: fo.high });
    } catch {
      fanOut.set(f, "not-checked");
    }
  });

  const analysis = analyzeLinks({
    creator,
    launchTxHash: launch.txHash,
    launchBlock: launch.blockNumber,
    supplyRaw,
    buyers,
    funders,
    creatorRecipients,
    fanOut,
  });

  const fundingNotChecked = wallets.filter((w) => funders.get(w) === "not-checked").length;
  const fanOutNotChecked = [...fanOut.values()].filter((v) => v === "not-checked").length;
  const unknownTypes = buyers.filter((b) => b.recipientType === "unknown").length;
  const selectionComplete = selection === "first-n-buyers-found" || selection === "early-window-ended" || selection === "all-transfers-read";
  const complete =
    selectionComplete &&
    !collected.launchStillInEarlyWindow &&
    fundingNotChecked === 0 &&
    fanOutNotChecked === 0 &&
    creatorRecipients !== null &&
    unknownTypes === 0;

  // Limitations: always the method, then anything that makes this result partial.
  limitations.unshift(
    `Early buyers are the first ${maxBuyers} distinct wallets that received the token from the Uniswap v4 pool within ${EARLY_WINDOW_SECONDS / 60} minutes of the launch. Tokens received from other holders or other pools are not buys here.`,
    "When the pool sent tokens to a contract (router, aggregator, smart wallet), the buyer is the wallet that signed the transaction; the contract and where it forwarded the tokens in the same transaction are shown. Whether that final address belongs to the signer is not known.",
    "Amounts are the tokens received in each buyer's first buy transaction; shares use the supply minted at launch.",
    "Links use only each wallet's first ETH funder (and its first funder of at least 0.001 ETH when the first transfer is small), and the creator's direct ETH transfers up to the last early buy. Token transfers, parent-chain or exchange accounts and off-chain links are not seen.",
    `A funder shared by several wallets that sent ETH to ${HIGH_FAN_OUT} or more addresses is reported as "${NOT_A_LINK}". Fan-out counts the funder's first 1,000 outgoing ETH transfers.`,
    "These are facts about transfers and timing. They do not show that wallets have the same owner or acted together.",
  );
  if (selection === "scan-budget-reached") {
    limitations.push(`Only the first ${MAX_SCAN_PAGES * ROWS_PER_PAGE} token transfers were read; fewer than ${maxBuyers} buyers were found in them. The buyer list is partial.`);
  }
  if (selection === "signer-budget-reached") {
    limitations.push(`At most ${MAX_SIGNER_LOOKUPS} buy transactions are read per request; the buyer list stops there and is partial.`);
  }
  if (selection === "all-transfers-read" && !collected.launchStillInEarlyWindow) {
    limitations.push(`Fewer than ${maxBuyers} wallets bought in the first hour; every transfer in that window was read.`);
  }
  if (collected.launchStillInEarlyWindow) {
    limitations.push("The launch is less than one hour old: more early buyers can still arrive. This result is not cached.");
  }
  if (!collected.launchedAt) limitations.push("The launch transaction was not found among the token transfers, so the early window could not be timed.");
  if (unknownTypes) limitations.push(`${plural(unknownTypes, "recipient")} could not be checked for contract code; ${unknownTypes === 1 ? "it is" : "they are"} treated as the buyer.`);
  if (fundingNotChecked) {
    limitations.push(
      `${plural(fundingNotChecked, "wallet")} ${fundingNotChecked === 1 ? "was" : "were"} not checked for their first funder` +
        (fundingErrors ? ` (${plural(fundingErrors, "lookup")} failed)` : ` (at most ${MAX_FUNDING_LOOKUPS} new lookups per request)`) +
        ". Link counts are lower bounds; call again, cached wallets are free.",
    );
  }
  if (fanOutNotChecked) limitations.push(`${plural(fanOutNotChecked, "shared funder")} ${fanOutNotChecked === 1 ? "was" : "were"} not checked for fan-out and ${fanOutNotChecked === 1 ? "is" : "are"} not counted as links.`);
  if (creatorLowerBound) limitations.push("The creator has more than 1,000 ETH transfers before the last early buy; only the first 1,000 were checked for direct funding.");
  if (decimalsCached === null) limitations.push("Token decimals were not in the cache; 18 is assumed (Pons tokens use 18).");

  const startTime = collected.launchedAt;
  const fmt = (raw: bigint) => formatUnits(raw, decimals);
  const pct = (raw: bigint) => (supplyRaw === BigInt(0) ? null : Number((raw * BigInt(1_000_000)) / supplyRaw) / 10_000);
  const out: EarlyBuyer[] = buyers.map((b, i) => {
    const f = funders.get(b.wallet) ?? "not-checked";
    return {
      rank: i + 1,
      wallet: b.wallet,
      isCreator: b.isCreator,
      firstBuy: {
        txHash: b.txHash,
        block: b.block,
        blocksAfterLaunch: b.block - launch.blockNumber,
        time: b.time,
        secondsAfterLaunch: secondsBetween(startTime, b.time),
        tokens: fmt(b.amountRaw),
        shareOfSupplyPct: pct(b.amountRaw),
      },
      recipient: b.recipient,
      recipientType: b.recipientType,
      recipientLabel: b.recipientLabel,
      signer: b.signer,
      deliveredTo: b.deliveredTo,
      funding:
        f === "not-checked"
          ? { status: "not-checked" }
          : f === null
            ? { status: "no-incoming-native" }
            : { status: "found", firstFunder: f.first.from, firstFundingNative: fmtNative(f.first.amountWei), firstLargerFunder: f.firstLarger?.from ?? null },
      links: analysis.perBuyer.get(b.wallet) as BuyerLinks,
    };
  });

  const stored: Stored = {
    token: launch.token,
    chainId: CHAIN_ID,
    launch: { txHash: launch.txHash, block: launch.blockNumber, launchedAt: startTime, creator, supply: fmt(supplyRaw) },
    definition: { maxBuyers, earlyWindowSeconds: EARLY_WINDOW_SECONDS, highFanOutThreshold: HIGH_FAN_OUT },
    status: complete ? "complete" : "partial",
    coverage: {
      selection: selection as EarlyBuyersResult["coverage"]["selection"],
      launchStillInEarlyWindow: collected.launchStillInEarlyWindow,
      transfersScanned: collected.transfersScanned,
      signerLookups: collected.signerLookups,
      recipientsWithUnknownType: unknownTypes,
      fundingChecked: wallets.length - fundingNotChecked,
      fundingNotChecked,
      creatorNativeTransfersChecked: creatorRecipients !== null,
      creatorNativeTransfersIsLowerBound: creatorLowerBound,
      fanOutChecked: fanOut.size - fanOutNotChecked,
      fanOutNotChecked,
    },
    counts: analysis.counts,
    sharesOfSupplyPct: analysis.sharesOfSupplyPct,
    buyers: out,
    sharedFunders: analysis.sharedFunders,
    observations: analysis.observations,
    limitations,
    source: "rpc-full-history",
    computedAt: new Date().toISOString(),
    schemaVersion: SCHEMA_VERSION,
  };
  if (complete && useCache) {
    store.set(launch.token, stored);
    await store.flush();
  }
  const { computedAt, schemaVersion, ...result } = stored;
  void computedAt;
  void schemaVersion;
  return { ...result, cached: false, rpcCalls: ctx.calls, fetchedAt: new Date().toISOString() };
}

/** Early buyers of a token, found from the token address alone (its first transfer is the launch). */
export async function getEarlyBuyersForToken(input: string, opts: { maxBuyers?: number } = {}): Promise<EarlyBuyersResult> {
  const token = parseAddress(input);
  if (!isRpcConfigured) throw new EarlyBuyersError("ROBINHOOD_RPC_URL is not set.", 503);
  const maxBuyers = opts.maxBuyers ?? DEFAULT_MAX_BUYERS;
  const ctx: Ctx = { calls: 0 };
  const hit = maxBuyers === DEFAULT_MAX_BUYERS ? store.get(token) : undefined;
  if (hit) return served(hit, ctx);

  let firstPage: Page;
  let record: Awaited<ReturnType<typeof loadLaunchRecord>>;
  try {
    firstPage = await tokenTransfers(ctx, token, 0);
    const first = firstPage.rows[0];
    if (!first) throw new EarlyBuyersError("No transfers of this token were found; it is not a token launched on a checked launchpad.", 404);
    record = await loadLaunchRecord(ctx, first.hash);
  } catch (err) {
    if (err instanceof EarlyBuyersError) throw err;
    throw new EarlyBuyersError(`Could not read the token's launch from the RPC: ${safeRpcReason(err)}`);
  }
  if (record.kind !== "launch" || record.token !== token) {
    throw new EarlyBuyersError(
      `This token was not launched on a checked launchpad (${LAUNCHPADS.map((p) => p.name).join(", ")}): its first transfer is not a launch.`,
      404,
    );
  }
  return compute(ctx, record, maxBuyers, firstPage);
}

export type EarlyBuyerSummary =
  | {
      status: "cached";
      earlyBuyers: number;
      creatorIsEarlyBuyer: boolean;
      linkedToCreator: number;
      linkedToOtherBuyers: number;
      boughtInLaunchOrNextBlock: number;
      sharedHighVolumeFunders: number;
      sharesOfSupplyPct: EarlyBuyersResult["sharesOfSupplyPct"];
      details: string;
    }
  | { status: "not-loaded"; reason: string; details: string };

/** Short summary from the disk cache only (no RPC call), for the launches list. */
export function cachedEarlyBuyerSummary(token: Address): EarlyBuyerSummary {
  const details = `/api/early-buyers/${token}`;
  const s = store.get(token);
  if (!s) return { status: "not-loaded", reason: "Not computed yet; open the details link (about 20-50 RPC calls the first time, then cached).", details };
  return {
    status: "cached",
    earlyBuyers: s.counts.earlyBuyers,
    creatorIsEarlyBuyer: s.counts.creatorIsEarlyBuyer,
    linkedToCreator: s.counts.linkedToCreator,
    linkedToOtherBuyers: s.counts.linkedToOtherBuyers,
    boughtInLaunchOrNextBlock: s.counts.boughtInLaunchBlock + s.counts.boughtInNextBlock,
    sharedHighVolumeFunders: s.counts.sharedHighVolumeFunders,
    sharesOfSupplyPct: s.sharesOfSupplyPct,
    details,
  };
}

/** The cached early-buyer result for a token (disk cache only, no RPC call), or null when not computed yet. */
export function peekCachedEarlyBuyers(token: Address): Pick<EarlyBuyersResult, "status" | "buyers"> | null {
  const s = store.get(token);
  return s ? { status: s.status, buyers: s.buyers } : null;
}

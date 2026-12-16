import { formatEther, getAddress, isAddress, type Address } from "viem";
import { CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { countActiveDays, dayStartBlockFor, estimateActiveDays, type ActiveDays, type ActiveDaysSource } from "@/lib/tools/active-days";
import { getBitqueryEnrichment, type BitqueryEnrichment } from "@/lib/tools/bitquery-enrichment";
import { LAUNCHPADS } from "@/lib/tools/launchpads";
import { findFirstSentActivity, type FirstSentActivity } from "@/lib/tools/wallet-age";

// Wallet history on Robinhood Chain, built from the RPC only (Alchemy):
//  - balance, nonce, bytecode (3 calls),
//  - wallet age: binary search over historical nonce (~28 calls cold, cached on disk),
//  - active days: bisection over historical nonce (cached day-start blocks),
//  - a recent window (the last RECENT_WINDOW_DAYS UTC days): exact sent count from the nonce at the window's
//    first block, and the sent and received transfers in it from the provider's transfer index
//    (alchemy_getAssetTransfers). Sent rows include zero-value transactions, so every sent transaction is
//    seen: rows with no recipient are contract deployments, rows to a known launcher are token launches.
// Bitquery is optional enrichment only (transaction types, factory-created contracts); if it fails the
// result is the same apart from the `bitquery` block and one line in limitations.

/** Length of the recent window, in whole UTC days before today (today is included on top). */
export const RECENT_WINDOW_DAYS = 4;
/** Pages of 1,000 sent transactions read in the recent window (deployments and launches). */
const MAX_SENT_PAGES = 3;
/** Receipts read to find the address of direct deployments. */
const MAX_DEPLOY_RECEIPTS = 10;
const DAY_S = 86_400;

/** Plain limitation text when the optional enrichment source is not used; never names the provider. */
const OPTIONAL_SOURCE_NOTE: Record<string, string> = {
  "not-configured": "An optional data source is not set up; the rest of this result does not use it.",
  empty: "An optional data source returned no data for this wallet; the rest of this result does not use it.",
  unavailable: "An optional data source was unavailable; the rest of this result does not use it.",
  skipped: "An optional data source was unavailable (paused after a recent error); the rest of this result does not use it.",
};

export class InvalidAddressError extends Error {
  constructor(input: string) {
    super(`"${input.slice(0, 100)}" is not a valid EVM address.`);
    this.name = "InvalidAddressError";
  }
}

export type CreatedContract = {
  /** Address of the new contract; null for launches (see /api/launches) or when the receipt was not read. */
  address: Address | null;
  createdAt: string | null;
  blockNumber: number;
  txHash: string;
  /** direct: the wallet sent a contract-creation transaction. launchpad: the wallet sent a launch to a known launcher. */
  method: "direct" | "launchpad";
  launchpad: string | null;
};

export type AgeSource = "rpc-historical-state" | "rpc-transfer-index" | "unavailable";

export type WalletHistory = {
  address: Address;
  chainId: number;
  /** First transaction the wallet ever sent (full history). */
  firstSentAt: string | null;
  firstSentBlock: number | null;
  firstSentTxHash: string | null;
  ageDays: number | null;
  /**
   * rpc-historical-state: binary search over the historical nonce (primary).
   * rpc-transfer-index: the provider's full-history transaction index (fallback when historical state fails).
   */
  ageSource: AgeSource;
  ageLookupRpcCalls: number;
  activeDays: number | null;
  activeDaysMin: number | null;
  activeDaysMax: number | null;
  daysSinceFirstSent: number | null;
  activeDaysSource: ActiveDaysSource;
  activeDaysRpcCalls: number;
  /** Lifetime count of transactions sent (RPC nonce). For a contract this counts contracts it created. */
  transactionCount: number;
  transactionCountSource: "rpc-nonce" | "unavailable";
  /** Start of the recent window: 00:00 UTC, RECENT_WINDOW_DAYS days before today. */
  dataWindowStart: string;
  dataWindowStartBlock: number | null;
  /** End of the recent window (now). Null when the window could not be read. */
  dataWindowEnd: string | null;
  dataWindowEndBlock: number | null;
  /** Transactions sent inside the window: nonce now minus nonce before the window (exact). Null if unknown. */
  transactionCountInWindow: number | null;
  /** Transactions sent before the window (nonce just before its first block). Null if unknown. */
  sentBeforeWindow: number | null;
  /** Transfers received inside the window (native, internal and ERC-20). */
  firstIncomingInWindowAt: string | null;
  firstIncomingInWindowTxHash: string | null;
  incomingTransferCountInWindow: number | null;
  incomingTransferCountIsLowerBound: boolean;
  /** Direct deployments and launches on known launchpads sent inside the window (newest first). */
  contractsCreated: CreatedContract[];
  /** Null when the window's sent transactions could not be read. */
  contractsCreatedCount: number | null;
  /** False when only the newest MAX_SENT_PAGES * 1,000 sent transactions of the window were read. */
  contractsCreatedComplete: boolean;
  nativeBalance: string | null;
  nonce: number | null;
  isContract: boolean | null;
  /** RPC calls for everything except age and active days. */
  historyRpcCalls: number;
  /** Optional enrichment; never required. */
  bitquery: BitqueryEnrichment;
  limitations: string[];
  fetchedAt: string;
};

/** Validates and checksums an address. Throws InvalidAddressError on bad input. */
export function parseAddress(input: string): Address {
  const value = input.trim();
  // Strict mode: all-lowercase input is accepted, but mixed case must have a valid checksum
  // (a wrong checksum usually means a typo). The result is checksummed by getAddress.
  if (!isAddress(value)) throw new InvalidAddressError(value);
  return getAddress(value);
}

type Ctx = { calls: number };
type RpcFacts = { balanceWei: bigint; nonce: number; isContract: boolean };
type Transfer = { hash: string; from: string; to: string | null; blockNum: string; metadata?: { blockTimestamp?: string } };

async function readRpcFacts(ctx: Ctx, address: Address): Promise<RpcFacts | null> {
  if (!isRpcConfigured) return null;
  try {
    const client = getPublicClient();
    ctx.calls += 3;
    const [balanceWei, nonce, code] = await Promise.all([
      client.getBalance({ address }),
      client.getTransactionCount({ address }),
      client.getCode({ address }),
    ]);
    // EIP-7702 delegated wallets carry a 0xef0100… designator but are still wallets (EOAs).
    const isContract = !!code && code !== "0x" && !code.toLowerCase().startsWith("0xef0100");
    return { balanceWei, nonce, isContract };
  } catch {
    return null;
  }
}

async function getTransfers(
  ctx: Ctx,
  params: Record<string, unknown>,
  maxPages: number,
): Promise<{ transfers: Transfer[]; truncated: boolean }> {
  const transfers: Transfer[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    ctx.calls++;
    const res = (await getPublicClient().request({
      // Provider-specific method (Alchemy); not in viem's standard method types.
      method: "alchemy_getAssetTransfers" as "eth_chainId",
      params: [{ toBlock: "latest", maxCount: "0x3e8", withMetadata: true, ...params, ...(pageKey ? { pageKey } : {}) }] as unknown as undefined,
    })) as unknown as { transfers?: Transfer[]; pageKey?: string };
    transfers.push(...(res.transfers ?? []));
    pageKey = res.pageKey;
    if (!pageKey) return { transfers, truncated: false };
  }
  return { transfers, truncated: true };
}

const hex = (n: number) => `0x${n.toString(16)}`;

type Window = { startDay: number; startBlock: number; latestBlock: number; nonceBefore: number; rpcCalls: number };

async function readWindow(address: Address): Promise<Window | null> {
  const startDay = Math.floor(Date.now() / 1000 / DAY_S) - RECENT_WINDOW_DAYS;
  const found = await dayStartBlockFor(startDay);
  if (!found) return null;
  try {
    const nonceBefore =
      found.block <= 1 ? 0 : await getPublicClient().getTransactionCount({ address, blockNumber: BigInt(found.block - 1) });
    return { startDay, startBlock: found.block, latestBlock: found.latestBlock, nonceBefore, rpcCalls: found.rpcCalls + 1 };
  } catch {
    return null;
  }
}

/** Fallback age: the first sent transaction from the provider's full-history index (1 call). */
async function firstSentFromIndex(ctx: Ctx, address: Address) {
  try {
    const { transfers } = await getTransfers(
      ctx,
      { fromBlock: "0x0", fromAddress: address, category: ["external"], excludeZeroValue: false, order: "asc", maxCount: "0x1" },
      1,
    );
    const t = transfers[0];
    if (!t?.metadata?.blockTimestamp) return null;
    return { firstSentAt: t.metadata.blockTimestamp, firstSentBlock: Number(BigInt(t.blockNum)), firstSentTxHash: t.hash };
  } catch {
    return null;
  }
}

const launcherName = new Map(LAUNCHPADS.map((l) => [l.launcher.toLowerCase(), l.name]));

export async function getWalletHistory(input: string): Promise<WalletHistory> {
  const address = parseAddress(input);
  const ctx: Ctx = { calls: 0 };
  const limitations: string[] = [];

  const bitqueryPromise = getBitqueryEnrichment(address.toLowerCase());
  const rpcPromise = readRpcFacts(ctx, address);
  const agePromise: Promise<FirstSentActivity | null> = rpcPromise.then((facts) =>
    facts && !facts.isContract && facts.nonce > 0 ? findFirstSentActivity(address) : null,
  );
  const activeDaysPromise: Promise<ActiveDays | null> = Promise.all([rpcPromise, agePromise]).then(([facts, a]) =>
    facts && a?.status === "found" ? countActiveDays(address, a.firstSentAt, facts.nonce) : null,
  );
  const windowPromise = rpcPromise.then((facts) => (facts ? readWindow(address) : null));

  const [rpc, age, activeFromRpc, win] = await Promise.all([rpcPromise, agePromise, activeDaysPromise, windowPromise]);
  if (win) ctx.calls += win.rpcCalls;

  const transactionCount = rpc?.nonce ?? 0;
  const windowStartIso = new Date((win?.startDay ?? Math.floor(Date.now() / 1000 / DAY_S) - RECENT_WINDOW_DAYS) * DAY_S * 1000).toISOString();
  const transactionCountInWindow = rpc && win && !rpc.isContract ? Math.max(0, rpc.nonce - win.nonceBefore) : null;

  // Sent (deployments, launches) and received transfers inside the window, in parallel.
  const sentPromise =
    win && rpc && !rpc.isContract && transactionCountInWindow !== 0
      ? getTransfers(
          ctx,
          { fromBlock: hex(win.startBlock), fromAddress: address, category: ["external"], excludeZeroValue: false, order: "desc" },
          MAX_SENT_PAGES,
        ).catch(() => null)
      : Promise.resolve(win && rpc && !rpc.isContract ? { transfers: [] as Transfer[], truncated: false } : null);
  const incomingPromise = win
    ? getTransfers(
        ctx,
        { fromBlock: hex(win.startBlock), toAddress: address, category: ["external", "internal", "erc20"], order: "asc" },
        1,
      ).catch(() => null)
    : Promise.resolve(null);
  const fallbackAgePromise =
    rpc && !rpc.isContract && rpc.nonce > 0 && age?.status === "unavailable" ? firstSentFromIndex(ctx, address) : Promise.resolve(null);
  const [sent, incoming, fallbackAge] = await Promise.all([sentPromise, incomingPromise, fallbackAgePromise]);

  // Contract deployments (no recipient) and launches (sent to a known launcher).
  const contractsCreated: CreatedContract[] = [];
  for (const t of sent?.transfers ?? []) {
    const to = (t.to ?? "").toLowerCase();
    const launchpad = launcherName.get(to);
    if (to && !launchpad) continue;
    contractsCreated.push({
      address: null,
      createdAt: t.metadata?.blockTimestamp ?? null,
      blockNumber: Number(BigInt(t.blockNum)),
      txHash: t.hash,
      method: launchpad ? "launchpad" : "direct",
      launchpad: launchpad ?? null,
    });
  }
  const direct = contractsCreated.filter((c) => c.method === "direct").slice(0, MAX_DEPLOY_RECEIPTS);
  await Promise.all(
    direct.map(async (c) => {
      try {
        ctx.calls++;
        const r = await getPublicClient().getTransactionReceipt({ hash: c.txHash as `0x${string}` });
        c.address = r.contractAddress ? getAddress(r.contractAddress) : null;
      } catch {
        // Address stays null; the deployment is still counted.
      }
    }),
  );

  // Wallet age: historical state first, then the full-history transaction index.
  let ageSource: AgeSource = "unavailable";
  let firstSentAt: string | null = null;
  let firstSentBlock: number | null = null;
  let firstSentTxHash: string | null = null;
  let ageDays: number | null = null;
  if (age?.status === "found") {
    ageSource = "rpc-historical-state";
    ({ firstSentAt, firstSentBlock, firstSentTxHash, ageDays } = age);
  } else if (fallbackAge) {
    ageSource = "rpc-transfer-index";
    ({ firstSentAt, firstSentBlock, firstSentTxHash } = fallbackAge);
    ageDays = Math.round(((Date.now() - Date.parse(fallbackAge.firstSentAt)) / 86_400_000) * 100) / 100;
  }

  // Active days: exact from historical state, otherwise a conservative estimate.
  let active: ActiveDays;
  if (activeFromRpc) {
    active = activeFromRpc;
  } else if (firstSentAt) {
    const days = Math.floor(Date.now() / 86_400_000) - Math.floor(Date.parse(firstSentAt) / 86_400_000) + 1;
    active = estimateActiveDays(
      days,
      transactionCount,
      "Active days are estimated from age and transaction count because historical state was not used (lower bound used).",
    );
  } else {
    active = { activeDays: null, activeDaysMin: null, activeDaysMax: null, daysSinceFirstSent: null, source: "unavailable", note: null, rpcCalls: 0 };
  }

  const bitquery = await bitqueryPromise;

  // Limitations, most important first.
  if (rpc === null) {
    limitations.push("The Robinhood Chain RPC was unavailable, so balance, nonce, age and activity are unknown.");
  } else if (rpc.isContract) {
    limitations.push(
      "This address is a contract, not a wallet. Its transaction count only counts contracts it created; contracts do not send transactions, so the recent-window counts do not apply.",
    );
  }
  if (rpc && !win) {
    limitations.push(`The recent ${RECENT_WINDOW_DAYS}-day window could not be read from the RPC, so recent counts and deployments are unknown.`);
  }
  if (age?.status === "unavailable") {
    limitations.push(
      `Wallet age could not be read from the RPC's historical state: ${age.reason}` +
        (ageSource === "rpc-transfer-index" ? " It was taken from the provider's full-history transaction index instead." : ""),
    );
  }
  if (active.note) limitations.push(active.note);
  if (rpc && !rpc.isContract && rpc.nonce === 0) {
    limitations.push("This wallet has never sent a transaction (nonce 0), so it has no sent-transaction age.");
  }
  if (win && sent === null && rpc && !rpc.isContract) {
    limitations.push("The window's sent transactions could not be read, so contract deployments and launches are unknown.");
  }
  if (sent?.truncated) {
    limitations.push(
      `More than ${MAX_SENT_PAGES * 1000} transactions were sent in the window; deployments and launches are counted in the newest ${MAX_SENT_PAGES * 1000} only (a lower bound).`,
    );
  }
  if (sent && rpc && !rpc.isContract) {
    limitations.push(
      "Contracts created in the recent window cover direct deployments and launches sent to known launchpads (Pons). Contracts created by other factories inside the wallet's transactions are not visible.",
    );
  }
  if (incoming?.truncated) {
    limitations.push("More than 1,000 transfers were received in the recent window; the received-transfer count is a lower bound.");
  }
  if (bitquery.status !== "ok") {
    limitations.push(
      OPTIONAL_SOURCE_NOTE[bitquery.status] ?? OPTIONAL_SOURCE_NOTE.unavailable,
    );
  }

  const firstIn = incoming?.transfers[0];
  return {
    address,
    chainId: CHAIN_ID,
    firstSentAt,
    firstSentBlock,
    firstSentTxHash,
    ageDays,
    ageSource,
    ageLookupRpcCalls: age?.rpcCalls ?? 0,
    activeDays: active.activeDays,
    activeDaysMin: active.activeDaysMin,
    activeDaysMax: active.activeDaysMax,
    daysSinceFirstSent: active.daysSinceFirstSent,
    activeDaysSource: active.source,
    activeDaysRpcCalls: active.rpcCalls,
    transactionCount,
    transactionCountSource: rpc ? "rpc-nonce" : "unavailable",
    dataWindowStart: windowStartIso,
    dataWindowStartBlock: win?.startBlock ?? null,
    dataWindowEnd: win ? new Date().toISOString() : null,
    dataWindowEndBlock: win?.latestBlock ?? null,
    transactionCountInWindow,
    sentBeforeWindow: win && rpc && !rpc.isContract ? win.nonceBefore : null,
    firstIncomingInWindowAt: firstIn?.metadata?.blockTimestamp ?? null,
    firstIncomingInWindowTxHash: firstIn?.hash ?? null,
    incomingTransferCountInWindow: incoming ? incoming.transfers.length : null,
    incomingTransferCountIsLowerBound: incoming?.truncated ?? false,
    contractsCreated,
    contractsCreatedCount: sent ? contractsCreated.length : null,
    contractsCreatedComplete: sent ? !sent.truncated : false,
    nativeBalance: rpc ? formatEther(rpc.balanceWei) : null,
    nonce: rpc ? rpc.nonce : null,
    isContract: rpc ? rpc.isContract : null,
    historyRpcCalls: ctx.calls,
    bitquery,
    limitations,
    fetchedAt: new Date().toISOString(),
  };
}

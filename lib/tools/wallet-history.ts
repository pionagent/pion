import { formatEther, getAddress, isAddress, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { bitqueryRequest } from "@/lib/tools/bitquery";
import { findFirstSentActivity, type FirstSentActivity } from "@/lib/tools/wallet-age";
import {
  countActiveDays,
  estimateActiveDays,
  type ActiveDays,
  type ActiveDaysSource,
} from "@/lib/tools/active-days";

// Wallet history on Elysium, built from:
//  - ONE Bitquery request (window start/end, first tx, tx count by type, contract creations,
//    incoming transfers),
//  - cheap RPC reads via viem (HYPE balance, nonce, bytecode, and the nonce at Bitquery's last block),
//  - the wallet-age lookup (binary search over historical nonce, ~28 RPC calls, cached).
// The RPC values are lifetime values; the Bitquery values only cover Bitquery's data window.

/**
 * Start of Elysium data as originally stated for Bitquery. Only used as a fallback label:
 * the live window start is queried, because on 2026-12-10 the realtime dataset began at
 * 2026-12-06 (block ~18.43M), not at this date.
 */
export const DOCUMENTED_DATA_WINDOW_START = "2026-11-13T22:48:00Z";

/** Most creations returned in the list (the count below is always complete for the window). */
const MAX_CONTRACTS_LISTED = 50;

export class InvalidAddressError extends Error {
  constructor(input: string) {
    super(`"${input.slice(0, 100)}" is not a valid EVM address.`);
    this.name = "InvalidAddressError";
  }
}

export type CreatedContract = {
  /** Address of the new contract. */
  address: Address;
  /** ISO timestamp of the block that created it. */
  createdAt: string;
  blockNumber: number;
  txHash: string;
  /** direct: the wallet itself executed CREATE. via-factory: another contract created it inside a tx the wallet sent. */
  method: "direct" | "via-factory";
  /** The contract that executed CREATE, when method is via-factory. */
  factory: Address | null;
  success: boolean;
};

export type AgeSource = "rpc-historical-state" | "bitquery-window" | "unavailable";

export type WalletHistory = {
  address: Address;
  chainId: number;
  /**
   * First transaction the wallet ever sent. From the RPC's historical state when possible
   * (ageSource "rpc-historical-state"); otherwise the earliest one inside Bitquery's window, which is
   * only a lower bound ("bitquery-window"); otherwise null ("unavailable").
   */
  firstSentAt: string | null;
  firstSentBlock: number | null;
  firstSentTxHash: string | null;
  /** Days between firstSentAt and now (2 decimals), or null. */
  ageDays: number | null;
  ageSource: AgeSource;
  /** RPC calls the age lookup made for this request (0 when cached or skipped). */
  ageLookupRpcCalls: number;
  /**
   * Distinct UTC days with at least one sent transaction, over the wallet's whole life.
   * Exact from historical state, or a proven lower bound when source is "estimate". Null if unknown.
   */
  activeDays: number | null;
  activeDaysMin: number | null;
  activeDaysMax: number | null;
  /** Calendar UTC days from the first sent transaction's day to today, inclusive. */
  daysSinceFirstSent: number | null;
  activeDaysSource: ActiveDaysSource;
  activeDaysRpcCalls: number;
  /** ISO time of the first transfer (native or token) received inside Bitquery's window, or null. */
  firstIncomingInWindowAt: string | null;
  firstIncomingInWindowTxHash: string | null;
  /** Transfers (native and token) received inside Bitquery's window. */
  incomingTransferCountInWindow: number;
  /** ISO timestamp of the earliest transaction sent by the wallet inside the data window, or null. */
  firstSeenAt: string | null;
  firstSeenBlock: number | null;
  firstSeenTxHash: string | null;
  /** Lifetime count of transactions sent (RPC nonce) for wallets; falls back to the window count. */
  transactionCount: number;
  transactionCountSource: "rpc-nonce" | "bitquery-window";
  /**
   * Transactions from the wallet inside the data window that consume its nonce (Bitquery):
   * every type except 105 (L1 retryable submission) and 106 (per-block system tx).
   * Comparable with the RPC nonce.
   */
  transactionCountInWindow: number;
  /** Count per transaction type inside the window, e.g. {"2": 4880} or {"104": 1494, "105": 1494}. */
  transactionTypesInWindow: Record<string, number>;
  contractsCreated: CreatedContract[];
  /** Total creations inside the window; contractsCreated is capped at MAX_CONTRACTS_LISTED. */
  contractsCreatedCount: number;
  /** Current native balance in HYPE (decimal string), or null if the RPC was unavailable. */
  hypeBalance: string | null;
  /** Current nonce from the RPC, or null if the RPC was unavailable. */
  nonce: number | null;
  /** True when the address has bytecode (a contract, not a plain wallet). Null if unknown. */
  isContract: boolean | null;
  /** Transactions sent before Bitquery's window, or null if unknown. */
  sentBeforeWindow: number | null;
  /**
   * rpc-historical-state: exact (nonce just before the window). estimate: nonce at Bitquery's last
   * block minus Bitquery's count, which overstates it when Bitquery missed transactions.
   */
  sentBeforeWindowSource: "rpc-historical-state" | "estimate" | null;
  /** Transactions the RPC proves were sent inside the window but Bitquery does not show, or null if unknown. */
  bitqueryMissingInWindow: number | null;
  /** Earliest block Bitquery currently serves for Elysium (ISO). */
  dataWindowStart: string;
  dataWindowStartBlock: number | null;
  /** Last block Bitquery has indexed (ISO); the window ends here. */
  dataWindowEnd: string | null;
  dataWindowEndBlock: number | null;
  limitations: string[];
  fetchedAt: string;
};

// Verified against https://streaming.bitquery.io/graphql on 2026-12-10.
// Only the default (realtime) dataset works for Elysium on this token; archive/combined
// answer "API schema not configured".
const WALLET_HISTORY_QUERY = /* GraphQL */ `
  query WalletHistory($addr: String!, $limit: Int!) {
    EVM(network: elysium) {
      window: Blocks(orderBy: { ascending: Block_Number }, limit: { count: 1 }) {
        Block { Number Time }
      }
      latest: Blocks(orderBy: { descending: Block_Number }, limit: { count: 1 }) {
        Block { Number Time }
      }
      firstTx: Transactions(
        where: { Transaction: { From: { is: $addr } } }
        orderBy: { ascending: Block_Number }
        limit: { count: 1 }
      ) {
        Block { Number Time }
        Transaction { Hash }
      }
      sentByType: Transactions(where: { Transaction: { From: { is: $addr } } }) {
        Transaction { Type }
        count
      }
      created: Calls(
        where: {
          Call: { Create: true }
          any: [{ Call: { From: { is: $addr } } }, { Transaction: { From: { is: $addr } } }]
        }
        orderBy: { ascending: Block_Number }
        limit: { count: $limit }
      ) {
        Block { Number Time }
        Transaction { Hash From }
        Call { From To Success }
      }
      firstIn: Transfers(
        where: { Transfer: { Receiver: { is: $addr } } }
        orderBy: { ascending: Block_Number }
        limit: { count: 1 }
      ) {
        Block { Number Time }
        Transaction { Hash }
      }
      inCount: Transfers(where: { Transfer: { Receiver: { is: $addr } } }) {
        count
      }
      createdCount: Calls(
        where: {
          Call: { Create: true }
          any: [{ Call: { From: { is: $addr } } }, { Transaction: { From: { is: $addr } } }]
        }
      ) {
        count
      }
    }
  }
`;

type BlockRef = { Number: string; Time: string };
type WalletHistoryData = {
  EVM: {
    window: { Block: BlockRef }[];
    latest: { Block: BlockRef }[];
    firstTx: { Block: BlockRef; Transaction: { Hash: string } }[];
    sentByType: { Transaction: { Type: number }; count: string | number }[];
    created: {
      Block: BlockRef;
      Transaction: { Hash: string; From: string };
      Call: { From: string; To: string; Success: boolean };
    }[];
    createdCount: { count: string | number }[];
    firstIn: { Block: BlockRef; Transaction: { Hash: string } }[];
    inCount: { count: string | number }[];
  };
};

/** Validates and checksums an address. Throws InvalidAddressError on bad input. */
export function parseAddress(input: string): Address {
  const value = input.trim();
  // Strict mode: all-lowercase input is accepted, but mixed case must have a valid checksum
  // (a wrong checksum usually means a typo). The result is checksummed by getAddress.
  if (!isAddress(value)) throw new InvalidAddressError(value);
  return getAddress(value);
}

type RpcFacts = { balanceWei: bigint; nonce: number; isContract: boolean };

/**
 * Nonce at Bitquery's last indexed block, so it can be compared with the window count fairly
 * (Bitquery can lag the chain tip). Null when the RPC cannot serve that block.
 */
async function readNonceAt(address: Address, blockNumber: number): Promise<number | null> {
  if (!isRpcConfigured || !blockNumber) return null;
  try {
    return await getPublicClient().getTransactionCount({ address, blockNumber: BigInt(blockNumber) });
  } catch {
    return null;
  }
}

async function readRpcFacts(address: Address): Promise<RpcFacts | null> {
  if (!isRpcConfigured) return null;
  try {
    const client = getPublicClient();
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

const toNumber = (v: string | number | undefined): number => Number(v ?? 0) || 0;

export async function getWalletHistory(input: string): Promise<WalletHistory> {
  const address = parseAddress(input);
  // Bitquery stores addresses in lowercase.
  const addr = address.toLowerCase();

  const rpcPromise = readRpcFacts(address);
  // The age lookup only makes sense for a wallet that has sent something; it runs while Bitquery answers.
  const agePromise: Promise<FirstSentActivity | null> = rpcPromise.then((facts) =>
    facts && !facts.isContract && facts.nonce > 0 ? findFirstSentActivity(address) : null,
  );
  // Active days need the first sent day; they also run while Bitquery answers.
  const activeDaysPromise: Promise<ActiveDays | null> = Promise.all([rpcPromise, agePromise]).then(
    ([facts, a]) => (facts && a?.status === "found" ? countActiveDays(address, a.firstSentAt, facts.nonce) : null),
  );
  const [data, rpc, age, activeFromRpc] = await Promise.all([
    bitqueryRequest<WalletHistoryData>(WALLET_HISTORY_QUERY, { addr, limit: MAX_CONTRACTS_LISTED }),
    rpcPromise,
    agePromise,
    activeDaysPromise,
  ]);
  const evm = data.EVM;

  const windowBlock = evm.window[0]?.Block;
  const latestBlock = evm.latest[0]?.Block;
  const dataWindowStart = windowBlock?.Time ?? DOCUMENTED_DATA_WINDOW_START;
  const first = evm.firstTx[0];
  // Elysium uses Arbitrum-style transaction types. 104 (retry execution) consumes the sender's nonce;
  // 105 (retryable submission from L1) and 106 (per-block system tx) do not.
  const transactionTypesInWindow: Record<string, number> = {};
  let transactionCountInWindow = 0;
  for (const row of evm.sentByType) {
    const n = toNumber(row.count);
    transactionTypesInWindow[String(row.Transaction.Type)] = n;
    if (row.Transaction.Type !== 105 && row.Transaction.Type !== 106) transactionCountInWindow += n;
  }
  const l1Originated = Object.entries(transactionTypesInWindow)
    .filter(([type]) => Number(type) >= 100)
    .reduce((sum, [, n]) => sum + n, 0);
  const contractsCreatedCount = toNumber(evm.createdCount[0]?.count);

  const contractsCreated: CreatedContract[] = evm.created.map((c) => {
    const direct = c.Call.From.toLowerCase() === addr;
    return {
      address: getAddress(c.Call.To),
      createdAt: c.Block.Time,
      blockNumber: toNumber(c.Block.Number),
      txHash: c.Transaction.Hash,
      method: direct ? "direct" : "via-factory",
      factory: direct ? null : getAddress(c.Call.From),
      success: c.Call.Success,
    };
  });

  // For a plain wallet the nonce equals the lifetime number of sent transactions.
  // For a contract the nonce only counts contracts it created, so it is not used there.
  const useNonce = rpc !== null && !rpc.isContract;
  const transactionCount = useNonce ? rpc.nonce : transactionCountInWindow;

  const limitations: string[] = [
    `Bitquery only serves Elysium data from ${dataWindowStart}` +
      (windowBlock ? ` (block ${windowBlock.Number})` : "") +
      ". Activity before that is invisible to the Bitquery fields (firstSeenAt, transactionCountInWindow, contractsCreated). This start is not fixed (it is a recent-days window and has changed between requests), so it is read live on every request.",
    "Incoming transfers (firstIncomingInWindowAt, incomingTransferCountInWindow) only cover Bitquery's window: transfers received before it are not visible.",
  ];

  if (rpc === null) {
    limitations.push(
      "The Elysium RPC was unavailable, so hypeBalance, nonce and isContract are null and transactionCount falls back to the Bitquery window count.",
    );
  } else if (rpc.isContract) {
    limitations.push(
      "This address is a contract, not a wallet. transactionCount is the Bitquery window count, because a contract's nonce only counts contracts it created.",
    );
  }

  // How many transactions were sent before Bitquery's window?
  // Exact: the nonce just before the window's first block (needs historical state; 0 or 1 RPC call).
  // Estimate: nonce at Bitquery's last indexed block minus Bitquery's count. This is only a fallback,
  // because Bitquery can miss transactions inside its window (seen on 2026-12-10: 10 of 4,904).
  const windowStartBlock = windowBlock ? toNumber(windowBlock.Number) : null;
  const [nonceAtIndexed, exactBefore] = await Promise.all([
    useNonce && latestBlock ? readNonceAt(address, toNumber(latestBlock.Number)) : Promise.resolve(null),
    age?.status === "found" && windowStartBlock
      ? age.firstSentBlock >= windowStartBlock
        ? Promise.resolve(0)
        : readNonceAt(address, windowStartBlock - 1)
      : Promise.resolve(null),
  ]);

  let sentBeforeWindow: number | null = exactBefore;
  let sentBeforeWindowSource: WalletHistory["sentBeforeWindowSource"] =
    exactBefore !== null ? "rpc-historical-state" : null;
  if (sentBeforeWindow === null && nonceAtIndexed !== null) {
    sentBeforeWindow = Math.max(0, nonceAtIndexed - transactionCountInWindow);
    sentBeforeWindowSource = "estimate";
  }
  const bitqueryMissingInWindow =
    exactBefore !== null && nonceAtIndexed !== null
      ? Math.max(0, nonceAtIndexed - exactBefore - transactionCountInWindow)
      : null;

  if (sentBeforeWindowSource === "rpc-historical-state" && sentBeforeWindow! > 0) {
    limitations.push(
      `The wallet sent ${sentBeforeWindow} transaction(s) before Bitquery's window (RPC nonce at block ${windowStartBlock! - 1}). Bitquery cannot see them: do not treat it as a new wallet.`,
    );
  } else if (sentBeforeWindowSource === "estimate" && sentBeforeWindow! > 0) {
    limitations.push(
      `The wallet probably sent about ${sentBeforeWindow} transaction(s) before Bitquery's window (nonce ${nonceAtIndexed} at block ${latestBlock?.Number} vs ${transactionCountInWindow} seen by Bitquery). This is an estimate: part of the gap may be transactions Bitquery did not index. Do not treat it as a new wallet.`,
    );
  } else if (sentBeforeWindow === null && useNonce && rpc.nonce > transactionCountInWindow) {
    limitations.push(
      `The RPC nonce (${rpc.nonce}) is higher than the ${transactionCountInWindow} transactions Bitquery shows, so the wallet probably has activity before the data window. Do not treat it as a new wallet.`,
    );
  }
  if (bitqueryMissingInWindow !== null && bitqueryMissingInWindow > 0) {
    limitations.push(
      `Bitquery is missing ${bitqueryMissingInWindow} of this wallet's transactions inside its window (the RPC nonce shows ${nonceAtIndexed! - exactBefore!} sent between blocks ${windowStartBlock} and ${latestBlock?.Number}; Bitquery shows ${transactionCountInWindow}). Bitquery counts may be slightly low.`,
    );
  }
  if (
    sentBeforeWindowSource !== "rpc-historical-state" &&
    first &&
    first.Block.Time.slice(0, 10) === dataWindowStart.slice(0, 10)
  ) {
    limitations.push(
      "firstSeenAt is on the first day of the data window, so the wallet may have been active earlier.",
    );
  }

  // Wallet age: prefer the RPC's historical state, fall back to the Bitquery window.
  let ageSource: AgeSource = "unavailable";
  let firstSentAt: string | null = null;
  let firstSentBlock: number | null = null;
  let firstSentTxHash: string | null = null;
  let ageDays: number | null = null;

  if (age?.status === "found") {
    ageSource = "rpc-historical-state";
    ({ firstSentAt, firstSentBlock, firstSentTxHash, ageDays } = age);
  } else if (first) {
    ageSource = "bitquery-window";
    firstSentAt = first.Block.Time;
    firstSentBlock = toNumber(first.Block.Number);
    firstSentTxHash = first.Transaction.Hash;
    ageDays = Math.round(((Date.now() - Date.parse(first.Block.Time)) / 86_400_000) * 100) / 100;
  }

  if (age?.status === "unavailable") {
    limitations.push(
      `Real wallet age could not be read from the RPC's historical state: ${age.reason}` +
        (first
          ? " firstSentAt falls back to the earliest transaction in Bitquery's window, so the wallet may be older than ageDays."
          : ""),
    );
  } else if (ageSource === "bitquery-window") {
    limitations.push(
      "firstSentAt comes from Bitquery's window, not the full chain history, so the wallet may be older than ageDays.",
    );
  }
  // Active days: exact from the RPC when the age came from historical state, otherwise an estimate.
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
    active = {
      activeDays: null,
      activeDaysMin: null,
      activeDaysMax: null,
      daysSinceFirstSent: null,
      source: "unavailable",
      note: null,
      rpcCalls: 0,
    };
  }
  if (active.note) limitations.push(active.note);

  if (rpc && !rpc.isContract && rpc.nonce === 0) {
    limitations.push(
      "This wallet has never sent a transaction (nonce 0), so it has no sent-transaction age. A wallet that only receives funds is only visible through incoming transfers, and only inside Bitquery's window.",
    );
  }

  if (l1Originated > 0) {
    limitations.push(
      `${l1Originated} of this address's transactions in the window are L1-originated (Arbitrum-style types 100-106, e.g. retryables), not signed on Elysium. The address may be an L1 contract's aliased address. Only types other than 105/106 are counted in transactionCountInWindow.`,
    );
  }

  if (contractsCreatedCount > contractsCreated.length) {
    limitations.push(
      `contractsCreated lists the first ${contractsCreated.length} of ${contractsCreatedCount} contracts created in the data window.`,
    );
  }
  limitations.push(
    "contractsCreated includes contracts created directly by this address and contracts that a factory created inside a transaction this address sent (method: via-factory). Routers that deploy pools as a side effect appear as via-factory too.",
  );

  const firstIn = evm.firstIn[0];

  return {
    address,
    chainId: ELYSIUM_CHAIN_ID,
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
    firstIncomingInWindowAt: firstIn?.Block.Time ?? null,
    firstIncomingInWindowTxHash: firstIn?.Transaction.Hash ?? null,
    incomingTransferCountInWindow: toNumber(evm.inCount[0]?.count),
    firstSeenAt: first?.Block.Time ?? null,
    firstSeenBlock: first ? toNumber(first.Block.Number) : null,
    firstSeenTxHash: first?.Transaction.Hash ?? null,
    transactionCount,
    transactionCountSource: useNonce ? "rpc-nonce" : "bitquery-window",
    transactionCountInWindow,
    transactionTypesInWindow,
    contractsCreated,
    contractsCreatedCount,
    hypeBalance: rpc ? formatEther(rpc.balanceWei) : null,
    nonce: rpc ? rpc.nonce : null,
    isContract: rpc ? rpc.isContract : null,
    sentBeforeWindow,
    sentBeforeWindowSource,
    bitqueryMissingInWindow,
    dataWindowStart,
    dataWindowStartBlock: windowBlock ? toNumber(windowBlock.Number) : null,
    dataWindowEnd: latestBlock?.Time ?? null,
    dataWindowEndBlock: latestBlock ? toNumber(latestBlock.Number) : null,
    limitations,
    fetchedAt: new Date().toISOString(),
  };
}

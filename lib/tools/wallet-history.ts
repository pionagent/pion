import { formatEther, getAddress, isAddress, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { bitqueryRequest } from "@/lib/tools/bitquery";

// Wallet history on Elysium, built from:
//  - ONE Bitquery request (window start/end, first sent tx, sent-tx count, contract creations), and
//  - cheap RPC reads via viem (HYPE balance, nonce, bytecode, and the nonce at Bitquery's last block).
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

export type WalletHistory = {
  address: Address;
  chainId: number;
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
  /** Transactions sent before the data window (nonce at Bitquery's last block minus window count), or null if unknown. */
  sentBeforeWindow: number | null;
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
    return { balanceWei, nonce, isContract: !!code && code !== "0x" };
  } catch {
    return null;
  }
}

const toNumber = (v: string | number | undefined): number => Number(v ?? 0) || 0;

export async function getWalletHistory(input: string): Promise<WalletHistory> {
  const address = parseAddress(input);
  // Bitquery stores addresses in lowercase.
  const addr = address.toLowerCase();

  const [data, rpc] = await Promise.all([
    bitqueryRequest<WalletHistoryData>(WALLET_HISTORY_QUERY, { addr, limit: MAX_CONTRACTS_LISTED }),
    readRpcFacts(address),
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
    "firstSeenAt is based on transactions the wallet sent. Incoming transfers are not checked yet, so a wallet that only received funds has firstSeenAt = null.",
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

  // Compare like with like: the nonce at Bitquery's last indexed block vs the window count.
  const nonceAtIndexed =
    useNonce && latestBlock ? await readNonceAt(address, toNumber(latestBlock.Number)) : null;
  const sentBeforeWindow =
    nonceAtIndexed !== null ? Math.max(0, nonceAtIndexed - transactionCountInWindow) : null;

  if (sentBeforeWindow !== null && sentBeforeWindow > 0) {
    limitations.push(
      `The wallet sent ${sentBeforeWindow} transaction(s) before the data window (nonce ${nonceAtIndexed} at block ${latestBlock?.Number} vs ${transactionCountInWindow} seen by Bitquery). Its real first activity is earlier than ${first ? "firstSeenAt" : "the data window"}: do not treat it as a new wallet.`,
    );
  } else if (sentBeforeWindow === null && useNonce && rpc.nonce > transactionCountInWindow) {
    limitations.push(
      `The RPC nonce (${rpc.nonce}) is higher than the ${transactionCountInWindow} transactions Bitquery shows, so the wallet probably has activity before the data window (part of the gap may be blocks Bitquery has not indexed yet). Do not treat it as a new wallet.`,
    );
  } else if (first && first.Block.Time.slice(0, 10) === dataWindowStart.slice(0, 10)) {
    limitations.push(
      "firstSeenAt is on the first day of the data window, so the wallet may have been active earlier.",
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

  return {
    address,
    chainId: ELYSIUM_CHAIN_ID,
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
    dataWindowStart,
    dataWindowStartBlock: windowBlock ? toNumber(windowBlock.Number) : null,
    dataWindowEnd: latestBlock?.Time ?? null,
    dataWindowEndBlock: latestBlock ? toNumber(latestBlock.Number) : null,
    limitations,
    fetchedAt: new Date().toISOString(),
  };
}

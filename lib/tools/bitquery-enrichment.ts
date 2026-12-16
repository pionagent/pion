import { bitqueryRequest, BitqueryError, isBitqueryConfigured, type BitqueryErrorKind } from "@/lib/tools/bitquery";

// Optional Bitquery enrichment for wallet history. Nothing depends on it: the score uses RPC data only.
// It adds what our RPC provider cannot give cheaply: transaction types (L1 retryables, Arbitrum types
// 100-106) and contracts created through any factory, inside Bitquery's few-day window.
//
// Failure is normal (free quota, timeouts): the result then has status "unavailable" and a short,
// fixed reason. Raw upstream text and the token never appear in the output. After a quota or access
// error, Bitquery is not called again for a while, so a used-up quota costs no time per request.

const TIMEOUT_MS = 6_000;
/**
 * Bitquery's name for the chain Pion reads (BITQUERY_NETWORK), or null when it is not set. Robinhood Chain (4663)
 * was not in Bitquery's network list when Pion moved there (2026-12-16), so the enrichment stays off until
 * Bitquery covers it and the name is set.
 */
function bitqueryNetwork(): string | null {
  const n = (process.env.BITQUERY_NETWORK ?? "").trim();
  return /^[a-z0-9_]+$/.test(n) ? n : null;
}
/** After a quota or auth error, skip Bitquery for this long. */
const BACKOFF_MS = 10 * 60_000;

export type BitqueryEnrichment = {
  status: "ok" | "empty" | "unavailable" | "skipped" | "not-configured";
  /** Short fixed reason when status is not "ok", e.g. "Optional data source unavailable: quota reached". Never names the provider. */
  reason: string | null;
  dataWindowStart: string | null;
  dataWindowEnd: string | null;
  /** Sent transactions per Arbitrum-style type inside Bitquery's window, e.g. {"2": 4880, "105": 3}. */
  transactionTypesInWindow: Record<string, number> | null;
  /** Contracts created directly or by any factory in the wallet's transactions, inside Bitquery's window. */
  contractsCreatedInWindow: number | null;
  /** Bitquery requests made for this lookup (0 or 1). */
  requests: number;
};

const QUERY = /* GraphQL */ `
  query WalletEnrichment($addr: String!) {
    EVM(network: NETWORK) {
      window: Blocks(orderBy: { ascending: Block_Number }, limit: { count: 1 }) {
        Block { Time }
      }
      latest: Blocks(orderBy: { descending: Block_Number }, limit: { count: 1 }) {
        Block { Time }
      }
      sentByType: Transactions(where: { Transaction: { From: { is: $addr } } }) {
        Transaction { Type }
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

type Data = {
  EVM?: {
    window?: { Block: { Time: string } }[];
    latest?: { Block: { Time: string } }[];
    sentByType?: { Transaction: { Type: number }; count: string | number }[];
    createdCount?: { count: string | number }[];
  } | null;
};

const REASON_BY_KIND: Record<BitqueryErrorKind, string> = {
  config: "Optional data source not set up",
  auth: "Optional data source unavailable: access refused",
  rate_limit: "Optional data source unavailable: quota reached",
  timeout: "Optional data source unavailable: timed out",
  upstream: "Optional data source unavailable: upstream error",
  query: "Optional data source unavailable: query error",
};

let backoff: { until: number; reason: string } | null = null;

/** Test hook: forget a previous quota/auth backoff. */
export function resetBitqueryBackoff(): void {
  backoff = null;
}

const empty = (status: BitqueryEnrichment["status"], reason: string, requests: number): BitqueryEnrichment => ({
  status,
  reason,
  dataWindowStart: null,
  dataWindowEnd: null,
  transactionTypesInWindow: null,
  contractsCreatedInWindow: null,
  requests,
});

/** Never throws. `addressLower`: Bitquery stores addresses in lowercase. */
export async function getBitqueryEnrichment(addressLower: string): Promise<BitqueryEnrichment> {
  const network = bitqueryNetwork();
  if (network === null) return empty("not-configured", "Optional data source does not cover this network", 0);
  if (!isBitqueryConfigured()) return empty("not-configured", REASON_BY_KIND.config, 0);
  if (backoff && backoff.until > Date.now()) {
    const minutes = Math.ceil((backoff.until - Date.now()) / 60_000);
    return empty("skipped", `${backoff.reason} (not retried for ${minutes} more minute${minutes === 1 ? "" : "s"})`, 0);
  }

  let data: Data;
  try {
    data = await bitqueryRequest<Data>(QUERY.replace("NETWORK", network), { addr: addressLower }, { timeoutMs: TIMEOUT_MS });
  } catch (err) {
    const kind: BitqueryErrorKind = err instanceof BitqueryError ? err.kind : "upstream";
    const reason = REASON_BY_KIND[kind];
    if (kind === "rate_limit" || kind === "auth") backoff = { until: Date.now() + BACKOFF_MS, reason };
    return empty("unavailable", reason, 1);
  }

  const evm = data?.EVM;
  const windowStart = evm?.window?.[0]?.Block?.Time ?? null;
  if (!evm || !windowStart || !Array.isArray(evm.sentByType)) {
    return empty("empty", "Optional data source returned no data", 1);
  }
  backoff = null;
  const types: Record<string, number> = {};
  for (const row of evm.sentByType) types[String(row.Transaction.Type)] = Number(row.count) || 0;
  return {
    status: "ok",
    reason: null,
    dataWindowStart: windowStart,
    dataWindowEnd: evm.latest?.[0]?.Block?.Time ?? null,
    transactionTypesInWindow: types,
    contractsCreatedInWindow: Number(evm.createdCount?.[0]?.count ?? 0) || 0,
    requests: 1,
  };
}

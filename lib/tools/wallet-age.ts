import path from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";

// Real wallet age from the Elysium RPC's historical state (archive access), independent of
// Bitquery's short data window.
//
// A wallet's nonce only ever goes up, and it becomes > 0 in the block that contains the first
// transaction the wallet sent. So a binary search over block numbers finds that block in
// about log2(latest block) calls (~25 for ~22M blocks), plus 3 more:
// latest block number, nonce at latest, and the found block with its transactions.
//
// Verified on 2026-12-10: the RPC serves state back to block 1 (2026-10-19). For example
// 0xbc6c…844a has nonce 8 at block 9,999 and 9 at block 10,000, matching its transaction there.
//
// Caching: a found first sent transaction never changes, so it is kept forever in
// .cache/wallet-first-sent.json (keyed by chain ID and checksummed address) and survives restarts.
// "Never sent" (nonce 0) can change with the wallet's next transaction, so it is NEVER written to
// disk: it is only remembered in memory for a few minutes.

/** Overall time budget for one lookup, so a slow RPC cannot hang the API route. */
const LOOKUP_DEADLINE_MS = 20_000;
/** A wallet that has never sent may send soon, so that answer is only cached briefly, in memory. */
const NEVER_SENT_TTL_MS = 5 * 60_000;
/** After the RPC reports that historical state is missing, skip lookups for a while. */
const ARCHIVE_UNAVAILABLE_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 5_000;

export type FirstSentActivity =
  | {
      status: "found";
      firstSentBlock: number;
      /** Null only if the block holds no transaction from the wallet (should not happen). */
      firstSentTxHash: string | null;
      firstSentAt: string;
      ageDays: number;
      /** RPC calls this lookup made (0 when served from the cache). */
      rpcCalls: number;
      fromCache: boolean;
    }
  | { status: "never-sent"; rpcCalls: number; fromCache: boolean }
  | { status: "unavailable"; reason: string; rpcCalls: number; fromCache: boolean };

/** What is persisted for a wallet whose first sent transaction was found. */
export type FirstSentRecord = { firstSentBlock: number; firstSentTxHash: string | null; firstSentAt: string };

function isFirstSentRecord(v: unknown): v is FirstSentRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.firstSentBlock === "number" &&
    Number.isInteger(r.firstSentBlock) &&
    r.firstSentBlock >= 0 &&
    (r.firstSentTxHash === null || (typeof r.firstSentTxHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(r.firstSentTxHash))) &&
    typeof r.firstSentAt === "string" &&
    Number.isFinite(Date.parse(r.firstSentAt))
  );
}

/** Only checksummed addresses are keys, so one wallet can never have two entries. */
const isChecksummedAddress = (k: string): boolean => isAddress(k) && getAddress(k) === k;

export const WALLET_FIRST_SENT_FILE = path.join(cacheDir(), "wallet-first-sent.json");

/** Loaded from disk once, when this module is first imported by the server. */
const firstSentStore = new JsonChainStore<FirstSentRecord>({
  filePath: WALLET_FIRST_SENT_FILE,
  chainId: ELYSIUM_CHAIN_ID,
  label: "Wallet first-sent cache",
  isKey: isChecksummedAddress,
  isValue: isFirstSentRecord,
});

// In memory only: "never sent" answers, keyed by checksummed address, with an expiry time.
const neverSentUntil = new Map<string, number>();
const inFlight = new Map<string, Promise<FirstSentActivity>>();
let archiveUnavailableUntil = 0;

const ARCHIVE_MISSING_PATTERN =
  /missing trie node|state (is )?not available|historical state|pruned|archive|header not found|unknown block/i;

/** Short, secret-free reason: never forwards URLs, keys or multi-line viem details. */
function safeReason(err: unknown): string {
  const e = err as { shortMessage?: unknown; message?: unknown; name?: unknown };
  const raw =
    typeof e?.shortMessage === "string"
      ? e.shortMessage
      : typeof e?.message === "string"
        ? e.message.split("\n")[0]
        : String(err);
  const clean = raw
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[redacted]")
    .slice(0, 200);
  const name = typeof e?.name === "string" ? e.name : "Error";
  return `${name}: ${clean}`;
}

function ageDaysSince(iso: string): number {
  return Math.round(((Date.now() - Date.parse(iso)) / 86_400_000) * 100) / 100;
}

function rememberNeverSent(key: string) {
  if (neverSentUntil.size >= MAX_CACHE_ENTRIES) {
    const oldest = neverSentUntil.keys().next().value;
    if (oldest !== undefined) neverSentUntil.delete(oldest);
  }
  neverSentUntil.set(key, Date.now() + NEVER_SENT_TTL_MS);
}

class DeadlineError extends Error {
  constructor() {
    super(`Wallet age lookup took longer than ${LOOKUP_DEADLINE_MS / 1000}s.`);
    this.name = "DeadlineError";
  }
}

async function search(address: Address): Promise<FirstSentActivity> {
  const client = getPublicClient();
  const started = Date.now();
  let rpcCalls = 0;

  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (Date.now() - started > LOOKUP_DEADLINE_MS) throw new DeadlineError();
    rpcCalls++;
    return fn();
  };
  const nonceAt = (block: bigint) =>
    call(() => client.getTransactionCount({ address, blockNumber: block }));

  try {
    const latest = await call(() => client.getBlockNumber());
    if ((await nonceAt(latest)) === 0) {
      return { status: "never-sent", rpcCalls, fromCache: false };
    }

    // Invariant: nonce(lo) == 0 (genesis) and nonce(hi) > 0.
    let lo = BigInt(0);
    let hi = latest;
    while (hi - lo > BigInt(1)) {
      const mid = (lo + hi) / BigInt(2);
      if ((await nonceAt(mid)) > 0) hi = mid;
      else lo = mid;
    }

    const block = await call(() => client.getBlock({ blockNumber: hi, includeTransactions: true }));
    const mine = block.transactions.filter((tx) => tx.from.toLowerCase() === address.toLowerCase());
    // Prefer the nonce-0 transaction; a wallet can send several in its first block.
    const firstTx = mine.find((tx) => tx.nonce === 0) ?? mine[0];

    // Same ISO format as Bitquery (no milliseconds; block times are whole seconds).
    const firstSentAt = new Date(Number(block.timestamp) * 1000).toISOString().replace(".000Z", "Z");

    return {
      status: "found",
      firstSentBlock: Number(hi),
      firstSentTxHash: firstTx?.hash ?? null,
      firstSentAt,
      ageDays: ageDaysSince(firstSentAt),
      rpcCalls,
      fromCache: false,
    };
  } catch (err) {
    const reason = safeReason(err);
    if (ARCHIVE_MISSING_PATTERN.test(reason)) {
      archiveUnavailableUntil = Date.now() + ARCHIVE_UNAVAILABLE_TTL_MS;
      return {
        status: "unavailable",
        reason: `The Elysium RPC does not serve historical state for old blocks (${reason}).`,
        rpcCalls,
        fromCache: false,
      };
    }
    return { status: "unavailable", reason: `RPC lookup failed: ${reason}`, rpcCalls, fromCache: false };
  }
}

/**
 * Finds the block, transaction and time of the first transaction this address sent, using the
 * RPC's historical nonce. Never throws: failures come back as status "unavailable" with a safe reason.
 */
export async function findFirstSentActivity(input: string): Promise<FirstSentActivity> {
  if (!isAddress(input, { strict: false })) {
    return { status: "unavailable", reason: "Invalid address.", rpcCalls: 0, fromCache: false };
  }
  const address = getAddress(input);
  const key: string = address; // checksummed

  // A found first sent transaction is permanent, so the cache answers even without the RPC.
  const stored = firstSentStore.get(key);
  if (stored) {
    return { status: "found", ...stored, ageDays: ageDaysSince(stored.firstSentAt), rpcCalls: 0, fromCache: true };
  }
  const neverSent = neverSentUntil.get(key);
  if (neverSent !== undefined) {
    if (neverSent > Date.now()) return { status: "never-sent", rpcCalls: 0, fromCache: true };
    neverSentUntil.delete(key);
  }

  if (!isRpcConfigured) {
    return { status: "unavailable", reason: "ELYSIUM_RPC_URL is not set.", rpcCalls: 0, fromCache: false };
  }
  if (archiveUnavailableUntil > Date.now()) {
    return {
      status: "unavailable",
      reason: "The Elysium RPC recently reported that historical state is not available; retrying later.",
      rpcCalls: 0,
      fromCache: false,
    };
  }

  // Two requests for the same wallet at the same time share one search.
  const pending = inFlight.get(key);
  if (pending) return pending;

  const job = search(address)
    .then(async (result) => {
      if (result.status === "found") {
        // Permanent fact: keep it in memory and on disk. flush() never throws.
        firstSentStore.set(key, {
          firstSentBlock: result.firstSentBlock,
          firstSentTxHash: result.firstSentTxHash,
          firstSentAt: result.firstSentAt,
        });
        await firstSentStore.flush();
      } else if (result.status === "never-sent") {
        // Can change at any time: memory only, short expiry, never written to disk.
        rememberNeverSent(key);
      }
      return result;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

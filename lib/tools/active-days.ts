import { getAddress, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { DEFAULT_DAY_START_FILE, DayStartStore } from "@/lib/tools/day-start-store";

// Distinct UTC days on which a wallet sent at least one transaction, from the RPC's historical state.
//
// How: a wallet's nonce only goes up, so a range of days had activity exactly when the nonce at its
// end is higher than at its start. We bisect the wallet's lifetime by days and skip every range
// where the nonce did not change. A range whose nonce went up by exactly 1 holds exactly 1 active day.
//
// Cost: each check needs the first block of a UTC day. Elysium's block rate varies wildly (tens of
// blocks per day at launch, millions now), so finding one costs ~12-17 timestamp reads. Day-start
// blocks never change, so they are shared by all wallets and persisted to .cache/ on disk (keyed by
// chain ID), surviving server restarts. Measured on 2026-12-10 with a cold cache: 134 calls for a
// 49-day wallet with 6 active days.
// The nonce checks themselves are cheap (4-28 per wallet).
//
// If the per-request budget runs out, the result is a proven range [min, max] and status "estimate".

const DAY_S = 86_400;
/** Most RPC calls one count may make (day-start searches + nonce checks). */
const MAX_RPC_CALLS = 150;
/** Wall-clock budget for one count. */
const DEADLINE_MS = 15_000;
/** Results are reused for a while; only today's activity can change them. */
const RESULT_TTL_MS = 10 * 60_000;
const MAX_TIMESTAMP_CACHE = 50_000;

export type ActiveDaysSource = "rpc-historical-state" | "estimate" | "unavailable";

export type ActiveDays = {
  /** Exact count, or the proven lower bound when source is "estimate". Null when unavailable. */
  activeDays: number | null;
  /** Proven bounds. Equal to activeDays when exact. */
  activeDaysMin: number | null;
  activeDaysMax: number | null;
  /** Calendar UTC days from the first sent transaction's day to today, inclusive. */
  daysSinceFirstSent: number | null;
  source: ActiveDaysSource;
  /** Why the result is an estimate or unavailable, in plain English. */
  note: string | null;
  rpcCalls: number;
};

// Shared across requests (immutable chain history).
const blockTimestamp = new Map<number, number>();
/** Loaded from disk once, when this module is first imported by the server. */
const dayStartBlock = new DayStartStore(DEFAULT_DAY_START_FILE, ELYSIUM_CHAIN_ID);
const results = new Map<string, { value: ActiveDays; expiresAt: number }>();

class BudgetExceeded extends Error {}

type Budget = { calls: number; startedAt: number };

function spend(budget: Budget) {
  if (budget.calls >= MAX_RPC_CALLS || Date.now() - budget.startedAt > DEADLINE_MS) {
    throw new BudgetExceeded();
  }
  budget.calls++;
}

async function timestampOf(block: number, budget: Budget): Promise<number> {
  const cached = blockTimestamp.get(block);
  if (cached !== undefined) return cached;
  spend(budget);
  const b = await getPublicClient().getBlock({ blockNumber: BigInt(block) });
  const ts = Number(b.timestamp);
  if (blockTimestamp.size >= MAX_TIMESTAMP_CACHE) {
    const oldest = blockTimestamp.keys().next().value;
    if (oldest !== undefined) blockTimestamp.delete(oldest);
  }
  blockTimestamp.set(block, ts);
  return ts;
}

/** First block whose timestamp is >= the start of UTC day `day` (days since 1970-01-01). */
async function firstBlockOfDay(day: number, latest: number, budget: Budget): Promise<number> {
  const cached = dayStartBlock.get(day);
  if (cached !== undefined) return cached;
  const t = day * DAY_S;

  // Bracket with the closest timestamps already known.
  let lo = 1;
  let hi = latest;
  for (const [b, ts] of blockTimestamp) {
    if (ts < t && b > lo) lo = b;
    if (ts >= t && b < hi) hi = b;
  }
  let tLo = await timestampOf(lo, budget);
  let tHi = await timestampOf(hi, budget);
  if (tLo >= t) {
    dayStartBlock.set(day, lo);
    return lo;
  }

  // Alternate interpolation (fast when the block rate is steady) and bisection (guaranteed progress).
  for (let i = 0; hi - lo > 1; i++) {
    let mid =
      i % 2 === 0 && tHi > tLo
        ? lo + Math.round(((t - tLo) / (tHi - tLo)) * (hi - lo))
        : Math.floor((lo + hi) / 2);
    mid = Math.min(hi - 1, Math.max(lo + 1, mid));
    const tMid = await timestampOf(mid, budget);
    if (tMid >= t) {
      hi = mid;
      tHi = tMid;
    } else {
      lo = mid;
      tLo = tMid;
    }
  }
  dayStartBlock.set(day, hi);
  return hi;
}

/**
 * First block of UTC day `day` (days since 1970-01-01), and the latest block, for callers outside this
 * module (the recent-activity window in wallet-history.ts). Uses and fills the shared disk cache.
 * Returns null when the RPC cannot answer within a small budget. Never throws.
 */
export async function dayStartBlockFor(
  day: number,
): Promise<{ block: number; latestBlock: number; rpcCalls: number } | null> {
  if (!isRpcConfigured) return null;
  const budget: Budget = { calls: 0, startedAt: Date.now() };
  try {
    spend(budget);
    const latest = Number(await getPublicClient().getBlockNumber());
    const block = await firstBlockOfDay(day, latest, budget);
    return { block, latestBlock: latest, rpcCalls: budget.calls };
  } catch {
    return null;
  } finally {
    await dayStartBlock.flush();
  }
}

/** Fallback when historical state cannot be used: bounds from age and transaction count only. */
export function estimateActiveDays(
  daysSinceFirstSent: number | null,
  transactionCount: number,
  note: string,
): ActiveDays {
  if (transactionCount <= 0) {
    return { activeDays: 0, activeDaysMin: 0, activeDaysMax: 0, daysSinceFirstSent, source: "estimate", note, rpcCalls: 0 };
  }
  const max = daysSinceFirstSent === null ? transactionCount : Math.min(daysSinceFirstSent, transactionCount);
  // Use the lower bound: at least one day. Conservative on purpose, so it cannot be gamed upward.
  return { activeDays: 1, activeDaysMin: 1, activeDaysMax: max, daysSinceFirstSent, source: "estimate", note, rpcCalls: 0 };
}

type Range = { lo: number; hi: number; nLo: number; nHi: number };

/**
 * Counts distinct UTC days with at least one sent transaction, from the first sent transaction to now.
 * Never throws.
 */
export async function countActiveDays(
  input: string,
  firstSentAt: string,
  transactionCountHint: number,
): Promise<ActiveDays> {
  try {
    return await countActiveDaysOnce(input, firstSentAt, transactionCountHint);
  } finally {
    // Save any day-start blocks found during this count (also after a budget stop). Never throws.
    await dayStartBlock.flush();
  }
}

async function countActiveDaysOnce(
  input: string,
  firstSentAt: string,
  transactionCountHint: number,
): Promise<ActiveDays> {
  const firstDay = Math.floor(Date.parse(firstSentAt) / 1000 / DAY_S);
  const roughDays = Math.floor(Date.now() / 1000 / DAY_S) - firstDay + 1;

  if (!isRpcConfigured) {
    return estimateActiveDays(roughDays, transactionCountHint, "ELYSIUM_RPC_URL is not set, so active days are estimated.");
  }

  const address: Address = getAddress(input);
  const key = `${address.toLowerCase()}:${firstDay}`;
  const hit = results.get(key);
  if (hit && hit.expiresAt > Date.now()) return { ...hit.value, rpcCalls: 0 };

  const client = getPublicClient();
  const budget: Budget = { calls: 0, startedAt: Date.now() };
  let latest = 0;
  let totalDays = roughDays;

  // State kept outside the try so a budget stop can still report proven bounds.
  let exact = 0;
  let open: Range[] = [];

  const nonceBeforeDay = async (rel: number): Promise<number> => {
    const block = await firstBlockOfDay(firstDay + rel, latest, budget);
    spend(budget);
    return client.getTransactionCount({ address, blockNumber: BigInt(block - 1) });
  };

  try {
    spend(budget);
    latest = Number(await client.getBlockNumber());
    const latestTs = await timestampOf(latest, budget);
    totalDays = Math.floor(latestTs / DAY_S) - firstDay + 1;
    spend(budget);
    const nonceNow = await client.getTransactionCount({ address, blockNumber: BigInt(latest) });

    // Nonce before the first sent day is 0 by definition of "first sent".
    open = [{ lo: 0, hi: totalDays, nLo: 0, nHi: nonceNow }];

    // Breadth-first: resolve what can be resolved, split the rest; one parallel round per level.
    while (open.length > 0) {
      const next: Range[] = [];
      const toSplit: Range[] = [];
      for (const r of open) {
        if (r.nHi === r.nLo) continue;
        if (r.hi - r.lo === 1 || r.nHi - r.nLo === 1) exact += 1;
        else toSplit.push(r);
      }
      // From here on only the ranges still being split are unresolved (used if the budget runs out).
      open = toSplit;
      const mids = await Promise.all(
        toSplit.map(async (r) => {
          const mid = Math.floor((r.lo + r.hi) / 2);
          return { r, mid, nMid: await nonceBeforeDay(mid) };
        }),
      );
      for (const { r, mid, nMid } of mids) {
        next.push({ lo: r.lo, hi: mid, nLo: r.nLo, nHi: nMid }, { lo: mid, hi: r.hi, nLo: nMid, nHi: r.nHi });
      }
      open = next;
    }

    const value: ActiveDays = {
      activeDays: exact,
      activeDaysMin: exact,
      activeDaysMax: exact,
      daysSinceFirstSent: totalDays,
      source: "rpc-historical-state",
      note: null,
      rpcCalls: budget.calls,
    };
    results.set(key, { value, expiresAt: Date.now() + RESULT_TTL_MS });
    return value;
  } catch (err) {
    if (err instanceof BudgetExceeded && open.length > 0) {
      // Every unresolved range with a nonce increase holds between 1 and min(days, txs) active days.
      const min = exact + open.length;
      const max = exact + open.reduce((s, r) => s + Math.min(r.hi - r.lo, r.nHi - r.nLo), 0);
      return {
        activeDays: min,
        activeDaysMin: min,
        activeDaysMax: max,
        daysSinceFirstSent: totalDays,
        source: "estimate",
        note: `The exact count needed more than ${MAX_RPC_CALLS} RPC calls or ${DEADLINE_MS / 1000}s, so active days are a proven range (${min}-${max}) and the lower bound is used. Day-start blocks are now cached, so a later request is cheaper and usually exact.`,
        rpcCalls: budget.calls,
      };
    }
    const reason = err instanceof BudgetExceeded ? "the RPC budget ran out" : "the RPC lookup failed";
    return estimateActiveDays(
      totalDays,
      transactionCountHint,
      `Active days could not be read from historical state (${reason}), so they are estimated from age and transaction count (lower bound used).`,
    );
  }
}

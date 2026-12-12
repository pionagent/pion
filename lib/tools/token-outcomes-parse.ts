import type { ParsedRow } from "@/lib/tools/early-buyers-parse";

// Pure outcome math for one Montra launch, from the token's transfers. No network here.
//
// Why transfers are enough: a Montra pool starts with the whole supply on one side, in one liquidity range,
// at the lowest possible price. Inside that range the pool price depends only on how many tokens have left
// the pool: sqrtPrice = sqrtPrice0 - tokensOut * 2^96 / L (checked against swap events and against getSlot0
// at historical blocks). So the pool's token balance, rebuilt from transfers, gives the exact price after
// every transfer, including the true peak (not just samples).
//
// State is built incrementally: transfers are applied in order and the state can be stored and continued
// later from the next block, so an old launch costs about one call per refresh.

export const Q96 = BigInt(2) ** BigInt(96);
/** Liquidity of Montra's launch range, the same in every launch swap event checked (100 of 100). */
export const MONTRA_LIQUIDITY = BigInt("205600513195795932137885");

/** Fixed sampling horizons after launch, in seconds. Samples, not the true peak. */
export const HORIZONS = [
  { id: "1h", label: "1 hour", seconds: 3600 },
  { id: "6h", label: "6 hours", seconds: 6 * 3600 },
  { id: "24h", label: "24 hours", seconds: 24 * 3600 },
  { id: "7d", label: "7 days", seconds: 7 * 24 * 3600 },
] as const;
export type HorizonId = (typeof HORIZONS)[number]["id"];

export type SenderTotals = { soldRaw: string; movedRaw: string; sells: number };

/** Everything needed to continue the computation later. Bigints are stored as decimal strings. */
export type OutcomeState = {
  /** Last block whose transfers are all applied; the next read starts at cursorBlock + 1. */
  cursorBlock: number;
  transfersApplied: number;
  /** Largest pool balance seen: the supply deposited at launch. */
  depositedRaw: string;
  poolBalanceRaw: string;
  peakOutRaw: string;
  peakAt: string | null;
  peakBlock: number | null;
  /** Tokens out of the pool at each horizon; set only once the horizon has passed. */
  horizonsOutRaw: Partial<Record<HorizonId, string>>;
  /** Highest tokens out (and when) up to each horizon; set together with horizonsOutRaw. */
  horizonsPeak: Partial<Record<HorizonId, { outRaw: string; at: string | null }>>;
  /** Outgoing totals per sender (lowercase address): to trading contracts (sold) or elsewhere (moved). */
  senders: Record<string, SenderTotals>;
};

export function emptyState(launchBlock: number): OutcomeState {
  return {
    cursorBlock: launchBlock - 1,
    transfersApplied: 0,
    depositedRaw: "0",
    poolBalanceRaw: "0",
    peakOutRaw: "0",
    peakAt: null,
    peakBlock: null,
    horizonsOutRaw: {},
    horizonsPeak: {},
    senders: {},
  };
}

const big = (s: string) => BigInt(s);

/**
 * Applies transfers (sorted by block and log index, all from blocks after state.cursorBlock) and returns a
 * new state. `complete` says the rows reach the chain head (no more pages): then the last block is final and
 * horizons that ended before `nowIso` are set. Without it, the last block is held back (it may be cut off
 * by the page limit) and applied on the next call.
 */
export function applyTransfers(
  prev: OutcomeState,
  rows: readonly ParsedRow[],
  ctx: { launchedAt: string; poolManager: string; tradingContracts: readonly string[]; complete: boolean; nowIso: string },
): OutcomeState {
  const pm = ctx.poolManager.toLowerCase();
  const trading = new Set(ctx.tradingContracts.map((a) => a.toLowerCase()));
  const launchTs = Date.parse(ctx.launchedAt);
  const fresh = rows.filter((r) => r.block > prev.cursorBlock);
  const lastBlock = fresh.length ? fresh[fresh.length - 1].block : null;
  const usable = ctx.complete || lastBlock === null ? fresh : fresh.filter((r) => r.block < lastBlock);

  let deposited = big(prev.depositedRaw);
  let balance = big(prev.poolBalanceRaw);
  let peakOut = big(prev.peakOutRaw);
  let peakAt = prev.peakAt;
  let peakBlock = prev.peakBlock;
  const horizons = { ...prev.horizonsOutRaw };
  const horizonPeaks = { ...prev.horizonsPeak };
  const senders: Record<string, SenderTotals> = { ...prev.senders };

  const settleHorizons = (untilTs: number) => {
    // Horizons that ended before `untilTs` keep the tokens-out value from before it.
    for (const h of HORIZONS) {
      if (horizons[h.id] !== undefined) continue;
      if (launchTs + h.seconds * 1000 < untilTs) {
        horizons[h.id] = (deposited - balance).toString();
        horizonPeaks[h.id] = { outRaw: peakOut.toString(), at: peakAt };
      }
    }
  };

  for (const r of usable) {
    const t = r.time ? Date.parse(r.time) : NaN;
    if (Number.isFinite(t) && deposited > BigInt(0)) settleHorizons(t);
    const from = r.from.toLowerCase();
    const to = r.to.toLowerCase();
    if (to === pm) balance += r.amountRaw;
    if (from === pm) balance -= r.amountRaw;
    if (balance > deposited) deposited = balance;
    const out = deposited - balance;
    if (out > peakOut) {
      peakOut = out;
      peakAt = r.time;
      peakBlock = r.block;
    }
    if (from !== pm && from !== "0x0000000000000000000000000000000000000000") {
      const s = senders[from] ?? { soldRaw: "0", movedRaw: "0", sells: 0 };
      senders[from] = trading.has(to)
        ? { soldRaw: (big(s.soldRaw) + r.amountRaw).toString(), movedRaw: s.movedRaw, sells: s.sells + 1 }
        : { soldRaw: s.soldRaw, movedRaw: (big(s.movedRaw) + r.amountRaw).toString(), sells: s.sells };
    }
  }
  if (ctx.complete && deposited > BigInt(0)) settleHorizons(Date.parse(ctx.nowIso));

  const appliedLast = usable.length ? usable[usable.length - 1].block : null;
  return {
    cursorBlock: ctx.complete && lastBlock !== null ? lastBlock : appliedLast ?? prev.cursorBlock,
    transfersApplied: prev.transfersApplied + usable.length,
    depositedRaw: deposited.toString(),
    poolBalanceRaw: balance.toString(),
    peakOutRaw: peakOut.toString(),
    peakAt,
    peakBlock,
    horizonsOutRaw: horizons,
    horizonsPeak: horizonPeaks,
    senders,
  };
}

/**
 * Price after `outRaw` tokens left the pool, as a multiple of the launch price; null when the amount is
 * beyond the launch range (the formula no longer applies).
 */
export function priceMultiple(outRaw: bigint, sqrtPrice0: bigint, liquidity: bigint = MONTRA_LIQUIDITY): number | null {
  const sq = sqrtPrice0 - (outRaw * Q96) / liquidity;
  if (sq <= BigInt(0)) return null;
  return (Number(sqrtPrice0) / Number(sq)) ** 2;
}

/** Same multiple from a pool's sqrtPriceX96 (getSlot0), for the cross-check. Token is currency1. */
export function multipleFromSqrtPrice(sqrtPriceX96: bigint, sqrtPrice0: bigint): number | null {
  if (sqrtPriceX96 <= BigInt(0)) return null;
  return (Number(sqrtPrice0) / Number(sqrtPriceX96)) ** 2;
}

/** a / b in percent with 2 decimals (null when b is 0). */
export const pctOf = (a: bigint, b: bigint): number | null => (b === BigInt(0) ? null : Number((a * BigInt(1_000_000)) / b) / 10_000);

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export type SellSummary = {
  /** Tokens sent to the pool, Uniswap routers or the launcher, as % of supply. */
  soldPctOfSupply: number | null;
  /** Tokens sent anywhere else (another wallet or an aggregator), as % of supply; not followed further. */
  movedPctOfSupply: number | null;
  sells: number;
};

export function sellsOf(state: OutcomeState, addresses: readonly string[], supplyRaw: bigint): SellSummary {
  let sold = BigInt(0);
  let moved = BigInt(0);
  let sells = 0;
  for (const a of new Set(addresses.map((x) => x.toLowerCase()))) {
    const s = state.senders[a];
    if (!s) continue;
    sold += big(s.soldRaw);
    moved += big(s.movedRaw);
    sells += s.sells;
  }
  return { soldPctOfSupply: pctOf(sold, supplyRaw), movedPctOfSupply: pctOf(moved, supplyRaw), sells };
}

export type PriceSummary = {
  /** True peak (at transfer level) as a multiple of the launch price. */
  peakMultiple: number | null;
  peakAt: string | null;
  minutesFromLaunchToPeak: number | null;
  nowMultiple: number | null;
  /** Price now compared with the peak, in percent (negative = below the peak). */
  changeFromPeakPct: number | null;
  /** The largest fall possible for this peak: the price cannot go below the launch price. */
  largestPossibleFallPct: number | null;
  horizons: {
    id: HorizonId;
    label: string;
    status: "sampled" | "not reached yet";
    multiple: number | null;
    vsPeakPct: number | null;
    /** Highest price up to this horizon (not after it), and minutes from launch to it. */
    peakSoFarMultiple: number | null;
    minutesToPeakSoFar: number | null;
  }[];
};

export function summarizePrice(state: OutcomeState, sqrtPrice0: bigint, launchedAt: string): PriceSummary {
  const peakOut = big(state.peakOutRaw);
  const nowOut = big(state.depositedRaw) - big(state.poolBalanceRaw);
  const peak = priceMultiple(peakOut, sqrtPrice0);
  const now = priceMultiple(nowOut, sqrtPrice0);
  const vsPeak = (m: number | null) => (m !== null && peak ? round(((m - peak) / peak) * 100, 2) : null);
  return {
    peakMultiple: peak === null ? null : round(peak),
    peakAt: state.peakAt,
    minutesFromLaunchToPeak: state.peakAt ? round((Date.parse(state.peakAt) - Date.parse(launchedAt)) / 60_000, 1) : null,
    nowMultiple: now === null ? null : round(now),
    changeFromPeakPct: vsPeak(now),
    largestPossibleFallPct: peak ? round((1 / peak - 1) * 100, 2) : null,
    horizons: HORIZONS.map((h) => {
      const raw = state.horizonsOutRaw[h.id];
      if (raw === undefined) {
        return { id: h.id, label: h.label, status: "not reached yet" as const, multiple: null, vsPeakPct: null, peakSoFarMultiple: null, minutesToPeakSoFar: null };
      }
      const m = priceMultiple(big(raw), sqrtPrice0);
      const hp = state.horizonsPeak[h.id];
      const pm = hp ? priceMultiple(big(hp.outRaw), sqrtPrice0) : null;
      return {
        id: h.id,
        label: h.label,
        status: "sampled" as const,
        multiple: m === null ? null : round(m),
        vsPeakPct: vsPeak(m),
        peakSoFarMultiple: pm === null ? null : round(pm),
        minutesToPeakSoFar: hp?.at ? round((Date.parse(hp.at) - Date.parse(launchedAt)) / 60_000, 1) : null,
      };
    }),
  };
}

export type SupplySummary = {
  /** Tokens out of the pool (bought by traders, including the creator's buys), at the peak and now. */
  boughtAtPeakPctOfSupply: number | null;
  boughtNowPctOfSupply: number | null;
  /** Of the most that was ever out of the pool, the share still out now. */
  stillHeldPctOfPeak: number | null;
};

export function summarizeSupply(state: OutcomeState, supplyRaw: bigint): SupplySummary {
  const peakOut = big(state.peakOutRaw);
  const nowOut = big(state.depositedRaw) - big(state.poolBalanceRaw);
  return {
    boughtAtPeakPctOfSupply: pctOf(peakOut, supplyRaw),
    boughtNowPctOfSupply: pctOf(nowOut, supplyRaw),
    stillHeldPctOfPeak: peakOut > BigInt(0) ? pctOf(nowOut, peakOut) : null,
  };
}

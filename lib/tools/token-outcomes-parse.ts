import type { ParsedRow } from "@/lib/tools/early-buyers-parse";

// Pure outcome math for one Pons launch, from the token's transfers. No network here.
//
// Why transfers are enough: a Pons token starts with its whole supply in its own bonding curve, priced by a
// constant product with virtual reserves: 1,000,000,000 tokens against 1.68 ETH. After `out` tokens left
// the curve, the price is (V / (V - out))^2 times the launch price, where V is the virtual token reserve
// (checked on 2026-12-16 against 12 of 12 first buys, fee and snipe tax excluded, and against the 4.2 ETH
// graduation point). So the curve's token balance, rebuilt from transfers, gives the exact price after every
// transfer, including the true peak (not just samples). The curve graduates when 5/7 of the supply is sold
// (about 12.25x the launch price); then its remaining tokens are swept into the Uniswap v4 pool, which this
// math does not follow: a graduated token is reported as such.
//
// State is built incrementally: transfers are applied in order and the state can be stored and continued
// later from the next block, so an old launch costs about one call per refresh.

/** Pons' virtual token reserve: the curve prices as if it held this many tokens (raw, 18 decimals). */
export const PONS_VIRTUAL_TOKENS = BigInt(10) ** BigInt(27);
/** Tokens sold on the curve when it graduates: 5/7 of the supply. */
export const PONS_GRADUATION_OUT = (PONS_VIRTUAL_TOKENS * BigInt(5)) / BigInt(7);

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
  /** Tokens the curve swept to the launchpad or the pool at graduation (not bought; raw). Absent in old states. */
  sweptRaw?: string;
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
    sweptRaw: "0",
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
  ctx: {
    launchedAt: string;
    /** The token's bonding curve. */
    poolManager: string;
    tradingContracts: readonly string[];
    /** Where the curve sweeps its remaining tokens at graduation (launchpad contracts, the v4 pool). */
    sweepTargets?: readonly string[];
    complete: boolean;
    nowIso: string;
  },
): OutcomeState {
  const pm = ctx.poolManager.toLowerCase();
  const sweep = new Set((ctx.sweepTargets ?? []).map((a) => a.toLowerCase()));
  let swept = big(prev.sweptRaw ?? "0");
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
    if (from === pm && sweep.has(to)) {
      // Graduation sweep: these tokens left the curve without being bought.
      deposited -= r.amountRaw;
      swept += r.amountRaw;
      continue;
    }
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
    sweptRaw: swept.toString(),
  };
}

/**
 * Price after `outRaw` tokens left the curve, as a multiple of the launch price; null beyond the graduation
 * point (the curve no longer prices the token).
 */
export function priceMultiple(outRaw: bigint, virtualTokens: bigint = PONS_VIRTUAL_TOKENS): number | null {
  if (outRaw < BigInt(0) || outRaw > (virtualTokens * BigInt(5)) / BigInt(7)) return null;
  const left = virtualTokens - outRaw;
  if (left <= BigInt(0)) return null;
  return (Number(virtualTokens) / Number(left)) ** 2;
}

/** True once the curve swept its remaining tokens (the token graduated to its Uniswap v4 pool). */
export const isGraduated = (state: OutcomeState): boolean => big(state.sweptRaw ?? "0") > BigInt(0);

/** a / b in percent with 2 decimals (null when b is 0). */
export const pctOf = (a: bigint, b: bigint): number | null => (b === BigInt(0) ? null : Number((a * BigInt(1_000_000)) / b) / 10_000);

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export type SellSummary = {
  /** Tokens sent to the curve, the pool, Uniswap routers or Pons contracts, as % of supply. */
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

export function summarizePrice(state: OutcomeState, virtualTokens: bigint, launchedAt: string): PriceSummary {
  const peakOut = big(state.peakOutRaw);
  const nowOut = big(state.depositedRaw) - big(state.poolBalanceRaw);
  const peak = priceMultiple(peakOut, virtualTokens);
  const now = priceMultiple(nowOut, virtualTokens);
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
      const m = priceMultiple(big(raw), virtualTokens);
      const hp = state.horizonsPeak[h.id];
      const pm = hp ? priceMultiple(big(hp.outRaw), virtualTokens) : null;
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
  /** Tokens out of the curve (bought by traders, including the creator's buys), at the peak and now. */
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

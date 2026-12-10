// All thresholds and weights for the wallet score, in one place.
// Tune values here; the rules in rules.ts only read this object.
//
// Context for the defaults: Elysium launched on 2026-10-19, so on 2026-12-10 no wallet can be
// older than ~52 days. The age scale is therefore short on purpose and should be stretched
// as the chain gets older.

import type { Band } from "@/lib/scoring/types";

/** [x, points] pairs. Points are linearly interpolated between anchors and capped at the last one. */
export type Curve = ReadonlyArray<readonly [number, number]>;

export const SCORING_CONFIG = {
  /** Version tag so stored scores can be compared with the rules that made them. */
  version: "2026-12-10.1",

  age: {
    /** Max points. Age is the strongest signal: a wallet cannot fake having existed for weeks. */
    maxPoints: 50,
    /** Under this many days a wallet is "very new" and gets 0 age points. */
    veryNewDays: 1,
    /**
     * Age in days -> points. 1 day = 5, 1 week = 20, 30 days = 38, 45+ days = 50 (cap).
     * Steep early, flatter later: the first week says the most about a throwaway wallet.
     */
    curve: [
      [1, 5],
      [7, 20],
      [30, 38],
      [45, 50],
    ] as Curve,
  },

  activity: {
    /** Max points for lifetime transaction count. */
    maxPoints: 40,
    /**
     * Transactions sent -> points. Roughly logarithmic: 1 tx = 4, 10 = 15, 100 = 28, 1000+ = 40 (cap).
     * The cap stops bots from farming points with volume; the automation flag covers that case.
     */
    curve: [
      [0, 0],
      [1, 4],
      [10, 15],
      [100, 28],
      [1000, 40],
    ] as Curve,
  },

  balance: {
    /** Small weight only: balance says little about intent, and whales are not automatically honest. */
    maxPoints: 10,
    /** Below this many HYPE the balance is "near zero" (dust; cannot even pay much gas). */
    nearZeroHype: 0.001,
    /** Points for a near-zero balance: mildly negative, typical of drained or throwaway wallets. */
    nearZeroPoints: -5,
    /** HYPE balance -> points, for balances at or above nearZeroHype. 0.001 = 1, 0.1 = 5, 1+ = 10. */
    curve: [
      [0.001, 1],
      [0.1, 5],
      [1, 10],
    ] as Curve,
  },

  automation: {
    /**
     * Sent transactions per day at or above which the wallet is flagged "likely automated".
     * 500/day is one signature every ~3 minutes for 24 hours straight, beyond normal human use.
     */
    likelyAutomatedPerDay: 500,
    /** Per-day rate is computed over at least this many days, so a 5-minute-old wallet is not extrapolated wildly. */
    minDaysForRate: 1 / 24,
  },

  deployments: {
    /** "Serial deployer" needs at least this many contracts created in Bitquery's window... */
    serialMinCount: 10,
    /** ...at a rate of at least this many per day over that window. */
    serialMinPerDay: 3,
  },

  /** Total score -> band. A total at or above the bound gets that band. Checked from the top. */
  bands: [
    { min: 75, band: "established" },
    { min: 50, band: "neutral" },
    { min: 25, band: "caution" },
    { min: 0, band: "high risk" },
  ] as { min: number; band: Exclude<Band, "insufficient data" | "not a wallet"> }[],
};

export type ScoringConfig = typeof SCORING_CONFIG;

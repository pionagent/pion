// All thresholds and weights for the wallet score, in one place.
// Tune values here; the rules in rules.ts only read this object.
//
// Context for the defaults: the scale was set on the previous network, where no wallet could be older than ~52 days. Robinhood
// Chain's first block is from 2026-04-30 and its public mainnet opened in early July 2026, so wallets can now be a
// few months old: every wallet past 45 days gets full age points. The scale should be stretched as the chain gets older.

import type { Band } from "@/lib/scoring/types";

/** [x, points] pairs. Points are linearly interpolated between anchors and capped at the last one. */
export type Curve = ReadonlyArray<readonly [number, number]>;

export const SCORING_CONFIG = {
  /** Version tag so stored scores can be compared with the rules that made them. */
  version: "2026-12-16.1",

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
     * Distinct UTC days with at least one sent transaction -> points.
     * 1 day = 5, 3 = 12, 7 = 20, 14 = 28, 30 = 36, 45+ = 40 (cap).
     * Days, not transaction count: 5,000 transactions in one afternoon is still one day, so volume
     * cannot be farmed. Coming back on many separate days takes real calendar time, which is costly to fake.
     */
    curve: [
      [0, 0],
      [1, 5],
      [3, 12],
      [7, 20],
      [14, 28],
      [30, 36],
      [45, 40],
    ] as Curve,
    /**
     * Age cap: activity points can be at most maxPoints * min(1, ageDays / fullActivityAgeDays).
     * A 3-day-old wallet can earn at most 4 of 40, however busy it is; full points need 30+ days of age.
     */
    fullActivityAgeDays: 30,
  },

  balance: {
    /** Small weight only: balance says little about intent, and whales are not automatically honest. */
    maxPoints: 10,
    /**
     * Below this many ETH the balance is "near zero" (dust). Informational only: 0 points, never negative,
     * because long-lived wallets are often emptied after use.
     */
    nearZeroNative: 0.0001,
    /**
     * ETH balance -> points, for balances at or above nearZeroNative. 0.0001 = 1, 0.001 = 5, 0.01+ = 10.
     * Set on the previous network in its native coin (0.001 / 0.1 / 1) and scaled down 100x for ETH, a rough estimate of how much more
     * one ETH is worth, so similar dollar amounts earn similar points. Not measured; tune when needed.
     */
    curve: [
      [0.0001, 1],
      [0.001, 5],
      [0.01, 10],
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
    /**
     * Effect of the "likely automated" flag: the total is capped at the top of this band, and the
     * activity factor's confidence drops to activityConfidence (busy bots make activity a weak signal
     * about the person behind the wallet).
     */
    capAtBand: "caution" as Exclude<Band, "insufficient data" | "insufficient history" | "not a wallet">,
    activityConfidence: "low" as "medium" | "low",
  },

  deployments: {
    /** "Serial deployer" needs at least this many contracts created in the recent window... */
    serialMinCount: 10,
    /** ...at a rate of at least this many per day over that window. */
    serialMinPerDay: 3,
  },

  /**
   * Signals a launch-creator score needs that are not part of the wallet score yet (some are shown as their
   * own report sections). While any is missing, overall
   * confidence is capped at maxConfidenceWhileMissing and the limitations say why.
   */
  missingSignals: [
    "token outcomes",
    "funding source (shown in the report, but not yet part of the wallet score)",
    "sniper patterns (early buyers are shown in the report, but are not yet part of the wallet score)",
  ],
  maxConfidenceWhileMissing: "medium" as "medium" | "low",

  /**
   * Too little history to judge. A wallet younger than minAgeDays, or with fewer than minTransactions sent
   * in its whole life, keeps its numeric score and factors, but its band is "insufficient history" (not a
   * risk band) and confidence is "low". Being new is not evidence of bad intent.
   */
  insufficientHistory: {
    minAgeDays: 1,
    minTransactions: 2,
  },

  /** Total score -> band. A total at or above the bound gets that band. Checked from the top. */
  bands: [
    { min: 75, band: "established" },
    { min: 50, band: "neutral" },
    { min: 25, band: "caution" },
    { min: 0, band: "weak signals" },
  ] as { min: number; band: Exclude<Band, "insufficient data" | "insufficient history" | "not a wallet"> }[],
};

export type ScoringConfig = typeof SCORING_CONFIG;

/**
 * Launch behavior of a creator wallet (separate from the wallet score above; it does not change it).
 *
 * There is no ground truth about how launches end, so every threshold marks what is UNUSUAL compared with
 * ordinary launches, not what is bad. Base rates come from docs/base-rates.md: a survey of 100 launches on the launchpad
 * Pion read before Robinhood Chain, older than 24 hours (2026-11-05 to 2026-12-09), 37 of which
 * had early buyers other than the creator. They have not been measured again on Pons yet, so they are a starting
 * point only. Liquidity removal is not a rule (see missingSignals).
 */
export const LAUNCH_BEHAVIOR_CONFIG = {
  /** Version tag so stored assessments can be compared with the rules that made them. */
  version: "2026-12-11.3",
  baseRatesSource: "docs/base-rates.md (survey of 100 launches on the launchpad Pion read before Robinhood Chain, older than 24 hours, 2026-11-05 to 2026-12-09; not yet measured again on Pons)",

  rules: {
    linkedToCreatorSupply: {
      label: "Supply bought by early buyers linked to the creator",
      /** A launch shows the pattern when the share is above this (percent of supply)... */
      thresholdPct: 0,
      /** ...and the second step when it is at or above this. */
      strongThresholdPct: 10,
      weight: 2,
      /** Extra weight when the second step repeats too. */
      strongWeight: 1,
      /**
       * Stronger evidence step: at least minCount linked buys were signed by the creator for another wallet (a
       * direct on-chain fact, not a funding inference). Part of this rule, never a rule of its own: in the
       * survey it never appeared without linked supply (5 of 5 launches), because such a buy counts as linked.
       */
      signedEvidence: {
        minCount: 1,
        weight: 0.5,
        baseRate: "5 of 100 surveyed launches had a buy signed by the creator for another wallet (max 4 in one launch); all 5 also had linked supply.",
      },
      baseRate: {
        launchesWithPatternPct: 6,
        detail:
          "94 of 100 surveyed launches had 0% (p95 0.33%, max 41.8%). Among the 37 launches with outside buyers, 84% had 0% and the p95 was 13.1%.",
      },
    },
    earlyBuyerSupply: {
      label: "Supply bought by all early buyers (first 20 buyers within one hour, creator included)",
      thresholdPct: 25,
      weight: 1,
      baseRate: {
        launchesWithPatternPct: 5,
        detail:
          "p95 of all surveyed launches was 24.6%. Launches with outside buyers run higher (p75 12.1%, p90 39.2%, p95 45.8%), so compare like with like: this pattern is less unusual for a launch that was traded.",
      },
    },
    creatorFirstBuy: {
      label: "Creator's first buy (in the launch transaction)",
      thresholdPct: 6,
      /** Weak signal, low weight: a large first buy is also simply a confident creator. */
      weight: 1,
      baseRate: {
        launchesWithPatternPct: 5,
        detail: "p95 of all surveyed launches was 6.2%; median 0.35% (2.0% among launches with outside buyers). A weak signal on its own.",
      },
    },
  },

  creator: {
    /** The most recent N launches (older than the one-hour early window) are checked. */
    recentLaunches: 10,
    maxRecentLaunches: 25,
    /**
     * A pattern counts for the creator when it appears in at least this share of checked launches. Each pattern
     * appears in about 5-6% of ordinary launches, so 20% is about four times the base rate.
     */
    repeatsWhenShareAtLeastPct: 20,
    /** At or above this many launches, the result describes the wallet's routine rather than any one token. */
    serialLauncherMinLaunches: 50,
    /** Fewer measured launches than this means low confidence. */
    minMeasuredForMedium: 3,
  },

  /**
   * Facts shown with every result but worth no points. Launch-block buying never appeared on its own in the
   * survey (always with linked supply or a large early-buyer share), so it is context, not a rule.
   */
  facts: {
    launchBlockBuying: {
      label: "Supply bought by other wallets in the launch block or the next block",
      /** Reference level for the count of launches above it (no points). */
      referencePct: 10,
      baseRate: "p95 of all surveyed launches was 10.0%; 77 of 100 had 0%. Among launches with outside buyers the p90 was 12.4%.",
    },
  },

  /**
   * Soft thresholds. A value above a percent threshold but within this margin of it (10% of the threshold: for
   * 25% of supply, above 25% up to 27.5%) is "close to the threshold" and earns closeCredit of a full hit.
   * No margin for a 0% threshold or for counts (a buy signed by the creator is either there or not).
   */
  soft: {
    closeMarginOfThresholdPct: 10,
    closeCredit: 0.5,
  },

  /**
   * Rules that can fire from the same underlying action are grouped, so one action cannot earn points several
   * times. A group earns the points of its highest rule, plus bonusPerAdditionalRule for each other repeating
   * rule in the group (never more than that rule's own points). Every rule belongs to exactly one group.
   */
  groups: [
    {
      id: "early-buys",
      label: "Patterns in the same early buys",
      rules: ["linkedToCreatorSupply", "earlyBuyerSupply"],
      bonusPerAdditionalRule: 0.5,
      reason: "Both are measured on the same first 20 buys, and linked buys often make up most early-buyer supply, so one set of buys can trigger both.",
    },
    {
      id: "creator-own-buy",
      label: "The creator's own first buy",
      rules: ["creatorFirstBuy"],
      bonusPerAdditionalRule: 0,
      reason: "Measured on the creator's own tokens from the launch transaction, separate from other wallets' buys.",
    },
  ] as {
    id: string;
    label: string;
    rules: ("linkedToCreatorSupply" | "earlyBuyerSupply" | "creatorFirstBuy")[];
    bonusPerAdditionalRule: number;
    reason: string;
  }[],

  /**
   * Points (sum of group points) -> label. Checked from the top. "some" starts as soon as any pattern repeats
   * (the smallest possible is a close-to-threshold hit of a weight-1 rule, 0.5 points). With fewer than
   * creator.minMeasuredForMedium launches measured, any label above "no unusual patterns observed" is replaced
   * by "unusual patterns in the only launch checked" / "in the N launches checked".
   */
  labels: [
    { minPoints: 4, label: "several unusual patterns" },
    { minPoints: 0.5, label: "some unusual patterns" },
    { minPoints: 0, label: "no unusual patterns observed" },
  ] as { minPoints: number; label: "several unusual patterns" | "some unusual patterns" | "no unusual patterns observed" }[],

  /** Per request: launch receipts read and RPC calls spent on early buyers before the result is marked partial. */
  budget: {
    maxNewReceipts: 30,
    /** Receipts are read only for the newest (n + this) launch transactions; older ones only change the count. */
    receiptMargin: 10,
    maxEarlyBuyerCalls: 150,
  },

  /** Signals deliberately not scored, with the reason (shown in every result). */
  missingSignals: [
    {
      signal: "early buyers funded by the creator",
      reason: "Never observed in the survey (0 of 100 launches), so its normal rate is unknown and no threshold can be set yet. It still counts inside 'linked to the creator'.",
    },
    {
      signal: "price change since launch",
      reason: "On the Pons bonding curve the launch price is the lowest price the curve allows, so the change since launch is 0 or positive by construction.",
    },
    {
      signal: "price fall of more than 90% from the peak",
      reason: "No surveyed launch qualified: a 90% fall needs a peak above +900% and the highest surveyed peak was +630%. A targeted sample is needed first.",
    },
    {
      signal: "liquidity removal",
      reason: "After graduation Pons sends the pool position to its own locker contract. How long that lock holds was not checked yet, so liquidity removal is not scored.",
    },
  ],
};

export type LaunchBehaviorConfig = typeof LAUNCH_BEHAVIOR_CONFIG;

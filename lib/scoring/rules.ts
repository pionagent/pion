import type { WalletHistory } from "@/lib/tools/wallet-history";
import { plural } from "@/lib/plural";
import { SCORING_CONFIG, type Curve, type ScoringConfig } from "@/lib/scoring/config";
import type { Confidence, Factor, Flag } from "@/lib/scoring/types";

// Scoring rules. Each rule is a small pure function: wallet history in, one Factor out
// (plus an optional Flag). No I/O, no clock except the `now` argument, no randomness.
// Fail-safe: missing data gives 0 points with confidence "unknown"; a rule never invents a value.

/** The parts of the wallet history the rules read. */
export type ScoringInput = Pick<
  WalletHistory,
  | "address"
  | "ageDays"
  | "ageSource"
  | "firstSentAt"
  | "firstSentBlock"
  | "transactionCount"
  | "transactionCountSource"
  | "transactionCountInWindow"
  | "nonce"
  | "isContract"
  | "nativeBalance"
  | "contractsCreatedCount"
  | "activeDays"
  | "activeDaysMin"
  | "activeDaysMax"
  | "activeDaysSource"
  | "daysSinceFirstSent"
  | "dataWindowStart"
  | "dataWindowEnd"
  | "limitations"
>;

export type RuleOutput = { factor: Factor; flag?: Flag };

const DAY_MS = 86_400_000;

/** Linear interpolation over [x, points] anchors; below the first anchor -> its points, above the last -> capped. */
export function interpolate(curve: Curve, x: number): number {
  if (curve.length === 0) return 0;
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i];
    if (x <= x1) {
      const [x0, y0] = curve[i - 1];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return curve[curve.length - 1][1];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// ---------------------------------------------------------------------------------------------
// Address type: a contract is not a person wallet and is not scored as one.
// ---------------------------------------------------------------------------------------------
export function addressTypeRule(h: ScoringInput): RuleOutput {
  const base = { id: "address-type", label: "Address type", points: 0, maxPoints: 0 };
  if (h.isContract === true) {
    return {
      factor: {
        ...base,
        reason:
          "This address is a smart contract, not a person's wallet. Wallet reputation rules do not apply, so it is not scored.",
        evidence: { isContract: true },
        confidence: "high",
      },
    };
  }
  if (h.isContract === false) {
    return {
      factor: {
        ...base,
        reason: "This address is a regular wallet (no contract code), so wallet rules apply.",
        evidence: { isContract: false },
        confidence: "high",
      },
    };
  }
  return {
    factor: {
      ...base,
      reason: "Could not check whether this address is a contract (RPC unavailable).",
      evidence: { isContract: null },
      confidence: "unknown",
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Wallet age: trust grows with time since the first sent transaction, capped.
// ---------------------------------------------------------------------------------------------
export function walletAgeRule(h: ScoringInput, cfg: ScoringConfig = SCORING_CONFIG): RuleOutput {
  const { maxPoints, veryNewDays, curve } = cfg.age;
  const evidence = {
    ageDays: h.ageDays,
    ageSource: h.ageSource,
    firstSentAt: h.firstSentAt,
    firstSentBlock: h.firstSentBlock,
  };
  const base = { id: "wallet-age", label: "Wallet age", maxPoints, evidence };

  if (h.ageDays === null || h.ageSource === "unavailable") {
    const why =
      h.nonce === 0
        ? "The wallet has never sent a transaction, so it has no age to measure."
        : "The wallet's age could not be determined.";
    return { factor: { ...base, points: 0, confidence: "unknown", reason: `${why} No points, and no penalty.` } };
  }

  const confidence: Confidence = h.ageSource === "rpc-historical-state" ? "high" : "medium";
  const sourceNote =
    h.ageSource === "rpc-historical-state"
      ? "measured from the chain's full history"
      : "from the RPC provider's full-history transaction index, because historical state was unavailable";

  if (h.ageDays < veryNewDays) {
    return {
      factor: {
        ...base,
        points: 0,
        confidence,
        reason: `Very new: first transaction ${plural(Number(fmt(h.ageDays * 24)), "hour", "hours", fmt(h.ageDays * 24))} ago (${sourceNote}). Brand-new wallets are the cheapest to throw away, so they get no age points.`,
      },
    };
  }

  const points = round1(Math.min(maxPoints, interpolate(curve, h.ageDays)));
  const capDays = curve[curve.length - 1][0];
  return {
    factor: {
      ...base,
      points,
      confidence,
      reason:
        `First transaction ${plural(round1(h.ageDays), "day", "days", fmt(round1(h.ageDays)))} ago (${sourceNote}). ` +
        (h.ageDays >= capDays
          ? `At or past the ${capDays}-day cap, so full age points.`
          : `Age points grow until ${capDays} days.`),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Activity: distinct UTC days with a sent transaction (not raw count), capped by wallet age.
// ---------------------------------------------------------------------------------------------
export function activityRule(h: ScoringInput, cfg: ScoringConfig = SCORING_CONFIG): RuleOutput {
  const { maxPoints, curve, fullActivityAgeDays } = cfg.activity;
  const days = h.activeDays;
  const evidence = {
    activeDays: days,
    activeDaysMin: h.activeDaysMin,
    activeDaysMax: h.activeDaysMax,
    activeDaysSource: h.activeDaysSource,
    daysSinceFirstSent: h.daysSinceFirstSent,
    transactionCount: h.transactionCount,
    ageDays: h.ageDays,
  };
  const base = { id: "activity-volume", label: "Activity (active days)", maxPoints, evidence };

  if (h.transactionCount === 0 && h.transactionCountSource === "rpc-nonce") {
    return {
      factor: { ...base, points: 0, confidence: "high", reason: "No transactions sent, so no active days and no activity points." },
    };
  }
  if (days === null || h.activeDaysSource === "unavailable") {
    return {
      factor: { ...base, points: 0, confidence: "unknown", reason: "Active days are unavailable. No points, and no penalty." },
    };
  }

  const exact = h.activeDaysSource === "rpc-historical-state";
  const confidence: Confidence = exact ? "high" : "low";
  const daysText =
    exact
      ? `Active on ${days} of the ${plural(h.daysSinceFirstSent ?? 0, "UTC calendar day", "UTC calendar days", String(h.daysSinceFirstSent ?? "?"))} from its first transaction through today (exact, from the chain's history; calendar days count the first and the current day whole, so this can be one more than the age)`
      : `Active on at least ${plural(days, "UTC calendar day")}${h.activeDaysMax !== null && h.activeDaysMax !== days ? ` (at most ${h.activeDaysMax})` : ""}; this is an estimate, so the lower bound is used`;

  const fromDays = Math.min(maxPoints, interpolate(curve, days));
  // Age cap: a young wallet cannot reach full activity points however busy it is.
  const ageCap = h.ageDays === null ? 0 : maxPoints * Math.min(1, h.ageDays / fullActivityAgeDays);
  const points = round1(Math.min(fromDays, ageCap));
  const capped = ageCap < fromDays;

  return {
    factor: {
      ...base,
      evidence: { ...evidence, pointsFromDays: round1(fromDays), ageCap: round1(ageCap) },
      points,
      confidence,
      reason:
        `${daysText}. Counting days, not transactions, means volume alone cannot be farmed. ` +
        (capped
          ? `Capped at ${fmt(round1(ageCap))} because the wallet is only ${fmt(round1(h.ageDays ?? 0))} days old (full activity points need ${fullActivityAgeDays} days of age).`
          : `${fmt(points)} of ${maxPoints} points.`),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Automation pattern: transactions per day. A flag, never a penalty (bots can be legitimate).
// ---------------------------------------------------------------------------------------------
export function automationRule(
  h: ScoringInput,
  cfg: ScoringConfig = SCORING_CONFIG,
  now: number = Date.now(),
): RuleOutput {
  const { likelyAutomatedPerDay, minDaysForRate } = cfg.automation;
  const base = { id: "automation-pattern", label: "Automation pattern", points: 0, maxPoints: 0 };

  if (h.ageDays === null || h.ageSource === "unavailable") {
    return {
      factor: {
        ...base,
        evidence: { ageDays: null, transactionCount: h.transactionCount },
        confidence: "unknown",
        reason: "Transactions per day cannot be computed without the wallet's age. Informational only.",
      },
    };
  }

  // Lifetime average: both age sources cover the full history, so the lifetime nonce is comparable.
  const lifetimePerDay = h.transactionCount / Math.max(h.ageDays, minDaysForRate);

  // Recent rate inside the recent window (exact count from the nonce), from when the wallet first appeared
  // in it (catches a recent burst in an otherwise old wallet).
  let recentPerDay: number | null = null;
  if (h.dataWindowEnd && h.transactionCountInWindow !== null) {
    const end = Date.parse(h.dataWindowEnd);
    const startCandidates = [Date.parse(h.dataWindowStart)];
    if (h.firstSentAt) startCandidates.push(Date.parse(h.firstSentAt));
    const start = Math.max(...startCandidates.filter(Number.isFinite));
    const days = (Math.min(end, now) - start) / DAY_MS;
    if (Number.isFinite(days) && days > 0) {
      recentPerDay = h.transactionCountInWindow / Math.max(days, minDaysForRate);
    }
  }

  const peak = Math.max(lifetimePerDay, recentPerDay ?? 0);
  const confidence: Confidence =
    h.transactionCountInWindow === null ? "medium" : h.ageSource === "rpc-historical-state" ? "high" : "medium";
  const evidence = {
    lifetimeTxPerDay: round1(lifetimePerDay),
    recentTxPerDay: recentPerDay === null ? null : round1(recentPerDay),
    likelyAutomatedPerDay,
  };

  if (peak >= likelyAutomatedPerDay) {
    const reason = `About ${fmt(round1(peak))} transactions per day, at or above ${likelyAutomatedPerDay}/day (one every ~${fmt(round1(1440 / peak))} minutes). That pace usually means a bot or script. Flag only: automation can be legitimate (market makers, keepers), so no points are removed.`;
    return {
      factor: { ...base, evidence, confidence, reason },
      flag: { id: "likely-automated", label: "likely automated", reason },
    };
  }
  return {
    factor: {
      ...base,
      evidence,
      confidence,
      reason: `About ${fmt(round1(peak))} transactions per day, below the ${likelyAutomatedPerDay}/day automation threshold. Informational only.`,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Contract deployments: informational. Many in a short time -> "serial deployer" flag.
// ---------------------------------------------------------------------------------------------
export function deploymentsRule(h: ScoringInput, cfg: ScoringConfig = SCORING_CONFIG): RuleOutput {
  const { serialMinCount, serialMinPerDay } = cfg.deployments;
  const base = { id: "contract-deployments", label: "Contract deployments", points: 0, maxPoints: 0 };
  const count = h.contractsCreatedCount;
  if (count === null) {
    return {
      factor: {
        ...base,
        evidence: { contractsCreatedCount: null, windowDays: null },
        confidence: "unknown",
        reason: "Contract deployments could not be checked (the RPC could not list the window's transactions). Informational only.",
      },
    };
  }

  const windowDays =
    h.dataWindowEnd !== null
      ? (Date.parse(h.dataWindowEnd) - Date.parse(h.dataWindowStart)) / DAY_MS
      : Number.NaN;
  if (!Number.isFinite(windowDays) || windowDays <= 0) {
    return {
      factor: {
        ...base,
        evidence: { contractsCreatedCount: count, windowDays: null },
        confidence: "unknown",
        reason: `${plural(count, "contract")} created in the recent window, whose length is unknown. Informational only.`,
      },
    };
  }

  const perDay = count / windowDays;
  const evidence = {
    contractsCreatedCount: count,
    windowDays: round1(windowDays),
    perDay: round1(perDay),
    serialMinCount,
    serialMinPerDay,
  };
  const windowNote = `in the last ${plural(round1(windowDays), "day", "days", fmt(round1(windowDays)))} (direct deployments and launches on known launchpads; contracts made by other factories are not visible)`;

  if (count >= serialMinCount && perDay >= serialMinPerDay) {
    const reason = `${count} contracts created ${windowNote}, about ${fmt(round1(perDay))} per day. Many deployments in a short time is a "serial deployer" pattern. Flag only: deploying is not good or bad by itself.`;
    return {
      factor: { ...base, evidence, confidence: "medium", reason },
      flag: { id: "serial-deployer", label: "serial deployer", reason },
    };
  }
  return {
    factor: {
      ...base,
      evidence,
      confidence: "medium",
      reason:
        count === 0
          ? `No contracts created ${windowNote}. Informational only.`
          : `${plural(count, "contract")} created ${windowNote}. Informational only: a deployment is not scored as good or bad.`,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Native balance: small weight. Near-zero is informational only (0 points, never negative).
// ---------------------------------------------------------------------------------------------
export function balanceRule(h: ScoringInput, cfg: ScoringConfig = SCORING_CONFIG): RuleOutput {
  const { maxPoints, nearZeroNative, curve } = cfg.balance;
  const base = { id: "native-balance", label: "ETH balance", maxPoints };
  const balance = h.nativeBalance === null ? Number.NaN : Number(h.nativeBalance);

  if (!Number.isFinite(balance)) {
    return {
      factor: {
        ...base,
        points: 0,
        evidence: { nativeBalance: null },
        confidence: "unknown",
        reason: "ETH balance is unavailable. No points, and no penalty.",
      },
    };
  }

  const evidence = { nativeBalance: h.nativeBalance, nearZeroNative };
  if (balance < nearZeroNative) {
    return {
      factor: {
        ...base,
        points: 0,
        evidence,
        confidence: "high",
        reason: `Near-zero balance (${h.nativeBalance} ETH, below ${nearZeroNative}). Informational only: no points and no penalty, because long-lived wallets are often emptied after use.`,
      },
    };
  }
  const points = round1(Math.min(maxPoints, interpolate(curve, balance)));
  return {
    factor: {
      ...base,
      points,
      evidence,
      confidence: "high",
      reason: `Holds ${Number(balance.toPrecision(4))} ETH. Small weight only: balance says little about intent.`,
    },
  };
}

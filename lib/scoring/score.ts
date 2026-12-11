import { plural } from "@/lib/plural";
import { SCORING_CONFIG, type ScoringConfig } from "@/lib/scoring/config";
import {
  activityRule,
  addressTypeRule,
  automationRule,
  balanceRule,
  deploymentsRule,
  walletAgeRule,
  type ScoringInput,
} from "@/lib/scoring/rules";
import type { Band, Confidence, Factor, Flag, ScoreResult } from "@/lib/scoring/types";

// Runs every rule, adds up the points, and maps the total to a band.
// Deterministic: the same history (and `now`) always gives the same result.
// Traceable: the total always equals the (rounded) sum of the factors' points, including caps,
// which appear as their own factors with negative points.

const RANK: Record<Confidence, number> = { unknown: 0, low: 1, medium: 2, high: 3 };
const worst = (list: Confidence[]): Confidence =>
  list.reduce<Confidence>((acc, c) => (RANK[c] < RANK[acc] ? c : acc), "high");
const atMost = (c: Confidence, cap: Confidence): Confidence => (RANK[c] > RANK[cap] ? cap : c);

function bandFor(total: number, cfg: ScoringConfig): Band {
  for (const { min, band } of cfg.bands) if (total >= min) return band;
  return "weak signals";
}

/** Highest total that still falls in `band` (one below the next band's minimum), or 100 for the top band. */
export function bandMax(band: Band, cfg: ScoringConfig): number {
  const sorted = [...cfg.bands].sort((a, b) => a.min - b.min);
  const i = sorted.findIndex((b) => b.band === band);
  if (i < 0) return 100;
  return i === sorted.length - 1 ? 100 : sorted[i + 1].min - 1;
}

/**
 * Plain-language reason when the wallet is too young or has too little activity to judge, else null.
 * Only called once the age is known.
 */
function insufficientHistoryReason(h: ScoringInput, cfg: ScoringConfig): string | null {
  const { minAgeDays, minTransactions } = cfg.insufficientHistory;
  const fmtAge = (d: number) => (d < 1 ? plural(Math.max(1, Math.round(d * 24)), "hour") : plural(Math.round(d * 10) / 10, "day"));
  if (h.ageDays !== null && h.ageDays < minAgeDays) {
    return `Too little history to judge: the wallet's first transaction was only ${fmtAge(h.ageDays)} ago (less than ${minAgeDays * 24} hours). A low score here means "new", nothing more.`;
  }
  if (h.transactionCount < minTransactions) {
    return `Too little history to judge: the wallet has sent only ${plural(h.transactionCount, "transaction")} in its life (fewer than ${minTransactions}). A low score here means "little activity", nothing more.`;
  }
  return null;
}

/** Signals this request could not measure. Each one lowers overall confidence to "low". */
function unmeasuredSignals(factors: Factor[]): string[] {
  const names: Record<string, string> = {
    "contract-deployments": "contract deployments",
    "native-balance": "HYPE balance",
    "address-type": "address type",
  };
  const out: string[] = [];
  for (const f of factors) {
    if (f.confidence === "unknown" && names[f.id]) out.push(names[f.id]);
    if (f.id === "automation-pattern" && f.evidence.recentTxPerDay === null && f.confidence !== "unknown") {
      out.push("recent transaction rate");
    }
  }
  return out;
}

function missingSignalsNote(cfg: ScoringConfig): string {
  return `Overall confidence is capped at "${cfg.maxConfidenceWhileMissing}" because signals a launch-creator score needs are not part of the wallet score yet: ${cfg.missingSignals.join("; ")}. Age and activity say nothing about how the wallet's earlier token launches went.`;
}

export function scoreWallet(
  history: ScoringInput,
  cfg: ScoringConfig = SCORING_CONFIG,
  now: number = Date.now(),
): ScoreResult {
  const addressType = addressTypeRule(history);
  const deployments = deploymentsRule(history, cfg);
  const scoredAt = new Date(now).toISOString();
  const limitations = [...history.limitations];

  // A contract is not a person wallet: report what is informative, but no score.
  if (history.isContract === true) {
    return {
      address: history.address,
      totalScore: null,
      band: "not a wallet",
      bandReason: null,
      confidence: "high",
      summary:
        "Not scored: this address is a smart contract, and wallet reputation rules only apply to wallets controlled by a person or bot key.",
      factors: [addressType.factor, deployments.factor],
      flags: deployments.flag ? [deployments.flag] : [],
      missingSignals: [...cfg.missingSignals, ...unmeasuredSignals([deployments.factor])],
      limitations,
      scoredAt,
    };
  }

  const age = walletAgeRule(history, cfg);
  const activity = activityRule(history, cfg);
  const automation = automationRule(history, cfg, now);
  const balance = balanceRule(history, cfg);
  const flags: Flag[] = [automation.flag, deployments.flag].filter((f): f is Flag => f !== undefined);
  const automated = automation.flag?.id === "likely-automated";

  // Effect 1 of "likely automated": activity says less about the person, so its confidence drops.
  const activityFactor: Factor =
    automated && RANK[activity.factor.confidence] > RANK[cfg.automation.activityConfidence]
      ? {
          ...activity.factor,
          confidence: cfg.automation.activityConfidence,
          reason: `${activity.factor.reason} Confidence lowered to "${cfg.automation.activityConfidence}" because the wallet looks automated.`,
        }
      : activity.factor;

  const factors: Factor[] = [
    addressType.factor,
    age.factor,
    activityFactor,
    balance.factor,
    automation.factor,
    deployments.factor,
  ];

  // Age carries half the score. Without it, any total would look like a penalty, so do not give one.
  if (age.factor.confidence === "unknown") {
    return {
      address: history.address,
      totalScore: null,
      band: "insufficient data",
      bandReason: null,
      confidence: "unknown",
      summary:
        history.nonce === 0
          ? "Not scored: the wallet has never sent a transaction, so there is no history to judge. This is not a negative signal by itself."
          : "Not scored: the wallet's age could not be determined, and a score without it would be misleading.",
      factors,
      flags,
      missingSignals: [...cfg.missingSignals, ...unmeasuredSignals(factors)],
      limitations,
      scoredAt,
    };
  }

  let sum = factors.reduce((acc, f) => acc + f.points, 0);

  // Effect 2 of "likely automated": the total cannot go above the top of the cap band.
  if (automated) {
    const cap = bandMax(cfg.automation.capAtBand, cfg);
    const reduction = Math.round(sum) > cap ? Math.round((Math.round(sum) - cap) * 10) / 10 : 0;
    factors.push({
      id: "automation-cap",
      label: "Automation cap",
      points: -reduction,
      maxPoints: 0,
      reason:
        reduction > 0
          ? `The wallet is flagged "likely automated", so its total is capped at ${cap} (the top of "${cfg.automation.capAtBand}"). ${reduction} points removed.`
          : `The wallet is flagged "likely automated", so its total is capped at ${cap} (the top of "${cfg.automation.capAtBand}"). It is already below the cap.`,
      evidence: { capAtBand: cfg.automation.capAtBand, cap, pointsBeforeCap: Math.round(sum) },
      confidence: automation.factor.confidence,
    });
    sum -= reduction;
  }

  const totalScore = Math.max(0, Math.min(100, Math.round(sum)));
  let band = bandFor(totalScore, cfg);
  const bandReason = insufficientHistoryReason(history, cfg);
  if (bandReason) band = "insufficient history";

  // Overall confidence: weakest core factor; an unknown balance caps it at medium; missing
  // launch-creator signals cap it at cfg.maxConfidenceWhileMissing.
  let confidence = worst([addressType.factor.confidence, age.factor.confidence, activityFactor.confidence]);
  if (balance.factor.confidence === "unknown") confidence = atMost(confidence, "medium");
  if (cfg.missingSignals.length > 0) {
    confidence = atMost(confidence, cfg.maxConfidenceWhileMissing);
    limitations.push(missingSignalsNote(cfg));
  }
  // An unknown balance already caps confidence at "medium" above; other unmeasured signals lower it to "low".
  const unmeasured = unmeasuredSignals(factors);
  const lowering = unmeasured.filter((s) => s !== "HYPE balance");
  if (lowering.length > 0) {
    confidence = atMost(confidence, "low");
    limitations.push(
      `Overall confidence is lowered to "low" because these signals could not be measured in this request: ${lowering.join(", ")}. They give no points either way.`,
    );
  }

  if (bandReason) {
    confidence = atMost(confidence, "low");
    limitations.push(`${bandReason} The band is "insufficient history" and confidence is "low"; the numeric score and factors are kept for reference.`);
  }

  const parts = factors
    .filter((f) => f.maxPoints > 0)
    .map((f) => `${f.label.toLowerCase()} ${f.points}/${f.maxPoints}`);
  const capFactor = factors.find((f) => f.id === "automation-cap" && f.points < 0);
  if (capFactor) parts.push(`automation cap ${capFactor.points}`);
  const flagNote = flags.length ? ` Flags: ${flags.map((f) => f.label).join(", ")}.` : "";

  return {
    address: history.address,
    totalScore,
    band,
    bandReason,
    confidence,
    summary: `Score ${totalScore}/100 (${band}): ${parts.join(", ")}.${flagNote}${bandReason ? ` ${bandReason}` : ""}`,
    factors,
    flags,
    missingSignals: [...cfg.missingSignals, ...unmeasured],
    limitations,
    scoredAt,
  };
}

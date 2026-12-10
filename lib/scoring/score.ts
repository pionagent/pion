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

const RANK: Record<Confidence, number> = { unknown: 0, low: 1, medium: 2, high: 3 };
const worst = (list: Confidence[]): Confidence =>
  list.reduce<Confidence>((acc, c) => (RANK[c] < RANK[acc] ? c : acc), "high");

function bandFor(total: number, cfg: ScoringConfig): Band {
  for (const { min, band } of cfg.bands) if (total >= min) return band;
  return "high risk";
}

/**
 * Overall confidence: the weakest of the factors that carry the score (age, activity, address type).
 * The balance factor is minor, so when it is unknown it only caps confidence at "medium".
 */
function overallConfidence(core: Factor[], minor: Factor[]): Confidence {
  let c = worst(core.map((f) => f.confidence));
  if (minor.some((f) => f.confidence === "unknown") && RANK[c] > RANK.medium) c = "medium";
  return c;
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
      confidence: "high",
      summary:
        "Not scored: this address is a smart contract, and wallet reputation rules only apply to wallets controlled by a person or bot key.",
      factors: [addressType.factor, deployments.factor],
      flags: deployments.flag ? [deployments.flag] : [],
      limitations,
      scoredAt,
    };
  }

  const age = walletAgeRule(history, cfg);
  const activity = activityRule(history, cfg);
  const automation = automationRule(history, cfg, now);
  const balance = balanceRule(history, cfg);

  const factors: Factor[] = [
    addressType.factor,
    age.factor,
    activity.factor,
    balance.factor,
    automation.factor,
    deployments.factor,
  ];
  const flags: Flag[] = [automation.flag, deployments.flag].filter((f): f is Flag => f !== undefined);
  const confidence = overallConfidence([addressType.factor, age.factor, activity.factor], [balance.factor]);

  // Age carries half the score. Without it, any total would look like a penalty, so do not give one.
  if (age.factor.confidence === "unknown") {
    return {
      address: history.address,
      totalScore: null,
      band: "insufficient data",
      confidence: "unknown",
      summary:
        history.nonce === 0
          ? "Not scored: the wallet has never sent a transaction, so there is no history to judge. This is not a negative signal by itself."
          : "Not scored: the wallet's age could not be determined, and a score without it would be misleading.",
      factors,
      flags,
      limitations,
      scoredAt,
    };
  }

  const sum = factors.reduce((acc, f) => acc + f.points, 0);
  const totalScore = Math.max(0, Math.min(100, Math.round(sum)));
  const band = bandFor(totalScore, cfg);

  if (age.factor.confidence === "low") {
    limitations.push(
      "Age points use a lower bound from Bitquery's window, so this score may understate an older wallet.",
    );
  }

  const top = [...factors]
    .filter((f) => f.maxPoints > 0)
    .map((f) => `${f.label.toLowerCase()} ${f.points}/${f.maxPoints}`)
    .join(", ");
  const flagNote = flags.length ? ` Flags: ${flags.map((f) => f.label).join(", ")}.` : "";

  return {
    address: history.address,
    totalScore,
    band,
    confidence,
    summary: `Score ${totalScore}/100 (${band}): ${top}.${flagNote}`,
    factors,
    flags,
    limitations,
    scoredAt,
  };
}

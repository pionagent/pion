// Launch behavior of a creator wallet: which patterns that are unusual among ordinary Montra launches appear in
// the creator's recent launches, and how often. Pure functions only (no RPC); the loader is in
// lib/tools/creator-behavior.ts. Separate from the wallet score: it does not change it.
//
// Wording is neutral on purpose. There is no ground truth about how launches end, so a pattern is "unusual"
// (rare among ordinary launches), never a verdict about intent. Every result carries the numbers, the threshold
// and the base rate it came from.

import { LAUNCH_BEHAVIOR_CONFIG, type LaunchBehaviorConfig } from "@/lib/scoring/config";

export type BehaviorLabel = "no unusual patterns observed" | "some unusual patterns" | "several unusual patterns" | "insufficient data";
export type BehaviorConfidence = "medium" | "low";
export type RuleId = keyof LaunchBehaviorConfig["rules"];

/** Facts about one launch, from the launch receipt and the early-buyer analysis. */
export type LaunchFacts = {
  token: string;
  txHash: string;
  launchedAt: string | null;
  discoveryPath: string;
  /**
   * measured: complete early-buyer facts. partial: facts are lower bounds (an early-buyer budget was reached).
   * not-computed-yet: the request's call budget ran out first. unavailable: an RPC read failed.
   */
  status: "measured" | "partial" | "not-computed-yet" | "unavailable";
  note: string | null;
  /** Creator's tokens from the launch transaction, % of supply (from the receipt). */
  creatorFirstBuyPct: number | null;
  earlyBuyers: number | null;
  /** Early buyers other than the creator ("outside buyers"). */
  otherBuyers: number | null;
  linkedToCreatorCount: number | null;
  linkedToCreatorPct: number | null;
  signedByCreatorCount: number | null;
  launchOrNextBlockPct: number | null;
  allEarlyBuyersPct: number | null;
};

export type LaunchRuleHit = { rule: RuleId; value: number; threshold: string; strongStep?: boolean };

export type RuleResult = {
  id: RuleId;
  label: string;
  threshold: string;
  weight: number;
  baseRate: { launchesWithPatternPct: number; detail: string; source: string };
  launchesChecked: number;
  launchesWithPattern: number;
  shareOfCheckedPct: number | null;
  /** True when the pattern appears in at least the configured share of checked launches. */
  repeats: boolean;
  points: number;
  /** Per launch value (percent of supply or count), null when not measured. */
  values: { txHash: string; value: number | null; hasPattern: boolean }[];
  explanation: string;
  /** Extra facts for this rule (the second step, or the like-with-like split). */
  details: Record<string, number | string | boolean | null>;
};

export type LaunchSummary = LaunchFacts & { patterns: LaunchRuleHit[]; hadOutsideBuyers: boolean | null };

export type BehaviorInput = {
  address: string;
  /** Checked launches, newest first (already limited to the most recent N). */
  launches: LaunchFacts[];
  /** Launches confirmed from receipts for the creator on the checked launchpads. */
  launchesConfirmed: number;
  /** Launch transactions found but not read yet (receipt budget); they may or may not be launches. */
  launchTransactionsNotRead: number;
  /** Launches younger than the one-hour early window, left out of the check. */
  launchesTooRecent: number;
  requestedRecent: number;
  /** Empty when discovery on the checked launchpads is complete; otherwise the reasons it is not. */
  discoveryGaps: string[];
  /** Extra limitations that do not lower confidence. */
  notes?: string[];
};

export type CreatorBehaviorAssessment = {
  configVersion: string;
  assessment: {
    label: BehaviorLabel;
    points: number;
    bandReason: string;
    confidence: BehaviorConfidence;
    confidenceReason: string;
  };
  rules: RuleResult[];
  routine: {
    description: string;
    sameProfileLaunches: number;
    checkedLaunches: number;
    serialLauncher: boolean;
    note: string | null;
  };
  launches: LaunchSummary[];
  coverage: {
    /** Confirmed launches plus launch transactions not read yet (approximate when the latter is above 0). */
    launchTransactionsFound: number;
    launchesConfirmed: number;
    launchTransactionsNotRead: number;
    launchesTooRecent: number;
    requestedRecent: number;
    launchesSelected: number;
    launchesMeasured: number;
    launchesPartial: number;
    launchesNotComputedYet: number;
    launchesUnavailable: number;
    discoveryComplete: boolean;
  };
  status: "complete" | "partial";
  missingSignals: { signal: string; reason: string }[];
  limitations: string[];
};

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isMeasured = (l: LaunchFacts) => l.status === "measured" || l.status === "partial";

/** Rule checks for one launch. Pure. */
export function evaluateLaunch(l: LaunchFacts, cfg: LaunchBehaviorConfig = LAUNCH_BEHAVIOR_CONFIG): LaunchRuleHit[] {
  if (!isMeasured(l)) return [];
  const r = cfg.rules;
  const hits: LaunchRuleHit[] = [];
  if (l.linkedToCreatorPct !== null && l.linkedToCreatorPct > r.linkedToCreatorSupply.thresholdPct) {
    hits.push({
      rule: "linkedToCreatorSupply",
      value: l.linkedToCreatorPct,
      threshold: `> ${r.linkedToCreatorSupply.thresholdPct}% of supply`,
      strongStep: l.linkedToCreatorPct >= r.linkedToCreatorSupply.strongThresholdPct,
    });
  }
  if (l.signedByCreatorCount !== null && l.signedByCreatorCount >= r.signedForOtherWallet.minCount) {
    hits.push({ rule: "signedForOtherWallet", value: l.signedByCreatorCount, threshold: `at least ${r.signedForOtherWallet.minCount}` });
  }
  if (l.launchOrNextBlockPct !== null && l.launchOrNextBlockPct > r.launchBlockBuying.thresholdPct) {
    hits.push({ rule: "launchBlockBuying", value: l.launchOrNextBlockPct, threshold: `> ${r.launchBlockBuying.thresholdPct}% of supply` });
  }
  if (l.allEarlyBuyersPct !== null && l.allEarlyBuyersPct > r.earlyBuyerSupply.thresholdPct) {
    hits.push({ rule: "earlyBuyerSupply", value: l.allEarlyBuyersPct, threshold: `> ${r.earlyBuyerSupply.thresholdPct}% of supply` });
  }
  if (l.creatorFirstBuyPct !== null && l.creatorFirstBuyPct > r.creatorFirstBuy.thresholdPct) {
    hits.push({ rule: "creatorFirstBuy", value: l.creatorFirstBuyPct, threshold: `> ${r.creatorFirstBuy.thresholdPct}% of supply` });
  }
  return hits;
}

const RULE_ORDER: RuleId[] = ["linkedToCreatorSupply", "signedForOtherWallet", "launchBlockBuying", "earlyBuyerSupply", "creatorFirstBuy"];

const SHORT: Record<RuleId, string> = {
  linkedToCreatorSupply: "early buyers linked to the creator",
  signedForOtherWallet: "buys signed by the creator for another wallet",
  launchBlockBuying: "more than 10% of supply bought in the launch block or the next",
  earlyBuyerSupply: "early buyers bought more than 25% of supply",
  creatorFirstBuy: "creator's first buy above 6% of supply",
};

function valueOf(id: RuleId, l: LaunchFacts): number | null {
  switch (id) {
    case "linkedToCreatorSupply":
      return l.linkedToCreatorPct;
    case "signedForOtherWallet":
      return l.signedByCreatorCount;
    case "launchBlockBuying":
      return l.launchOrNextBlockPct;
    case "earlyBuyerSupply":
      return l.allEarlyBuyersPct;
    case "creatorFirstBuy":
      return l.creatorFirstBuyPct;
  }
}

function thresholdText(id: RuleId, cfg: LaunchBehaviorConfig): string {
  const r = cfg.rules;
  switch (id) {
    case "linkedToCreatorSupply":
      return `> ${r.linkedToCreatorSupply.thresholdPct}% of supply (second step at ${r.linkedToCreatorSupply.strongThresholdPct}%)`;
    case "signedForOtherWallet":
      return `at least ${r.signedForOtherWallet.minCount} buy`;
    case "launchBlockBuying":
      return `> ${r.launchBlockBuying.thresholdPct}% of supply`;
    case "earlyBuyerSupply":
      return `> ${r.earlyBuyerSupply.thresholdPct}% of supply`;
    case "creatorFirstBuy":
      return `> ${r.creatorFirstBuy.thresholdPct}% of supply`;
  }
}

/** Combines the checked launches of one creator. Pure. */
export function assessCreatorBehavior(input: BehaviorInput, cfg: LaunchBehaviorConfig = LAUNCH_BEHAVIOR_CONFIG): CreatorBehaviorAssessment {
  const c = cfg.creator;
  const summaries: LaunchSummary[] = input.launches.map((l) => ({
    ...l,
    patterns: evaluateLaunch(l, cfg),
    hadOutsideBuyers: l.otherBuyers === null ? null : l.otherBuyers > 0,
  }));
  const measured = summaries.filter(isMeasured);
  const n = measured.length;
  const partialLaunches = summaries.filter((l) => l.status === "partial").length;
  const notComputed = summaries.filter((l) => l.status === "not-computed-yet").length;
  const unavailable = summaries.filter((l) => l.status === "unavailable").length;
  const totalLaunches = input.launchesConfirmed + input.launchTransactionsNotRead;
  const serial = totalLaunches >= c.serialLauncherMinLaunches;

  // Per-rule results.
  const rules: RuleResult[] = RULE_ORDER.map((id) => {
    const rc = cfg.rules[id];
    const withPattern = measured.filter((l) => l.patterns.some((h) => h.rule === id));
    const share = n === 0 ? null : round((withPattern.length / n) * 100, 1);
    const repeats = share !== null && share >= c.repeatsWhenShareAtLeastPct;
    const details: RuleResult["details"] = {};
    let points = repeats ? rc.weight : 0;
    if (id === "linkedToCreatorSupply") {
      const strong = measured.filter((l) => l.patterns.some((h) => h.rule === id && h.strongStep)).length;
      const strongShare = n === 0 ? null : round((strong / n) * 100, 1);
      const strongRepeats = strongShare !== null && strongShare >= c.repeatsWhenShareAtLeastPct;
      details.secondStepThresholdPct = cfg.rules.linkedToCreatorSupply.strongThresholdPct;
      details.launchesAtSecondStep = strong;
      details.secondStepRepeats = strongRepeats;
      if (strongRepeats) points += cfg.rules.linkedToCreatorSupply.strongWeight;
    }
    if (id === "earlyBuyerSupply") {
      // Like with like: launches with outside buyers run higher than launches only the creator bought.
      const traded = measured.filter((l) => l.hadOutsideBuyers);
      details.checkedLaunchesWithOutsideBuyers = traded.length;
      details.withPatternAndOutsideBuyers = withPattern.filter((l) => l.hadOutsideBuyers).length;
      details.withPatternAndNoOutsideBuyers = withPattern.filter((l) => l.hadOutsideBuyers === false).length;
    }
    const baseRate = { ...rc.baseRate, source: cfg.baseRatesSource };
    const values = summaries.filter(isMeasured).map((l) => ({
      txHash: l.txHash,
      value: valueOf(id, l),
      hasPattern: l.patterns.some((h) => h.rule === id),
    }));
    let explanation: string;
    if (n === 0) explanation = "No launch could be measured, so this pattern was not checked.";
    else {
      explanation =
        `Seen in ${withPattern.length} of ${n} checked launches (${share}%); ordinary launches show it in about ${rc.baseRate.launchesWithPatternPct}%. ` +
        (repeats
          ? `That is at or above the ${c.repeatsWhenShareAtLeastPct}% repeat level, so it adds ${points} point${points === 1 ? "" : "s"}.`
          : `That is below the ${c.repeatsWhenShareAtLeastPct}% repeat level, so it adds no points.`);
      if (id === "linkedToCreatorSupply" && details.launchesAtSecondStep) {
        explanation += ` ${details.launchesAtSecondStep} of ${n} reached the second step (${details.secondStepThresholdPct}% of supply or more).`;
      }
      if (id === "earlyBuyerSupply" && withPattern.length > 0) {
        explanation += ` ${details.withPatternAndOutsideBuyers} of these launches had outside buyers, where higher shares are more common.`;
      }
    }
    return {
      id,
      label: rc.label,
      threshold: thresholdText(id, cfg),
      weight: rc.weight,
      baseRate,
      launchesChecked: n,
      launchesWithPattern: withPattern.length,
      shareOfCheckedPct: share,
      repeats,
      points,
      values,
      explanation,
      details,
    };
  });

  const points = rules.reduce((s, r) => s + r.points, 0);
  const label: BehaviorLabel = n === 0 ? "insufficient data" : cfg.labels.find((b) => points >= b.minPoints)!.label;

  // Routine: the most common combination of patterns (and whether anyone else bought) across checked launches.
  const profileOf = (l: LaunchSummary) => {
    const pats = l.patterns.map((h) => SHORT[h.rule]);
    const trading = l.hadOutsideBuyers ? "outside buyers" : "no outside buyers";
    return pats.length ? `${pats.join("; ")} (${trading})` : `none of the patterns (${trading})`;
  };
  const counts = new Map<string, number>();
  for (const l of measured) counts.set(profileOf(l), (counts.get(profileOf(l)) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const routine = {
    description: top ? `Same pattern in ${top[1]} of ${n} checked launches: ${top[0]}.` : "No launch could be measured.",
    sameProfileLaunches: top ? top[1] : 0,
    checkedLaunches: n,
    serialLauncher: serial,
    note: serial
      ? `This wallet has ${plural(totalLaunches, "launch", "launches")} on the checked launchpads. The result describes the wallet's routine over its most recent launches, not any one token.`
      : null,
  };

  // Confidence: never high yet.
  const lowReasons: string[] = [];
  if (n < c.minMeasuredForMedium) lowReasons.push(`only ${plural(n, "launch", "launches")} could be measured (medium needs ${c.minMeasuredForMedium})`);
  if (partialLaunches > 0) lowReasons.push(`${plural(partialLaunches, "launch", "launches")} had partial early-buyer facts`);
  if (notComputed > 0) lowReasons.push(`${plural(notComputed, "launch", "launches")} were not computed yet in this request`);
  if (unavailable > 0) lowReasons.push(`${plural(unavailable, "launch", "launches")} could not be read`);
  if (input.discoveryGaps.length > 0) lowReasons.push("launch discovery is incomplete");
  const confidence: BehaviorConfidence = lowReasons.length > 0 ? "low" : "medium";
  const confidenceReason =
    confidence === "low"
      ? `Low: ${lowReasons.join("; ")}.`
      : "Medium: enough launches were measured in full and discovery is complete. Never high yet: the thresholds come from one small survey and no outcome data.";

  // Band reason in plain words.
  const selected = summaries.length;
  const scope =
    totalLaunches === 0
      ? "No launches were found on the checked launchpads."
      : `Checked the ${plural(selected, "most recent launch", "most recent launches")} older than one hour, out of ${plural(totalLaunches, "launch", "launches")} found; ${n} could be measured.`;
  let bandReason: string;
  if (n === 0) bandReason = `${scope} There is not enough data to describe this wallet's launch behavior.`;
  else {
    const repeating = rules.filter((r) => r.repeats);
    bandReason = repeating.length
      ? `${scope} Patterns that are unusual among ordinary launches and repeat in at least ${c.repeatsWhenShareAtLeastPct}% of checked launches: ${repeating
          .map((r) => `${SHORT[r.id]} (${r.launchesWithPattern} of ${n}, ${r.points} point${r.points === 1 ? "" : "s"})`)
          .join("; ")}. Total ${plural(points, "point")}; "some unusual patterns" starts at ${cfg.labels.find((b) => b.label === "some unusual patterns")!.minPoints} and "several unusual patterns" at ${cfg.labels.find((b) => b.label === "several unusual patterns")!.minPoints}.`
      : `${scope} None of the five patterns repeats in at least ${c.repeatsWhenShareAtLeastPct}% of checked launches.`;
    bandReason += " Unusual means rare among ordinary launches, not a judgment of intent.";
  }

  const limitations = [
    "Thresholds describe what is unusual compared with ordinary Montra launches, not what is bad: there is no outcome data to test them against.",
    `Base rates come from a small survey, ${cfg.baseRatesSource}; the tails rest on about 5 launches each and may move with more data.`,
    "Only Montra is checked; launches on other Elysium launchpads are not included.",
    "Early buyers are the first 20 buyers within one hour of launch, so counts and shares are lower bounds when a launch reached that cap.",
    "Links come from first HYPE funders, direct HYPE transfers and transaction signers; busy shared funders (exchanges, bridges, routers) are not counted as links. Wallets linked in other ways are not seen.",
  ];
  if (summaries.some((l) => l.discoveryPath === "called-by-this-address")) {
    limitations.push("For launches where this wallet called the launcher but another wallet signed, the early-buyer facts treat the signer as the creator.");
  }
  if (summaries.some((l) => l.discoveryPath.startsWith("signed-via"))) {
    limitations.push(
      "For launches signed through a contract or an EIP-7702 wallet, the creator's first buy counts only tokens the signing wallet received; tokens the contract or EIP-7702 wallet received show up as buys signed by the creator.",
    );
  }
  if (input.launchesTooRecent > 0) {
    limitations.push(`${plural(input.launchesTooRecent, "launch is", "launches are")} younger than one hour and left out until the early window closes.`);
  }
  if (notComputed > 0) {
    limitations.push(`${plural(notComputed, "launch was", "launches were")} not computed in this request to keep RPC calls low. The result is partial; call again to continue (finished launches are cached).`);
  }
  for (const g of input.discoveryGaps) limitations.push(g);
  for (const note of input.notes ?? []) limitations.push(note);

  const discoveryComplete = input.discoveryGaps.length === 0;
  return {
    configVersion: cfg.version,
    assessment: { label, points, bandReason, confidence, confidenceReason },
    rules,
    routine,
    launches: summaries,
    coverage: {
      launchTransactionsFound: totalLaunches,
      launchesConfirmed: input.launchesConfirmed,
      launchTransactionsNotRead: input.launchTransactionsNotRead,
      launchesTooRecent: input.launchesTooRecent,
      requestedRecent: input.requestedRecent,
      launchesSelected: selected,
      launchesMeasured: n,
      launchesPartial: partialLaunches,
      launchesNotComputedYet: notComputed,
      launchesUnavailable: unavailable,
      discoveryComplete,
    },
    status: notComputed > 0 || unavailable > 0 || partialLaunches > 0 || !discoveryComplete ? "partial" : "complete",
    missingSignals: cfg.missingSignals.map((m) => ({ ...m })),
    limitations,
  };
}

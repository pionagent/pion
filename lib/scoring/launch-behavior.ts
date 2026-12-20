// Launch behavior of a creator wallet: which patterns that are unusual among ordinary Pons launches appear in
// the creator's recent launches, and how often. Pure functions only (no RPC); the loader is in
// lib/tools/creator-behavior.ts. Separate from the wallet score: it does not change it.
//
// Wording is neutral on purpose. There is no ground truth about how launches end, so a pattern is "unusual"
// (rare among ordinary launches), never a verdict about intent. Every result carries the numbers, the threshold
// and the base rate it came from.

import { LAUNCH_BEHAVIOR_CONFIG, type LaunchBehaviorConfig } from "@/lib/scoring/config";

export type BehaviorLabel =
  | "no unusual patterns observed"
  | "some unusual patterns"
  | "several unusual patterns"
  | "insufficient data"
  /** Used instead of "some" or "several" when fewer than 3 launches were measured. */
  | "unusual patterns in the only launch checked"
  | `unusual patterns in the ${number} launches checked`;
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
  /** Evidence behind the links (a buyer can have more than one): first funded by the creator... */
  fundedByCreatorCount: number | null;
  /** ...shares its first funder with the creator (busy shared funders excluded)... */
  sharesCreatorFunderCount: number | null;
  /** ...or bought in a transaction signed by the creator (a direct on-chain fact). */
  signedByCreatorCount: number | null;
  /** Plain fact, no points: share of supply other wallets bought in the launch block or the next. */
  launchOrNextBlockPct: number | null;
  allEarlyBuyersPct: number | null;
};

export type LaunchRuleHit = {
  rule: RuleId;
  value: number;
  threshold: string;
  /** Above the threshold but within the soft margin: earns partial credit. */
  closeToThreshold: boolean;
  strongStep?: boolean;
  strongStepCloseToThreshold?: boolean;
  /** Linked supply only: at least one linked buy was signed by the creator (stronger evidence step). */
  signedEvidence?: boolean;
};

export type LinkEvidenceType = "funded by creator" | "shares creator's funder" | "buy signed by creator";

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
  /** Launches where the value was above the threshold but close to it (partial credit). */
  launchesCloseToThreshold: number;
  /** Points of this rule on its own, before grouping. The total uses the group points instead. */
  points: number;
  /** Group this rule belongs to (rules that can fire from the same action share a group). */
  group: string;
  /** Per launch value (percent of supply or count), null when not measured. */
  values: { txHash: string; value: number | null; hasPattern: boolean; closeToThreshold: boolean }[];
  explanation: string;
  /** Extra facts for this rule (the second step, or the like-with-like split). */
  details: Record<string, number | string | boolean | null>;
};

export type GroupResult = {
  id: string;
  label: string;
  rules: RuleId[];
  reason: string;
  scheme: string;
  /** Rule points before grouping, for the rules that repeat. */
  rulePoints: Partial<Record<RuleId, number>>;
  points: number;
  /** Highest points the group can earn. */
  cap: number;
  explanation: string;
};

export type LaunchSummary = LaunchFacts & {
  patterns: LaunchRuleHit[];
  hadOutsideBuyers: boolean | null;
  /** Evidence types behind the buyers linked to the creator, with how many buyers show each. */
  linkEvidence: { type: LinkEvidenceType; buyers: number }[];
};

/** A fact shown for context, worth no points. */
export type FactResult = {
  id: "launchBlockBuying";
  label: string;
  points: 0;
  note: string;
  baseRate: string;
  referencePct: number;
  launchesAboveReference: number;
  launchesChecked: number;
  values: { txHash: string; value: number | null }[];
};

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
  groups: GroupResult[];
  facts: FactResult[];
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

/** True when value is above the threshold but within the soft margin (percent thresholds above 0 only). */
function isClose(value: number, threshold: number, cfg: LaunchBehaviorConfig): boolean {
  if (threshold <= 0) return false;
  return value <= threshold * (1 + cfg.soft.closeMarginOfThresholdPct / 100);
}

/** Rule checks for one launch. Pure. */
export function evaluateLaunch(l: LaunchFacts, cfg: LaunchBehaviorConfig = LAUNCH_BEHAVIOR_CONFIG): LaunchRuleHit[] {
  if (!isMeasured(l)) return [];
  const r = cfg.rules;
  const hits: LaunchRuleHit[] = [];
  const pctRule = (rule: RuleId, value: number | null, threshold: number) => {
    if (value === null || value <= threshold) return null;
    return { rule, value, threshold: `> ${threshold}% of supply`, closeToThreshold: isClose(value, threshold, cfg) };
  };
  const linked = pctRule("linkedToCreatorSupply", l.linkedToCreatorPct, r.linkedToCreatorSupply.thresholdPct);
  if (linked) {
    const strong = linked.value >= r.linkedToCreatorSupply.strongThresholdPct;
    hits.push({
      ...linked,
      strongStep: strong,
      strongStepCloseToThreshold: strong && isClose(linked.value, r.linkedToCreatorSupply.strongThresholdPct, cfg),
      signedEvidence: (l.signedByCreatorCount ?? 0) >= r.linkedToCreatorSupply.signedEvidence.minCount,
    });
  }
  for (const h of [
    pctRule("earlyBuyerSupply", l.allEarlyBuyersPct, r.earlyBuyerSupply.thresholdPct),
    pctRule("creatorFirstBuy", l.creatorFirstBuyPct, r.creatorFirstBuy.thresholdPct),
  ]) {
    if (h) hits.push(h);
  }
  return hits;
}

/** Label for a points total, before the little-data rule. Pure. */
export function labelForPoints(points: number, cfg: LaunchBehaviorConfig = LAUNCH_BEHAVIOR_CONFIG): BehaviorLabel {
  return cfg.labels.find((b) => points >= b.minPoints)!.label;
}

const RULE_ORDER: RuleId[] = ["linkedToCreatorSupply", "earlyBuyerSupply", "creatorFirstBuy"];

/** Evidence types behind a launch's linked buyers. Pure. */
export function linkEvidence(l: LaunchFacts): LaunchSummary["linkEvidence"] {
  const out: LaunchSummary["linkEvidence"] = [];
  if (l.fundedByCreatorCount) out.push({ type: "funded by creator", buyers: l.fundedByCreatorCount });
  if (l.sharesCreatorFunderCount) out.push({ type: "shares creator's funder", buyers: l.sharesCreatorFunderCount });
  if (l.signedByCreatorCount) out.push({ type: "buy signed by creator", buyers: l.signedByCreatorCount });
  return out;
}

const SHORT: Record<RuleId, string> = {
  linkedToCreatorSupply: "early buyers linked to the creator",
  // From the thresholds themselves, so the short names never fall behind a base-rate update.
  earlyBuyerSupply: `early buyers bought more than ${LAUNCH_BEHAVIOR_CONFIG.rules.earlyBuyerSupply.thresholdPct}% of supply`,
  creatorFirstBuy: `creator's first buy above ${LAUNCH_BEHAVIOR_CONFIG.rules.creatorFirstBuy.thresholdPct}% of supply`,
};

function valueOf(id: RuleId, l: LaunchFacts): number | null {
  switch (id) {
    case "linkedToCreatorSupply":
      return l.linkedToCreatorPct;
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
      return `> ${r.linkedToCreatorSupply.thresholdPct}% of supply (second step at ${r.linkedToCreatorSupply.strongThresholdPct}%; stronger evidence when a linked buy was signed by the creator)`;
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
    linkEvidence: linkEvidence(l),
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
    const hitsOf = measured.map((l) => l.patterns.find((h) => h.rule === id)).filter((h): h is LaunchRuleHit => Boolean(h));
    const close = hitsOf.filter((h) => h.closeToThreshold).length;
    // Credit: a full hit counts 1, a hit close to the threshold counts closeCredit; the rule's weight is scaled
    // by the average credit of its hits.
    const credit = (full: number, near: number) => (full + near === 0 ? 0 : (full + near * cfg.soft.closeCredit) / (full + near));
    let points = repeats ? rc.weight * credit(hitsOf.length - close, close) : 0;
    if (id === "linkedToCreatorSupply") {
      const strongHits = hitsOf.filter((h) => h.strongStep);
      const strongClose = strongHits.filter((h) => h.strongStepCloseToThreshold).length;
      const strongShare = n === 0 ? null : round((strongHits.length / n) * 100, 1);
      const strongRepeats = strongShare !== null && strongShare >= c.repeatsWhenShareAtLeastPct;
      details.secondStepThresholdPct = cfg.rules.linkedToCreatorSupply.strongThresholdPct;
      details.launchesAtSecondStep = strongHits.length;
      details.launchesCloseToSecondStep = strongClose;
      details.secondStepRepeats = strongRepeats;
      if (strongRepeats) points += cfg.rules.linkedToCreatorSupply.strongWeight * credit(strongHits.length - strongClose, strongClose);
      // Stronger evidence step: linked buys signed by the creator (a direct on-chain fact).
      const se = cfg.rules.linkedToCreatorSupply.signedEvidence;
      const signed = hitsOf.filter((h) => h.signedEvidence).length;
      const signedRepeats = n > 0 && (signed / n) * 100 >= c.repeatsWhenShareAtLeastPct;
      details.launchesWithSignedEvidence = signed;
      details.signedEvidenceRepeats = signedRepeats;
      details.signedEvidenceWeight = se.weight;
      details.signedEvidenceBaseRate = se.baseRate;
      if (signedRepeats) points += se.weight;
      // Evidence types seen across the checked launches with linked supply.
      const ev = (t: LinkEvidenceType) => withPattern.filter((l) => l.linkEvidence.some((e) => e.type === t)).length;
      details.launchesWithEvidenceFundedByCreator = ev("funded by creator");
      details.launchesWithEvidenceSharesCreatorFunder = ev("shares creator's funder");
      details.launchesWithEvidenceBuySignedByCreator = ev("buy signed by creator");
    }
    points = round(points);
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
      closeToThreshold: l.patterns.some((h) => h.rule === id && h.closeToThreshold),
    }));
    let explanation: string;
    if (n === 0) explanation = "No launch could be measured, so this pattern was not checked.";
    else {
      explanation =
        `Seen in ${withPattern.length} of ${n} checked launches (${share}%); ordinary launches show it in about ${rc.baseRate.launchesWithPatternPct}%. ` +
        (repeats
          ? `That is at or above the ${c.repeatsWhenShareAtLeastPct}% repeat level, so it earns ${plural(points, "point")} on its own (see its group for the total).`
          : `That is below the ${c.repeatsWhenShareAtLeastPct}% repeat level, so it earns no points.`);
      if (close > 0) {
        explanation += ` ${close} of ${withPattern.length} ${close === 1 ? "was" : "were"} close to the threshold (within ${cfg.soft.closeMarginOfThresholdPct}% of it) and ${close === 1 ? "counts" : "count"} for ${cfg.soft.closeCredit * 100}% of a full hit.`;
      }
      if (id === "linkedToCreatorSupply" && details.launchesAtSecondStep) {
        explanation += ` ${details.launchesAtSecondStep} of ${n} reached the second step (${details.secondStepThresholdPct}% of supply or more).`;
      }
      if (id === "linkedToCreatorSupply" && withPattern.length > 0) {
        const types = [
          [details.launchesWithEvidenceFundedByCreator, "funded by creator"],
          [details.launchesWithEvidenceSharesCreatorFunder, "shares creator's funder"],
          [details.launchesWithEvidenceBuySignedByCreator, "buy signed by creator"],
        ].filter(([k]) => Number(k) > 0);
        explanation += ` Evidence: ${types.map(([k, t]) => `${t} in ${k} of ${withPattern.length}`).join(", ")}.`;
        if (details.launchesWithSignedEvidence) {
          explanation += details.signedEvidenceRepeats
            ? ` Buys signed by the creator are a direct on-chain fact, so this stronger evidence adds ${cfg.rules.linkedToCreatorSupply.signedEvidence.weight}.`
            : ` Buys signed by the creator appear in ${details.launchesWithSignedEvidence} of ${n}, below the repeat level, so the stronger evidence step adds nothing.`;
        }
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
      launchesCloseToThreshold: close,
      points,
      group: cfg.groups.find((g) => g.rules.includes(id))?.id ?? id,
      values,
      explanation,
      details,
    };
  });

  // Groups: one action cannot earn points several times.
  const groups: GroupResult[] = cfg.groups.map((g) => {
    const members = rules.filter((r) => g.rules.includes(r.id));
    const repeating = members.filter((r) => r.repeats && r.points > 0).sort((a, b) => b.points - a.points);
    const rulePoints: GroupResult["rulePoints"] = {};
    for (const r of repeating) rulePoints[r.id] = r.points;
    const top = repeating[0]?.points ?? 0;
    const bonus = repeating.slice(1).reduce((sum, r) => sum + Math.min(g.bonusPerAdditionalRule, r.points), 0);
    const points = round(top + bonus);
    const maxRule = Math.max(
      ...g.rules.map((id) => cfg.rules[id].weight +
        (id === "linkedToCreatorSupply" ? cfg.rules.linkedToCreatorSupply.strongWeight + cfg.rules.linkedToCreatorSupply.signedEvidence.weight : 0)),
    );
    const cap = round(maxRule + g.bonusPerAdditionalRule * (g.rules.length - 1));
    const scheme =
      g.rules.length > 1
        ? `Points of the highest repeating rule, plus ${g.bonusPerAdditionalRule} for each other repeating rule in the group (at most that rule's own points); at most ${cap}.`
        : `The rule's own points; at most ${cap}.`;
    const explanation =
      repeating.length === 0
        ? "No rule in this group repeats, so the group earns no points."
        : repeating.length === 1
          ? `Only ${SHORT[repeating[0].id]} repeats: ${plural(points, "point")}.`
          : `${repeating.length} rules repeat (${repeating.map((r) => `${SHORT[r.id]} ${r.points}`).join(", ")}), which would be ${plural(round(repeating.reduce((t, r) => t + r.points, 0)), "point")} if added up. They can come from the same buys, so the group earns ${top} for the highest plus ${bonus} bonus = ${plural(points, "point")}.`;
    return { id: g.id, label: g.label, rules: [...g.rules], reason: g.reason, scheme, rulePoints, points, cap, explanation };
  });
  const points = round(groups.reduce((t, g) => t + g.points, 0));

  // Facts: context only, no points.
  const lb = cfg.facts.launchBlockBuying;
  const above = measured.filter((l) => (l.launchOrNextBlockPct ?? 0) > lb.referencePct).length;
  const facts: FactResult[] = [
    {
      id: "launchBlockBuying",
      label: lb.label,
      points: 0,
      note: `A plain fact with no points: in the survey it was rare (10 of 100 launches) and usually came with a large early-buyer share. Above ${lb.referencePct}% of supply in ${above} of ${plural(n, "checked launch", "checked launches")}.`,
      baseRate: lb.baseRate,
      referencePct: lb.referencePct,
      launchesAboveReference: above,
      launchesChecked: n,
      values: measured.map((l) => ({ txHash: l.txHash, value: l.launchOrNextBlockPct })),
    },
  ];
  const pointsLabel = labelForPoints(points, cfg);
  const littleData = n > 0 && n < c.minMeasuredForMedium && pointsLabel !== "no unusual patterns observed";
  const label: BehaviorLabel =
    n === 0
      ? "insufficient data"
      : littleData
        ? n === 1
          ? "unusual patterns in the only launch checked"
          : `unusual patterns in the ${n} launches checked`
        : pointsLabel;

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
      ? `This wallet has ${plural(totalLaunches, "launch", "launches")} in total on the checked launchpads. The result describes the wallet's routine over its most recent launches, not any one token.`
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
      : `Checked the ${plural(selected, "most recent launch", "most recent launches")} older than one hour, out of ${plural(totalLaunches, "launch", "launches")} found in total; ${n} could be measured.`;
  let bandReason: string;
  if (n === 0) bandReason = `${scope} There is not enough data to describe this wallet's launch behavior.`;
  else {
    const repeating = rules.filter((r) => r.repeats);
    bandReason = repeating.length
      ? `${scope} Patterns that are unusual among ordinary launches and repeat in at least ${c.repeatsWhenShareAtLeastPct}% of checked launches: ${repeating
          .map((r) => `${SHORT[r.id]} (${r.launchesWithPattern} of ${n}${r.launchesCloseToThreshold ? `, ${r.launchesCloseToThreshold} close to the threshold` : ""})`)
          .join("; ")}. After grouping rules that can come from the same buys: ${groups
          .filter((g) => g.points > 0)
          .map((g) => `${g.label.toLowerCase()} ${g.points}`)
          .join(", ")}; total ${plural(points, "point")}.` +
        (littleData
          ? ` With fewer than ${c.minMeasuredForMedium} launches measured, the label only says that unusual patterns were seen; the points are kept.`
          : ` "some unusual patterns" starts at ${cfg.labels.find((b) => b.label === "some unusual patterns")!.minPoints} and "several unusual patterns" at ${cfg.labels.find((b) => b.label === "several unusual patterns")!.minPoints}.`)
      : `${scope} None of the ${RULE_ORDER.length} patterns repeats in at least ${c.repeatsWhenShareAtLeastPct}% of checked launches.`;
    bandReason += " Unusual means rare among ordinary launches, not a judgment of intent.";
  }

  const limitations = [
    "Thresholds describe what is unusual compared with ordinary launches in the survey of Pons launches, not what is bad: there is no outcome data to test them against.",
    `Weights and repeat level are judgments, not measured: the rule weights, group bonus, close-to-threshold credit and the ${c.repeatsWhenShareAtLeastPct}% repeat level were set by hand, not fitted to data.`,
    `Base rates come from a small survey, ${cfg.baseRatesSource}; the tails rest on about 5 launches each and may move with more data.`,
    "Only Pons is checked; launches on other Robinhood Chain launchpads are not included.",
    `The creator-first-buy threshold (${cfg.rules.creatorFirstBuy.thresholdPct}% of supply) rests on a small sample: it is the 95th percentile of 100 launches, so about 5 launches decide it, and 2 of the 5 surveyed hits were within 10% of it.`,
    "Early buyers are the first 20 buyers within one hour of launch, so counts and shares are lower bounds when a launch reached that cap.",
    "Links come from first ETH funders, direct ETH transfers and transaction signers; busy shared funders (exchanges, bridges, routers) are not counted as links. Wallets linked in other ways are not seen.",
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
    groups,
    facts,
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

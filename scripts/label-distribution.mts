// Label distribution check for the launch-behavior rules (Stage 10b). Offline: reads the saved survey rows in
// .cache/survey/ (written by survey-base-rates.mts) and makes no RPC calls. Prints counts only, no addresses.
//
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/register-alias.mjs scripts/label-distribution.mts
//
// This reports what the current weights produce on ordinary launches. It is not used to tune them.

import { readFileSync } from "node:fs";
import path from "node:path";
import { LAUNCH_BEHAVIOR_CONFIG } from "@/lib/scoring/config";
import { assessCreatorBehavior, labelForPoints, type LaunchFacts, type RuleId } from "@/lib/scoring/launch-behavior";
import { cacheDir } from "@/lib/tools/json-store";

type Row = {
  token: string;
  txHash: string;
  creator: string;
  kind: string;
  launchedAt: string | null;
  status: string;
  creatorFirstBuySharePct: number;
  earlyBuyers: number;
  otherBuyers: number;
  counts: { linkedToCreator: number; fundedByCreator: number; sharingCreatorFunder: number; boughtInTransactionSignedByCreator: number };
  shares: { allEarlyBuyers: number | null; linkedToCreator: number | null; launchOrNextBlockBuyers: number | null };
};

const dir = path.join(cacheDir(), "survey");
const load = (f: string) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Row[];
const sample = load("rows.json");
const repeat = load("rows-repeat.json");

const facts = (r: Row): LaunchFacts => ({
  token: r.token,
  txHash: r.txHash,
  launchedAt: r.launchedAt,
  discoveryPath: r.kind === "direct" ? "direct" : "signed-via-contract",
  status: r.status === "complete" ? "measured" : "partial",
  note: null,
  creatorFirstBuyPct: r.creatorFirstBuySharePct,
  earlyBuyers: r.earlyBuyers,
  otherBuyers: r.otherBuyers,
  linkedToCreatorCount: r.counts.linkedToCreator,
  linkedToCreatorPct: r.shares.linkedToCreator ?? 0,
  fundedByCreatorCount: r.counts.fundedByCreator,
  sharesCreatorFunderCount: r.counts.sharingCreatorFunder,
  signedByCreatorCount: r.counts.boughtInTransactionSignedByCreator,
  launchOrNextBlockPct: r.shares.launchOrNextBlockBuyers ?? 0,
  allEarlyBuyersPct: r.shares.allEarlyBuyers ?? 0,
});

const assess = (rows: Row[]) =>
  assessCreatorBehavior({
    address: "survey",
    launches: rows.map(facts),
    launchesConfirmed: rows.length,
    launchTransactionsNotRead: 0,
    launchesTooRecent: 0,
    requestedRecent: rows.length,
    discoveryGaps: [],
  });

const tally = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
};

// 1. Each sampled launch on its own.
const perLaunch = sample.map((r) => assess([r]));
const rules = Object.keys(LAUNCH_BEHAVIOR_CONFIG.rules) as RuleId[];
const ruleFires = Object.fromEntries(
  rules.map((id) => {
    const fired = perLaunch.filter((a) => a.rules.find((x) => x.id === id)!.launchesWithPattern > 0).length;
    const close = perLaunch.filter((a) => a.rules.find((x) => x.id === id)!.launchesCloseToThreshold > 0).length;
    return [id, { fired, closeToThreshold: close }];
  }),
);
const traded = sample.map((r, i) => ({ r, a: perLaunch[i] })).filter((x) => x.r.otherBuyers > 0);

// 2. Creators: their sampled launches together.
const byCreator = new Map<string, Row[]>();
for (const r of sample) byCreator.set(r.creator.toLowerCase(), [...(byCreator.get(r.creator.toLowerCase()) ?? []), r]);
const perCreator = [...byCreator.values()].map((rows) => assess(rows));

// 3. The repeated-creator check: the sampled launch plus 3 more for the 5 busiest sampled creators.
const repeatByCreator = new Map<string, Row[]>();
for (const r of [...sample, ...repeat]) {
  const k = r.creator.toLowerCase();
  if (repeat.some((x) => x.creator.toLowerCase() === k)) repeatByCreator.set(k, [...(repeatByCreator.get(k) ?? []), r]);
}
const perRepeatCreator = [...repeatByCreator.values()].map((rows) => assess(rows));

const out = {
  configVersion: LAUNCH_BEHAVIOR_CONFIG.version,
  launches: {
    n: sample.length,
    labelByPoints: tally(perLaunch.map((a) => labelForPoints(a.assessment.points))),
    labelAsReported: tally(perLaunch.map((a) => a.assessment.label)),
    points: tally(perLaunch.map((a) => String(a.assessment.points))),
    ruleFires,
    groupFires: Object.fromEntries(
      LAUNCH_BEHAVIOR_CONFIG.groups.map((g) => [g.id, perLaunch.filter((a) => a.groups.find((x) => x.id === g.id)!.points > 0).length]),
    ),
    launchesWithTwoOrMoreRulesInOneGroup: perLaunch.filter((a) => a.groups.some((g) => Object.keys(g.rulePoints).length >= 2)).length,
  },
  launchesWithOutsideBuyers: {
    n: traded.length,
    labelByPoints: tally(traded.map((x) => labelForPoints(x.a.assessment.points))),
  },
  creators: {
    n: perCreator.length,
    withTwoOrMoreSampledLaunches: perCreator.filter((a) => a.coverage.launchesMeasured >= 2).length,
    labelAsReported: tally(perCreator.map((a) => a.assessment.label)),
    labelByPoints: tally(perCreator.map((a) => labelForPoints(a.assessment.points))),
  },
  repeatedCreators: {
    n: perRepeatCreator.length,
    launchesEach: perRepeatCreator.map((a) => a.coverage.launchesMeasured),
    labelAsReported: tally(perRepeatCreator.map((a) => a.assessment.label)),
  },
};
console.log(JSON.stringify(out, null, 2));

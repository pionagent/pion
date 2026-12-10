import { describe, expect, it } from "vitest";
import { LAUNCH_BEHAVIOR_CONFIG } from "@/lib/scoring/config";
import { assessCreatorBehavior, evaluateLaunch, type BehaviorInput, type LaunchFacts } from "@/lib/scoring/launch-behavior";

let seq = 0;
/** An ordinary, measured launch with no unusual pattern; override fields per test. */
function launch(over: Partial<LaunchFacts> = {}): LaunchFacts {
  seq++;
  return {
    token: `0x${seq.toString(16).padStart(40, "0")}`,
    txHash: `0x${seq.toString(16).padStart(64, "0")}`,
    launchedAt: "2026-12-01T00:00:00Z",
    discoveryPath: "direct",
    status: "measured",
    note: null,
    creatorFirstBuyPct: 1,
    earlyBuyers: 3,
    otherBuyers: 2,
    linkedToCreatorCount: 0,
    linkedToCreatorPct: 0,
    fundedByCreatorCount: 0,
    sharesCreatorFunderCount: 0,
    signedByCreatorCount: 0,
    launchOrNextBlockPct: 0,
    allEarlyBuyersPct: 5,
    ...over,
  };
}

function input(launches: LaunchFacts[], over: Partial<BehaviorInput> = {}): BehaviorInput {
  return {
    address: "0x0000000000000000000000000000000000000abc",
    launches,
    launchesConfirmed: launches.length,
    launchTransactionsNotRead: 0,
    launchesTooRecent: 0,
    requestedRecent: 10,
    discoveryGaps: [],
    ...over,
  };
}

const rule = (r: ReturnType<typeof assessCreatorBehavior>, id: string) => r.rules.find((x) => x.id === id)!;

describe("evaluateLaunch: each rule", () => {
  it("an ordinary launch shows no pattern", () => {
    expect(evaluateLaunch(launch())).toEqual([]);
  });

  it("linked to the creator: above 0% fires, 10% or more is the second step", () => {
    expect(evaluateLaunch(launch({ linkedToCreatorPct: 0.3 }))).toEqual([
      expect.objectContaining({ rule: "linkedToCreatorSupply", value: 0.3, strongStep: false }),
    ]);
    expect(evaluateLaunch(launch({ linkedToCreatorPct: 10 }))[0]).toMatchObject({ rule: "linkedToCreatorSupply", strongStep: true });
  });

  it("a buy signed by the creator is a stronger evidence step of linked supply, not a rule of its own", () => {
    expect(evaluateLaunch(launch({ signedByCreatorCount: 1 }))).toEqual([]);
    expect(evaluateLaunch(launch({ linkedToCreatorPct: 2, signedByCreatorCount: 1 }))).toEqual([
      expect.objectContaining({ rule: "linkedToCreatorSupply", signedEvidence: true }),
    ]);
    expect(evaluateLaunch(launch({ linkedToCreatorPct: 2, sharesCreatorFunderCount: 1 }))[0].signedEvidence).toBe(false);
  });

  it("launch-block buying is a plain fact: it never fires a rule", () => {
    expect(evaluateLaunch(launch({ launchOrNextBlockPct: 30 }))).toEqual([]);
  });

  it("all early buyers: fires above 25%", () => {
    expect(evaluateLaunch(launch({ allEarlyBuyersPct: 25 }))).toEqual([]);
    expect(evaluateLaunch(launch({ allEarlyBuyersPct: 40 })).map((h) => h.rule)).toEqual(["earlyBuyerSupply"]);
  });

  it("creator first buy: fires above 6%", () => {
    expect(evaluateLaunch(launch({ creatorFirstBuyPct: 6 }))).toEqual([]);
    expect(evaluateLaunch(launch({ creatorFirstBuyPct: 7 })).map((h) => h.rule)).toEqual(["creatorFirstBuy"]);
  });

  it("launches that were not measured are not evaluated", () => {
    expect(evaluateLaunch(launch({ status: "not-computed-yet", signedByCreatorCount: null, linkedToCreatorPct: null }))).toEqual([]);
  });
});

describe("assessCreatorBehavior: combining per creator", () => {
  it("ordinary launches: no unusual patterns observed, medium confidence", () => {
    const r = assessCreatorBehavior(input([launch(), launch(), launch(), launch()]));
    expect(r.assessment.label).toBe("no unusual patterns observed");
    expect(r.assessment.points).toBe(0);
    expect(r.assessment.confidence).toBe("medium");
    expect(r.status).toBe("complete");
    expect(r.routine.description).toBe("Same pattern in 4 of 4 checked launches: none of the patterns (outside buyers).");
  });

  it("a pattern counts only when it repeats in at least 20% of checked launches", () => {
    const once = assessCreatorBehavior(input([launch({ linkedToCreatorPct: 1 }), ...Array.from({ length: 9 }, () => launch())]));
    expect(rule(once, "linkedToCreatorSupply")).toMatchObject({ launchesWithPattern: 1, shareOfCheckedPct: 10, repeats: false, points: 0 });
    expect(once.assessment.label).toBe("no unusual patterns observed");

    const twice = assessCreatorBehavior(input([launch({ linkedToCreatorPct: 1 }), launch({ linkedToCreatorPct: 2 }), launch(), launch(), launch()]));
    expect(rule(twice, "linkedToCreatorSupply")).toMatchObject({ launchesWithPattern: 2, shareOfCheckedPct: 40, repeats: true, points: 2 });
    expect(twice.assessment.label).toBe("some unusual patterns");
  });

  it("linked supply: 2, plus 1 for the 10% step, plus 0.5 when linked buys were signed by the creator", () => {
    const l = () => launch({ linkedToCreatorPct: 15, signedByCreatorCount: 1 });
    const r = assessCreatorBehavior(input([l(), l(), l()]));
    expect(rule(r, "linkedToCreatorSupply")).toMatchObject({
      points: 3.5,
      group: "early-buys",
      details: expect.objectContaining({ launchesAtSecondStep: 3, secondStepRepeats: true, launchesWithSignedEvidence: 3, signedEvidenceRepeats: true }),
    });
    expect(r.rules.map((x) => x.id)).toEqual(["linkedToCreatorSupply", "earlyBuyerSupply", "creatorFirstBuy"]);
    expect(r.assessment.points).toBe(3.5);
    expect(r.assessment.label).toBe("some unusual patterns");
  });

  it("the signed-evidence step needs to repeat like any other step", () => {
    const r = assessCreatorBehavior(input([launch({ linkedToCreatorPct: 1, signedByCreatorCount: 1 }), ...Array.from({ length: 4 }, () => launch({ linkedToCreatorPct: 1 })), ...Array.from({ length: 5 }, () => launch())]));
    expect(rule(r, "linkedToCreatorSupply")).toMatchObject({ points: 2, details: expect.objectContaining({ launchesWithSignedEvidence: 1, signedEvidenceRepeats: false }) });
    expect(rule(r, "linkedToCreatorSupply").explanation).toContain("below the repeat level, so the stronger evidence step adds nothing");
  });

  it("shows the evidence type behind linked buyers", () => {
    const r = assessCreatorBehavior(
      input([
        launch({ linkedToCreatorPct: 3, linkedToCreatorCount: 2, fundedByCreatorCount: 1, sharesCreatorFunderCount: 1 }),
        launch({ linkedToCreatorPct: 5, linkedToCreatorCount: 3, signedByCreatorCount: 3 }),
        launch(),
      ]),
    );
    expect(r.launches[0].linkEvidence).toEqual([
      { type: "funded by creator", buyers: 1 },
      { type: "shares creator's funder", buyers: 1 },
    ]);
    expect(r.launches[1].linkEvidence).toEqual([{ type: "buy signed by creator", buyers: 3 }]);
    expect(r.launches[2].linkEvidence).toEqual([]);
    expect(rule(r, "linkedToCreatorSupply").details).toMatchObject({
      launchesWithEvidenceFundedByCreator: 1,
      launchesWithEvidenceSharesCreatorFunder: 1,
      launchesWithEvidenceBuySignedByCreator: 1,
    });
    expect(rule(r, "linkedToCreatorSupply").explanation).toContain(
      "Evidence: funded by creator in 1 of 2, shares creator's funder in 1 of 2, buy signed by creator in 1 of 2.",
    );
  });

  it("launch-block buying is shown as a fact with no points", () => {
    const r = assessCreatorBehavior(input([launch({ launchOrNextBlockPct: 30 }), launch({ launchOrNextBlockPct: 30 }), launch()]));
    expect(r.assessment.points).toBe(0);
    expect(r.facts).toEqual([
      expect.objectContaining({ id: "launchBlockBuying", points: 0, launchesAboveReference: 2, launchesChecked: 3, values: expect.arrayContaining([expect.objectContaining({ value: 30 })]) }),
    ]);
    expect(r.facts[0].note).toContain("plain fact with no points");
  });

  it("several unusual patterns needs more than one action: early-buy group plus the creator's own buy", () => {
    const l = () => launch({ linkedToCreatorPct: 15, signedByCreatorCount: 1, launchOrNextBlockPct: 15, creatorFirstBuyPct: 9 });
    const r = assessCreatorBehavior(input([l(), l(), l()]));
    expect(r.groups.map((g) => [g.id, g.points])).toEqual([["early-buys", 3.5], ["creator-own-buy", 1]]);
    expect(r.assessment.points).toBe(4.5);
    expect(r.assessment.label).toBe("several unusual patterns");
    expect(r.assessment.bandReason).toContain("total 4.5 points");
  });

  it("the weak creator-first-buy rule has low weight", () => {
    const r = assessCreatorBehavior(input([launch({ creatorFirstBuyPct: 8 }), launch({ creatorFirstBuyPct: 9 }), launch()]));
    expect(rule(r, "creatorFirstBuy")).toMatchObject({ repeats: true, points: LAUNCH_BEHAVIOR_CONFIG.rules.creatorFirstBuy.weight, weight: 1 });
    expect(r.assessment.label).toBe("some unusual patterns");
  });

  it("early-buyer supply compares like with like: launches with and without outside buyers are split", () => {
    const r = assessCreatorBehavior(
      input([launch({ allEarlyBuyersPct: 30, otherBuyers: 5 }), launch({ allEarlyBuyersPct: 30, otherBuyers: 0 }), launch()]),
    );
    expect(rule(r, "earlyBuyerSupply").details).toMatchObject({ withPatternAndOutsideBuyers: 1, withPatternAndNoOutsideBuyers: 1 });
    expect(rule(r, "earlyBuyerSupply").baseRate.detail).toContain("compare like with like");
  });

  it("every rule explains itself with the numbers, the threshold and the base rate", () => {
    const r = assessCreatorBehavior(input([launch({ allEarlyBuyersPct: 40 }), launch()]));
    for (const x of r.rules) {
      expect(x.threshold).toMatch(/%|buy/);
      expect(x.baseRate.launchesWithPatternPct).toBeGreaterThan(0);
      expect(x.baseRate.source).toContain("docs/base-rates.md");
      expect(x.explanation).toMatch(/of 2 checked launches/);
      expect(x.values).toHaveLength(2);
    }
    expect(rule(r, "earlyBuyerSupply").values[0]).toMatchObject({ value: 40, hasPattern: true });
  });

  it("missing signals are listed with reasons, and LP removal is not scored", () => {
    const r = assessCreatorBehavior(input([launch()]));
    const names = r.missingSignals.map((m) => m.signal);
    expect(names).toEqual(expect.arrayContaining(["early buyers funded by the creator", "price change since launch", "price fall of more than 90% from the peak", "liquidity removal"]));
    for (const m of r.missingSignals) expect(m.reason.length).toBeGreaterThan(20);
    expect(r.rules.map((x) => x.id)).not.toContain("liquidityRemoval");
  });
});

describe("grouping overlapping rules", () => {
  // The 0x63ab case: 20 buys signed by the creator in the launch block fire four rules from one action.
  const sameBuys = () => launch({ creatorFirstBuyPct: 0, earlyBuyers: 20, otherBuyers: 20, linkedToCreatorPct: 52.78, signedByCreatorCount: 20, launchOrNextBlockPct: 52.78, allEarlyBuyersPct: 52.78 });

  it("one set of buys earns the highest rule plus a small bonus per additional rule", () => {
    const r = assessCreatorBehavior(input([sameBuys(), sameBuys(), sameBuys()]));
    const g = r.groups.find((x) => x.id === "early-buys")!;
    expect(g.rules).toEqual(["linkedToCreatorSupply", "earlyBuyerSupply"]);
    expect(g.rulePoints).toEqual({ linkedToCreatorSupply: 3.5, earlyBuyerSupply: 1 });
    expect(g.points).toBe(4);
    expect(g.cap).toBe(4);
    expect(g.explanation).toContain("would be 4.5 points if added up");
    expect(g.scheme).toContain("plus 0.5 for each other repeating rule");
    expect(r.assessment.points).toBe(4);
    expect(r.facts[0].launchesAboveReference).toBe(3);
  });

  it("the bonus never exceeds the additional rule's own points", () => {
    const l = () => launch({ linkedToCreatorPct: 5, allEarlyBuyersPct: 26 }); // close to 25%: 0.5 points
    const r = assessCreatorBehavior(input([l(), l(), l()]));
    expect(r.groups[0].rulePoints).toEqual({ linkedToCreatorSupply: 2, earlyBuyerSupply: 0.5 });
    expect(r.groups[0].points).toBe(2.5);
  });

  it("every rule belongs to exactly one group", () => {
    const all = LAUNCH_BEHAVIOR_CONFIG.groups.flatMap((g) => g.rules).sort();
    expect(all).toEqual(Object.keys(LAUNCH_BEHAVIOR_CONFIG.rules).sort());
  });
});

describe("soft thresholds", () => {
  it("a value just above the threshold is close and earns half the points (0xfd51: 25.5% against 25%)", () => {
    const l = launch({ allEarlyBuyersPct: 25.4665, otherBuyers: 16 });
    expect(evaluateLaunch(l)).toEqual([expect.objectContaining({ rule: "earlyBuyerSupply", closeToThreshold: true })]);
    const r = assessCreatorBehavior(input([l, launch({ allEarlyBuyersPct: 27.5 }), launch({ allEarlyBuyersPct: 26 })]));
    expect(rule(r, "earlyBuyerSupply")).toMatchObject({ launchesWithPattern: 3, launchesCloseToThreshold: 3, points: 0.5 });
    expect(rule(r, "earlyBuyerSupply").explanation).toContain("close to the threshold (within 10% of it)");
    expect(r.assessment.bandReason).toContain("3 close to the threshold");
  });

  it("beyond the margin a hit is full; mixed hits scale by their average credit", () => {
    expect(evaluateLaunch(launch({ allEarlyBuyersPct: 27.6 }))[0].closeToThreshold).toBe(false);
    const r = assessCreatorBehavior(input([launch({ allEarlyBuyersPct: 26 }), launch({ allEarlyBuyersPct: 40 }), launch()]));
    expect(rule(r, "earlyBuyerSupply").points).toBe(0.75);
  });

  it("the second step of linked supply is soft too; the 0% step and counts have no margin", () => {
    const r = assessCreatorBehavior(input([launch({ linkedToCreatorPct: 10.5 }), launch({ linkedToCreatorPct: 10.5 }), launch()]));
    expect(rule(r, "linkedToCreatorSupply")).toMatchObject({ points: 2.5, details: expect.objectContaining({ launchesCloseToSecondStep: 2 }) });
    expect(evaluateLaunch(launch({ linkedToCreatorPct: 0.01 }))[0].closeToThreshold).toBe(false);
    expect(evaluateLaunch(launch({ linkedToCreatorPct: 3, signedByCreatorCount: 1 }))[0].closeToThreshold).toBe(false);
  });

  it("a close-only weak pattern still counts as some unusual patterns", () => {
    const l = () => launch({ creatorFirstBuyPct: 6.3 });
    const r = assessCreatorBehavior(input([l(), l(), l()]));
    expect(r.assessment.points).toBe(0.5);
    expect(r.assessment.label).toBe("some unusual patterns");
  });
});

describe("labels with little data", () => {
  it("one launch: no strong label, the numbers are kept", () => {
    const r = assessCreatorBehavior(input([launch({ linkedToCreatorPct: 52.78, signedByCreatorCount: 20, launchOrNextBlockPct: 52.78, allEarlyBuyersPct: 52.78 })]));
    expect(r.assessment.label).toBe("unusual patterns in the only launch checked");
    expect(r.assessment.points).toBe(4);
    expect(r.assessment.confidence).toBe("low");
    expect(r.assessment.bandReason).toContain("the label only says that unusual patterns were seen; the points are kept");
    expect(r.assessment.bandReason).not.toContain("several");
  });

  it("two launches: 'in the 2 launches checked'", () => {
    const r = assessCreatorBehavior(input([launch({ linkedToCreatorPct: 1 }), launch()]));
    expect(r.assessment.label).toBe("unusual patterns in the 2 launches checked");
  });

  it("little data without patterns still says no unusual patterns observed, with low confidence", () => {
    const r = assessCreatorBehavior(input([launch()]));
    expect(r.assessment.label).toBe("no unusual patterns observed");
    expect(r.assessment.confidence).toBe("low");
  });

  it("from 3 measured launches the normal labels apply", () => {
    const l = () => launch({ linkedToCreatorPct: 1 });
    expect(assessCreatorBehavior(input([l(), l(), l()])).assessment.label).toBe("some unusual patterns");
  });
});

describe("serial launchers", () => {
  it("50 or more launches: the result describes the wallet's routine", () => {
    const dust = () => launch({ creatorFirstBuyPct: 0.0002, earlyBuyers: 1, otherBuyers: 0, allEarlyBuyersPct: 0.0002 });
    const r = assessCreatorBehavior(input([...Array.from({ length: 9 }, dust), launch({ otherBuyers: 2 })], { launchesConfirmed: 292 }));
    expect(r.routine.serialLauncher).toBe(true);
    expect(r.routine.note).toContain("292 launches");
    expect(r.routine.note).toContain("routine");
    expect(r.routine.description).toBe("Same pattern in 9 of 10 checked launches: none of the patterns (no outside buyers).");
    expect(r.assessment.label).toBe("no unusual patterns observed");
  });

  it("unread launch transactions count toward the serial threshold", () => {
    const r = assessCreatorBehavior(input([launch(), launch(), launch()], { launchesConfirmed: 30, launchTransactionsNotRead: 25 }));
    expect(r.routine.serialLauncher).toBe(true);
  });

  it("fewer than 50 launches: no routine note", () => {
    const r = assessCreatorBehavior(input([launch(), launch(), launch()], { launchesConfirmed: 12 }));
    expect(r.routine.serialLauncher).toBe(false);
    expect(r.routine.note).toBeNull();
  });
});

describe("partial results and confidence", () => {
  it("launches not computed yet (budget) make the result partial and low confidence", () => {
    const pending = () => launch({ status: "not-computed-yet", earlyBuyers: null, otherBuyers: null, linkedToCreatorPct: null, signedByCreatorCount: null, launchOrNextBlockPct: null, allEarlyBuyersPct: null });
    const r = assessCreatorBehavior(input([launch(), launch(), launch(), pending(), pending()]));
    expect(r.status).toBe("partial");
    expect(r.coverage).toMatchObject({ launchesSelected: 5, launchesMeasured: 3, launchesNotComputedYet: 2 });
    expect(r.assessment.confidence).toBe("low");
    expect(r.assessment.confidenceReason).toContain("2 launches were not computed yet");
    expect(r.limitations.join(" ")).toContain("call again to continue");
  });

  it("a partial early-buyer result counts as measured but lowers confidence", () => {
    const r = assessCreatorBehavior(input([launch(), launch(), launch({ status: "partial" })]));
    expect(r.coverage.launchesMeasured).toBe(3);
    expect(r.assessment.confidence).toBe("low");
    expect(r.assessment.confidenceReason).toContain("partial early-buyer facts");
    expect(r.status).toBe("partial");
  });

  it("fewer than 3 measured launches: low confidence", () => {
    const r = assessCreatorBehavior(input([launch()], { launchesConfirmed: 1 }));
    expect(r.assessment.confidence).toBe("low");
    expect(r.assessment.confidenceReason).toContain("only 1 launch could be measured");
    expect(r.status).toBe("complete");
  });

  it("incomplete discovery: low confidence with the reason", () => {
    const r = assessCreatorBehavior(input([launch(), launch(), launch()], { discoveryGaps: ["Launches signed through a contract were checked only partly."] }));
    expect(r.assessment.confidence).toBe("low");
    expect(r.assessment.confidenceReason).toContain("launch discovery is incomplete");
    expect(r.coverage.discoveryComplete).toBe(false);
    expect(r.limitations).toContain("Launches signed through a contract were checked only partly.");
  });

  it("never high confidence", () => {
    const r = assessCreatorBehavior(input(Array.from({ length: 25 }, () => launch())));
    expect(r.assessment.confidence).toBe("medium");
    expect(r.assessment.confidenceReason).toContain("Never high yet");
  });

  it("no launches, or none measured: insufficient data", () => {
    const none = assessCreatorBehavior(input([], { launchesConfirmed: 0 }));
    expect(none.assessment.label).toBe("insufficient data");
    expect(none.assessment.bandReason).toContain("No launches were found");
    expect(none.assessment.confidence).toBe("low");
    const unread = assessCreatorBehavior(input([launch({ status: "unavailable", note: "Early buyers could not be read: timeout" })]));
    expect(unread.assessment.label).toBe("insufficient data");
    expect(unread.status).toBe("partial");
  });
});

describe("wording", () => {
  const FORBIDDEN = /scam|rug|fraud|risky/i;

  /** Every string anywhere in the output. */
  function strings(v: unknown, out: string[] = []): string[] {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        strings(x, out);
      }
    }
    return out;
  }

  it("no forbidden word appears in any output string, in any outcome", () => {
    const pending = launch({ status: "not-computed-yet", linkedToCreatorPct: null, signedByCreatorCount: null });
    const cases: ReturnType<typeof assessCreatorBehavior>[] = [
      assessCreatorBehavior(input([])),
      assessCreatorBehavior(input([launch(), launch(), launch()])),
      assessCreatorBehavior(input([launch({ creatorFirstBuyPct: 9 }), launch({ creatorFirstBuyPct: 9 })])),
      assessCreatorBehavior(
        input(
          Array.from({ length: 10 }, () =>
            launch({ linkedToCreatorPct: 40, signedByCreatorCount: 3, launchOrNextBlockPct: 30, allEarlyBuyersPct: 60, creatorFirstBuyPct: 20, discoveryPath: "called-by-this-address" }),
          ).concat([pending, launch({ status: "partial" }), launch({ discoveryPath: "signed-via-7702-wallet" })]),
          { launchesConfirmed: 400, launchTransactionsNotRead: 5, launchesTooRecent: 2, discoveryGaps: ["Discovery was cut short."], notes: ["Older launches were not read."] },
        ),
      ),
    ];
    cases.push(
      assessCreatorBehavior(input([launch({ linkedToCreatorPct: 52.78, signedByCreatorCount: 20, launchOrNextBlockPct: 52.78, allEarlyBuyersPct: 52.78 })])),
      assessCreatorBehavior(input([launch({ allEarlyBuyersPct: 25.5 }), launch({ creatorFirstBuyPct: 6.2 })])),
    );
    expect(cases[3].assessment.label).toBe("several unusual patterns");
    expect(cases[4].assessment.label).toBe("unusual patterns in the only launch checked");
    expect(cases[5].assessment.label).toBe("unusual patterns in the 2 launches checked");
    expect(cases[3].limitations.join(" ")).toContain("EIP-7702 wallet received");
    for (const c of cases) {
      const all = strings(c);
      expect(all.length).toBeGreaterThan(20);
      for (const s of all) expect(s, s).not.toMatch(FORBIDDEN);
    }
  });

  it("labels are limited to the neutral ones, and the config's texts avoid the forbidden words", () => {
    const allowed = ["no unusual patterns observed", "some unusual patterns", "several unusual patterns", "insufficient data"];
    for (const b of LAUNCH_BEHAVIOR_CONFIG.labels) expect(allowed).toContain(b.label);
    for (const s of strings(LAUNCH_BEHAVIOR_CONFIG)) expect(s, s).not.toMatch(FORBIDDEN);
  });

  it("the limitations say that weights and the repeat level are judgments, and that the first-buy threshold rests on a small sample", () => {
    const text = assessCreatorBehavior(input([launch()])).limitations.join(" ");
    expect(text).toContain("Weights and repeat level are judgments, not measured");
    expect(text).toContain("creator-first-buy threshold (6% of supply) rests on a small sample");
  });
});

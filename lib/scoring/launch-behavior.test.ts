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

  it("a buy signed by the creator for another wallet fires at 1", () => {
    expect(evaluateLaunch(launch({ signedByCreatorCount: 1 })).map((h) => h.rule)).toEqual(["signedForOtherWallet"]);
  });

  it("launch block or next block: fires above 10%, not at 10%", () => {
    expect(evaluateLaunch(launch({ launchOrNextBlockPct: 10 }))).toEqual([]);
    expect(evaluateLaunch(launch({ launchOrNextBlockPct: 10.5 })).map((h) => h.rule)).toEqual(["launchBlockBuying"]);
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
    const once = assessCreatorBehavior(input([launch({ signedByCreatorCount: 1 }), ...Array.from({ length: 9 }, () => launch())]));
    expect(rule(once, "signedForOtherWallet")).toMatchObject({ launchesWithPattern: 1, shareOfCheckedPct: 10, repeats: false, points: 0 });
    expect(once.assessment.label).toBe("no unusual patterns observed");

    const twice = assessCreatorBehavior(input([launch({ signedByCreatorCount: 1 }), launch({ signedByCreatorCount: 2 }), launch(), launch(), launch()]));
    expect(rule(twice, "signedForOtherWallet")).toMatchObject({ launchesWithPattern: 2, shareOfCheckedPct: 40, repeats: true, points: 2 });
    expect(twice.assessment.label).toBe("some unusual patterns");
  });

  it("several patterns: linked supply with its second step plus signed buys reach 'several'", () => {
    const l = () => launch({ linkedToCreatorPct: 15, signedByCreatorCount: 1 });
    const r = assessCreatorBehavior(input([l(), l(), l()]));
    expect(rule(r, "linkedToCreatorSupply")).toMatchObject({ points: 3, details: expect.objectContaining({ launchesAtSecondStep: 3, secondStepRepeats: true }) });
    expect(r.assessment.points).toBe(5);
    expect(r.assessment.label).toBe("several unusual patterns");
    expect(r.assessment.bandReason).toContain("Total 5 points");
    expect(assessCreatorBehavior(input([launch({ creatorFirstBuyPct: 9 })])).assessment.bandReason).toContain("Total 1 point;");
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
    const r = assessCreatorBehavior(input([launch({ launchOrNextBlockPct: 20 }), launch()]));
    for (const x of r.rules) {
      expect(x.threshold).toMatch(/%|buy/);
      expect(x.baseRate.launchesWithPatternPct).toBeGreaterThan(0);
      expect(x.baseRate.source).toContain("docs/base-rates.md");
      expect(x.explanation).toMatch(/of 2 checked launches/);
      expect(x.values).toHaveLength(2);
    }
    expect(rule(r, "launchBlockBuying").values[0]).toMatchObject({ value: 20, hasPattern: true });
  });

  it("missing signals are listed with reasons, and LP removal is not scored", () => {
    const r = assessCreatorBehavior(input([launch()]));
    const names = r.missingSignals.map((m) => m.signal);
    expect(names).toEqual(expect.arrayContaining(["early buyers funded by the creator", "price change since launch", "price fall of more than 90% from the peak", "liquidity removal"]));
    for (const m of r.missingSignals) expect(m.reason.length).toBeGreaterThan(20);
    expect(r.rules.map((x) => x.id)).not.toContain("liquidityRemoval");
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
    const cases = [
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
    expect(cases[3].assessment.label).toBe("several unusual patterns");
    expect(cases[3].limitations.join(" ")).toContain("EIP-7702 wallet received");
    for (const c of cases) {
      const all = strings(c);
      expect(all.length).toBeGreaterThan(20);
      for (const s of all) expect(s, s).not.toMatch(FORBIDDEN);
    }
  });

  it("labels are limited to the four neutral ones", () => {
    const allowed = ["no unusual patterns observed", "some unusual patterns", "several unusual patterns", "insufficient data"];
    for (const b of LAUNCH_BEHAVIOR_CONFIG.labels) expect(allowed).toContain(b.label);
  });
});

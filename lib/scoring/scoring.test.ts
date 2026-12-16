import { describe, expect, it } from "vitest";
import { SCORING_CONFIG } from "@/lib/scoring/config";
import {
  activityRule,
  addressTypeRule,
  automationRule,
  balanceRule,
  deploymentsRule,
  interpolate,
  walletAgeRule,
  type ScoringInput,
} from "@/lib/scoring/rules";
import { bandMax, scoreWallet } from "@/lib/scoring/score";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
const daysAgo = (d: number) => new Date(NOW - d * DAY).toISOString();

/** A normal, healthy wallet; each test overrides what it needs. */
function makeHistory(overrides: Partial<ScoringInput> = {}): ScoringInput {
  return {
    address: "0x1111111111111111111111111111111111111111",
    ageDays: 20,
    ageSource: "rpc-historical-state",
    firstSentAt: daysAgo(20),
    firstSentBlock: 1_000_000,
    transactionCount: 50,
    transactionCountSource: "rpc-nonce",
    transactionCountInWindow: 10,
    nonce: 50,
    isContract: false,
    nativeBalance: "0.5",
    contractsCreatedCount: 0,
    activeDays: 8,
    activeDaysMin: 8,
    activeDaysMax: 8,
    activeDaysSource: "rpc-historical-state",
    daysSinceFirstSent: 21,
    dataWindowStart: daysAgo(4),
    dataWindowEnd: new Date(NOW).toISOString(),
    limitations: ["data limitation from history"],
    ...overrides,
  };
}

describe("interpolate", () => {
  const curve = [
    [0, 0],
    [10, 10],
    [20, 30],
  ] as const;
  it("clamps below the first and above the last anchor", () => {
    expect(interpolate(curve, -5)).toBe(0);
    expect(interpolate(curve, 100)).toBe(30);
  });
  it("interpolates linearly between anchors", () => {
    expect(interpolate(curve, 5)).toBe(5);
    expect(interpolate(curve, 15)).toBe(20);
  });
});

describe("walletAgeRule", () => {
  it("gives a brand-new wallet (under 1 day) zero age points", () => {
    const { factor } = walletAgeRule(makeHistory({ ageDays: 0.2, firstSentAt: daysAgo(0.2) }));
    expect(factor.points).toBe(0);
    expect(factor.confidence).toBe("high");
    expect(factor.reason).toMatch(/Very new/);
  });

  it("caps a very old wallet at max points", () => {
    const { factor } = walletAgeRule(makeHistory({ ageDays: 400 }));
    expect(factor.points).toBe(SCORING_CONFIG.age.maxPoints);
    expect(factor.reason).toMatch(/cap/);
  });

  it("grows with age", () => {
    const p = (d: number) => walletAgeRule(makeHistory({ ageDays: d })).factor.points;
    expect(p(1)).toBeLessThan(p(7));
    expect(p(7)).toBeLessThan(p(30));
    expect(p(30)).toBeLessThan(p(45));
  });

  it("returns 0 points with confidence unknown when age is unknown (no penalty)", () => {
    const { factor } = walletAgeRule(makeHistory({ ageDays: null, ageSource: "unavailable", firstSentAt: null }));
    expect(factor.points).toBe(0);
    expect(factor.confidence).toBe("unknown");
    expect(factor.reason).toMatch(/no penalty/);
  });

  it("marks a transfer-index age (fallback when historical state fails) as medium confidence", () => {
    const { factor } = walletAgeRule(makeHistory({ ageSource: "rpc-transfer-index", ageDays: 3 }));
    expect(factor.confidence).toBe("medium");
    expect(factor.reason).toMatch(/full-history transaction index/);
  });
});

describe("activityRule", () => {
  it("gives zero activity zero points without inventing anything", () => {
    const { factor } = activityRule(makeHistory({ transactionCount: 0, nonce: 0, activeDays: 0 }));
    expect(factor.points).toBe(0);
    expect(factor.confidence).toBe("high");
  });

  it("counts days, not transactions: 5,000 transactions on one day earn the same as 1", () => {
    const one = activityRule(makeHistory({ transactionCount: 1, activeDays: 1, ageDays: 60 })).factor.points;
    const many = activityRule(makeHistory({ transactionCount: 5000, activeDays: 1, ageDays: 60 })).factor.points;
    expect(many).toBe(one);
  });

  it("caps activity by age: a very young, very busy wallet cannot reach full points", () => {
    const { factor } = activityRule(makeHistory({ ageDays: 3, activeDays: 4, transactionCount: 5000 }));
    expect(factor.points).toBeCloseTo(SCORING_CONFIG.activity.maxPoints * (3 / SCORING_CONFIG.activity.fullActivityAgeDays), 1);
    expect(factor.reason).toMatch(/Capped/);
  });

  it("gives full points to an old wallet active on many days", () => {
    const { factor } = activityRule(makeHistory({ ageDays: 400, activeDays: 120 }));
    expect(factor.points).toBe(SCORING_CONFIG.activity.maxPoints);
  });

  it("uses the lower bound with low confidence when active days are an estimate", () => {
    const { factor } = activityRule(
      makeHistory({ activeDays: 2, activeDaysMin: 2, activeDaysMax: 9, activeDaysSource: "estimate", ageDays: 60 }),
    );
    expect(factor.confidence).toBe("low");
    expect(factor.reason).toMatch(/estimate/);
    expect(factor.points).toBe(activityRule(makeHistory({ activeDays: 2, ageDays: 60 })).factor.points);
  });

  it("is unknown (0 points, no penalty) when active days are unavailable", () => {
    const { factor } = activityRule(makeHistory({ activeDays: null, activeDaysSource: "unavailable" }));
    expect(factor.points).toBe(0);
    expect(factor.confidence).toBe("unknown");
  });
});

describe("automationRule", () => {
  it("flags an extremely high transaction rate without removing points", () => {
    const out = automationRule(makeHistory({ ageDays: 3, transactionCount: 4900 }), SCORING_CONFIG, NOW);
    expect(out.flag?.id).toBe("likely-automated");
    expect(out.factor.points).toBe(0);
  });

  it("flags a recent burst in an otherwise old wallet", () => {
    const out = automationRule(
      makeHistory({ ageDays: 40, transactionCount: 3000, transactionCountInWindow: 2900 }),
      SCORING_CONFIG,
      NOW,
    );
    expect(out.factor.evidence.recentTxPerDay).toBeGreaterThanOrEqual(500);
    expect(out.flag?.id).toBe("likely-automated");
  });

  it("does not flag a normal rate", () => {
    const out = automationRule(makeHistory(), SCORING_CONFIG, NOW);
    expect(out.flag).toBeUndefined();
  });

  it("does not extrapolate a minutes-old wallet into an absurd rate", () => {
    // 3 transactions in 1 minute: rate is computed over at least 1 hour -> 72/day, no flag.
    const out = automationRule(
      makeHistory({ ageDays: 1 / 1440, transactionCount: 3, transactionCountInWindow: 3, firstSentAt: daysAgo(1 / 1440) }),
      SCORING_CONFIG,
      NOW,
    );
    expect(out.flag).toBeUndefined();
  });

  it("is unknown without an age", () => {
    const out = automationRule(makeHistory({ ageDays: null, ageSource: "unavailable" }), SCORING_CONFIG, NOW);
    expect(out.factor.confidence).toBe("unknown");
    expect(out.flag).toBeUndefined();
  });
});

describe("deploymentsRule", () => {
  it("flags many deployments in a short time, with zero points", () => {
    const out = deploymentsRule(makeHistory({ contractsCreatedCount: 1481 }));
    expect(out.flag?.id).toBe("serial-deployer");
    expect(out.factor.points).toBe(0);
  });

  it("does not score or flag a single deployment", () => {
    const out = deploymentsRule(makeHistory({ contractsCreatedCount: 1 }));
    expect(out.flag).toBeUndefined();
    expect(out.factor.points).toBe(0);
  });
});

describe("balanceRule", () => {
  it("treats a near-zero balance as informational: 0 points, never negative", () => {
    const { factor } = balanceRule(makeHistory({ nativeBalance: "0.00000216228" }));
    expect(factor.points).toBe(0);
    expect(factor.reason).toMatch(/Informational/);
  });

  it("caps a large balance at max points", () => {
    expect(balanceRule(makeHistory({ nativeBalance: "1000000" })).factor.points).toBe(SCORING_CONFIG.balance.maxPoints);
  });

  it("is unknown (0 points) when the balance is unavailable", () => {
    const { factor } = balanceRule(makeHistory({ nativeBalance: null }));
    expect(factor.points).toBe(0);
    expect(factor.confidence).toBe("unknown");
  });
});

describe("addressTypeRule", () => {
  it("recognises contracts, wallets and unknown", () => {
    expect(addressTypeRule(makeHistory({ isContract: true })).factor.reason).toMatch(/smart contract/);
    expect(addressTypeRule(makeHistory({ isContract: false })).factor.confidence).toBe("high");
    expect(addressTypeRule(makeHistory({ isContract: null })).factor.confidence).toBe("unknown");
  });
});

describe("scoreWallet", () => {
  it("does not score a contract address", () => {
    const r = scoreWallet(makeHistory({ isContract: true }), SCORING_CONFIG, NOW);
    expect(r.totalScore).toBeNull();
    expect(r.band).toBe("not a wallet");
    expect(r.summary).toMatch(/smart contract/);
  });

  it("returns insufficient data (null, not 0) when age is unknown", () => {
    const r = scoreWallet(
      makeHistory({ ageDays: null, ageSource: "unavailable", firstSentAt: null, nonce: 0, transactionCount: 0 }),
      SCORING_CONFIG,
      NOW,
    );
    expect(r.totalScore).toBeNull();
    expect(r.band).toBe("insufficient data");
    expect(r.confidence).toBe("unknown");
    expect(r.summary).toMatch(/never sent/);
  });

  it("puts a brand-new, empty, dust wallet in insufficient history, keeping the score", () => {
    const r = scoreWallet(
      makeHistory({
        ageDays: 0.1,
        firstSentAt: daysAgo(0.1),
        transactionCount: 1,
        nonce: 1,
        transactionCountInWindow: 1,
        activeDays: 1,
        nativeBalance: "0",
      }),
      SCORING_CONFIG,
      NOW,
    );
    // 0 age + activity capped by age (0.1 / 30 * 40 = 0.1) + 0 balance
    expect(r.totalScore).toBe(0);
    expect(r.band).toBe("insufficient history");
    expect(r.confidence).toBe("low");
    expect(r.bandReason).toMatch(/only 2 hours ago/);
  });

  // Real case, 2026-12-10: 0xfd51… sent its first transaction ~45 minutes before it was scored (7 transactions,
  // all on one day, near-zero balance). It used to show "0/100" in the lowest band.
  it("0xfd51 case: a wallet under 24 hours old gets insufficient history and low confidence", () => {
    const r = scoreWallet(
      makeHistory({
        address: "0xfD51023d2C9D2e97f783fFa81D4993A2EB6227b7",
        ageDays: 0.03,
        firstSentAt: daysAgo(0.03),
        transactionCount: 7,
        nonce: 7,
        transactionCountInWindow: 7,
        activeDays: 1,
        activeDaysMin: 1,
        activeDaysMax: 1,
        daysSinceFirstSent: 1,
        nativeBalance: "0.00000368823",
        contractsCreatedCount: 1,
      }),
      SCORING_CONFIG,
      NOW,
    );
    expect(r.totalScore).toBe(0); // numeric score kept
    expect(r.band).toBe("insufficient history");
    expect(r.band).not.toBe("weak signals");
    expect(r.confidence).toBe("low");
    expect(r.bandReason).toMatch(/Too little history to judge/);
    expect(r.bandReason).toMatch(/only 1 hour ago/);
    expect(r.summary).toMatch(/insufficient history/);
    expect(r.factors.map((f) => f.id)).toEqual(["address-type", "wallet-age", "activity-volume", "native-balance", "automation-pattern", "contract-deployments"]);
    expect(r.limitations.join(" ")).toMatch(/numeric score and factors are kept/);
  });

  it("an old wallet with a single transaction also gets insufficient history", () => {
    const r = scoreWallet(makeHistory({ ageDays: 40, transactionCount: 1, nonce: 1, activeDays: 1 }), SCORING_CONFIG, NOW);
    expect(typeof r.totalScore).toBe("number");
    expect(r.band).toBe("insufficient history");
    expect(r.confidence).toBe("low");
    expect(r.bandReason).toMatch(/only 1 transaction/);
  });

  it("just past the thresholds the normal band applies", () => {
    const r = scoreWallet(makeHistory({ ageDays: 1.01, transactionCount: 2, nonce: 2, activeDays: 1, nativeBalance: "0" }), SCORING_CONFIG, NOW);
    expect(r.band).toBe("weak signals");
    expect(r.bandReason).toBeNull();
  });

  it("puts a very old, active, funded wallet in established", () => {
    const r = scoreWallet(
      makeHistory({ ageDays: 400, transactionCount: 2000, activeDays: 150, nativeBalance: "25", transactionCountInWindow: 20 }),
      SCORING_CONFIG,
      NOW,
    );
    expect(r.totalScore).toBe(100);
    expect(r.band).toBe("established");
    // Never "high" while token outcomes, funding source and sniper signals are missing.
    expect(r.confidence).toBe("medium");
    const text = r.limitations.join(" ");
    expect(text).toMatch(/token outcomes; funding source \(shown in the report, but not yet part of the wallet score\); sniper patterns/);
    expect(r.missingSignals).toContain("token outcomes");
    expect(r.flags).toHaveLength(0);
  });

  it("likely automated: lowers activity confidence and caps the total at the top of caution", () => {
    // Old, busy, funded wallet that would otherwise be "established".
    const r = scoreWallet(
      makeHistory({ ageDays: 400, activeDays: 150, transactionCount: 400_000, transactionCountInWindow: 4000, nativeBalance: "25" }),
      SCORING_CONFIG,
      NOW,
    );
    expect(r.flags.map((f) => f.id)).toContain("likely-automated");
    expect(r.totalScore).toBe(bandMax("caution", SCORING_CONFIG));
    expect(r.band).toBe("caution");
    expect(r.factors.find((f) => f.id === "activity-volume")?.confidence).toBe("low");
    expect(r.confidence).toBe("low");
    const cap = r.factors.find((f) => f.id === "automation-cap");
    expect(cap?.points).toBeLessThan(0);
  });

  it("likely automated: a wallet already below the cap loses nothing", () => {
    const r = scoreWallet(makeHistory({ ageDays: 3, activeDays: 4, transactionCount: 4900, transactionCountInWindow: 4890 }), SCORING_CONFIG, NOW);
    expect(r.flags.map((f) => f.id)).toContain("likely-automated");
    expect(r.factors.find((f) => f.id === "automation-cap")?.points).toBe(-0);
  });

  it("bandMax gives the top of each band", () => {
    expect(bandMax("caution", SCORING_CONFIG)).toBe(49);
    expect(bandMax("neutral", SCORING_CONFIG)).toBe(74);
    expect(bandMax("established", SCORING_CONFIG)).toBe(100);
  });

  it("every point is traceable: total equals the sum of factor points, with and without the cap", () => {
    for (const h of [
      makeHistory(),
      makeHistory({ ageDays: 400, activeDays: 150, transactionCount: 400_000, transactionCountInWindow: 4000, nativeBalance: "25" }),
    ]) {
      const r = scoreWallet(h, SCORING_CONFIG, NOW);
      const sum = r.factors.reduce((a, f) => a + f.points, 0);
      expect(r.totalScore).toBe(Math.round(sum));
      for (const f of r.factors) expect(f.reason.length).toBeGreaterThan(0);
    }
  });

  it("keeps the history's limitations", () => {
    expect(scoreWallet(makeHistory(), SCORING_CONFIG, NOW).limitations).toContain("data limitation from history");
  });

  it("lowers confidence when the balance is unknown", () => {
    expect(scoreWallet(makeHistory({ nativeBalance: null }), SCORING_CONFIG, NOW).confidence).toBe("medium");
  });

  it("is deterministic", () => {
    const h = makeHistory();
    expect(scoreWallet(h, SCORING_CONFIG, NOW)).toEqual(scoreWallet(h, SCORING_CONFIG, NOW));
  });
});

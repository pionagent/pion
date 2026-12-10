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
import { scoreWallet } from "@/lib/scoring/score";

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
    hypeBalance: "0.5",
    contractsCreatedCount: 0,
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

  it("marks a Bitquery-window age as low confidence", () => {
    const { factor } = walletAgeRule(makeHistory({ ageSource: "bitquery-window", ageDays: 3 }));
    expect(factor.confidence).toBe("low");
    expect(factor.reason).toMatch(/lower bound/);
  });
});

describe("activityRule", () => {
  it("gives zero activity zero points without inventing anything", () => {
    const { factor } = activityRule(makeHistory({ transactionCount: 0, nonce: 0 }));
    expect(factor.points).toBe(0);
    expect(factor.confidence).toBe("high");
  });

  it("caps extremely high activity", () => {
    const { factor } = activityRule(makeHistory({ transactionCount: 1_000_000 }));
    expect(factor.points).toBe(SCORING_CONFIG.activity.maxPoints);
  });

  it("is low confidence when the count only covers Bitquery's window", () => {
    const { factor } = activityRule(makeHistory({ transactionCountSource: "bitquery-window" }));
    expect(factor.confidence).toBe("low");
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
  it("is mildly negative for a near-zero balance", () => {
    const { factor } = balanceRule(makeHistory({ hypeBalance: "0.00000216228" }));
    expect(factor.points).toBe(SCORING_CONFIG.balance.nearZeroPoints);
    expect(factor.points).toBeLessThan(0);
  });

  it("caps a large balance at max points", () => {
    expect(balanceRule(makeHistory({ hypeBalance: "1000000" })).factor.points).toBe(SCORING_CONFIG.balance.maxPoints);
  });

  it("is unknown (0 points) when the balance is unavailable", () => {
    const { factor } = balanceRule(makeHistory({ hypeBalance: null }));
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

  it("puts a brand-new, empty, dust wallet in high risk", () => {
    const r = scoreWallet(
      makeHistory({ ageDays: 0.1, firstSentAt: daysAgo(0.1), transactionCount: 1, nonce: 1, transactionCountInWindow: 1, hypeBalance: "0" }),
      SCORING_CONFIG,
      NOW,
    );
    expect(r.totalScore).toBe(0); // 0 age + 4 activity - 5 balance, clamped at 0
    expect(r.band).toBe("high risk");
  });

  it("puts a very old, active, funded wallet in established", () => {
    const r = scoreWallet(
      makeHistory({ ageDays: 400, transactionCount: 2000, hypeBalance: "25", transactionCountInWindow: 20 }),
      SCORING_CONFIG,
      NOW,
    );
    expect(r.totalScore).toBe(100);
    expect(r.band).toBe("established");
    expect(r.confidence).toBe("high");
    expect(r.flags).toHaveLength(0);
  });

  it("scores extreme activity but flags it instead of penalising", () => {
    const r = scoreWallet(makeHistory({ ageDays: 3, transactionCount: 4900, transactionCountInWindow: 4890 }), SCORING_CONFIG, NOW);
    expect(r.flags.map((f) => f.id)).toContain("likely-automated");
    expect(r.factors.find((f) => f.id === "activity-volume")?.points).toBe(SCORING_CONFIG.activity.maxPoints);
  });

  it("every point is traceable: total equals the sum of factor points", () => {
    const r = scoreWallet(makeHistory(), SCORING_CONFIG, NOW);
    const sum = r.factors.reduce((a, f) => a + f.points, 0);
    expect(r.totalScore).toBe(Math.round(sum));
    for (const f of r.factors) expect(f.reason.length).toBeGreaterThan(0);
  });

  it("keeps the history's limitations", () => {
    expect(scoreWallet(makeHistory(), SCORING_CONFIG, NOW).limitations).toContain("data limitation from history");
  });

  it("lowers confidence when the balance is unknown", () => {
    expect(scoreWallet(makeHistory({ hypeBalance: null }), SCORING_CONFIG, NOW).confidence).toBe("medium");
  });

  it("is deterministic", () => {
    const h = makeHistory();
    expect(scoreWallet(h, SCORING_CONFIG, NOW)).toEqual(scoreWallet(h, SCORING_CONFIG, NOW));
  });
});

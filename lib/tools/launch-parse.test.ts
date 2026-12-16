import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import {
  changePct,
  holderConcentration,
  type LaunchReceipt,
  parseLaunchReceipt,
  rebuildBalances,
  sharePct,
  summarizeCreatorOutflow,
  tokenPriceInQuote,
} from "@/lib/tools/launch-parse";
import { UNISWAP_V4, ZERO_ADDRESS } from "@/lib/tools/launchpads";
import { curveOf, launchReceipt, MONTRA } from "@/lib/tools/launch-test-helpers";
import receiptFixture from "@/lib/tools/fixtures/pons-launch-receipt.json";

const CREATOR = getAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
const TOKEN = getAddress("0xb7db9068a210c739d059ee8a1d95e06765d40824");
const HASH = `0x${"aa".repeat(32)}`;
const E18 = BigInt(10) ** BigInt(18);

describe("parseLaunchReceipt", () => {
  it("reads a Pons launch with a creator first buy", () => {
    const r = parseLaunchReceipt(
      launchReceipt({ txHash: HASH, creator: CREATOR, token: TOKEN, firstBuyTokens: BigInt(14_051) * E18, firstBuyHype: BigInt(594) * BigInt(10) ** BigInt(12) }),
      MONTRA,
      CREATOR,
    );
    expect(r.kind).toBe("launch");
    if (r.kind !== "launch") return;
    expect(r.token).toBe(TOKEN);
    expect(r.curve).toBe(getAddress(curveOf(TOKEN)));
    expect(r.deployer).toBe(CREATOR);
    expect(r.quoteCurrency).toBe(ZERO_ADDRESS);
    expect(r.graduationThresholdRaw).toBe((BigInt(42) * BigInt(10) ** BigInt(17)).toString());
    expect(r.mintedSupplyRaw).toBe((BigInt(10) ** BigInt(27)).toString());
    expect(r.creatorFirstBuyTokensRaw).toBe((BigInt(14_051) * E18).toString());
    expect(r.creatorFirstBuyQuoteRaw).toBe((BigInt(594) * BigInt(10) ** BigInt(12)).toString());
    expect(r.txFrom).toBe(CREATOR);
    expect(r.launcherCaller).toBeUndefined();
  });

  it("reads a real Pons launch made through another contract (saved receipt)", () => {
    const real = receiptFixture as LaunchReceipt;
    const r = parseLaunchReceipt(real, MONTRA, getAddress(real.from));
    expect(r).toMatchObject({
      kind: "launch",
      blockNumber: 139627223,
      token: getAddress("0x710634fe1c98a6b0d86a51c32c19705c853fe0d1"),
      curve: getAddress("0x6429f249ee5efe98e31a39ac9ea681e8ba474419"),
      deployer: getAddress("0x5b766499569cb19a22cbfff0035f4f5f856dfeeb"),
      mintedSupplyRaw: "1000000000000000000000000000",
      creatorFirstBuyTokensRaw: "30567093388897163472634692",
      creatorFirstBuyQuoteRaw: "145870042593179238",
      launcherCaller: getAddress("0x5b766499569cb19a22cbfff0035f4f5f856dfeeb"),
    });
  });

  it("reports no first buy when the creator received no tokens", () => {
    const r = parseLaunchReceipt(launchReceipt({ txHash: HASH, creator: CREATOR, token: TOKEN }), MONTRA, CREATOR);
    expect(r.kind === "launch" && r.creatorFirstBuyTokensRaw).toBe("0");
    expect(r.kind === "launch" && r.creatorFirstBuyQuoteRaw).toBe("0");
  });

  it("rejects TokenLaunched from another factory, and failed transactions", () => {
    const otherFactory = parseLaunchReceipt(
      launchReceipt({ txHash: HASH, creator: CREATOR, token: TOKEN, factory: getAddress("0xe0def4221b9840a610d4e7d55812a79a6431a8ec") }),
      MONTRA,
      CREATOR,
    );
    expect(otherFactory).toMatchObject({ kind: "not-launch", reason: expect.stringMatching(/Pons factory/) });
    const failed = parseLaunchReceipt(launchReceipt({ txHash: HASH, creator: CREATOR, token: TOKEN, status: "reverted" }), MONTRA, CREATOR);
    expect(failed).toMatchObject({ kind: "not-launch", reason: "transaction failed" });
  });
});

describe("prices", () => {
  it("reads a Uniswap sqrtPriceX96: tick 169800 is about 4.227e-8 quote per token", () => {
    const p = tokenPriceInQuote(BigInt("385347186040862417447779051563590"), false, 18, 18);
    expect(p).toBeCloseTo(4.2271e-8, 11);
  });
  it("inverts correctly when the token is currency0", () => {
    const sqrt = BigInt(2) ** BigInt(96) * BigInt(2); // currency1 per currency0 = 4
    expect(tokenPriceInQuote(sqrt, true, 18, 18)).toBe(4);
    expect(tokenPriceInQuote(sqrt, false, 18, 18)).toBe(0.25);
  });
  it("computes percentage change and refuses a zero start", () => {
    expect(changePct(2, 3)).toBe(50);
    expect(changePct(2, 1)).toBe(-50);
    expect(changePct(0, 1)).toBeNull();
  });
  it("computes share of supply with 4 decimals", () => {
    expect(sharePct(BigInt(14_051), BigInt(1_000_000_000))).toBe(0.0014);
    expect(sharePct(BigInt(1), BigInt(0))).toBeNull();
  });
});

describe("holders and creator outflow", () => {
  const A = "0x00000000000000000000000000000000000000a1";
  const B = "0x00000000000000000000000000000000000000b2";
  it("rebuilds balances and excludes the pool and launch contracts from holders", () => {
    const balances = rebuildBalances([
      { from: ZERO_ADDRESS, to: MONTRA.hook, rawValue: BigInt(1000) },
      { from: MONTRA.hook, to: UNISWAP_V4.poolManager, rawValue: BigInt(1000) },
      { from: UNISWAP_V4.poolManager, to: A, rawValue: BigInt(30) },
      { from: UNISWAP_V4.poolManager, to: B, rawValue: BigInt(10) },
      { from: B, to: UNISWAP_V4.poolManager, rawValue: BigInt(10) },
    ]);
    const h = holderConcentration(balances, BigInt(1000), [UNISWAP_V4.poolManager, MONTRA.hook, MONTRA.launcher], UNISWAP_V4.poolManager);
    expect(h.holderCount).toBe(1);
    expect(h.top10SharePct).toBe(3);
    expect(h.poolSharePct).toBe(97);
  });

  it("counts transfers to trading contracts as sells and others as moves", () => {
    const out = summarizeCreatorOutflow(
      [
        { from: A, to: UNISWAP_V4.poolManager, rawValue: BigInt(5), timestamp: "2026-12-02T00:00:00Z" },
        { from: A, to: MONTRA.launcher, rawValue: BigInt(3), timestamp: "2026-12-01T00:00:00Z" },
        { from: A, to: B, rawValue: BigInt(7), timestamp: "2026-12-03T00:00:00Z" },
      ],
      [UNISWAP_V4.poolManager, MONTRA.launcher],
    );
    expect(out).toEqual({ soldRaw: BigInt(8), movedOutRaw: BigInt(7), sellCount: 2, firstSellAt: "2026-12-01T00:00:00Z" });
  });
});

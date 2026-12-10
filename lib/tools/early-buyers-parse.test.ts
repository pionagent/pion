import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import {
  analyzeLinks,
  classifyBuy,
  codeSizeCallData,
  extractBuys,
  funderAddresses,
  NOT_A_LINK,
  parseCodeSizes,
  parseTokenRows,
  type BuyerDraft,
  type FanOut,
  type TokenRow,
  type WalletFunders,
} from "@/lib/tools/early-buyers-parse";
import type { FundingTransfer } from "@/lib/tools/funding-parse";
import { LAUNCHPADS, UNISWAP_V4 } from "@/lib/tools/launchpads";

const PM = UNISWAP_V4.poolManager;
const HOOK = LAUNCHPADS[0].hook;
const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const CREATOR = a(0xc0), B1 = a(0xb1), B2 = a(0xb2), B3 = a(0xb3), B4 = a(0xb4), AGG = a(0xa9), HOP = a(0xa8), FINAL = a(0xf1);
const BUSY = a(0xbb), SMALL = a(0x5a);
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const row = (from: string, to: string, amount: number, block: number, tx: number, log: number): TokenRow => ({
  hash: h(tx),
  from: from.toLowerCase(),
  to: to.toLowerCase(),
  blockNum: `0x${block.toString(16)}`,
  uniqueId: `${h(tx)}:log:${log}`,
  rawContract: { value: `0x${amount.toString(16)}`, address: "0x00000000000000000000000000000000000000aa" },
  metadata: { blockTimestamp: "2026-12-01T00:00:00.000Z" },
});

describe("parseTokenRows and extractBuys", () => {
  it("orders by block and log index, skips launch contracts and follows forwarding in the same transaction", () => {
    const rows = parseTokenRows([
      row(PM, AGG, 50, 1002, 3, 10), // aggregator buy...
      row(AGG, HOP, 50, 1002, 3, 11), // ...forwarded twice in the same transaction
      row(HOP, FINAL, 50, 1002, 3, 12),
      row("0x0000000000000000000000000000000000000000", HOOK, 1000, 1000, 1, 1),
      row(HOOK, PM, 1000, 1000, 1, 2),
      row(PM, CREATOR, 10, 1000, 1, 5),
      row(PM, B1, 20, 1001, 2, 1),
      row(B1, B2, 5, 1001, 2, 2), // B1 is a wallet that sent part on; a buy is still B1's
    ]);
    expect(rows.map((r) => r.block)).toEqual([1000, 1000, 1000, 1001, 1001, 1002, 1002, 1002]);
    const buys = extractBuys(rows, PM, [HOOK]);
    expect(buys.map((b) => [b.recipient, b.amountRaw, b.deliveredTo])).toEqual([
      [CREATOR, BigInt(10), null],
      [B1, BigInt(20), B2],
      [AGG, BigInt(50), FINAL],
    ]);
  });

  it("drops rows without a recipient or value", () => {
    expect(parseTokenRows([{ ...row(PM, B1, 1, 1, 1, 1), to: null }, { ...row(PM, B1, 1, 1, 1, 1), rawContract: { value: null, address: null } }])).toEqual([]);
  });
});

describe("code-size read", () => {
  it("builds creation code of 39 bytes plus one word per address, and parses the result", () => {
    const data = codeSizeCallData([B1, PM]);
    expect(data.slice(2, 80)).toMatch(/^610040602760003960005b6100408110156/);
    expect((data.length - 2) / 2).toBe(39 + 64);
    expect(data.endsWith(PM.slice(2).toLowerCase())).toBe(true);
    const words = `0x${"0".repeat(64)}${(24009).toString(16).padStart(64, "0")}`;
    expect(parseCodeSizes(words, 2)).toEqual([0, 24009]);
    expect(parseCodeSizes("0x1234", 2)).toBeNull();
  });
});

describe("classifyBuy", () => {
  const known = new Map([[UNISWAP_V4.universalRouters[0].toLowerCase(), "Uniswap UniversalRouter"]]);
  it("names the buyer: the signer, a wallet bought for, or the signer behind a contract", () => {
    expect(classifyBuy(B1, { from: B1, to: AGG }, undefined, known)).toEqual({ wallet: B1, recipientType: "signer", recipientLabel: null });
    expect(classifyBuy(B2, { from: CREATOR, to: AGG }, 0, known).wallet).toBe(B2);
    expect(classifyBuy(B2, { from: CREATOR, to: AGG }, 23, known).recipientType).toBe("eip7702-eoa");
    expect(classifyBuy(AGG, { from: B3, to: AGG }, 9000, known)).toEqual({ wallet: B3, recipientType: "contract", recipientLabel: null });
    expect(classifyBuy(UNISWAP_V4.universalRouters[0], { from: B3, to: AGG }, undefined, known)).toEqual({
      wallet: B3,
      recipientType: "contract",
      recipientLabel: "Uniswap UniversalRouter",
    });
    expect(classifyBuy(AGG, { from: B3, to: AGG }, undefined, known).recipientType).toBe("unknown");
  });
});

const funding = (from: Address, block = 10): FundingTransfer => ({ from, amountWei: "1000000000000000000", txHash: h(block), block, time: null, kind: "external" });
const buyer = (wallet: Address, block: number, amount: number, extra: Partial<BuyerDraft> = {}): BuyerDraft => ({
  wallet,
  isCreator: wallet === CREATOR,
  recipient: wallet,
  recipientType: "signer",
  recipientLabel: null,
  signer: wallet,
  deliveredTo: null,
  txHash: h(block * 10),
  block,
  time: null,
  amountRaw: BigInt(amount),
  ...extra,
});

describe("analyzeLinks", () => {
  const SUPPLY = BigInt(1000);
  const buyers = [buyer(CREATOR, 1000, 10, { txHash: h(1) }), buyer(B1, 1000, 100), buyer(B2, 1001, 50), buyer(B3, 1500, 40), buyer(B4, 1600, 30)];
  const funders = new Map<Address, WalletFunders>([
    [CREATOR, { first: funding(SMALL), firstLarger: null }],
    [B1, { first: funding(BUSY), firstLarger: null }],
    [B2, { first: funding(BUSY), firstLarger: null }],
    [B3, { first: funding(SMALL), firstLarger: null }],
    [B4, { first: funding(B1), firstLarger: null }],
  ]);
  const run = (fanOut: Map<Address, FanOut | "not-checked">, creatorRecipients = new Map([[B2.toLowerCase(), 999]])) =>
    analyzeLinks({ creator: CREATOR, launchTxHash: h(1), launchBlock: 1000, supplyRaw: SUPPLY, buyers, funders, creatorRecipients, fanOut });

  it("does not count a busy shared funder as a link, and reports it as such", () => {
    const r = run(new Map([[BUSY, { distinctRecipients: 523, isLowerBound: true, high: true }], [SMALL, { distinctRecipients: 3, isLowerBound: false, high: false }]]));
    const busy = r.sharedFunders.find((s) => s.funder === BUSY);
    expect(busy?.classification).toBe(NOT_A_LINK);
    expect(r.perBuyer.get(B1)?.sharesFunderWithOtherBuyers).toBe(false);
    expect(r.counts.sharedHighVolumeFunders).toBe(1);
    expect(r.observations.some((o) => o.includes("at least 523 addresses: shared high-volume funder (not a link)"))).toBe(true);
    // The small funder shared with the creator is a link.
    expect(r.perBuyer.get(B3)?.sharesFunderWithCreator).toBe(true);
    expect(r.counts.sharingCreatorFunder).toBe(1);
  });

  it("counts the same funder as a link when its fan-out is small", () => {
    const r = run(new Map([[BUSY, { distinctRecipients: 4, isLowerBound: false, high: false }], [SMALL, { distinctRecipients: 3, isLowerBound: false, high: false }]]));
    expect(r.sharedFunders.find((s) => s.funder === BUSY)?.classification).toBe("link");
    expect(r.counts.inBuyerFunderGroups).toBe(2);
  });

  it("does not count a shared funder whose fan-out was not checked", () => {
    const r = run(new Map([[BUSY, "not-checked"], [SMALL, "not-checked"]]));
    expect(r.sharedFunders.every((s) => s.classification === "fan-out not checked (not counted)")).toBe(true);
    expect(r.counts.sharingCreatorFunder).toBe(0);
    expect(r.counts.inBuyerFunderGroups).toBe(0);
  });

  it("reports direct funding by the creator, funding between buyers, timing and shares", () => {
    const r = run(new Map([[BUSY, { distinctRecipients: 523, isLowerBound: true, high: true }], [SMALL, { distinctRecipients: 3, isLowerBound: false, high: false }]]));
    expect(r.perBuyer.get(B2)?.fundedByCreator).toBe(true);
    expect(r.perBuyer.get(B4)?.fundedByOtherEarlyBuyer).toBe(B1);
    expect(r.perBuyer.get(B1)?.fundedOtherEarlyBuyers).toBe(1);
    expect(r.counts).toMatchObject({ earlyBuyers: 5, otherBuyers: 4, boughtInLaunchBlock: 1, boughtInNextBlock: 1, fundedByCreator: 1, fundedByOtherEarlyBuyer: 1, linkedToOtherBuyers: 2, linkedToCreator: 2 });
    expect(r.sharesOfSupplyPct).toEqual({ allEarlyBuyers: 23, creator: 1, linkedToCreator: 9, linkedToOtherBuyers: 13, launchOrNextBlockBuyers: 15 });
    // A creator transfer after the buyer's buy is not "funded before buying".
    const late = run(new Map(), new Map([[B2.toLowerCase(), 1002]]));
    expect(late.perBuyer.get(B2)?.fundedByCreator).toBe(false);
  });

  it("uses neutral wording", () => {
    const r = run(new Map([[BUSY, { distinctRecipients: 523, isLowerBound: true, high: true }], [SMALL, { distinctRecipients: 3, isLowerBound: false, high: false }]]));
    const text = r.observations.join(" ").toLowerCase();
    for (const word of ["sniper", "scam", "insider", "bot", "sybil", "fraud", "coordinated", "same owner"]) expect(text).not.toContain(word);
  });

  it("says plainly when only the creator bought", () => {
    const r = analyzeLinks({ creator: CREATOR, launchTxHash: h(1), launchBlock: 1000, supplyRaw: SUPPLY, buyers: [buyers[0]], funders, creatorRecipients: new Map(), fanOut: new Map() });
    expect(r.observations).toEqual([
      "The creator is among the early buyers and received 1% of supply in its first buy.",
      "No wallet other than the creator bought in the early window.",
    ]);
  });

  it("ignores a parent-chain deposit from the wallet's own address", () => {
    const alias = getAddress(`0x${((BigInt(B1) + BigInt("0x1111000000000000000000000000000000001111")) % (BigInt(1) << BigInt(160))).toString(16).padStart(40, "0")}`);
    expect(funderAddresses(B1, { first: funding(alias), firstLarger: null })).toEqual([]);
  });
});

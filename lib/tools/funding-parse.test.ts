import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import {
  fmtNative,
  funderTypeFromCode,
  groupBySharedFunder,
  parentChainOrigin,
  parseTransfer,
  pickFunding,
  undoL1Alias,
  type RawTransfer,
} from "@/lib/tools/funding-parse";

const W = getAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
const A = getAddress("0x00000000000000000000000000000000000000aa");
const B = getAddress("0x00000000000000000000000000000000000000bb");
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function row(o: Partial<RawTransfer> & { wei: bigint; block: number; from?: string }): RawTransfer {
  return {
    hash: hash(o.block),
    from: (o.from ?? A).toLowerCase(),
    to: W.toLowerCase(),
    blockNum: `0x${o.block.toString(16)}`,
    category: o.category ?? "external",
    rawContract: o.rawContract ?? { value: `0x${o.wei.toString(16)}`, address: null },
    metadata: { blockTimestamp: "2026-11-10T09:01:53.000Z" },
  };
}

describe("parseTransfer", () => {
  it("parses a native ETH row with an exact wei amount", () => {
    const t = parseTransfer(row({ wei: BigInt("14969290294836670"), block: 3894642 }));
    expect(t).toEqual({
      from: A,
      amountWei: "14969290294836670",
      txHash: hash(3894642),
      block: 3894642,
      time: "2026-11-10T09:01:53.000Z",
      kind: "external",
    });
  });
  it("rejects token rows, zero values, other categories and malformed rows", () => {
    expect(parseTransfer(row({ wei: BigInt(5), block: 1, rawContract: { value: "0x5", address: "0x6d3fa6042b8124144cacb47c7cf87931d999b643" } }))).toBeNull();
    expect(parseTransfer(row({ wei: BigInt(0), block: 1 }))).toBeNull();
    expect(parseTransfer(row({ wei: BigInt(5), block: 1, category: "erc20" }))).toBeNull();
    expect(parseTransfer({ ...row({ wei: BigInt(5), block: 1 }), from: "not-an-address" })).toBeNull();
    expect(parseTransfer(row({ wei: BigInt(5), block: 1, rawContract: { value: null, address: null } }))).toBeNull();
  });
});

describe("pickFunding", () => {
  it("returns nothing when there is no incoming transfer", () => {
    expect(pickFunding([], W)).toEqual({ first: null, firstLarger: null });
  });
  it("picks the earliest block across external and internal rows", () => {
    const r = pickFunding([row({ wei: BigInt(10) ** BigInt(16), block: 20 }), row({ wei: BigInt(10) ** BigInt(18), block: 10, category: "internal", from: B })], W);
    expect(r.first?.block).toBe(10);
    expect(r.first?.from).toBe(B);
    expect(r.first?.kind).toBe("internal");
    expect(r.firstLarger).toBeNull(); // first is not small
  });
  it("adds the first transfer of at least 0.001 ETH when the first is smaller", () => {
    const r = pickFunding([row({ wei: BigInt(6986), block: 876 }), row({ wei: BigInt(10) ** BigInt(16), block: 941, from: B })], W);
    expect(r.first?.amountWei).toBe("6986");
    expect(r.firstLarger?.from).toBe(B);
  });
  it("ignores transfers from the wallet to itself", () => {
    expect(pickFunding([row({ wei: BigInt(10) ** BigInt(18), block: 5, from: W })], W).first).toBeNull();
  });
});

describe("parent-chain origin (Arbitrum address alias)", () => {
  it("undoes the alias offset, matching what we saw on Robinhood Chain", () => {
    expect(undoL1Alias("0xbc407579a94275e6d6904c6db83aecc1fa4e5668")).toBe(W);
    expect(undoL1Alias("0xdb22bde05977b3631167028862be2a173976db22")).toBe(getAddress("0xca11bde05977b3631167028862be2a173976ca11"));
  });
  it("is reported only for parent-chain transaction types sent by the funder itself", () => {
    const aliased = getAddress("0xbc407579a94275e6d6904c6db83aecc1fa4e5668");
    expect(parentChainOrigin(100, aliased, aliased, W)).toEqual({
      txType: 100,
      description: "parent-chain deposit",
      parentChainSender: W,
      sameAddressAsRecipient: true,
    });
    expect(parentChainOrigin(2, aliased, aliased, W)).toBeNull(); // ordinary Robinhood Chain transaction
    expect(parentChainOrigin(105, A, aliased, W)).toBeNull(); // funder is not the sender
  });
});

describe("funderTypeFromCode", () => {
  it("separates EOAs, EIP-7702 delegated EOAs and contracts", () => {
    expect(funderTypeFromCode("0x")).toEqual({ type: "eoa", eip7702Delegated: false });
    expect(funderTypeFromCode(undefined)).toEqual({ type: "eoa", eip7702Delegated: false });
    expect(funderTypeFromCode(`0xef0100${"11".repeat(20)}`)).toEqual({ type: "eoa", eip7702Delegated: true });
    expect(funderTypeFromCode("0x6080604052")).toEqual({ type: "contract", eip7702Delegated: false });
  });
});

describe("groupBySharedFunder", () => {
  const W2 = getAddress("0x0000000000000000000000000000000000000002");
  const W3 = getAddress("0x0000000000000000000000000000000000000003");
  it("returns only funders shared by two or more wallets", () => {
    const g = groupBySharedFunder([
      { wallet: W, funders: [{ address: A, via: "first funding" }] },
      { wallet: W2, funders: [{ address: B, via: "first funding" }, { address: A, via: "first funding of at least 0.001 ETH" }] },
      { wallet: W3, funders: [{ address: B, via: "first funding" }] },
    ]);
    expect(g.map((x) => x.funder).sort()).toEqual([A, B].sort());
    expect(g.find((x) => x.funder === A)?.wallets).toEqual([
      { wallet: W, via: "first funding" },
      { wallet: W2, via: "first funding of at least 0.001 ETH" },
    ]);
  });
  it("never groups a wallet with itself", () => {
    expect(groupBySharedFunder([{ wallet: W, funders: [{ address: W, via: "x" }] }, { wallet: A, funders: [{ address: W, via: "x" }] }])).toEqual([]);
  });
});

describe("fmtNative", () => {
  it("formats wei without float rounding", () => {
    expect(fmtNative("2314393642467930300")).toBe("2.3143936424679303");
    expect(fmtNative("1000000000000000000")).toBe("1");
    expect(fmtNative("6986")).toBe("0.000000000000006986");
  });
});

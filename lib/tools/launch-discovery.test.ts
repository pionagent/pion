import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { classifyPath, launchTxsFromTxlist, mergeFound, type FoundLaunchTx } from "@/lib/tools/launch-discovery";
import { LAUNCHPADS } from "@/lib/tools/launchpads";

const W = getAddress("0x00000000000000000000000000000000000000a1");
const OTHER = getAddress("0x00000000000000000000000000000000000000b2");
const f = (hash: string, extra: Partial<FoundLaunchTx>): FoundLaunchTx => ({
  pad: LAUNCHPADS[0],
  hash,
  timestamp: null,
  via: "from-this-address",
  transferKind: "external",
  caller: W,
  callerCodeSize: null,
  ...extra,
});

describe("classifyPath", () => {
  it("names each path from how it was found and who signed", () => {
    expect(classifyPath(f("0x1", {}), W, W)).toBe("direct");
    expect(classifyPath(f("0x1", { transferKind: "internal" }), W, W)).toBe("own-7702-code");
    expect(classifyPath(f("0x1", { transferKind: "internal" }), OTHER, W)).toBe("called-by-this-address");
    expect(classifyPath(f("0x1", { via: "signed-by-this-address", callerCodeSize: 23 }), W, W)).toBe("signed-via-7702-wallet");
    expect(classifyPath(f("0x1", { via: "signed-by-this-address", callerCodeSize: 9000 }), W, W)).toBe("signed-via-contract");
    expect(classifyPath(f("0x1", { via: "signed-by-this-address", callerCodeSize: null }), W, W)).toBe("signed-via-contract");
  });
});

describe("mergeFound", () => {
  it("removes duplicates by hash (case-insensitive) and keeps the from-this-address entry", () => {
    const merged = mergeFound(
      [f("0xAA", { transferKind: "internal" }), f("0xaa", {})],
      [f("0xaa", { via: "signed-by-this-address", caller: OTHER }), f("0xbb", { via: "signed-by-this-address", caller: OTHER })],
    );
    expect(merged.map((m) => [m.hash, m.via, m.transferKind])).toEqual([
      ["0xaa", "from-this-address", "internal"],
      ["0xbb", "signed-by-this-address", "external"],
    ]);
  });
});

describe("launchTxsFromTxlist (explorer transaction index)", () => {
  const PAD = LAUNCHPADS[0];
  const W = getAddress("0x65467c70eb9456bb266b623839d029df89f0e7d7");
  const tx = (over: Record<string, unknown> = {}) => ({
    hash: `0x${"ab".repeat(32)}`,
    to: PAD.launcher.toLowerCase(),
    input: "0xf85f8e410000",
    isError: "0",
    txreceipt_status: "1",
    timeStamp: "1797367329",
    blockNumber: "139000000",
    ...over,
  });

  it("keeps successful launch calls to the Pons router or factory", () => {
    const r = launchTxsFromTxlist(
      {
        status: "1",
        message: "OK",
        result: [
          tx(),
          tx({ hash: `0x${"cd".repeat(32)}`, to: PAD.factory.toLowerCase(), input: "0xa72101af00" }),
          tx({ hash: `0x${"ef".repeat(32)}`, input: "0x12345678" }), // a buy, not a launch
          tx({ hash: `0x${"aa".repeat(32)}`, isError: "1" }), // failed
          tx({ hash: `0x${"bb".repeat(32)}`, to: "0x00000000000000000000000000000000000000ee" }), // another contract
        ],
      },
      W,
    );
    expect(r?.found.map((f) => f.hash)).toEqual([`0x${"ab".repeat(32)}`, `0x${"cd".repeat(32)}`]);
    expect(r?.found[0]).toMatchObject({ via: "from-this-address", transferKind: "external", caller: W });
    expect(r?.found[0].timestamp).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(r?.rows).toBe(5);
  });

  it("reads 'no transactions found' as an empty answer and anything else as unavailable", () => {
    expect(launchTxsFromTxlist({ status: "0", message: "No transactions found", result: [] }, W)?.found).toEqual([]);
    expect(launchTxsFromTxlist({ status: "0", message: "Invalid API key", result: null }, W)).toBeNull();
    expect(launchTxsFromTxlist(null, W)).toBeNull();
  });
});

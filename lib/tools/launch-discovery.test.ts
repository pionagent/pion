import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { classifyPath, mergeFound, type FoundLaunchTx } from "@/lib/tools/launch-discovery";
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

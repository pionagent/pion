import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { classifyPath, deployerLogsToFound, mergeFound, type FoundLaunchTx } from "@/lib/tools/launch-discovery";
import { LAUNCHPADS, TOPICS } from "@/lib/tools/launchpads";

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

describe("deployerLogsToFound (explorer log index)", () => {
  const PAD = LAUNCHPADS[0];
  const W = getAddress("0x65467c70eb9456bb266b623839d029df89f0e7d7");
  const word = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;
  const log = (deployer: string, over: Record<string, unknown> = {}) => ({
    address: PAD.factory.toLowerCase(),
    topics: [TOPICS.tokenLaunched, word("0x01"), word("0x02"), word(deployer)],
    transactionHash: `0x${"ab".repeat(32)}`,
    blockNumber: "0x852b2d7",
    timeStamp: "0x6943a2c0",
    ...over,
  });

  it("keeps TokenLaunched logs of the factory that name this wallet as deployer", () => {
    const r = deployerLogsToFound({ status: "1", message: "OK", result: [log(W), log("0x00000000000000000000000000000000000000cc", { transactionHash: `0x${"cd".repeat(32)}` })] }, PAD, W);
    expect(r?.found.map((f) => f.hash)).toEqual([`0x${"ab".repeat(32)}`]);
    expect(r?.found[0]).toMatchObject({ via: "from-this-address", transferKind: "external", caller: W });
    expect(r?.found[0].timestamp).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(r?.lastBlock).toBe(0x852b2d7);
  });

  it("ignores logs from another contract or with another event", () => {
    const r = deployerLogsToFound({ status: "1", result: [log(W, { address: "0x00000000000000000000000000000000000000ee" }), log(W, { topics: [TOPICS.curveBuy, word(W), word(W), word(W)] })] }, PAD, W);
    expect(r?.found).toEqual([]);
  });

  it("reads 'no logs found' as an empty answer and anything else as unavailable", () => {
    expect(deployerLogsToFound({ status: "0", message: "No logs found", result: [] }, PAD, W)?.found).toEqual([]);
    expect(deployerLogsToFound({ status: "0", message: "Invalid API key", result: null }, PAD, W)).toBeNull();
    expect(deployerLogsToFound(null, PAD, W)).toBeNull();
    expect(deployerLogsToFound("<html>", PAD, W)).toBeNull();
  });
});

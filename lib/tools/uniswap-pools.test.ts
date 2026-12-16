import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { summarizeHolders, emptyReplay } from "./token-check-parse";
import { UNISWAP_FACTORIES } from "./launchpads";
import { clearPoolCache, findUniswapPools, parsePoolLogs, V2_POOL_LABEL, V3_POOL_LABEL } from "./uniswap-pools";

const TOKEN = "0x74f811f35134d73221e5491135e4c8f963316953" as const;
const POOL = "0x87a25ec5f2bca6f273bd159fd28cedf61bbd53e4";
const PAIR = "0x00000000000000000000000000000000000000aa";
const V3_TOPIC = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
const V2_TOPIC = "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";
const word = (hex: string) => hex.replace(/^0x/, "").padStart(64, "0");
// A pool log in the v3 factory's PoolCreated layout (addresses made up for the test).
const v3Log = { address: UNISWAP_FACTORIES.v3, topics: [V3_TOPIC], data: `0x${word("c8")}${word(POOL)}` };
const v2Log = { address: UNISWAP_FACTORIES.v2, topics: [V2_TOPIC], data: `0x${word(PAIR)}${word("1")}` };
const ok = (body: unknown) => ({ ok: true, json: async () => body });

describe("Uniswap v2/v3 pools of a token", () => {
  beforeEach(() => {
    clearPoolCache();
    process.env.BLOCKSCOUT_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.BLOCKSCOUT_API_KEY;
  });

  it("reads the pool from the factory's own creation events", () => {
    expect(parsePoolLogs("v3", UNISWAP_FACTORIES.v3, { status: "1", result: [v3Log] })).toEqual([POOL]);
    expect(parsePoolLogs("v2", UNISWAP_FACTORIES.v2, { status: "1", result: [v2Log] })).toEqual([PAIR]);
    expect(parsePoolLogs("v3", UNISWAP_FACTORIES.v3, { status: "0", message: "No logs found", result: [] })).toEqual([]);
  });

  it("ignores logs from another contract or with another event", () => {
    expect(parsePoolLogs("v3", UNISWAP_FACTORIES.v3, { status: "1", result: [{ ...v3Log, address: PAIR }] })).toEqual([]);
    expect(parsePoolLogs("v3", UNISWAP_FACTORIES.v3, { status: "1", result: [{ ...v3Log, topics: [V2_TOPIC] }] })).toEqual([]);
    expect(() => parsePoolLogs("v3", UNISWAP_FACTORIES.v3, { status: "0", message: "Error" })).toThrow();
  });

  it("asks both factories for both token slots, labels what it finds, and caches a full answer", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url.includes(UNISWAP_FACTORIES.v3) && url.includes("topic1=")) return ok({ status: "1", result: [v3Log] });
      if (url.includes(UNISWAP_FACTORIES.v2) && url.includes("topic2=")) return ok({ status: "1", result: [v2Log] });
      return ok({ status: "0", message: "No logs found", result: [] });
    };
    const r = await findUniswapPools(TOKEN, { fetchImpl, now: 0 });
    expect(r).toEqual({ pools: { [POOL]: V3_POOL_LABEL, [PAIR]: V2_POOL_LABEL }, complete: true });
    expect(urls).toHaveLength(4);
    expect(urls.every((u) => u.startsWith("https://api.blockscout.com/4663/api?module=logs&action=getLogs") && u.endsWith("apikey=test-key"))).toBe(true);
    await findUniswapPools(TOKEN, { fetchImpl, now: 1000 });
    expect(urls).toHaveLength(4);
  });

  it("never throws, says when the answer is incomplete, and does not cache it", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      throw new Error("timeout");
    };
    expect(await findUniswapPools(TOKEN, { fetchImpl, now: 0 })).toEqual({ pools: {}, complete: false });
    await findUniswapPools(TOKEN, { fetchImpl, now: 1 });
    expect(calls).toBe(8);
  });

  it("a labelled v3 pool leaves the holder count and the concentration figure", () => {
    const state = { ...emptyReplay(1), balances: { [POOL]: "360", "0x0000000000000000000000000000000000000b01": "10", "0x0000000000000000000000000000000000000b02": "30" } };
    const plain = summarizeHolders(state, BigInt(400), {});
    const withPool = summarizeHolders(state, BigInt(400), { [POOL]: V3_POOL_LABEL });
    expect(plain.holderCount).toBe(3);
    expect(withPool.holderCount).toBe(2);
    expect(withPool.top[0].label).toBe(V3_POOL_LABEL);
    expect(withPool.outsidePoolRaw).toBe(BigInt(40));
  });
});

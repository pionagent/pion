import { describe, expect, it } from "vitest";
import type { Redis } from "@/lib/redis-rest";
import { addWatch, MemoryWatchStore, RedisWatchStore, removeWatch, WATCH_LIMIT, watchlistEnabled, type WatchStore } from "./watchlist";

const OWNER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as const;
const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

/** Just the Redis commands the watch store uses, in memory. */
function fakeRedis(): Redis & { calls: string[][] } {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const sets = new Map<string, Set<string>>();
  const calls: string[][] = [];
  return {
    calls,
    async command(args) {
      const [cmd, key, ...rest] = args.map(String);
      calls.push([cmd, key, ...rest]);
      const h = () => hashes.get(key) ?? (hashes.set(key, new Map()), hashes.get(key)!);
      const st = () => sets.get(key) ?? (sets.set(key, new Set()), sets.get(key)!);
      switch (cmd) {
        case "HGETALL":
          return [...(hashes.get(key) ?? new Map())].flat();
        case "HLEN":
          return hashes.get(key)?.size ?? 0;
        case "HEXISTS":
          return hashes.get(key)?.has(rest[0]) ? 1 : 0;
        case "HSETNX":
          if (h().has(rest[0])) return 0;
          h().set(rest[0], rest[1]);
          return 1;
        case "HDEL":
          return hashes.get(key)?.delete(rest[0]) ? 1 : 0;
        case "SADD":
          st().add(rest[0]);
          return 1;
        case "SREM":
          return sets.get(key)?.delete(rest[0]) ? 1 : 0;
        case "SMEMBERS":
          return [...(sets.get(key) ?? [])];
        case "SET":
          strings.set(key, rest[0]);
          return "OK";
        case "GET":
          return strings.get(key) ?? null;
        case "MGET":
          return [key, ...rest].map((k) => strings.get(k) ?? null);
        case "DEL":
          return strings.delete(key) ? 1 : 0;
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    },
  };
}

for (const [name, make] of [
  ["memory", () => new MemoryWatchStore()],
  ["redis", () => new RedisWatchStore(fakeRedis())],
] as [string, () => WatchStore][]) {
  describe(`watch store (${name})`, () => {
    it("adds, lists, finds followers and removes, case-insensitively", async () => {
      const s = make();
      expect(await addWatch(s, OWNER, "holder", W(1).toUpperCase().replace("0X", "0x"), 100)).toEqual({ ok: true, count: 1, limit: 10 });
      expect(await addWatch(s, OWNER, "holder", W(1), 200)).toEqual({ ok: true, count: 1, limit: 10, already: true });
      await addWatch(s, OTHER, "pro", W(1), 300);
      await s.noteLaunch(W(1) as `0x${string}`, 999);
      const list = await s.list(OWNER);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ addedSec: 100, lastLaunchSec: 999 });
      expect((await s.watchers(W(1) as `0x${string}`)).sort()).toEqual([OTHER, OWNER].sort());
      expect(await removeWatch(s, OWNER, "holder", W(1))).toEqual({ ok: true, count: 0, limit: 10 });
      expect(await s.watchers(W(1) as `0x${string}`)).toEqual([OTHER]);
    });

    it("keeps each tier to its limit and refuses free wallets and bad input", async () => {
      const s = make();
      for (let i = 1; i <= WATCH_LIMIT.holder; i++) expect((await addWatch(s, OWNER, "holder", W(i), i)).ok).toBe(true);
      expect(await addWatch(s, OWNER, "holder", W(99), 1)).toEqual({ ok: false, kind: "limit", limit: 10 });
      expect((await addWatch(s, OWNER, "pro", W(99), 1)).ok).toBe(true);
      expect(await addWatch(s, OTHER, "free", W(1), 1)).toEqual({ ok: false, kind: "below-threshold", limit: 0 });
      expect(await addWatch(s, OWNER, "pro", "0x12", 1)).toEqual({ ok: false, kind: "bad-address", limit: 50 });
    });

    it("remembers the linked chat and forgets it only for the same user", async () => {
      const s = make();
      await s.setChat(OWNER, 42);
      await s.clearChat(OWNER, 7);
      expect(await s.chatOf(OWNER)).toBe(42);
      await s.clearChat(OWNER, 42);
      expect(await s.chatOf(OWNER)).toBeNull();
    });
  });
}

describe("watchlist switch", () => {
  const base = { PION_TOKEN_ADDRESS: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", PION_HOLDER_SECRET: "s".repeat(40) };
  it("is on only with the token, the secret and the database", () => {
    expect(watchlistEnabled({})).toBe(false);
    expect(watchlistEnabled(base)).toBe(false);
    expect(watchlistEnabled({ ...base, KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "tok" })).toBe(true);
    expect(watchlistEnabled({ KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "tok" })).toBe(false);
  });
});

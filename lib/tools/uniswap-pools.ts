import { getAddress, keccak256, toHex, type Address } from "viem";
import { UNISWAP_FACTORIES } from "@/lib/tools/launchpads";
import { explorerApiUrl } from "@/lib/tools/explorer-api";

// Uniswap v2 and v3 pools that hold a token, so the holder figures can list them as pools instead of as
// ordinary holders. A Pons token trades in its Uniswap v4 pool (the PoolManager), but anyone can also open
// a v3 or v2 pool for it: such a pool can hold a large share of the supply for many people.
//
// Source: the official factories' own PoolCreated / PairCreated events with the token as token0 or token1,
// read through the Robinhood Chain explorer's logs API (module=logs&action=getLogs; explorer-api.ts): no Alchemy CU. Only
// the factory contract can emit its events, so a pool found this way is a real Uniswap pool, whatever its
// name. Four calls per token (two factories × token0/token1), in parallel, cached for an hour. When the
// explorer does not answer, no extra pools are labelled and the report says so.

const TIMEOUT_MS = 4000;
const TTL_MS = 60 * 60_000;
const MAX_ENTRIES = 500;

export const V3_POOL_LABEL = "Uniswap v3 pool";
export const V2_POOL_LABEL = "Uniswap v2 pool";

const TOPIC = {
  v3: keccak256(toHex("PoolCreated(address,address,uint24,int24,address)")),
  v2: keccak256(toHex("PairCreated(address,address,address,uint256)")),
};

export type PoolLookup = { pools: Record<string, string>; complete: boolean };

type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
type Log = { topics?: unknown; data?: unknown; address?: unknown };

const topicOf = (a: Address) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
/** The address in 32-byte word `i` of the log data. */
const wordAddress = (data: string, i: number): string | null => {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  const w = hex.slice(i * 64, (i + 1) * 64);
  return w.length === 64 && /^[0-9a-f]+$/i.test(w) ? `0x${w.slice(24)}`.toLowerCase() : null;
};

/** Pools from one getLogs answer. Throws on an answer that is neither logs nor "no logs". */
export function parsePoolLogs(kind: "v2" | "v3", factory: Address, body: unknown): string[] {
  const b = body as { status?: unknown; message?: unknown; result?: unknown };
  if (typeof b !== "object" || b === null) throw new Error("unexpected answer");
  if (b.status === "0" && typeof b.message === "string" && /no logs found/i.test(b.message)) return [];
  if (b.status !== "1" || !Array.isArray(b.result)) throw new Error("unexpected answer");
  const out: string[] = [];
  for (const l of b.result as Log[]) {
    if (typeof l !== "object" || l === null || !Array.isArray(l.topics) || typeof l.data !== "string") continue;
    if (String(l.topics[0]).toLowerCase() !== TOPIC[kind]) continue;
    if (typeof l.address === "string" && l.address.toLowerCase() !== factory.toLowerCase()) continue;
    // v3: data = tickSpacing, pool; v2: data = pair, allPairsLength.
    const pool = wordAddress(l.data, kind === "v3" ? 1 : 0);
    if (pool && pool !== "0x0000000000000000000000000000000000000000") out.push(pool);
  }
  return out;
}

const cache = new Map<string, { value: PoolLookup; until: number }>();

export function clearPoolCache() {
  cache.clear();
}

/** Never throws. Keys of `pools` are lowercase addresses. */
export async function findUniswapPools(token: Address, opts: { fetchImpl?: FetchLike; now?: number } = {}): Promise<PoolLookup> {
  const key = token.toLowerCase();
  const now = opts.now ?? Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.value;
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  const asks = (["v3", "v2"] as const).flatMap((kind) =>
    (["topic1", "topic2"] as const).map((slot) => ({ kind, factory: UNISWAP_FACTORIES[kind], slot })),
  );
  const results = await Promise.all(
    asks.map(async ({ kind, factory, slot }) => {
      try {
        const url = explorerApiUrl({
          module: "logs",
          action: "getLogs",
          fromBlock: "0",
          toBlock: "latest",
          address: factory,
          topic0: TOPIC[kind],
          [slot]: topicOf(getAddress(token)),
          [`topic0_${slot === "topic1" ? "1" : "2"}_opr`]: "and",
        });
        if (!url) return null;
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
        if (!res.ok) return null;
        return { kind, pools: parsePoolLogs(kind, factory, await res.json()) };
      } catch {
        return null;
      }
    }),
  );
  const pools: Record<string, string> = {};
  for (const r of results) if (r) for (const p of r.pools) pools[p] = r.kind === "v3" ? V3_POOL_LABEL : V2_POOL_LABEL;
  const value: PoolLookup = { pools, complete: results.every((r) => r !== null) };
  if (value.complete) {
    cache.delete(key);
    cache.set(key, { value, until: now + TTL_MS });
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  }
  return value;
}

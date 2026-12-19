import { CHAIN_ID, getPublicClient } from "@/lib/chain";
import { averageBlockTime } from "@/lib/ui/explorer-format";
import { explorerApiUrl } from "@/lib/tools/explorer-api";
import { sharedCache, withTimeout, type CacheRead } from "@/lib/tools/shared-cache";

// Network figures for the status bar and the stat cards: latest block, average block time and gas price.
// Read in server code only, shared by all visitors, refreshed at most every 5 minutes.
//
// Cost of one refresh (Alchemy compute units): eth_getBlockByNumber "latest" (20) and eth_gasPrice (20) in
// parallel, then eth_getBlockByNumber for the block 50 earlier (20): 60 CU. At most 288 refreshes a day per
// server instance: about 17,000 CU a day. The ETH price comes from the explorer (stats/coinprice, no CU).

export const STATS_TTL_MS = 5 * 60_000;
/** Blocks the average block time is measured over. */
export const BLOCK_TIME_WINDOW = 50;

export type NetworkStats = {
  chainId: number;
  latestBlock: number;
  /** Seconds per block over the last BLOCK_TIME_WINDOW blocks, or null when it could not be measured. */
  avgBlockTimeS: number | null;
  /** Gas price in wei, as a decimal string (bigint does not cross into client components). */
  gasPriceWei: string;
  /** ETH price in US dollars from the explorer, or null when unknown (no key, or the explorer failed). */
  ethUsd?: number | null;
};

/** The USD price from an explorer stats/coinprice (or ethprice) answer, or null. Pure. */
export function parseCoinPrice(body: unknown): number | null {
  const r = (body as { status?: unknown; result?: unknown } | null)?.result as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object") return null;
  const v = Number(r.coin_usd ?? r.ethusd);
  return Number.isFinite(v) && v > 0 ? v : null;
}

async function loadEthUsd(): Promise<number | null> {
  const url = explorerApiUrl({ module: "stats", action: "coinprice" });
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" } });
    return res.ok ? parseCoinPrice(await res.json()) : null;
  } catch {
    return null;
  }
}

export async function loadNetworkStats(): Promise<NetworkStats> {
  const client = getPublicClient();
  const ethUsdP = loadEthUsd();
  const [latest, gasPrice] = await Promise.all([withTimeout(client.getBlock({ blockTag: "latest" })), withTimeout(client.getGasPrice())]);
  const latestNumber = latest.number ?? BigInt(0);
  let avgBlockTimeS: number | null = null;
  if (latestNumber >= BigInt(BLOCK_TIME_WINDOW)) {
    try {
      const older = await withTimeout(client.getBlock({ blockNumber: latestNumber - BigInt(BLOCK_TIME_WINDOW) }));
      avgBlockTimeS = averageBlockTime(Number(latest.timestamp), Number(older.timestamp), BLOCK_TIME_WINDOW);
    } catch {
      // The block number and gas price are still worth showing.
    }
  }
  return { chainId: CHAIN_ID, latestBlock: Number(latestNumber), avgBlockTimeS, gasPriceWei: gasPrice.toString(), ethUsd: await ethUsdP };
}

const cache = sharedCache({ ttlMs: STATS_TTL_MS, load: loadNetworkStats });

/** The cached network figures. Never throws; `value` is null while unavailable. */
export function getNetworkStats(): Promise<CacheRead<NetworkStats>> {
  return cache.read();
}

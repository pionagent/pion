import { ELYSIUM_CHAIN_ID, getPublicClient } from "@/lib/chain";
import { averageBlockTime } from "@/lib/ui/explorer-format";
import { sharedCache, withTimeout, type CacheRead } from "@/lib/tools/shared-cache";

// Network figures for the status bar and the stat cards: latest block, average block time and gas price.
// Read in server code only, shared by all visitors, refreshed at most every 5 minutes.
//
// Cost of one refresh (Alchemy compute units): eth_getBlockByNumber "latest" (20) and eth_gasPrice (20) in
// parallel, then eth_getBlockByNumber for the block 50 earlier (20): 60 CU. At most 288 refreshes a day per
// server instance: about 17,000 CU a day.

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
};

export async function loadNetworkStats(): Promise<NetworkStats> {
  const client = getPublicClient();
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
  return { chainId: ELYSIUM_CHAIN_ID, latestBlock: Number(latestNumber), avgBlockTimeS, gasPriceWei: gasPrice.toString() };
}

const cache = sharedCache({ ttlMs: STATS_TTL_MS, load: loadNetworkStats });

/** The cached network figures. Never throws; `value` is null while unavailable. */
export function getNetworkStats(): Promise<CacheRead<NetworkStats>> {
  return cache.read();
}

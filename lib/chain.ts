import { createPublicClient, defineChain, http, type PublicClient } from "viem";
import { noteRpcBody } from "@/lib/rpc-usage";

// Read-only connection settings for Robinhood Chain (chain 4663, an Arbitrum Orbit L2 settled on Ethereum,
// gas paid in ETH). Pion never signs or sends transactions, so only a public client is defined here.

const rpcUrl = process.env.ROBINHOOD_RPC_URL?.trim() ?? "";

export const CHAIN_ID = 4663;
export const CHAIN_NAME = "Robinhood Chain";
/** The native gas token. */
export const NATIVE_SYMBOL = "ETH";

export const robinhood = defineChain({
  id: CHAIN_ID,
  name: CHAIN_NAME,
  nativeCurrency: { name: "Ether", symbol: NATIVE_SYMBOL, decimals: 18 },
  rpcUrls: {
    default: { http: rpcUrl ? [rpcUrl] : [] },
  },
});

/** True when ROBINHOOD_RPC_URL is set in the environment. */
export const isRpcConfigured = rpcUrl.length > 0;

let client: PublicClient | null = null;

/**
 * Returns the shared read-only client for Robinhood Chain.
 * It is created on first use, because viem throws immediately when the RPC URL is empty.
 * Throws a clear error if ROBINHOOD_RPC_URL is missing.
 */
export function getPublicClient(): PublicClient {
  if (!isRpcConfigured) {
    throw new Error(
      "ROBINHOOD_RPC_URL is not set. Add an RPC URL to .env.local and restart the dev server.",
    );
  }
  if (!client) {
    client = createPublicClient({
      chain: robinhood,
      transport: http(rpcUrl, {
        timeout: 10_000,
        // A refused or dropped request (HTTP 429, 5xx, network) is tried again twice, after 0.4 s and 0.8 s.
        retryCount: 2,
        retryDelay: 400,
        // Counts the methods of each request for the site's daily compute-unit ceiling (lib/rpc-usage.ts).
        onFetchRequest: (_request, init) => noteRpcBody(init.body),
      }),
    });
  }
  return client;
}

import { createPublicClient, defineChain, http, type PublicClient } from "viem";
import { noteRpcBody } from "@/lib/rpc-usage";

// Read-only connection settings for the Elysium network (Kinetiq's Hyperliquid L2).
// Pion never signs or sends transactions, so only a public client is defined here.

const rpcUrl = process.env.ELYSIUM_RPC_URL?.trim() ?? "";

export const ELYSIUM_CHAIN_ID = 99901;

export const elysium = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: rpcUrl ? [rpcUrl] : [] },
  },
});

/** True when ELYSIUM_RPC_URL is set in the environment. */
export const isRpcConfigured = rpcUrl.length > 0;

let client: PublicClient | null = null;

/**
 * Returns the shared read-only client for Elysium.
 * It is created on first use, because viem throws immediately when the RPC URL is empty.
 * Throws a clear error if ELYSIUM_RPC_URL is missing.
 */
export function getPublicClient(): PublicClient {
  if (!isRpcConfigured) {
    throw new Error(
      "ELYSIUM_RPC_URL is not set. Add an RPC URL to .env.local and restart the dev server.",
    );
  }
  if (!client) {
    client = createPublicClient({
      chain: elysium,
      transport: http(rpcUrl, {
        timeout: 10_000,
        retryCount: 1,
        // Counts the methods of each request for the site's daily compute-unit ceiling (lib/rpc-usage.ts).
        onFetchRequest: (_request, init) => noteRpcBody(init.body),
      }),
    });
  }
  return client;
}

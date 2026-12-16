import { connection } from "next/server";
import { CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { visitorLimiter } from "@/lib/rate-limit";
import { explorerApiKey } from "@/lib/tools/explorer-api";
import { safeRpcReason } from "@/lib/tools/rpc-errors";

// GET /api/health
// Proves we can read from Robinhood Chain: returns the chain ID and the latest block number.
export async function GET(request: Request) {
  // Run on every request instead of being prerendered once at build time.
  await connection();
  // Two small chain reads per request: limited like a search-box lookup.
  return visitorLimiter.run(request, { class: "lookup" }, () => health());
}

async function health(): Promise<Response> {
  const timestamp = new Date().toISOString();

  if (!isRpcConfigured) {
    return Response.json(
      {
        ok: false,
        error: "ROBINHOOD_RPC_URL is not set. Add an RPC URL to .env.local and restart the dev server.",
        timestamp,
      },
      { status: 503 },
    );
  }

  try {
    const client = getPublicClient();
    const [rpcChainId, latestBlock] = await Promise.all([
      client.getChainId(),
      client.getBlockNumber(),
    ]);

    const chainIdMatches = rpcChainId === CHAIN_ID;

    return Response.json({
      ok: true,
      chainId: rpcChainId,
      expectedChainId: CHAIN_ID,
      chainIdMatches,
      // Only whether the explorer API key is set, never the key itself.
      explorerApiKeySet: explorerApiKey() !== null,
      ...(chainIdMatches
        ? {}
        : {
            warning: `The RPC reports chain ID ${rpcChainId}, but Pion expects ${CHAIN_ID}. Check that ROBINHOOD_RPC_URL points to Robinhood Chain.`,
          }),
      // Block numbers are BigInt, which JSON cannot encode, so send them as a string.
      latestBlock: latestBlock.toString(),
      timestamp,
    });
  } catch (err) {
    // Secret-free: never forwards the RPC URL or key that viem errors can contain.
    const detail = safeRpcReason(err);
    return Response.json(
      {
        ok: false,
        error: `Could not reach the Robinhood Chain RPC: ${detail}`,
        timestamp,
      },
      { status: 502 },
    );
  }
}

import { connection } from "next/server";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import { visitorLimiter } from "@/lib/rate-limit";
import { safeRpcReason } from "@/lib/tools/rpc-errors";

// GET /api/health
// Proves we can read from Elysium: returns the chain ID and the latest block number.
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
        error: "ELYSIUM_RPC_URL is not set. Add an RPC URL to .env.local and restart the dev server.",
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

    const chainIdMatches = rpcChainId === ELYSIUM_CHAIN_ID;

    return Response.json({
      ok: true,
      chainId: rpcChainId,
      expectedChainId: ELYSIUM_CHAIN_ID,
      chainIdMatches,
      ...(chainIdMatches
        ? {}
        : {
            warning: `The RPC reports chain ID ${rpcChainId}, but Pion expects ${ELYSIUM_CHAIN_ID}. Check that ELYSIUM_RPC_URL points to Elysium.`,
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
        error: `Could not reach the Elysium RPC: ${detail}`,
        timestamp,
      },
      { status: 502 },
    );
  }
}

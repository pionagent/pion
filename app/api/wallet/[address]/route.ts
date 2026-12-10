import { connection } from "next/server";
import { BitqueryError, type BitqueryErrorKind } from "@/lib/tools/bitquery";
import { getWalletHistory, InvalidAddressError } from "@/lib/tools/wallet-history";

// GET /api/wallet/:address
// Read-only on-chain history of an Elysium wallet (Bitquery + Elysium RPC). No scoring yet.

const STATUS_BY_KIND: Record<BitqueryErrorKind, number> = {
  config: 503,
  auth: 502,
  rate_limit: 429,
  timeout: 504,
  upstream: 502,
  query: 502,
};

export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  // Always run on request: on-chain data changes every block.
  await connection();
  const { address } = await params;

  try {
    const history = await getWalletHistory(decodeURIComponent(address));
    return Response.json({ ok: true, ...history });
  } catch (err) {
    if (err instanceof InvalidAddressError) {
      return Response.json({ ok: false, error: err.message }, { status: 400 });
    }
    if (err instanceof BitqueryError) {
      return Response.json(
        { ok: false, error: err.message, source: "bitquery", kind: err.kind },
        {
          status: STATUS_BY_KIND[err.kind],
          headers: err.kind === "rate_limit" ? { "Retry-After": "60" } : undefined,
        },
      );
    }
    // Unknown failure: return only the first line so no stack or internal detail leaks.
    const detail = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return Response.json({ ok: false, error: `Could not load wallet history: ${detail}` }, { status: 500 });
  }
}

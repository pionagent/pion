import { connection } from "next/server";
import { visitorLimiter } from "@/lib/rate-limit";
import { getAddressKindDetail } from "@/lib/tools/address-kind";
import { InvalidAddressError } from "@/lib/tools/wallet-history";

// GET /api/address-kind/:address
// Wallet or contract, for the search box (one code read, or none when known). Read-only.

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;
  return visitorLimiter.run(request, { class: "lookup" }, async (usage) => {
    try {
      const { kind, rpcCalls } = await getAddressKindDetail(decodeURIComponent(address));
      if (rpcCalls === 0) usage.noChainReads();
      return Response.json({ ok: true, kind }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (err instanceof InvalidAddressError) return Response.json({ ok: false, error: err.message }, { status: 400 });
      return Response.json({ ok: true, kind: "unknown" }, { headers: { "Cache-Control": "no-store" } });
    }
  });
}

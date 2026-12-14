import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { REQUESTS_PER_REPORT, visitorLimiter } from "@/lib/rate-limit";
import { TokenChecksPausedError } from "@/lib/tools/token-budget";
import { getTokenCheck, TokenCheckError } from "@/lib/tools/token-check";

// GET /api/token/:address
// Basic facts, transfer activity and holders of a token launched on Montra, rebuilt from its transfers and
// cross-checked against the token contract. Read-only; facts only: no price, no assessment. A token with many
// transfers is read in steps: the answer is then "partial" and the next request continues.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;

  // A token report is one request, charged like a whole wallet report (5 requests).
  return visitorLimiter.run(request, { class: "report", cost: REQUESTS_PER_REPORT }, (usage) => withDeadline("token check", async () => {
    try {
      const result = await getTokenCheck(decodeURIComponent(address));
      if (result.rpcCalls === 0) usage.noChainReads();
      return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (err instanceof TokenChecksPausedError) {
        return Response.json({ ok: false, error: err.message, kind: "paused" }, { status: 503, headers: { "Retry-After": "3600" } });
      }
      if (err instanceof TokenCheckError) {
        // Messages are already secret-free (built with safeRpcReason).
        return Response.json({ ok: false, error: err.message, kind: err.kind }, { status: err.status });
      }
      return walletErrorResponse(err, "token check");
    }
  }));
}

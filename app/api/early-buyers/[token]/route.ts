import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { visitorLimiter } from "@/lib/rate-limit";
import { DEFAULT_MAX_BUYERS, EarlyBuyersError, getEarlyBuyersForToken } from "@/lib/tools/early-buyers";

// GET /api/early-buyers/:token[?n=20]
// The first buyers of a token launch (Montra) and facts about their links to the creator: direct HYPE
// funding, shared first funders (busy funders excluded), same-block buys and buys signed by the creator.
// Read-only; facts only, no scoring.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const nParam = request.nextUrl.searchParams.get("n");
  const n = nParam === null ? DEFAULT_MAX_BUYERS : Number(nParam);

  return visitorLimiter.run(request, { class: "report" }, (usage) => withDeadline("early buyers", async () => {
    try {
      if (!Number.isInteger(n) || n < 1 || n > 50) throw new EarlyBuyersError("n must be a whole number from 1 to 50.", 400);
      const result = await getEarlyBuyersForToken(decodeURIComponent(token), { maxBuyers: n });
      if (result.rpcCalls === 0) usage.noChainReads();
      return Response.json({ ok: true, ...result });
    } catch (err) {
      return walletErrorResponse(err, "early buyers");
    }
  }));
}

import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { LAUNCH_BEHAVIOR_CONFIG } from "@/lib/scoring/config";
import { visitorLimiter } from "@/lib/rate-limit";
import { CreatorBehaviorError, getCreatorBehavior } from "@/lib/tools/creator-behavior";

// GET /api/creator-behavior/:address[?n=10]
// Launch behavior of a creator wallet: which patterns that are unusual among ordinary Montra launches appear in
// its most recent n launches, with the numbers, thresholds and base rates behind each one. Separate from the
// wallet score. Read-only; no AI. Cold launches are computed within a call budget; a partial result says so.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: NextRequest, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;
  const nParam = request.nextUrl.searchParams.get("n");
  const n = nParam === null ? LAUNCH_BEHAVIOR_CONFIG.creator.recentLaunches : Number(nParam);

  return visitorLimiter.run(request, { class: "report" }, (usage) => withDeadline("creator launch behavior", async () => {
    try {
      if (!Number.isInteger(n)) throw new CreatorBehaviorError(`n must be a whole number from 1 to ${LAUNCH_BEHAVIOR_CONFIG.creator.maxRecentLaunches}.`);
      const result = await getCreatorBehavior(decodeURIComponent(address), { recent: n });
      if (result.rpcCalls === 0) usage.noChainReads();
      return Response.json({ ok: true, ...result });
    } catch (err) {
      return walletErrorResponse(err, "creator launch behavior");
    }
  }));
}

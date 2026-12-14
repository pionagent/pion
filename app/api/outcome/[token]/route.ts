import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { visitorLimiter } from "@/lib/rate-limit";
import { getTokenOutcomeForToken } from "@/lib/tools/token-outcomes";

// GET /api/outcome/:token
// What happened to a token after its Montra launch: true price peak and sampled horizons (rebuilt from the
// token's transfers, checked against the pool's current price), supply bought and still held, and sells by
// the creator and the early buyers. Read-only; facts only, no scoring. Old launches continue from the cache.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;

  return visitorLimiter.run(request, { class: "report" }, (usage) => withDeadline("token outcome", async () => {
    try {
      const result = await getTokenOutcomeForToken(decodeURIComponent(token), { earlyBuyers: "compute" });
      if (result.rpcCalls === 0) usage.noChainReads();
      return Response.json({ ok: true, ...result });
    } catch (err) {
      return walletErrorResponse(err, "token outcome");
    }
  }));
}

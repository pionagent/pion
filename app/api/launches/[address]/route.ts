import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { cachedEarlyBuyerSummary } from "@/lib/tools/early-buyers";
import { findLaunchesByCreator } from "@/lib/tools/launches";

// GET /api/launches/:address
// Token launches created by a wallet on Elysium launchpads (Montra for now), with basic outcome data.
// Each launch carries a short early-buyer summary from the disk cache only (no extra RPC calls); launches not
// computed yet link to /api/early-buyers/:token, which costs about 20-50 calls the first time.
// Read-only; no scoring yet.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;

  return withDeadline("launches", async () => {
    try {
      const result = await findLaunchesByCreator(decodeURIComponent(address));
      const launches = result.launches.map((l) => ({ ...l, earlyBuyers: cachedEarlyBuyerSummary(l.token) }));
      return Response.json({ ok: true, ...result, launches });
    } catch (err) {
      return walletErrorResponse(err, "launches");
    }
  });
}

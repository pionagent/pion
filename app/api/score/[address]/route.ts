import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { visitorLimiter } from "@/lib/rate-limit";
import { scoreWallet } from "@/lib/scoring/score";
import { getWalletHistory } from "@/lib/tools/wallet-history";

// GET /api/score/:address
// Deterministic, rule-based reputation score for a Robinhood Chain wallet. No AI model is involved:
// every point comes from a named rule in lib/scoring/rules.ts with thresholds in lib/scoring/config.ts.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;

  // Always counted: the wallet history behind the score reads the chain on every request.
  return visitorLimiter.run(request, { class: "report" }, () => withDeadline("wallet score", async () => {
    try {
      const history = await getWalletHistory(decodeURIComponent(address));
      return Response.json({ ok: true, ...scoreWallet(history) });
    } catch (err) {
      return walletErrorResponse(err, "wallet score");
    }
  }));
}

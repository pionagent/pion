import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { visitorLimiter } from "@/lib/rate-limit";
import { getWalletHistory } from "@/lib/tools/wallet-history";

// GET /api/wallet/:address
// Read-only on-chain history of a Robinhood Chain wallet (Robinhood Chain RPC; Bitquery only as optional enrichment).

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  // Always run on request: on-chain data changes every block.
  await connection();
  const { address } = await params;

  // Always counted: the wallet history reads the nonce and code on every request (they are never cached).
  return visitorLimiter.run(request, { class: "report" }, () => withDeadline("wallet history", async () => {
    try {
      const history = await getWalletHistory(decodeURIComponent(address));
      return Response.json({ ok: true, ...history });
    } catch (err) {
      return walletErrorResponse(err);
    }
  }));
}

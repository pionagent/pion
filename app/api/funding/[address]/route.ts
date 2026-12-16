import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { withDeadline } from "@/lib/api/deadline";
import { walletErrorResponse } from "@/lib/api/errors";
import { visitorLimiter } from "@/lib/rate-limit";
import { nameAddresses } from "@/lib/tools/address-names";
import { findFundingSource, findSharedFunders } from "@/lib/tools/funding";

// GET /api/funding/:address[?compare=0xA,0xB,...]
// Who first funded a wallet (native HYPE), with one hop back. With ?compare=, also reports which of the
// wallets (this one plus the listed ones) share a funder. Read-only; facts only, no scoring yet.

// Hosted time limit in seconds (see lib/api/deadline.ts).
export const maxDuration = 60;

export async function GET(request: NextRequest, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;
  const compare = (request.nextUrl.searchParams.get("compare") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return visitorLimiter.run(request, { class: "report" }, (usage) => withDeadline("funding", async () => {
    try {
      const wallet = decodeURIComponent(address);
      const result = await findFundingSource(wallet);
      const shared = compare.length ? await findSharedFunders([wallet, ...compare]) : undefined;
      if (result.rpcCalls === 0 && (!shared || shared.rpcCalls === 0)) usage.noChainReads();
      // Names for the addresses shown (Pion's list, or a contract name published on the explorer; no CU).
      const names = await nameAddresses([result.funding?.funder, result.firstLargerFunding?.funder, result.funderFirstFunding?.from]);
      return Response.json({ ok: true, ...result, names, ...(shared ? { sharedFunderCheck: shared } : {}) });
    } catch (err) {
      return walletErrorResponse(err, "funding");
    }
  }));
}

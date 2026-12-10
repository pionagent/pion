import { connection } from "next/server";
import { walletErrorResponse } from "@/lib/api/errors";
import { findLaunchesByCreator } from "@/lib/tools/launches";

// GET /api/launches/:address
// Token launches created by a wallet on Elysium launchpads (Montra for now), with basic outcome data.
// Read-only; no scoring yet.

export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  await connection();
  const { address } = await params;

  try {
    const result = await findLaunchesByCreator(decodeURIComponent(address));
    return Response.json({ ok: true, ...result });
  } catch (err) {
    return walletErrorResponse(err, "launches");
  }
}

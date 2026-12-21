import { connection } from "next/server";
import { holderDisconnect, holderStatus } from "@/lib/holder/service";
import { visitorLimiter } from "@/lib/rate-limit";

// GET /api/holder: the Connect wallet button's state. DELETE /api/holder: disconnect. See lib/holder/service.ts.
// Only a stale balance reading touches the chain, so a GET that reads nothing is not counted.

export async function GET(request: Request) {
  await connection();
  return visitorLimiter.run(request, { class: "lookup" }, async (usage) => {
    const res = await holderStatus(request);
    // The limiter counts compute units itself; a status answered from the cookie read nothing.
    if (!res.headers.get("set-cookie")) usage.noChainReads();
    return res;
  });
}

export async function DELETE() {
  return holderDisconnect();
}

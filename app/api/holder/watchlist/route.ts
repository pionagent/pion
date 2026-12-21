import { connection } from "next/server";
import { holderWatchlist } from "@/lib/holder/service";
import { visitorLimiter } from "@/lib/rate-limit";

// The connected wallet's watchlist (lib/holder/watchlist.ts): GET reads it, POST {address} follows a wallet,
// DELETE {address} stops following it. No chain reads: the tier comes from the holder cookie.
async function handle(request: Request) {
  await connection();
  return visitorLimiter.run(request, { class: "lookup" }, async (usage) => {
    usage.noChainReads();
    return holderWatchlist(request);
  });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;

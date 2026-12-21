import { holderChallenge } from "@/lib/holder/service";
import { visitorLimiter } from "@/lib/rate-limit";

// POST /api/holder/challenge {address}: the message for the wallet to sign. No chain read.
export async function POST(request: Request) {
  return visitorLimiter.run(request, { class: "lookup" }, async (usage) => {
    usage.noChainReads();
    return holderChallenge(request);
  });
}

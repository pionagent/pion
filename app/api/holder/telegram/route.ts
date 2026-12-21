import { holderTelegramLink } from "@/lib/holder/service";
import { visitorLimiter } from "@/lib/rate-limit";

// POST /api/holder/telegram: a one-time link that opens the Pion bot and links it to the connected wallet.
// No chain read (the tier comes from the holder cookie); the bot reads the balance itself.
export async function POST(request: Request) {
  return visitorLimiter.run(request, { class: "lookup" }, async (usage) => {
    usage.noChainReads();
    return holderTelegramLink(request);
  });
}

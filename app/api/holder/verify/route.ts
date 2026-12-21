import { holderVerify } from "@/lib/holder/service";
import { visitorLimiter } from "@/lib/rate-limit";

// POST /api/holder/verify {address, signature}: checks the signature and reads the PION balance.
export async function POST(request: Request) {
  return visitorLimiter.run(request, { class: "lookup" }, () => holderVerify(request));
}

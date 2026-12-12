import { BitqueryError, type BitqueryErrorKind } from "@/lib/tools/bitquery";
import { CreatorBehaviorError } from "@/lib/tools/creator-behavior";
import { EarlyBuyersError } from "@/lib/tools/early-buyers";
import { FundingDataError } from "@/lib/tools/funding";
import { LaunchDataError } from "@/lib/tools/launches";
import { TokenOutcomeError } from "@/lib/tools/token-outcomes";
import { InvalidAddressError } from "@/lib/tools/wallet-history";

// Shared error-to-HTTP mapping for routes that load wallet history.
// Messages are already secret-free (Bitquery errors scrub the token; RPC details are not forwarded).

const STATUS_BY_KIND: Record<BitqueryErrorKind, number> = {
  config: 503,
  auth: 502,
  rate_limit: 429,
  timeout: 504,
  upstream: 502,
  query: 502,
};

export function walletErrorResponse(err: unknown, what = "wallet history"): Response {
  if (err instanceof InvalidAddressError) {
    return Response.json({ ok: false, error: err.message }, { status: 400 });
  }
  if (err instanceof BitqueryError) {
    return Response.json(
      { ok: false, error: err.message, source: "bitquery", kind: err.kind },
      {
        status: STATUS_BY_KIND[err.kind],
        headers: err.kind === "rate_limit" ? { "Retry-After": "60" } : undefined,
      },
    );
  }
  if (err instanceof CreatorBehaviorError) {
    return Response.json({ ok: false, error: err.message }, { status: err.status });
  }
  if (err instanceof LaunchDataError) {
    // Message is already secret-free (built with safeRpcReason).
    return Response.json({ ok: false, error: err.message, source: "rpc" }, { status: 502 });
  }
  if (err instanceof EarlyBuyersError) {
    // Message is already secret-free (built with safeRpcReason).
    return Response.json({ ok: false, error: err.message, source: "rpc" }, { status: err.status });
  }
  if (err instanceof TokenOutcomeError) {
    // Message is already secret-free (built with safeRpcReason).
    return Response.json({ ok: false, error: err.message, source: "rpc" }, { status: err.status });
  }
  if (err instanceof FundingDataError) {
    // Message is already secret-free (built with safeRpcReason).
    return Response.json({ ok: false, error: err.message, source: "rpc" }, { status: err.status });
  }
  // Unknown failure: return only the first line so no stack or internal detail leaks.
  const detail = err instanceof Error ? err.message.split("\n")[0] : String(err);
  return Response.json({ ok: false, error: `Could not load ${what}: ${detail}` }, { status: 500 });
}

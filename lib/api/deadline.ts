// Time limit for the long API routes when hosted.
//
// Vercel stops a function at its maxDuration (60 seconds for these routes) and answers with a bare 504 page.
// withDeadline answers a little earlier with a clear JSON message instead, which the report page shows in the
// section that ran out of time. The work itself is not cancelled; anything it finishes may still be cached.
//
// Locally there is no host limit, so no deadline applies unless PION_ROUTE_DEADLINE_MS is set.

/** Seconds; the routes export this value as the literal `maxDuration = 60` (Next.js needs a literal there). */
export const HOSTED_MAX_DURATION_S = 60;
/** Answer this long before the host's hard stop, so the JSON message is sent before the function is cut off. */
export const DEADLINE_MARGIN_MS = 5_000;

export function routeDeadlineMs(env: Record<string, string | undefined> = process.env): number | null {
  const override = Number(env.PION_ROUTE_DEADLINE_MS);
  if (env.PION_ROUTE_DEADLINE_MS?.trim() && Number.isInteger(override) && override > 0) return override;
  return env.VERCEL ? HOSTED_MAX_DURATION_S * 1000 - DEADLINE_MARGIN_MS : null;
}

export function timeLimitMessage(what: string): string {
  return (
    `Loading the ${what} took longer than the hosted time limit (about ${HOSTED_MAX_DURATION_S} seconds), so it was stopped. ` +
    "Try again in a minute: parts that finished may be cached, which can make the next try faster. " +
    "Very large wallets can be checked with a local copy of Pion, which has no time limit."
  );
}

export function timeLimitResponse(what: string): Response {
  return Response.json({ ok: false, error: timeLimitMessage(what), kind: "time_limit" }, { status: 504, headers: { "Cache-Control": "no-store" } });
}

/** Runs the route's work; if it is still running after `ms`, answers with timeLimitResponse instead. */
export async function withDeadline(what: string, work: () => Promise<Response>, ms: number | null = routeDeadlineMs()): Promise<Response> {
  if (ms === null) return work();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Response>((resolve) => {
    timer = setTimeout(() => resolve(timeLimitResponse(what)), ms);
  });
  try {
    return await Promise.race([work(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

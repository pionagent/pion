import { after } from "next/server";
import { cronAuthMatches, isValidCronSecret } from "@/lib/alerts/logic";
import { alertLog, runLiveAlerts } from "@/lib/alerts/live";

// POST /api/alerts/run: an outside scheduler (for example cron-job.org) calls this every 10 minutes with the
// header "Authorization: Bearer <ALERTS_CRON_SECRET>". The access gate lets only this path, and only POST, through
// without a session (lib/auth/gate.ts); the secret check here guards it instead and fails closed when
// ALERTS_CRON_SECRET is missing or weak. The route answers 202 at once and the run continues after the response
// (after()), so a scheduler with a short timeout still works. Responses never echo the header or any setting.

export const maxDuration = 60;

const json = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ALERTS_CRON_SECRET;
  if (!isValidCronSecret(secret)) return json({ ok: false }, 403);
  if (!cronAuthMatches(request.headers.get("authorization"), secret)) return json({ ok: false }, 401);
  after(async () => {
    const result = await runLiveAlerts();
    alertLog(`Alert run: ${JSON.stringify(result)}`);
  });
  return json({ ok: true, started: true }, 202);
}

import type { UpdateHandler } from "@/lib/bot/bot";
import {
  classifyWebhookBody,
  createUpdateDeduper,
  isValidWebhookSecret,
  MAX_WEBHOOK_BODY_BYTES,
  TELEGRAM_SECRET_HEADER,
  webhookSecretMatches,
} from "@/lib/bot/webhook-logic";

// The Telegram webhook request, step by step (app/api/telegram/webhook/route.ts calls this):
//  1. The secret header must match TELEGRAM_WEBHOOK_SECRET (constant-time). A missing or weak secret, or a
//     missing or wrong header: answer 403 / 401 and do nothing else (fail closed). Nothing is logged about it.
//  2. The body is read (at most 64 KB) and classified: anything but a text message from a person is answered
//     200 and dropped, so Telegram does not resend it.
//  3. A repeated update_id (Telegram resends after a timeout or an error) is answered 200 and dropped.
//  4. The answer (the shared handleUpdate, lib/bot/bot.ts) is scheduled to run after the response with
//     Next.js after(), and the route answers 200 at once. A check then has up to the route's maxDuration.
// Responses never echo the body, the header or any setting.

export type WebhookDeps = {
  /** The webhook secret (TELEGRAM_WEBHOOK_SECRET), read per request. */
  secret: () => string | undefined;
  /** The bot's handleUpdate, or null when the bot is not configured (no usable TELEGRAM_BOT_TOKEN). */
  bot: () => UpdateHandler | null;
  /** Runs work after the response has been sent (Next.js after()). */
  schedule: (work: () => Promise<void>) => void;
  log: (line: string) => void;
  now?: () => number;
};

const json = (body: Record<string, unknown>, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function createWebhookRoute(deps: WebhookDeps) {
  const dedupe = createUpdateDeduper();

  return async function handle(request: Request): Promise<Response> {
    // Not configured (missing, or too weak to use): refuse everything.
    const secret = deps.secret();
    if (!isValidWebhookSecret(secret)) return json({ ok: false }, 403);
    if (!webhookSecretMatches(request.headers.get(TELEGRAM_SECRET_HEADER), secret)) return json({ ok: false }, 401);

    const length = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(length) && length > MAX_WEBHOOK_BODY_BYTES) return json({ ok: true }, 200);
    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return json({ ok: true }, 200);
    }
    if (raw.length > MAX_WEBHOOK_BODY_BYTES) return json({ ok: true }, 200);

    const body = classifyWebhookBody(raw);
    if (body.kind === "ignore") return json({ ok: true }, 200);

    // Not configured: 503, before the update is marked as seen, so Telegram's retry is answered once fixed.
    const handleUpdate = deps.bot();
    if (!handleUpdate) {
      deps.log("Telegram webhook: the bot is not configured (TELEGRAM_BOT_TOKEN is missing or malformed).");
      return json({ ok: false }, 503);
    }
    if (!dedupe.firstTime(body.update.update_id, deps.now?.())) return json({ ok: true }, 200);

    deps.schedule(async () => {
      try {
        await handleUpdate(body.update);
      } catch {
        // handleUpdate never throws; this only guards the scheduler.
        deps.log("Telegram webhook: an update could not be answered.");
      }
    });
    return json({ ok: true }, 200);
  };
}

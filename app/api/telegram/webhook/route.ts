import { after } from "next/server";
import { createWebhookRoute } from "@/lib/bot/webhook";
import { webhookBot, webhookLog } from "@/lib/bot/webhook-bot";

// POST /api/telegram/webhook: Telegram delivers the bot's messages here when a webhook is set
// (scripts/telegram-webhook.mts). The access gate lets only this path, and only POST, through without a
// session (lib/auth/gate.ts); the secret header check in lib/bot/webhook.ts guards it instead (fail closed).
// Other methods get 405 from Next.js. Answers 200 at once; the reply runs after the response (after()).

// The check runs after the response, within the route's time limit (Vercel Hobby: up to 60 s).
export const maxDuration = 60;

const route = createWebhookRoute({
  secret: () => process.env.TELEGRAM_WEBHOOK_SECRET,
  bot: () => webhookBot(),
  schedule: (work) => after(work),
  log: webhookLog,
});

export async function POST(request: Request): Promise<Response> {
  return route(request);
}

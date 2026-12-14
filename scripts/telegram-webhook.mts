// Points the Pion Telegram bot at the hosted webhook, shows its state, or removes it (back to local polling).
// Run by hand only:
//   npm.cmd run telegram:webhook -- set https://your-project.vercel.app   (or the full .../api/telegram/webhook URL)
//   npm.cmd run telegram:webhook -- info
//   npm.cmd run telegram:webhook -- delete [--drop-pending]
// Reads TELEGRAM_BOT_TOKEN and (for set) TELEGRAM_WEBHOOK_SECRET from the environment or .env.local (loaded by
// the npm script). Prints only non-secret results: never the token, the secret, or a URL containing either.
// See docs/telegram-bot.md.
import { safeErrorText } from "@/lib/bot/safe-error";
import { createWebhookAdmin, isTelegramTokenShape, type WebhookInfo } from "@/lib/bot/telegram";
import { isValidWebhookSecret, MIN_WEBHOOK_SECRET_LENGTH, webhookUrlFrom } from "@/lib/bot/webhook-logic";

const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
const secrets = [token, secret].filter(Boolean);
const say = (line: string) => console.log(line);
const fail = (line: string): never => {
  console.error(line);
  process.exit(1);
};

const USAGE = [
  "Usage:",
  "  npm run telegram:webhook -- set <https site address>   point Telegram at <address>/api/telegram/webhook",
  "  npm run telegram:webhook -- info                       show the current webhook (no secrets)",
  "  npm run telegram:webhook -- delete [--drop-pending]    remove it, so local polling (npm run bot) works again",
].join("\n");

function describe(info: WebhookInfo): string[] {
  const lines = [`Webhook URL: ${info.url ? info.url : "(none: the bot is not using a webhook; local polling can be used)"}`];
  lines.push(`Updates waiting: ${info.pending_update_count}`);
  if (info.allowed_updates?.length) lines.push(`Update types: ${info.allowed_updates.join(", ")}`);
  if (info.max_connections) lines.push(`Max connections: ${info.max_connections}`);
  if (info.last_error_date) {
    const when = new Date(info.last_error_date * 1000).toISOString().replace("T", " ").slice(0, 19);
    lines.push(`Last delivery error: ${when} UTC, ${safeErrorText(new Error(info.last_error_message ?? "unknown"), secrets)}`);
  }
  return lines;
}

const [command, arg] = process.argv.slice(2);
if (!command || !["set", "info", "delete"].includes(command)) fail(USAGE);
if (!isTelegramTokenShape(token)) fail("TELEGRAM_BOT_TOKEN is missing or not in the expected format. Add it to .env.local (or the environment) and try again.");

const admin = createWebhookAdmin(token);
try {
  if (command === "set") {
    const target = webhookUrlFrom(arg);
    if (!target.ok) fail(`${target.reason}\n\n${USAGE}`);
    if (!isValidWebhookSecret(secret)) {
      fail(
        `TELEGRAM_WEBHOOK_SECRET is missing or too weak (at least ${MIN_WEBHOOK_SECRET_LENGTH} characters of A-Z, a-z, 0-9, _ or -). ` +
          "Use the same value as in the hosting settings; docs/telegram-bot.md shows how to generate one.",
      );
    }
    const url = (target as { url: string }).url;
    await admin.setWebhook(url, secret);
    say(`Webhook set. Telegram now sends messages (only) to ${url}, with the secret header.`);
    say("Stop the local bot (npm run bot) if it is running: it cannot poll while a webhook is set.");
    for (const line of describe(await admin.getWebhookInfo())) say(line);
  } else if (command === "info") {
    for (const line of describe(await admin.getWebhookInfo())) say(line);
  } else {
    const drop = arg === "--drop-pending";
    await admin.deleteWebhook(drop);
    say(`Webhook removed${drop ? " and waiting updates dropped" : ""}. The local bot (npm run bot) can poll again.`);
  }
} catch (err) {
  fail(`Telegram did not accept the request: ${safeErrorText(err, secrets)}`);
}

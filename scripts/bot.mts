// Pion Telegram bot: long polling, read-only, no AI calls. For local development; the hosted site answers
// through its webhook instead (docs/telegram-bot.md). Both use the same handleUpdate (lib/bot/bot.ts).
// Start: npm.cmd run bot (Windows) or npm run bot. Stop: Ctrl+C. While a webhook is set, Telegram refuses
// polling (the bot logs a conflict and waits): remove it first with npm run telegram:webhook -- delete.
// Reads TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USER_IDS and ROBINHOOD_RPC_URL from .env.local (loaded by the npm
// script). Never logs the token, user IDs, chat IDs or message text.
import { abortableSleep, createHandler, pollLoop } from "@/lib/bot/bot";
import { runCheck } from "@/lib/bot/check";
import { parseAllowedIds, RateLimiter, readBotSettings } from "@/lib/bot/input";
import { safeErrorText } from "@/lib/bot/safe-error";
import { createTelegramClient, isTelegramTokenShape } from "@/lib/bot/telegram";
import { isRpcConfigured } from "@/lib/chain";
import { scoreWallet } from "@/lib/scoring/score";
import { getCreatorBehavior } from "@/lib/tools/creator-behavior";
import { findFundingSource } from "@/lib/tools/funding";
import { findLaunchesByCreator } from "@/lib/tools/launches";
import { cachedOutcome } from "@/lib/tools/token-outcomes";
import { getWalletHistory } from "@/lib/tools/wallet-history";

const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);

const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
const secrets = [token, process.env.ROBINHOOD_RPC_URL ?? "", process.env.BITQUERY_TOKEN ?? ""].filter(Boolean);

if (!isTelegramTokenShape(token)) {
  log("TELEGRAM_BOT_TOKEN is missing or not in the expected format. Add it to .env.local and start again.");
  process.exit(1);
}
if (!isRpcConfigured) {
  log("ROBINHOOD_RPC_URL is not set. Add it to .env.local and start again.");
  process.exit(1);
}

const { ids: allowed, skipped } = parseAllowedIds(process.env.TELEGRAM_ALLOWED_USER_IDS);
if (skipped > 0) log(`Warning: ${skipped} entr${skipped === 1 ? "y" : "ies"} in TELEGRAM_ALLOWED_USER_IDS ${skipped === 1 ? "is" : "are"} not a numeric user ID and ${skipped === 1 ? "was" : "were"} skipped.`);
if (allowed.size === 0) {
  log("WARNING: TELEGRAM_ALLOWED_USER_IDS is empty. The bot will refuse everyone until you add your numeric Telegram user ID.");
}

const settings = readBotSettings(process.env);
const client = createTelegramClient(token);
const controller = new AbortController();

let stopping = false;
const stop = () => {
  if (stopping) {
    log("Stopping now.");
    process.exit(130);
  }
  stopping = true;
  log("Stopping... (press Ctrl+C again to stop at once)");
  controller.abort();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  const me = await client.getMe();
  log(`Pion bot${me.username ? ` @${me.username}` : ""} is running. Allowed users: ${allowed.size}. Limit: ${settings.checksPerMinute} checks per minute per user, ${settings.checkTimeoutSeconds} s per check. Press Ctrl+C to stop.`);
} catch (err) {
  log(`Could not start: ${safeErrorText(err, secrets)}`);
  process.exit(1);
}

const handle = createHandler({
  client,
  allowed,
  limiter: new RateLimiter(settings.checksPerMinute),
  checksPerMinute: settings.checksPerMinute,
  runCheck: (address) =>
    runCheck(
      address,
      { getWalletHistory, scoreWallet, findFundingSource, findLaunchesByCreator, getCreatorBehavior, cachedOutcome },
      { timeoutMs: settings.checkTimeoutSeconds * 1000, secrets },
    ),
  log,
  secrets,
});

const result = await pollLoop({ client, handle, log, signal: controller.signal, secrets, sleep: abortableSleep });
log(result === "fatal" ? "Stopped because Telegram rejected the bot token." : "Stopped.");
// Lookups that missed the deadline may still hold sockets open; exit explicitly.
process.exit(result === "fatal" ? 1 : 0);

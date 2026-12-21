import { createHandler, type UpdateHandler } from "@/lib/bot/bot";
import { runCheck } from "@/lib/bot/check";
import { parseAllowedIds, RateLimiter, readBotSettings } from "@/lib/bot/input";
import { createTelegramClient, isTelegramTokenShape } from "@/lib/bot/telegram";
import { redactAddresses, webhookCheckTimeoutMs } from "@/lib/bot/webhook-logic";
import { scoreWallet } from "@/lib/scoring/score";
import { holderAccessFromEnv } from "@/lib/holder/telegram";
import { watchStoreFromEnv } from "@/lib/holder/watchlist";
import { officialToken } from "@/lib/holder/official";
import { getAddressKind } from "@/lib/tools/address-kind";
import { getTokenCheck, type TokenCheck } from "@/lib/tools/token-check";
import { getCreatorBehavior } from "@/lib/tools/creator-behavior";
import { findFundingSource } from "@/lib/tools/funding";
import { findLaunchesByCreator } from "@/lib/tools/launches";
import { cachedOutcome } from "@/lib/tools/token-outcomes";
import { getWalletHistory } from "@/lib/tools/wallet-history";

// The bot behind the webhook: the same handleUpdate, allowlist, per-user limit and wallet check as the local
// polling bot (scripts/bot.mts), built once per server instance from the same environment variables:
//   TELEGRAM_BOT_TOKEN          the bot token (required)
//   TELEGRAM_ALLOWED_USER_IDS   numeric Telegram user IDs, comma-separated (empty: the bot refuses everyone)
//   TELEGRAM_CHECKS_PER_MINUTE  optional, default 3 per user
//   TELEGRAM_CHECK_TIMEOUT_SECONDS optional; on the webhook at most 45 s (lib/bot/webhook-logic.ts)
//   PION_TOKEN_ADDRESS          once set, linked PION holders may use the bot as well (lib/holder/telegram.ts)
// The per-user limit and the "check in progress" guard are in memory on each instance: a cold start resets
// them, and two instances count separately.

/** Log lines go to the hosting logs: prefixed, without addresses (lib/bot/bot.ts never logs IDs or text). */
export const webhookLog = (line: string) => console.log(`[telegram] ${redactAddresses(line)}`);

let built: { key: string; handle: UpdateHandler } | null = null;

export function webhookBot(env: Record<string, string | undefined> = process.env): UpdateHandler | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  if (!isTelegramTokenShape(token)) return null;
  // Rebuilt only if the settings change (never in practice: a new deployment is a new instance).
  const key = [token.length, env.TELEGRAM_ALLOWED_USER_IDS ?? "", env.TELEGRAM_CHECKS_PER_MINUTE ?? "", env.TELEGRAM_CHECK_TIMEOUT_SECONDS ?? "", env.PION_TOKEN_ADDRESS ?? ""].join("|");
  if (built && built.key === key) return built.handle;

  const secrets = [token, env.ROBINHOOD_RPC_URL ?? "", env.BITQUERY_TOKEN ?? "", env.TELEGRAM_WEBHOOK_SECRET ?? ""].filter(Boolean);
  const { ids: allowed } = parseAllowedIds(env.TELEGRAM_ALLOWED_USER_IDS);
  const settings = readBotSettings(env);
  const timeoutMs = webhookCheckTimeoutMs(settings.checkTimeoutSeconds);
  const handle = createHandler({
    client: createTelegramClient(token),
    allowed,
    limiter: new RateLimiter(settings.checksPerMinute),
    checksPerMinute: settings.checksPerMinute,
    runCheck: (address) =>
      runCheck(address, { getWalletHistory, scoreWallet, findFundingSource, findLaunchesByCreator, getCreatorBehavior, cachedOutcome }, { timeoutMs, secrets }),
    log: webhookLog,
    secrets,
    // An address that is a Pons token gets the token report; everything else the wallet report.
    token: { kind: (a) => getAddressKind(a), check: (a) => tokenCheckWithin(a, timeoutMs), official: officialToken(env)?.address ?? null },
    // PION holders linked from the website may use the bot too (null until the token launches).
    holders: holderAccessFromEnv(env),
    // Their watchlists (Redis only; null without it).
    watch: watchStoreFromEnv(env),
  });
  built = { key, handle };
  return handle;
}

/**
 * Reads a token, continuing a long read (the token check reads at most a few pages per call) until it is
 * complete or the time is nearly used up. The last answer is returned as it is, partial or not.
 */
export async function tokenCheckWithin(address: string, timeoutMs: number, read: (a: string) => Promise<TokenCheck> = getTokenCheck): Promise<TokenCheck> {
  const end = Date.now() + timeoutMs;
  let c = await read(address);
  for (let i = 0; i < 4 && c.status === "partial" && Date.now() < end - timeoutMs / 2; i++) c = await read(address);
  return c;
}

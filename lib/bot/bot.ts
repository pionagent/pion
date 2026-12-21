import type { CheckOutcome } from "@/lib/bot/check";
import { isAllowed, parseMessage, splitMessage, type RateLimiter } from "@/lib/bot/input";
import { formatReport } from "@/lib/bot/report";
import { plural } from "@/lib/plural";
import { safeErrorText } from "@/lib/bot/safe-error";
import { TelegramError, type BotSender, type TelegramClient, type TelegramUpdate } from "@/lib/bot/telegram";
import { BOT_TEXT } from "@/lib/bot/texts";
import { shortenAddress } from "@/lib/ui/format";
import type { HolderAccess } from "@/lib/holder/telegram";
import { addWatch, removeWatch, WATCH_LIMIT, type WatchStore } from "@/lib/holder/watchlist";
import { formatTokenReport } from "@/lib/bot/token-report";
import type { TokenCheck } from "@/lib/tools/token-check";

// Update handling and the long-polling loop. createHandler builds the one handleUpdate function that both
// runners use: the local long-polling loop below (scripts/bot.mts) and the webhook route on the hosted site
// (app/api/telegram/webhook/route.ts via lib/bot/webhook.ts). It answers only through a BotSender, so tests and
// both runners can pass their own. Logs never contain message text, user IDs, chat IDs or the token: only what
// happened and secret-free error reasons.

export type Logger = (line: string) => void;

export type HandlerDeps = {
  /** Sends the answers: the Telegram client, or a fake in tests. */
  client: BotSender;
  allowed: ReadonlySet<number>;
  limiter: RateLimiter;
  checksPerMinute: number;
  runCheck: (address: string) => Promise<CheckOutcome>;
  log: Logger;
  /**
   * Token reports: an address that is a contract is first tried as a Pons token (lib/bot/token-report.ts); a
   * contract that is not a Pons token gets the wallet report as before. Absent: wallet reports only.
   */
  token?: {
    kind: (address: string) => Promise<"wallet" | "contract" | "unknown">;
    /** Reads the token; throws { kind: "not-pons" } (TokenCheckError) for a contract that is not a Pons token. */
    check: (address: string) => Promise<TokenCheck>;
    /** The official PION address (null before the launch), for the look-alike warning. */
    official: string | null;
  };
  /** Access for PION holders linked from the website (lib/holder/telegram.ts); absent before the token launch. */
  holders?: HolderAccess | null;
  /** Watchlists of linked holders (lib/holder/watchlist.ts); absent before the launch or without Redis. */
  watch?: WatchStore | null;
  /** Secrets to strip from any error text (the bot token). */
  secrets?: readonly string[];
  now?: () => number;
};

/** handleUpdate: answers one update. Never throws: one failed check must not stop the loop or the route. */
export type UpdateHandler = (update: TelegramUpdate) => Promise<void>;

/**
 * Builds handleUpdate. Its state (checks in progress, the per-user limit) lives in this closure: one per
 * polling process, or one per server instance for the webhook.
 */
export function createHandler(deps: HandlerDeps): UpdateHandler {
  const running = new Set<number>(); // users with a check in progress
  const safe = (err: unknown) => safeErrorText(err, deps.secrets);

  const reply = async (chatId: number, text: string) => {
    for (const part of splitMessage(text)) await deps.client.sendMessage(chatId, part);
  };

  return async (update) => {
    const msg = update.message;
    if (!msg || typeof msg.text !== "string" || !msg.from || msg.from.is_bot) return;
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    try {
      const parsed = parseMessage(msg.text);
      const holders = deps.holders ?? null;
      const min = holders ? holders.holderMin.toLocaleString("en-US") : "";
      const tierName = (tier: string) => (tier === "pro" ? "Pro" : tier === "holder" ? "Holder" : "Free");

      // Linking and unlinking work for everyone, so a holder can get in before being allowed.
      if (parsed.kind === "link" && holders) {
        const r = await holders.link(userId, parsed.code);
        deps.log(r.ok ? "Linked a holder." : `Link refused (${r.reason}).`);
        if (r.ok && deps.watch) await deps.watch.setChat(r.address, userId);
        if (!r.ok) return void (await reply(chatId, r.reason === "expired" ? BOT_TEXT.linkExpired : r.reason === "chain" ? BOT_TEXT.linkChain : BOT_TEXT.linkInvalid));
        return void (await reply(chatId, r.tier === "free" ? BOT_TEXT.linkedBelow(shortenAddress(r.address), min) : BOT_TEXT.linked(shortenAddress(r.address), tierName(r.tier))));
      }
      if (parsed.kind === "unlink" && holders) {
        const was = await holders.unlink(userId);
        if (was && deps.watch) await deps.watch.clearChat(was, userId);
        return void (await reply(chatId, BOT_TEXT.unlinked));
      }

      // The watchlist belongs to the linked wallet, so it needs a linked holder (the allowlist alone is not enough).
      if (parsed.kind === "watch" || parsed.kind === "unwatch" || parsed.kind === "watchlist" || parsed.kind === "watch-missing-address") {
        const store = deps.watch ?? null;
        if (!holders || !store) return void (await reply(chatId, isAllowed(deps.allowed, userId) ? BOT_TEXT.watchOff : BOT_TEXT.private));
        const access = await holders.access(userId);
        if (!access.ok) return void (await reply(chatId, access.linked ? BOT_TEXT.belowThreshold(min) : BOT_TEXT.watchHoldersOnly(min)));
        if (parsed.kind === "watch-missing-address") return void (await reply(chatId, BOT_TEXT.watchMissingAddress(parsed.command)));
        await store.setChat(access.address, userId);
        const limit = WATCH_LIMIT[access.tier];
        if (parsed.kind === "watchlist") {
          const items = await store.list(access.address);
          if (items.length === 0) return void (await reply(chatId, BOT_TEXT.watchlistEmpty(limit)));
          const nowSec = Math.floor((deps.now?.() ?? Date.now()) / 1000);
          const lines = items.map((i) => `${i.address}\n  ${i.lastLaunchSec ? `last launch ${agoText(nowSec - i.lastLaunchSec)}` : "no launch seen since you followed it"}`);
          return void (await reply(chatId, BOT_TEXT.watchlist(lines, items.length, limit)));
        }
        const nowSec = Math.floor((deps.now?.() ?? Date.now()) / 1000);
        const short = shortenAddress(parsed.address);
        if (parsed.kind === "unwatch") {
          const r = await removeWatch(store, access.address, access.tier, parsed.address);
          return void (await reply(chatId, r.ok ? BOT_TEXT.unwatched(short, r.count, r.limit) : BOT_TEXT.invalidAddress));
        }
        const r = await addWatch(store, access.address, access.tier, parsed.address, nowSec);
        deps.log(r.ok ? "Watchlist: added a wallet." : `Watchlist: not added (${r.kind}).`);
        if (r.ok) return void (await reply(chatId, r.already ? BOT_TEXT.alreadyWatched(short, r.count, r.limit) : BOT_TEXT.watched(short, r.count, r.limit)));
        if (r.kind === "limit") {
          const hint = access.tier === "holder" ? BOT_TEXT.watchProHint(holders.proMin.toLocaleString("en-US"), WATCH_LIMIT.pro) : null;
          return void (await reply(chatId, BOT_TEXT.watchLimit(r.limit, hint)));
        }
        return void (await reply(chatId, BOT_TEXT.invalidAddress));
      }

      if (!isAllowed(deps.allowed, userId)) {
        const access = holders ? await holders.access(userId) : null;
        if (!access?.ok) {
          deps.log("Refused a message from a user who is not on the allowlist and not a linked holder.");
          await deps.client.sendMessage(chatId, !holders ? BOT_TEXT.private : access?.linked ? BOT_TEXT.belowThreshold(min) : BOT_TEXT.holdersOnly(min));
          return;
        }
      }
      if (parsed.kind === "help") return void (await reply(chatId, holders && deps.watch ? `${BOT_TEXT.help}\n\n${BOT_TEXT.helpWatch}` : BOT_TEXT.help));
      if (parsed.kind === "check-missing-address") return void (await reply(chatId, BOT_TEXT.checkMissingAddress));
      if (parsed.kind === "invalid-address") return void (await reply(chatId, BOT_TEXT.invalidAddress));
      if (parsed.kind === "unknown" || parsed.kind === "link" || parsed.kind === "unlink") return void (await reply(chatId, BOT_TEXT.unknown));

      if (running.has(userId)) return void (await reply(chatId, BOT_TEXT.busy));
      const slot = deps.limiter.take(userId, deps.now?.());
      if (!slot.ok) return void (await reply(chatId, BOT_TEXT.rateLimited(deps.checksPerMinute, slot.retryInSeconds)));

      running.add(userId);
      try {
        const checking = await deps.client.sendMessage(chatId, BOT_TEXT.checking(shortenAddress(parsed.address)));
        deps.log("Check started.");
        let text: string | null = null;
        if (deps.token) {
          let kind: "wallet" | "contract" | "unknown" = "unknown";
          try {
            kind = await deps.token.kind(parsed.address);
          } catch {
            kind = "unknown";
          }
          if (kind === "contract") {
            try {
              const c = await deps.token.check(parsed.address);
              text = formatTokenReport(c, deps.token.official);
              deps.log(`Token check finished (${c.status}).`);
            } catch (err) {
              if ((err as { kind?: string })?.kind !== "not-pons") {
                deps.log(`Token check failed: ${safe(err)}`);
                text = BOT_TEXT.failed(safe(err));
              }
            }
          }
        }
        if (text === null) {
          try {
            const outcome = await deps.runCheck(parsed.address);
            text = formatReport(outcome);
            const states = [outcome.wallet, outcome.funding, outcome.launches, outcome.behavior].map((p) => p.state);
            deps.log(`Check finished in ${(outcome.totalMs / 1000).toFixed(1)} s (${states.join(", ")}).`);
          } catch (err) {
            deps.log(`Check failed: ${safe(err)}`);
            text = BOT_TEXT.failed(safe(err));
          }
        }
        const [first, ...more] = splitMessage(text);
        try {
          await deps.client.editMessageText(chatId, checking.message_id, first);
        } catch (err) {
          deps.log(`Could not edit the "Checking..." message, sending a new one: ${safe(err)}`);
          await deps.client.sendMessage(chatId, first);
        }
        for (const part of more) await deps.client.sendMessage(chatId, part);
      } finally {
        running.delete(userId);
      }
    } catch (err) {
      deps.log(`Could not answer a message: ${safe(err)}`);
    }
  };
}

/** "3 hours ago", "2 days ago": rough, for the watchlist. */
export function agoText(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 3600) return "less than an hour ago";
  if (s < 86_400) return `${plural(Math.floor(s / 3600), "hour")} ago`;
  return `${plural(Math.floor(s / 86_400), "day")} ago`;
}

export type LoopDeps = {
  client: TelegramClient;
  handle: (update: TelegramUpdate) => Promise<void>;
  log: Logger;
  signal: AbortSignal;
  secrets?: readonly string[];
  /** Abortable wait (tests pass a fake). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  pollTimeoutSeconds?: number;
  /** How long shutdown waits for checks in progress. */
  drainMs?: number;
};

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Long-polls getUpdates until `signal` aborts. Network drops back off 1, 2, 4 ... 60 s; 429 waits
 * retry_after; 409 (another poller or a webhook) waits 30 s; a rejected token stops the loop.
 * Returns "stopped" on a clean shutdown and "fatal" when the token was rejected.
 */
export async function pollLoop(deps: LoopDeps): Promise<"stopped" | "fatal"> {
  const sleep = deps.sleep ?? abortableSleep;
  const pollTimeout = deps.pollTimeoutSeconds ?? 30;
  const inflight = new Set<Promise<void>>();
  let offset = 0;
  let failures = 0;
  let result: "stopped" | "fatal" = "stopped";

  while (!deps.signal.aborted) {
    let updates: TelegramUpdate[];
    try {
      updates = await deps.client.getUpdates({ offset, timeout: pollTimeout }, deps.signal);
      failures = 0;
    } catch (err) {
      if (deps.signal.aborted) break;
      const reason = safeErrorText(err, deps.secrets);
      if (err instanceof TelegramError && err.kind === "unauthorized") {
        deps.log("Telegram rejected the bot token (401/404). Check TELEGRAM_BOT_TOKEN in .env.local. Stopping.");
        result = "fatal";
        break;
      }
      if (err instanceof TelegramError && err.kind === "rate-limit") {
        const s = Math.min(60, Math.max(1, err.retryAfter ?? 5));
        deps.log(`Telegram asked to slow down; waiting ${s} s.`);
        await sleep(s * 1000, deps.signal);
        continue;
      }
      if (err instanceof TelegramError && err.kind === "conflict") {
        deps.log("Telegram reports a conflict: another copy of this bot is polling, or a webhook is set. Waiting 30 s.");
        await sleep(30_000, deps.signal);
        continue;
      }
      failures++;
      const wait = Math.min(60, 2 ** (failures - 1));
      deps.log(`Polling failed (${reason}); retrying in ${wait} s.`);
      await sleep(wait * 1000, deps.signal);
      continue;
    }
    for (const u of updates) {
      offset = Math.max(offset, u.update_id + 1);
      const p: Promise<void> = deps
        .handle(u)
        .catch((err) => deps.log(`Handler error: ${safeErrorText(err, deps.secrets)}`))
        .finally(() => inflight.delete(p));
      inflight.add(p);
    }
  }

  // Confirm the updates already received, so a restart does not answer them twice.
  if (offset > 0 && result === "stopped") {
    try {
      await deps.client.getUpdates({ offset, timeout: 0 });
    } catch {
      /* best effort */
    }
  }
  if (inflight.size) {
    deps.log(`Waiting up to ${Math.round((deps.drainMs ?? 5000) / 1000)} s for ${plural(inflight.size, "check")} in progress.`);
    const drain = new AbortController();
    await Promise.race([Promise.allSettled([...inflight]), sleep(deps.drainMs ?? 5000, drain.signal)]);
    drain.abort();
  }
  return result;
}

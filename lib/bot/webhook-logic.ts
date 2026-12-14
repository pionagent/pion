import { createHash, timingSafeEqual } from "node:crypto";
import type { TelegramUpdate } from "@/lib/bot/telegram";

// Pure rules for the Telegram webhook (lib/bot/webhook.ts, app/api/telegram/webhook/route.ts) and its setup
// script (scripts/telegram-webhook.mts). No network, no environment reads, no logging.

/** The one path the access gate lets through without a session (POST only, lib/auth/gate.ts). */
export const TELEGRAM_WEBHOOK_PATH = "/api/telegram/webhook";

/** Telegram sends the secret_token given to setWebhook in this header on every update. */
export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

/**
 * A usable TELEGRAM_WEBHOOK_SECRET: Telegram allows 1-256 characters of A-Z, a-z, 0-9, _ and -; Pion also
 * requires at least 32, so a weak value fails closed instead of being used.
 */
export const MIN_WEBHOOK_SECRET_LENGTH = 32;
export function isValidWebhookSecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= MIN_WEBHOOK_SECRET_LENGTH && secret.length <= 256 && /^[A-Za-z0-9_-]+$/.test(secret);
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/**
 * True only when the configured secret is usable and the header equals it. Compares SHA-256 digests with
 * timingSafeEqual (same length whatever the input), so the time taken does not reveal how much matched.
 * Fails closed: a missing or weak secret matches nothing.
 */
export function webhookSecretMatches(header: string | null | undefined, configured: string | undefined): boolean {
  if (!isValidWebhookSecret(configured)) return false;
  if (typeof header !== "string" || header.length === 0 || header.length > 256) return false;
  return timingSafeEqual(digest(header), digest(configured));
}

/**
 * Remembers update_ids for a while, so a retried delivery (Telegram resends when it gets no 2xx in time) is
 * answered once. Per server instance and in memory only; bounded in size.
 */
export function createUpdateDeduper(opts: { ttlMs?: number; max?: number } = {}) {
  const ttl = opts.ttlMs ?? 10 * 60_000;
  const max = opts.max ?? 2000;
  const seen = new Map<number, number>(); // update_id -> expiry time
  return {
    /** True the first time an update_id is offered (within the time window); false for a repeat. */
    firstTime(updateId: number, now: number = Date.now()): boolean {
      for (const [id, expires] of seen) {
        if (expires > now) break; // insertion order = expiry order (same ttl)
        seen.delete(id);
      }
      const expires = seen.get(updateId);
      if (expires !== undefined && expires > now) return false;
      seen.set(updateId, now + ttl);
      while (seen.size > max) seen.delete(seen.keys().next().value as number);
      return true;
    },
    size: () => seen.size,
  };
}

export type WebhookBody =
  | { kind: "handle"; update: TelegramUpdate }
  /** Answered 200 and dropped: nothing to do (Telegram must not retry it). */
  | { kind: "ignore"; reason: "not-json" | "no-update-id" | "unsupported" };

/**
 * What to do with a request body. Only a private-or-group text message from a person is handled; everything
 * else (edited messages, photos, stickers, channel posts, bots, other update types) is ignored safely.
 */
export function classifyWebhookBody(raw: string): WebhookBody {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { kind: "ignore", reason: "not-json" };
  }
  const u = body as { update_id?: unknown; message?: unknown } | null;
  if (!u || typeof u !== "object" || typeof u.update_id !== "number" || !Number.isSafeInteger(u.update_id)) return { kind: "ignore", reason: "no-update-id" };
  const m = u.message as { message_id?: unknown; text?: unknown; from?: { id?: unknown; is_bot?: unknown }; chat?: { id?: unknown; type?: unknown } } | undefined;
  const ok =
    !!m &&
    typeof m === "object" &&
    typeof m.message_id === "number" &&
    typeof m.text === "string" &&
    m.text.length <= 4096 &&
    !!m.from &&
    typeof m.from.id === "number" &&
    m.from.is_bot !== true &&
    !!m.chat &&
    typeof m.chat.id === "number" &&
    typeof m.chat.type === "string";
  if (!ok) return { kind: "ignore", reason: "unsupported" };
  return {
    kind: "handle",
    update: {
      update_id: u.update_id,
      message: {
        message_id: m.message_id as number,
        text: m.text as string,
        from: { id: m.from!.id as number, is_bot: false },
        chat: { id: m.chat!.id as number, type: m.chat!.type as string },
      },
    },
  };
}

/** Larger bodies are dropped unread (a text update is a few kilobytes at most). */
export const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

/**
 * The time a webhook check may take: the configured limit, but at most WEBHOOK_CHECK_MAX_SECONDS, so the
 * check, its reply and the request fit in the route's 60-second limit (maxDuration).
 */
export const WEBHOOK_CHECK_MAX_SECONDS = 45;
export function webhookCheckTimeoutMs(configuredSeconds: number): number {
  return Math.min(configuredSeconds, WEBHOOK_CHECK_MAX_SECONDS) * 1000;
}

/**
 * The webhook URL for setWebhook, from the site's address ("https://example.vercel.app") or the full webhook
 * URL. Only https, no credentials, query or fragment; the path must be the webhook path.
 */
export function webhookUrlFrom(input: string | undefined): { ok: true; url: string } | { ok: false; reason: string } {
  let u: URL;
  try {
    u = new URL((input ?? "").trim());
  } catch {
    return { ok: false, reason: "Give the site's https address, for example https://your-project.vercel.app" };
  }
  if (u.protocol !== "https:") return { ok: false, reason: "Telegram only sends updates to https addresses." };
  if (u.username || u.password || u.search || u.hash) return { ok: false, reason: "Use the plain address, without a user name, query or fragment." };
  const p = u.pathname.replace(/\/+$/, "");
  if (p === "") u.pathname = TELEGRAM_WEBHOOK_PATH;
  else if (p !== TELEGRAM_WEBHOOK_PATH) return { ok: false, reason: `The address must be the site itself or end with ${TELEGRAM_WEBHOOK_PATH}.` };
  else u.pathname = TELEGRAM_WEBHOOK_PATH;
  return { ok: true, url: u.toString() };
}

/** Log lines leave the server (hosting logs): wallet and token addresses are shortened out of them. */
export function redactAddresses(line: string): string {
  return line.replace(/0x[0-9a-fA-F]{8,}/g, "0x…");
}

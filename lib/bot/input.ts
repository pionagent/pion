import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";

// Pure helpers for the bot: command parsing, the allowlist, per-user rate limiting and message splitting.
// No network and no secrets here.

export type ParsedMessage =
  | { kind: "help" }
  | { kind: "check"; address: string }
  /** /start with a code from the website: link this Telegram user to a PION holder's wallet. */
  | { kind: "link"; code: string }
  | { kind: "unlink" }
  /** Watchlist of a linked holder: follow or stop following a wallet, or show the list. */
  | { kind: "watch"; address: string }
  | { kind: "unwatch"; address: string }
  | { kind: "watchlist" }
  | { kind: "watch-missing-address"; command: "watch" | "unwatch" }
  | { kind: "check-missing-address" }
  | { kind: "invalid-address" }
  | { kind: "unknown" };

const COMMAND = /^\/([a-z_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i;

/** Reads one message text. Addresses are validated here, before anything touches the network. */
export function parseMessage(text: string | undefined): ParsedMessage {
  const t = (text ?? "").trim();
  if (!t) return { kind: "unknown" };
  const m = t.match(COMMAND);
  if (m) {
    const command = m[1].toLowerCase();
    const arg = (m[2] ?? "").trim();
    if (command === "start" && /^[A-Za-z0-9_-]{16,64}$/.test(arg)) return { kind: "link", code: arg };
    if (command === "start" || command === "help") return { kind: "help" };
    if (command === "unlink") return { kind: "unlink" };
    if (command === "watchlist") return { kind: "watchlist" };
    if (command === "watch" || command === "unwatch") {
      if (!arg) return { kind: "watch-missing-address", command };
      return isValidAddressInput(arg) ? { kind: command, address: normalizeAddress(arg) } : { kind: "invalid-address" };
    }
    if (command === "check") {
      if (!arg) return { kind: "check-missing-address" };
      return isValidAddressInput(arg) ? { kind: "check", address: normalizeAddress(arg) } : { kind: "invalid-address" };
    }
    return { kind: "unknown" };
  }
  if (isValidAddressInput(t)) return { kind: "check", address: normalizeAddress(t) };
  // Looks like an attempt at an address (starts with 0x): say what is wrong instead of "unknown".
  if (/^0x/i.test(t)) return { kind: "invalid-address" };
  return { kind: "unknown" };
}

/**
 * Parses TELEGRAM_ALLOWED_USER_IDS ("123, 456"). Entries that are not positive whole numbers are skipped
 * and counted (never echoed). An empty or missing value gives an empty list: the bot then refuses everyone.
 */
export function parseAllowedIds(raw: string | undefined): { ids: Set<number>; skipped: number } {
  const ids = new Set<number>();
  let skipped = 0;
  for (const part of (raw ?? "").split(",")) {
    const p = part.trim();
    if (!p) continue;
    if (/^\d{1,15}$/.test(p) && Number(p) > 0) ids.add(Number(p));
    else skipped++;
  }
  return { ids, skipped };
}

export function isAllowed(allowed: ReadonlySet<number>, userId: number | undefined): boolean {
  return typeof userId === "number" && allowed.has(userId);
}

/** Sliding one-minute window per user. */
export class RateLimiter {
  private readonly perMinute: number;
  private readonly hits = new Map<number, number[]>();
  constructor(perMinute: number) {
    this.perMinute = perMinute;
  }
  /** Records a check if allowed; otherwise says how many seconds until the next one is allowed. */
  take(userId: number, now: number = Date.now()): { ok: true } | { ok: false; retryInSeconds: number } {
    const recent = (this.hits.get(userId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= this.perMinute) {
      this.hits.set(userId, recent);
      return { ok: false, retryInSeconds: Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000)) };
    }
    recent.push(now);
    this.hits.set(userId, recent);
    return { ok: true };
  }
}

export const TELEGRAM_MAX_MESSAGE = 4096;

/**
 * Splits text into Telegram-sized parts (length counted in UTF-16 units, as Telegram does), preferring
 * paragraph breaks, then line breaks, then spaces; a single overlong word is cut.
 */
export function splitMessage(text: string, max: number = TELEGRAM_MAX_MESSAGE): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = window.lastIndexOf("\n\n");
    if (cut < max / 2) cut = window.lastIndexOf("\n");
    if (cut < max / 2) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export type BotSettings = { checksPerMinute: number; checkTimeoutSeconds: number };

/** Reads the optional limits, with safe defaults when a value is missing or out of range. */
export function readBotSettings(env: Record<string, string | undefined>): BotSettings {
  const num = (v: string | undefined, def: number, min: number, max: number) => {
    const n = Number(v);
    return v !== undefined && v.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : def;
  };
  return {
    checksPerMinute: num(env.TELEGRAM_CHECKS_PER_MINUTE, 3, 1, 30),
    checkTimeoutSeconds: num(env.TELEGRAM_CHECK_TIMEOUT_SECONDS, 60, 10, 300),
  };
}

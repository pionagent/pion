import { createHash, timingSafeEqual } from "node:crypto";

// Pure rules for the Telegram alert channel (lib/alerts/run.ts, app/api/alerts/run/route.ts): which launches are
// due, which assessments are posted, and the message text. No network, no environment reads, no logging.
//
// What the channel gets: one message per new Pons launch whose creator's launch-behavior assessment shows
// unusual patterns (any label except "no unusual patterns observed" and "insufficient data"). The assessment
// needs the launch's first hour of buyers, so a launch is checked once it is at least one hour old.
// Wording follows the rest of Pion: "unusual" means rare among ordinary launches, never a verdict on intent.

/** The one path the access gate lets through without a session for the alert run (POST only). */
export const ALERTS_RUN_PATH = "/api/alerts/run";

/** A launch is checked once its early-buyer window (one hour) has closed. */
export const ALERT_MIN_AGE_MS = 60 * 60_000;
/** First run, or a cursor older than this before the cutoff: only this much backlog is checked, the rest skipped. */
export const MAX_BACKLOG_MS = 3 * 60 * 60_000;
/** Launches checked per run at most (a run every 10 minutes sees about 3 at the usual pace). */
export const MAX_LAUNCHES_PER_RUN = 20;
/** Work stops after this long, inside the route's 60 s limit, and continues on the next run. */
export const RUN_WORK_MS = 45_000;
/** A launch whose check failed this many times is skipped for good. */
export const MAX_ATTEMPTS = 3;
/** Default daily ceiling of compute units for alert runs (UTC day). */
export const DEFAULT_DAILY_CU_BUDGET = 400_000;
/**
 * Creators with fewer Pons launches than this (counted free from the explorer's transaction index, this launch
 * included) are not assessed: a first launch has no history to compare, and skipping it saves most of the daily
 * compute units on a busy launchpad. Pion is about a wallet's track record, so repeat creators are what the
 * channel watches.
 */
export const ALERT_MIN_CREATOR_LAUNCHES = 2;
/** The alert run measures only this many of the creator's most recent launches (the web report uses more). */
export const ALERT_RECENT_LAUNCHES = 3;

/** Seen-launch markers are kept this long. */
export const SEEN_TTL_SECONDS = 7 * 24 * 3600;

// ---- Secret --------------------------------------------------------------------------------------------------

/** A usable ALERTS_CRON_SECRET: 32 to 256 characters of A-Z, a-z, 0-9, _ and -. */
export const MIN_CRON_SECRET_LENGTH = 32;
export function isValidCronSecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= MIN_CRON_SECRET_LENGTH && secret.length <= 256 && /^[A-Za-z0-9_-]+$/.test(secret);
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** True only for "Bearer <secret>" with a usable configured secret. Constant time; fails closed. */
export function cronAuthMatches(header: string | null | undefined, configured: string | undefined): boolean {
  if (!isValidCronSecret(configured)) return false;
  if (typeof header !== "string" || header.length > 300) return false;
  const m = /^Bearer (.+)$/.exec(header);
  if (!m) return false;
  return timingSafeEqual(digest(m[1]), digest(configured));
}

// ---- Settings ------------------------------------------------------------------------------------------------

export type AlertSettings = {
  botToken: string;
  chatId: string;
  storeUrl: string;
  storeToken: string;
  dailyCuBudget: number;
};

const TELEGRAM_TOKEN_SHAPE = /^\d{5,16}:[A-Za-z0-9_-]{30,}$/;
const CHAT_ID_SHAPE = /^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?\d{5,20})$/;

/**
 * Reads the alert settings. Returns the names of what is missing or malformed instead, so the run can say what to
 * fix without echoing any value. The store accepts Vercel's Upstash names (KV_REST_API_*) or Upstash's own.
 */
export function readAlertSettings(env: Record<string, string | undefined>): { ok: true; settings: AlertSettings } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  const chatId = env.ALERTS_CHAT_ID?.trim() ?? "";
  const storeUrl = (env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL ?? "").trim().replace(/\/+$/, "");
  const storeToken = (env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN ?? "").trim();
  if (!TELEGRAM_TOKEN_SHAPE.test(botToken)) problems.push("TELEGRAM_BOT_TOKEN");
  if (!CHAT_ID_SHAPE.test(chatId)) problems.push("ALERTS_CHAT_ID");
  if (!/^https:\/\/[^\s/]+$/.test(storeUrl)) problems.push("KV_REST_API_URL");
  if (storeToken.length < 10) problems.push("KV_REST_API_TOKEN");
  let dailyCuBudget = DEFAULT_DAILY_CU_BUDGET;
  const rawBudget = env.ALERTS_DAILY_CU_BUDGET?.trim();
  if (rawBudget) {
    const n = Number(rawBudget);
    if (Number.isInteger(n) && n >= 0) dailyCuBudget = n;
    else problems.push("ALERTS_DAILY_CU_BUDGET");
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, settings: { botToken, chatId, storeUrl, storeToken, dailyCuBudget } };
}

// ---- Selection -----------------------------------------------------------------------------------------------

export type LaunchTx = { txHash: string; timeMs: number };

/**
 * The window of this run and the launches in it, oldest first. The window runs from the cursor (inclusive, so
 * launches in the same block as the last one checked are not lost; the seen markers stop repeats) to now minus
 * one hour. A missing cursor, or one more than MAX_BACKLOG_MS behind, starts MAX_BACKLOG_MS before the cutoff.
 */
export function selectDue(
  rows: readonly LaunchTx[],
  cursorMs: number | null,
  nowMs: number,
): { startMs: number; cutoffMs: number; due: LaunchTx[]; skippedBacklog: boolean } {
  const cutoffMs = nowMs - ALERT_MIN_AGE_MS;
  const floor = cutoffMs - MAX_BACKLOG_MS;
  const skippedBacklog = cursorMs !== null && cursorMs < floor;
  const startMs = cursorMs === null || cursorMs < floor ? floor : cursorMs;
  const seen = new Set<string>();
  const due = rows
    .filter((r) => {
      const h = r.txHash.toLowerCase();
      if (!Number.isFinite(r.timeMs) || r.timeMs < startMs || r.timeMs > cutoffMs || seen.has(h)) return false;
      seen.add(h);
      return true;
    })
    .map((r) => ({ txHash: r.txHash.toLowerCase(), timeMs: r.timeMs }))
    .sort((a, b) => a.timeMs - b.timeMs || a.txHash.localeCompare(b.txHash));
  return { startMs, cutoffMs, due, skippedBacklog };
}

/** Rows of the provider's transfer index into the launcher, as launch transactions with times. */
export function launchTxsFromRows(rows: readonly { hash?: string; metadata?: { blockTimestamp?: string } }[]): LaunchTx[] {
  const out: LaunchTx[] = [];
  for (const r of rows) {
    const t = Date.parse(r.metadata?.blockTimestamp ?? "");
    if (r.hash && Number.isFinite(t)) out.push({ txHash: r.hash.toLowerCase(), timeMs: t });
  }
  return out;
}

// ---- What gets posted ----------------------------------------------------------------------------------------

const QUIET_LABELS = new Set(["no unusual patterns observed", "insufficient data"]);

/** True for any label that reports unusual patterns. */
export const shouldAlert = (label: string) => !QUIET_LABELS.has(label);

export type AlertFacts = {
  token: string;
  name: string | null;
  symbol: string | null;
  creator: string;
  launchedAtMs: number;
  label: string;
  confidence: string;
  status: "complete" | "partial";
  launchesConfirmed: number;
  launchesMeasured: number;
  /** Rules with the pattern in at least one checked launch. */
  rules: { label: string; launchesWithPattern: number; launchesChecked: number }[];
  /** Rules this launch itself crossed, by label. */
  thisLaunch: string[];
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Telegram's limit is 4,096 characters; names come from the token contract and are cut short. */
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The channel message (Telegram HTML). Every value from the chain is escaped. */
export function formatAlert(f: AlertFacts): string {
  const name = f.name ? clip(f.name.replace(/\s+/g, " ").trim(), 60) : null;
  const symbol = f.symbol ? clip(f.symbol.replace(/\s+/g, " ").trim(), 20) : null;
  const title = name && symbol ? `${name} (${symbol})` : (name ?? symbol ?? "Unnamed token");
  const lines: string[] = [
    `🔎 <b>New Pons launch: ${escapeHtml(title)}</b>`,
    "",
    `Token: <code>${escapeHtml(f.token)}</code>`,
    `Creator: <code>${escapeHtml(f.creator)}</code>`,
    `Launched: ${utc(f.launchedAtMs)}`,
    "",
    `<b>Creator's launch behavior: ${escapeHtml(f.label)}</b>`,
    `Confidence: ${escapeHtml(f.confidence)}. ${plural(f.launchesMeasured, "launch", "launches")} measured, ${plural(f.launchesConfirmed, "launch", "launches")} on Pons in total.`,
  ];
  const shown = f.rules.filter((r) => r.launchesWithPattern > 0).slice(0, 5);
  if (shown.length > 0) {
    lines.push("", "Patterns seen:");
    for (const r of shown) lines.push(`• ${escapeHtml(clip(r.label, 120))}: ${r.launchesWithPattern} of ${plural(r.launchesChecked, "launch", "launches")}`);
  }
  if (f.thisLaunch.length > 0) lines.push("", `This launch: ${escapeHtml(f.thisLaunch.slice(0, 3).map((l) => clip(l, 80)).join("; "))}.`);
  if (f.status === "partial") lines.push("", "Partial result: not every check could be finished in time.");
  lines.push("", "<i>Unusual means rare among ordinary launches in Pion's survey. It is not a judgment of intent and not financial advice.</i>");
  return lines.join("\n");
}

/** Where a follower reads the creator's full report. */
export const WALLET_REPORT_URL = (creator: string) => `https://www.pionagent.xyz/wallet/${creator}`;

/**
 * The private message to someone who follows the creator (Telegram HTML). Sent for every launch of a followed
 * wallet, quiet or not; the assessment line says what was found, in the same neutral words as the channel.
 */
export function formatWatchAlert(f: AlertFacts): string {
  const name = f.name ? clip(f.name.replace(/\s+/g, " ").trim(), 60) : null;
  const symbol = f.symbol ? clip(f.symbol.replace(/\s+/g, " ").trim(), 20) : null;
  const title = name && symbol ? `${name} (${symbol})` : (name ?? symbol ?? "Unnamed token");
  const lines: string[] = [
    "🔔 <b>A wallet you follow launched a token</b>",
    "",
    `Wallet: <code>${escapeHtml(f.creator)}</code>`,
    `Token: ${escapeHtml(title)}`,
    `<code>${escapeHtml(f.token)}</code>`,
    `Launched: ${utc(f.launchedAtMs)} on Pons`,
    "",
  ];
  if (f.launchesMeasured === 0) {
    lines.push(`Launch behavior: not assessed (${plural(f.launchesConfirmed, "launch", "launches")} on Pons found; Pion compares at least 2).`);
  } else {
    lines.push(`Launch behavior: ${escapeHtml(f.label)}`);
    lines.push(`Confidence: ${escapeHtml(f.confidence)}. ${plural(f.launchesMeasured, "launch", "launches")} measured.`);
    if (f.thisLaunch.length > 0) lines.push(`This launch: ${escapeHtml(f.thisLaunch.slice(0, 3).map((l) => clip(l, 80)).join("; "))}.`);
  }
  if (f.status === "partial") lines.push("", "Partial result: not every check could be finished in time.");
  lines.push("", `<a href="${WALLET_REPORT_URL(f.creator)}">Full report on pionagent.xyz</a>`, "", "<i>Observations only, not a verdict and not financial advice. /unwatch stops these messages for this wallet.</i>");
  return lines.join("\n");
}

// ---- Bookkeeping ---------------------------------------------------------------------------------------------

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const KEYS = {
  cursor: "pion:alerts:cursor",
  lock: "pion:alerts:lock",
  seen: (txHash: string) => `pion:alerts:seen:${txHash.toLowerCase()}`,
  fails: (txHash: string) => `pion:alerts:fails:${txHash.toLowerCase()}`,
  cu: (day: string) => `pion:alerts:cu:${day}`,
  last: "pion:alerts:last-run",
};

/** Log lines leave the server (hosting logs): addresses and hashes are shortened out of them. */
export function redact(line: string): string {
  return line.replace(/0x[0-9a-fA-F]{8,}/g, "0x…").replace(/https?:\/\/\S+/g, "[url]");
}

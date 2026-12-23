import { shortenAddress } from "@/lib/ui/format";

// Pure formatting helpers for the status bar, stat cards and the latest-launch list. No I/O.

/** 23998199 -> "23,998,199". */
export function formatBlockNumber(n: number | bigint): string {
  return BigInt(n).toLocaleString("en-US");
}

/** Gas price in wei -> gwei with two decimals ("0.10"); "<0.01" for a non-zero price below that. */
const ZERO = BigInt(0);
const HUNDRED = BigInt(100);
const WEI_PER_HUNDREDTH_GWEI = BigInt(10_000_000);

export function formatGwei(wei: bigint): string {
  if (wei < ZERO) return "0.00";
  // Rounded to hundredths of a gwei (1e7 wei) in integer math, so large values stay exact.
  const hundredths = (wei + WEI_PER_HUNDREDTH_GWEI / BigInt(2)) / WEI_PER_HUNDREDTH_GWEI;
  if (hundredths === ZERO && wei > ZERO) return "<0.01";
  const whole = hundredths / HUNDRED;
  const frac = (hundredths % HUNDRED).toString().padStart(2, "0");
  return `${whole.toLocaleString("en-US")}.${frac}`;
}

/** Average seconds per block between two block timestamps (seconds) `blocks` apart; null when unusable. */
export function averageBlockTime(newerTimestamp: number, olderTimestamp: number, blocks: number): number | null {
  if (!(blocks > 0) || !Number.isFinite(newerTimestamp) || !Number.isFinite(olderTimestamp)) return null;
  const span = newerTimestamp - olderTimestamp;
  if (span < 0) return null;
  return span / blocks;
}

/** Seconds with one decimal ("1.0"). */
export function formatSeconds(s: number): string {
  return s.toFixed(1);
}

/** "just now", "12 min ago", "3 h ago", "2 d ago". A time in the future counts as just now. */
export function relativeTime(thenMs: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** 0x1234567890abcdef... -> "0x1234…abcd". Anything that is not a 0x address is returned unchanged. */
export function shortAddress(address: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return address;
  return shortenAddress(address).replace("...", "…");
}

export const HOUR_MS = 3_600_000;

/**
 * Counts per hour over the last `hours` hours, oldest first: bucket i holds times that are between
 * (hours - i - 1) and (hours - i) hours old. Times older than the window or in the future are ignored, so the
 * buckets add up to the window's count.
 */
export function hourlyBuckets(timesMs: readonly number[], nowMs: number, hours = 24): number[] {
  const out = new Array<number>(hours).fill(0);
  for (const t of timesMs) {
    const age = nowMs - t;
    if (!(age >= 0) || age >= hours * HOUR_MS) continue;
    out[hours - 1 - Math.floor(age / HOUR_MS)]++;
  }
  return out;
}

/**
 * Launches per clock hour: `hours` buckets, oldest first, the last one being the current (partial) hour.
 * `firstStartMs` is when the first bucket starts, so a client can label each bar with its local time. Pure.
 */
export function clockHourBuckets(timesMs: readonly number[], nowMs: number, hours = 24): { counts: number[]; firstStartMs: number } {
  const firstStartMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS - (hours - 1) * HOUR_MS;
  const counts = new Array<number>(hours).fill(0);
  for (const t of timesMs) {
    if (!(t >= firstStartMs) || t > nowMs) continue;
    counts[Math.min(hours - 1, Math.floor((t - firstStartMs) / HOUR_MS))]++;
  }
  return { counts, firstStartMs };
}

/** The busiest bucket (the most recent one on a tie), or null when every bucket is empty. */
export function peakHour(buckets: readonly number[]): { index: number; count: number } | null {
  let best: { index: number; count: number } | null = null;
  buckets.forEach((count, index) => {
    if (count > 0 && (!best || count >= best.count)) best = { index, count };
  });
  return best;
}

/** One-sentence text version of the hourly chart, for screen readers and as a caption. */
export function describeHourly(buckets: readonly number[], t: (english: string, vars?: Record<string, string | number>) => string = fillEnglish): string {
  const total = buckets.reduce((a, b) => a + b, 0);
  if (total === 0) return t("No launches found in the last {h} hours.", { h: buckets.length });
  const peak = peakHour(buckets)!;
  const hoursAgo = buckets.length - 1 - peak.index;
  const when = hoursAgo === 0 ? t("the last hour") : t("{a} to {b} hours ago", { a: hoursAgo, b: hoursAgo + 1 });
  return t(total === 1 ? "{n} launch in the last {h} hours. Busiest hour: {when}, with {peak}." : "{n} launches in the last {h} hours. Busiest hour: {when}, with {peak}.", {
    n: total.toLocaleString("en-US"),
    h: buckets.length,
    when,
    peak: peak.count.toLocaleString("en-US"),
  });
}

/** English with {placeholders} filled in: the default for functions that can also take a translator. */
function fillEnglish(text: string, vars?: Record<string, string | number>): string {
  return vars ? text.replace(/\{(\w+)\}/g, (w, k: string) => (k in vars ? String(vars[k]) : w)) : text;
}

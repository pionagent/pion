// Formatting and validation helpers for the web pages. Pure, no browser or server APIs, so they can be
// tested and used in both server and client components.

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** True for "0x" followed by 40 hex characters (any letter case; the checksum is not required). */
export function isValidAddressInput(input: string): boolean {
  return ADDRESS_RE.test(input.trim());
}

/** Lowercased, trimmed address for URLs and API calls. Call only after isValidAddressInput. */
export function normalizeAddress(input: string): string {
  return input.trim().toLowerCase();
}

/** "0x1234...abcd". Strings that are not addresses or hashes are returned unchanged. */
export function shortenAddress(value: string, head = 6, tail = 4): string {
  if (!/^0x[0-9a-fA-F]+$/.test(value) || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

/** Percent for display: "0%", "<0.01%", "0.35%", "25.47%", "52.8%". Null or invalid gives "n/a". */
export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a";
  if (value === 0) return "0%";
  const abs = Math.abs(value);
  if (abs < 0.01) return value < 0 ? ">-0.01%" : "<0.01%";
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return `${trimZeros(value.toFixed(digits))}%`;
}

/** Signed percent change: "+17%", "-14.5%", "0%". */
export function formatChangePct(value: number | null | undefined): string {
  const s = formatPct(value);
  return value && value > 0 && Number.isFinite(value) && !s.startsWith("<") ? `+${s}` : s;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "10 Dec 2026, 19:38 UTC". Always UTC, so server and browser render the same text. Null gives "n/a". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "n/a";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "n/a";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** "10 Dec 2026". */
export function formatDate(iso: string | null | undefined): string {
  const full = formatDateTime(iso);
  return full === "n/a" ? full : full.split(",")[0];
}

/** Age in days: "under 1 hour", "5 hours", "1 day", "30.5 days". */
export function formatAgeDays(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(days) || days < 0) return "n/a";
  if (days < 1 / 24) return "under 1 hour";
  if (days < 1) {
    const h = Math.round(days * 24);
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = days < 100 ? Math.round(days * 10) / 10 : Math.round(days);
  return `${d} day${d === 1 ? "" : "s"}`;
}

/**
 * Length of a time window in days, rounded like the score's texts ("4.8 days", "1 day"), or null.
 */
export function formatWindowDays(startIso: string | null | undefined, endIso: string | null | undefined): string | null {
  if (!startIso || !endIso) return null;
  const days = (Date.parse(endIso) - Date.parse(startIso)) / 86_400_000;
  if (!Number.isFinite(days) || days <= 0) return null;
  const d = Math.round(days * 10) / 10;
  return `${Number.isInteger(d) ? d : d.toFixed(1)} day${d === 1 ? "" : "s"}`;
}

/**
 * Share of supply for a buy. The API cuts shares to 4 decimals, so a real but tiny buy can come back as 0:
 * when tokens were bought, show "<0.01%" instead of "0%".
 */
export function formatShareOfSupply(pct: number | null | undefined, tokens: string | null | undefined): string {
  if (pct === 0 && tokens !== null && tokens !== undefined && Number(tokens) > 0) return "<0.01%";
  return formatPct(pct);
}

/** A token price as a plain decimal with 4 significant digits: 4.2271e-8 -> "0.00000004227 HYPE per token". */
export function formatPrice(price: number | null | undefined, symbol: string): string {
  if (price === null || price === undefined || !Number.isFinite(price) || price < 0) return "n/a";
  if (price === 0) return `0 ${symbol} per token`;
  return `${price.toLocaleString("en-US", { maximumSignificantDigits: 4, maximumFractionDigits: 20 })} ${symbol} per token`;
}

/** Whole numbers with thousands separators: "1,234". */
export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return Math.round(n).toLocaleString("en-US");
}

/** "1 holder", "3 holders": a count with its noun in singular or plural. */
export function formatCountOf(n: number | null | undefined, singular: string, plural: string = singular + "s"): string {
  const text = formatCount(n);
  return `${text} ${n !== null && n !== undefined && Math.round(n) === 1 ? singular : plural}`;
}

/**
 * A decimal string amount (as the API returns it) with up to 4 significant digits after the point:
 * "0.014969290294836671" -> "0.01497", "1234.5678" -> "1,234.57", "0" -> "0". Tiny amounts show "<0.000001".
 */
export function formatAmount(value: string | number | null | undefined, unit?: string): string {
  if (value === null || value === undefined || value === "") return "n/a";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "n/a";
  const suffix = unit ? ` ${unit}` : "";
  if (n === 0) return `0${suffix}`;
  const abs = Math.abs(n);
  if (abs < 0.000001) return `<0.000001${suffix}`;
  if (abs >= 1) return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}${suffix}`;
  return `${trimZeros(n.toPrecision(4))}${suffix}`;
}

/** Points: "38.4", "4", "0.5". */
export function formatPoints(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return trimZeros(n.toFixed(2));
}

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/** A price multiple of the launch price: 7.303 -> "×7.30", 12.4 -> "×12.4", 1 -> "×1.00". */
export function formatMultiple(m: number | null | undefined): string {
  if (m === null || m === undefined || !Number.isFinite(m) || m < 0) return "n/a";
  return `×${m >= 10 ? m.toFixed(1) : m.toFixed(2)}`;
}

/**
 * Share of a token's supply, the one formatter for every share on the token page (headline and table), so the
 * two can never disagree. Input is a percentage (0 to 100, up to 4 decimals, as the API returns it).
 * - rounded half down to 2 decimals: 99.985 -> "99.98%", 99.9851 -> "99.99%";
 * - only an exact 100 shows "100%"; anything below is capped at "99.99%";
 * - only an exact 0 of a zero amount shows "0%"; a non-zero share under 0.01% shows "<0.01%". The API floors
 *   shares to 4 decimals, so a tiny balance can arrive as 0: pass `nonZero` when the amount itself is above 0.
 */
export function formatShare(value: number | null | undefined, opts: { nonZero?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a";
  if (value <= 0) return value === 0 && opts.nonZero ? "<0.01%" : "0%";
  if (value >= 100) return "100%";
  const tenThousandths = Math.round(value * 10_000);
  let hundredths = Math.floor(tenThousandths / 100);
  if (tenThousandths % 100 > 50) hundredths += 1; // half down: exactly .xx5 stays at .xx
  if (hundredths >= 10_000) hundredths = 9_999;
  if (hundredths === 0) return "<0.01%";
  return `${trimZeros((hundredths / 100).toFixed(2))}%`;
}

// Forward test (Stage 14): record launch-behavior assessments for new launches now, measure what happened to
// the tokens 7 days later, and compare. Pure logic only (no network, no files), so it can be tested.
//
// Why "forward": the Stage 13 comparison measured patterns and outcomes on the same, already finished
// launches. Here every assessment is frozen before its outcome exists, so the outcome cannot shape it.

import { createHash } from "node:crypto";

export const DAY_MS = 24 * 3600 * 1000;
/** A launch is recorded only once its one-hour early-buyer window has ended (the assessment needs it). */
export const RECORD_MIN_AGE_MS = 3600 * 1000;
/** On the very first run there is no cursor: look back this far before the record cutoff. */
export const FIRST_RUN_LOOKBACK_MS = DAY_MS;
export const MEASURE_AFTER_MS = 7 * DAY_MS;
/** A launch that is still not fully read after this many measure runs is no longer retried. */
export const MAX_MEASURE_ATTEMPTS = 10;
/** A pending launch whose record failed this many times is dropped (and listed in the run log). */
export const MAX_RECORD_ATTEMPTS = 3;
export const MIN_GROUP_SIZE = 30;
export const DEFAULT_MAX_LAUNCHES_PER_DAY = 100;
export const DEFAULT_MONTHLY_CU_BUDGET = 6_000_000;

// ---- Pre-registration (fixed; never edit, see the test that pins its hash) ----------------------------------

export const PREREGISTRATION_DATE = "2026-12-12";
export const PREREGISTRATION = `These definitions were written on ${PREREGISTRATION_DATE}, before any outcome of the forward test existed, and will not be changed. A change would need a new, separately dated pre-registration and new records.

**What is recorded (frozen at record time, never edited):** for each new Montra launch, once it is at least one hour old, the creator's launch-behavior assessment (label, points, confidence, the individual rule results and the scoring config version) and whether the recorded launch itself crossed any rule threshold.

**Groups:**

1. Main: the assessment label at record time.
2. Secondary: whether the recorded launch itself crossed at least one rule threshold.

**Metrics (measured once the record is at least 7 days old, from the token's transfers):**

1. Peak multiple within 7 days: the highest price up to day 7, divided by the launch price.
2. Time to that peak, in minutes after launch.
3. Fall from peak at day 7: the price at day 7 compared with the 7-day peak, in percent.
4. Change from 1 hour to day 7: the price at day 7 compared with the price 1 hour after launch, in percent. This reduces the mechanical link between large early buys and a high early peak.

**Thresholds:** for metrics 3 and 4, the share of launches that fell by more than 50% and by more than 90%.

**Rules for reading the results:**

- Launches whose transfers could not be read to the end, or whose rebuilt price does not match the pool, are counted as "not fully read" and left out of medians and shares.
- A group with fewer than ${MIN_GROUP_SIZE} measured launches is too small to conclude anything.
- The results are observational. They can show whether groups differ, not why, and they say nothing about anyone's intent.`;

export const preregistrationHash = () => createHash("sha256").update(PREREGISTRATION).digest("hex");

// ---- Types -----------------------------------------------------------------------------------------------------

export type Candidate = {
  txHash: string;
  block: number;
  /** Block time of the launch transaction (ISO). */
  time: string;
  /** Wallet that sent the launch transaction (direct) or the contract that called the launcher (via-contract). */
  from: string;
  kind: "direct" | "via-contract";
};

export type PendingItem = Candidate & { attempts: number; lastError?: string };

export type ForwardState = {
  /** Launches with a block time up to this instant have been considered (recorded, pending or skipped). */
  cursorTime: string | null;
  pending: PendingItem[];
  /** Launches recorded per local day (YYYY-MM-DD). */
  recordedPerDay: Record<string, number>;
};

export const emptyForwardState = (): ForwardState => ({ cursorTime: null, pending: [], recordedPerDay: {} });

export type RuleSnapshot = {
  id: string;
  launchesChecked: number;
  launchesWithPattern: number;
  launchesCloseToThreshold: number;
  repeats: boolean;
  points: number;
};

export type ForwardRecord = {
  schema: 1;
  txHash: string;
  token: string;
  creator: string;
  launcherCaller: string | null;
  discovery: Candidate["kind"];
  launchedAt: string;
  recordedAt: string;
  configVersion: string;
  assessment: {
    label: string;
    points: number;
    confidence: string;
    status: "complete" | "partial";
    launchesSelected: number;
    launchesMeasured: number;
  };
  rules: RuleSnapshot[];
  /** The recorded launch's own rule results, or null when the assessment did not measure it. */
  thisLaunch: { status: string; patterns: { rule: string; value: number; closeToThreshold: boolean }[] } | null;
};

export type ForwardOutcome =
  | {
      status: "measured";
      measuredAt: string;
      attempts: number;
      peak7dMultiple: number;
      minutesToPeak7d: number | null;
      price1hMultiple: number;
      price7dMultiple: number;
      fallFromPeak7dPct: number;
      change1hTo7dPct: number;
      transfers: number;
    }
  | { status: "not fully read"; measuredAt: string; attempts: number; reason: string; final: boolean };

// ---- Dates -----------------------------------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, "0");
/** Local calendar day, YYYY-MM-DD (the daily cap is counted per local day). */
export const localDay = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
/** Local calendar month, YYYY-MM (the CU budget is counted per local month). */
export const localMonth = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;

// ---- Settings --------------------------------------------------------------------------------------------------

/** A positive whole number from the environment, or the default (with a note when the value was unusable). */
export function intSetting(raw: string | undefined, fallback: number, name: string): { value: number; note: string | null } {
  if (raw === undefined || raw.trim() === "") return { value: fallback, note: null };
  const n = Number(raw.trim().replace(/[_,]/g, ""));
  if (!Number.isInteger(n) || n < 1) return { value: fallback, note: `${name} is not a positive whole number; using ${fallback}.` };
  return { value: n, note: null };
}

// ---- Record: selection -----------------------------------------------------------------------------------------

/** The record window: after the cursor (or one day before the cutoff on the first run), up to now minus 1 hour. */
export function recordWindow(state: Pick<ForwardState, "cursorTime">, now: Date): { startMs: number; cutoffMs: number } {
  const cutoffMs = now.getTime() - RECORD_MIN_AGE_MS;
  return { startMs: state.cursorTime ? Date.parse(state.cursorTime) : cutoffMs - FIRST_RUN_LOOKBACK_MS, cutoffMs };
}

/**
 * Picks the launches to record from the ones discovered in this run. The window runs from the cursor (or one
 * day before the cutoff on the first run) to the record cutoff (now minus one hour). Launches already known
 * are ignored. The newest ones are kept, up to what is left of today's cap after the pending ones; the rest of
 * the window is skipped for good. Returns the new state (cursor moved to the cutoff) and what was decided.
 */
export function selectCandidates(
  state: ForwardState,
  discovered: readonly Candidate[],
  opts: { now: Date; maxPerDay: number; known: ReadonlySet<string> },
): { state: ForwardState; windowStart: string; cutoff: string; added: Candidate[]; skippedByCap: number; inWindow: number } {
  const { startMs, cutoffMs } = recordWindow(state, opts.now);
  const pendingHashes = new Set(state.pending.map((p) => p.txHash));
  const seen = new Set<string>();
  const inWindow = discovered
    .filter((c) => {
      const t = Date.parse(c.time);
      const h = c.txHash.toLowerCase();
      if (!Number.isFinite(t) || t <= startMs || t > cutoffMs) return false;
      if (opts.known.has(h) || pendingHashes.has(h) || seen.has(h)) return false;
      seen.add(h);
      return true;
    })
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || b.block - a.block);

  const today = state.recordedPerDay[localDay(opts.now)] ?? 0;
  const room = Math.max(0, opts.maxPerDay - today - state.pending.length);
  const added = inWindow.slice(0, room).map((c) => ({ ...c, txHash: c.txHash.toLowerCase() }));
  const cutoff = new Date(cutoffMs).toISOString();
  // The cursor never moves backwards (a clock change must not make old launches eligible again).
  const cursorTime = state.cursorTime && Date.parse(state.cursorTime) > cutoffMs ? state.cursorTime : cutoff;
  return {
    state: { ...state, cursorTime, pending: [...state.pending, ...added.map((c) => ({ ...c, attempts: 0 }))] },
    windowStart: new Date(startMs).toISOString(),
    cutoff,
    added,
    skippedByCap: inWindow.length - added.length,
    inWindow: inWindow.length,
  };
}

/** True when today's cap still allows another record. */
export const capAllowsRecord = (state: ForwardState, now: Date, maxPerDay: number) => (state.recordedPerDay[localDay(now)] ?? 0) < maxPerDay;

export function countRecorded(state: ForwardState, now: Date): ForwardState {
  const day = localDay(now);
  return { ...state, recordedPerDay: { ...state.recordedPerDay, [day]: (state.recordedPerDay[day] ?? 0) + 1 } };
}

// ---- Measure: eligibility and metrics --------------------------------------------------------------------------

/** A record is measured once it (and so its launch) is at least 7 days old, unless it is final already. */
export function isDueForMeasure(record: Pick<ForwardRecord, "recordedAt" | "launchedAt">, outcome: ForwardOutcome | undefined, now: Date): boolean {
  if (outcome?.status === "measured") return false;
  if (outcome?.status === "not fully read" && outcome.final) return false;
  const due = (iso: string) => Date.parse(iso) + MEASURE_AFTER_MS <= now.getTime();
  return due(record.recordedAt) && due(record.launchedAt);
}

/** The parts of a Stage 13 token outcome the forward test reads. */
export type OutcomeInput = {
  status: "complete" | "partial";
  price: {
    check: { status: string };
    horizons: { id: string; status: string; multiple: number | null; peakSoFarMultiple: number | null; minutesToPeakSoFar: number | null }[];
  };
  coverage: { transfersApplied: number; readToChainHead: boolean };
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Turns a token outcome into the pre-registered metrics, or a "not fully read" result with the reason. */
export function forwardOutcome(o: OutcomeInput, prev: ForwardOutcome | undefined, now: Date): ForwardOutcome {
  const attempts = (prev?.attempts ?? 0) + 1;
  const notRead = (reason: string): ForwardOutcome => ({ status: "not fully read", measuredAt: now.toISOString(), attempts, reason, final: attempts >= MAX_MEASURE_ATTEMPTS });
  if (!o.coverage.readToChainHead) return notRead("the token's transfers are not read to the end yet");
  if (o.price.check.status === "differs") return notRead("the rebuilt price does not match the pool's price");
  if (o.status !== "complete") return notRead("the outcome is partial");
  const h1 = o.price.horizons.find((h) => h.id === "1h");
  const d7 = o.price.horizons.find((h) => h.id === "7d");
  if (!h1 || !d7 || h1.status !== "sampled" || d7.status !== "sampled") return notRead("the 7-day sample is not reached yet");
  if (h1.multiple === null || d7.multiple === null || d7.peakSoFarMultiple === null || d7.peakSoFarMultiple <= 0 || h1.multiple <= 0) {
    return notRead("the price is outside Montra's launch range, so it cannot be rebuilt");
  }
  return {
    status: "measured",
    measuredAt: now.toISOString(),
    attempts,
    peak7dMultiple: d7.peakSoFarMultiple,
    minutesToPeak7d: d7.minutesToPeakSoFar,
    price1hMultiple: h1.multiple,
    price7dMultiple: d7.multiple,
    fallFromPeak7dPct: r2(((d7.multiple - d7.peakSoFarMultiple) / d7.peakSoFarMultiple) * 100),
    change1hTo7dPct: r2(((d7.multiple - h1.multiple) / h1.multiple) * 100),
    transfers: o.coverage.transfersApplied,
  };
}

// ---- Usage -----------------------------------------------------------------------------------------------------

export type Usage = {
  months: Record<string, { cu: number; calls: number; runs: number }>;
  runs: { at: string; command: string; cu: number; calls: number; note: string }[];
};
export const emptyUsage = (): Usage => ({ months: {}, runs: [] });
const MAX_RUN_LOG = 200;

export function addUsage(u: Usage, now: Date, command: string, cu: number, calls: number, note: string): Usage {
  const m = localMonth(now);
  const cur = u.months[m] ?? { cu: 0, calls: 0, runs: 0 };
  return {
    months: { ...u.months, [m]: { cu: cur.cu + cu, calls: cur.calls + calls, runs: cur.runs + 1 } },
    runs: [...u.runs, { at: now.toISOString(), command, cu, calls, note }].slice(-MAX_RUN_LOG),
  };
}

/** CU already used this month by the forward test, plus what the current run has used so far. */
export const monthCu = (u: Usage, now: Date, thisRun = 0) => (u.months[localMonth(now)]?.cu ?? 0) + thisRun;

// ---- Report ----------------------------------------------------------------------------------------------------

export const FORBIDDEN_WORDS = /\b(scam|rug|fraud|risky)/i;

type Group = { name: string; records: ForwardRecord[] };

function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
const median = (xs: number[]) => quantile([...xs].sort((a, b) => a - b), 0.5);
const fmtNum = (n: number | null, digits = 1, suffix = "") => (n === null ? "n/a" : `${n.toFixed(digits)}${suffix}`);
const fmtShare = (k: number, n: number) => (n === 0 ? "n/a" : `${k} (${((k / n) * 100).toFixed(0)}%)`);

export type GroupStats = {
  name: string;
  recorded: number;
  measured: number;
  notFullyRead: number;
  waiting: number;
  medianPeak7d: number | null;
  medianMinutesToPeak: number | null;
  medianFall7dPct: number | null;
  fall7dOver50: number;
  fall7dOver90: number;
  medianChange1hTo7dPct: number | null;
  change1hTo7dOver50: number;
  change1hTo7dOver90: number;
};

export function groupStats(g: Group, outcomes: Readonly<Record<string, ForwardOutcome>>): GroupStats {
  const measured = g.records.map((r) => outcomes[r.txHash]).filter((o): o is Extract<ForwardOutcome, { status: "measured" }> => o?.status === "measured");
  const notRead = g.records.filter((r) => outcomes[r.txHash]?.status === "not fully read").length;
  return {
    name: g.name,
    recorded: g.records.length,
    measured: measured.length,
    notFullyRead: notRead,
    waiting: g.records.length - measured.length - notRead,
    medianPeak7d: median(measured.map((o) => o.peak7dMultiple)),
    medianMinutesToPeak: median(measured.map((o) => o.minutesToPeak7d).filter((x): x is number => x !== null)),
    medianFall7dPct: median(measured.map((o) => o.fallFromPeak7dPct)),
    fall7dOver50: measured.filter((o) => o.fallFromPeak7dPct < -50).length,
    fall7dOver90: measured.filter((o) => o.fallFromPeak7dPct < -90).length,
    medianChange1hTo7dPct: median(measured.map((o) => o.change1hTo7dPct)),
    change1hTo7dOver50: measured.filter((o) => o.change1hTo7dPct < -50).length,
    change1hTo7dOver90: measured.filter((o) => o.change1hTo7dPct < -90).length,
  };
}

function groupsBy(records: readonly ForwardRecord[], key: (r: ForwardRecord) => string, order: readonly string[]): Group[] {
  const map = new Map<string, ForwardRecord[]>();
  for (const r of records) map.set(key(r), [...(map.get(key(r)) ?? []), r]);
  const names = [...order.filter((n) => map.has(n)), ...[...map.keys()].filter((n) => !order.includes(n)).sort()];
  return names.map((name) => ({ name, records: map.get(name)! }));
}

const LABEL_ORDER = ["no unusual patterns observed", "some unusual patterns", "several unusual patterns"];
export const thisLaunchGroup = (r: ForwardRecord) =>
  r.thisLaunch === null ? "launch not measured by the assessment" : r.thisLaunch.patterns.length > 0 ? "launch crossed a rule threshold" : "launch crossed no rule threshold";

function table(stats: GroupStats[]): string[] {
  if (stats.length === 0) return [];
  const head = [
    "| Group | Recorded | Measured | Not fully read | Waiting | Median peak (7 days) | Median minutes to peak | Median fall from peak at day 7 | Fell >50% from peak | Fell >90% from peak | Median change 1 h to day 7 | Fell >50% from 1 h | Fell >90% from 1 h |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  return [
    ...head,
    ...stats.map((s) =>
      [
        s.name,
        s.recorded,
        s.measured,
        s.notFullyRead,
        s.waiting,
        s.medianPeak7d === null ? "n/a" : `×${s.medianPeak7d.toFixed(2)}`,
        fmtNum(s.medianMinutesToPeak),
        fmtNum(s.medianFall7dPct, 1, "%"),
        fmtShare(s.fall7dOver50, s.measured),
        fmtShare(s.fall7dOver90, s.measured),
        fmtNum(s.medianChange1hTo7dPct, 1, "%"),
        fmtShare(s.change1hTo7dOver50, s.measured),
        fmtShare(s.change1hTo7dOver90, s.measured),
      ].join(" | "),
    ).map((row) => `| ${row} |`),
  ];
}

function sizeNotes(stats: GroupStats[]): string[] {
  const small = stats.filter((s) => s.measured < MIN_GROUP_SIZE);
  if (stats.length === 0) return ["No launches have been recorded yet."];
  if (small.length === 0) return [`Every group has at least ${MIN_GROUP_SIZE} measured launches.`];
  return [
    `**The sample is too small to conclude anything** for: ${small.map((s) => `"${s.name}" (${s.measured} measured)`).join(", ")}. A group needs at least ${MIN_GROUP_SIZE} measured launches.`,
  ];
}

const range = (xs: string[]) => {
  const s = xs.filter(Boolean).sort();
  return s.length ? `${s[0].slice(0, 16).replace("T", " ")} to ${s[s.length - 1].slice(0, 16).replace("T", " ")} UTC` : "none yet";
};

/** The whole docs/forward-test.md: pre-registration (verbatim) and the current results. */
export function buildReport(records: readonly ForwardRecord[], outcomes: Readonly<Record<string, ForwardOutcome>>, now: Date): string {
  const main = groupsBy(records, (r) => r.assessment.label, LABEL_ORDER).map((g) => groupStats(g, outcomes));
  const second = groupsBy(records, thisLaunchGroup, ["launch crossed no rule threshold", "launch crossed a rule threshold"]).map((g) => groupStats(g, outcomes));
  const all = groupStats({ name: "All launches", records: [...records] }, outcomes);
  const measuredRecords = records.filter((r) => outcomes[r.txHash]?.status === "measured");
  const versions = [...new Set(records.map((r) => r.configVersion))].sort();

  const lines = [
    "# Forward test: launch behavior and what happened afterwards",
    "",
    "Pion records the launch-behavior assessment of new Montra launches as they happen, then measures each",
    "token's price 7 days later with the Stage 13 outcome code. Each assessment is frozen before its outcome",
    "exists, so the outcome cannot shape it. Run it with `npm run forward -- record | measure | report`",
    "(see the README).",
    "",
    "This is an observational comparison. It can show whether groups of launches differ afterwards, not why,",
    "and it does not show anyone's intent.",
    "",
    `## Pre-registration (fixed on ${PREREGISTRATION_DATE})`,
    "",
    PREREGISTRATION,
    "",
    `Fingerprint of the text above (SHA-256): \`${preregistrationHash()}\``,
    "",
    "## Results",
    "",
    `Generated ${now.toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "",
    `- Launches recorded: ${all.recorded} (launched ${range(records.map((r) => r.launchedAt))}).`,
    `- Measured: ${all.measured} (launched ${range(measuredRecords.map((r) => r.launchedAt))}).`,
    `- Not fully read: ${all.notFullyRead}. Waiting for day 7 or a retry: ${all.waiting}.`,
    `- Scoring config versions in the records: ${versions.length ? versions.join(", ") : "none yet"}.`,
    "",
    "### By assessment label at record time (main groups)",
    "",
    ...table(main),
    ...(main.length ? [""] : []),
    ...sizeNotes(main),
    "",
    "### By the recorded launch's own rule results (secondary groups)",
    "",
    ...table(second),
    ...(second.length ? [""] : []),
    ...sizeNotes(second),
    "",
    "### All launches",
    "",
    ...table([all]),
    "",
    "## How to read this",
    "",
    "- Shares and medians use measured launches only. \"Not fully read\" launches are counted but left out.",
    "- A fall from the 7-day peak is limited by Montra's price floor: the price cannot go below the launch price,",
    "  so a fall of more than 90% needs a peak above ×10. The change from 1 hour to day 7 is not tied to the early",
    "  peak in the same way.",
    "- Launches are recorded newest first, up to a daily cap, so busy hours are sampled more thinly than quiet ones.",
    "- The assessment describes the creator's recent launches, not only the recorded one; the secondary groups use",
    "  the recorded launch's own rule results.",
    "- Prices are in HYPE, not USD. Nothing here is a judgment about any person; differences between groups are",
    "  observations, not proof of intent.",
    "",
  ];
  return lines.join("\n");
}

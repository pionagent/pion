// Forward test (Stage 14): record launch-behavior assessments now, measure outcomes 7 days later. Read-only.
//
//   npm run forward -- record    discover new Montra launches (at least 1 hour old) and freeze one record each
//   npm run forward -- measure   compute the pre-registered outcomes for records at least 7 days old
//   npm run forward -- report    write docs/forward-test.md from the records and outcomes (no network)
//
// Settings (environment, e.g. .env.local): FORWARD_MAX_LAUNCHES_PER_DAY (default 100, per local day),
// FORWARD_MONTHLY_CU_BUDGET (default 6,000,000 compute units per local month, recording stops beyond it).
// Files live in .cache/forward/ (git-ignored). Every command is safe to run again: records are keyed by the
// launch transaction, the cursor and pending list are saved before any record is made, and outcomes are
// stored separately from the frozen records.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { getPublicClient, isRpcConfigured } from "@/lib/chain";
import { appendRecord, readOutcomes, readRecords, readState, readUsage, writeOutcomes, writeState, writeUsage } from "@/lib/forward/files";
import {
  addUsage,
  buildReport,
  capAllowsRecord,
  countRecorded,
  DEFAULT_MAX_LAUNCHES_PER_DAY,
  DEFAULT_MONTHLY_CU_BUDGET,
  forwardOutcome,
  intSetting,
  isDueForMeasure,
  localDay,
  MAX_MEASURE_ATTEMPTS,
  MAX_RECORD_ATTEMPTS,
  monthCu,
  recordWindow,
  selectCandidates,
  type Candidate,
  type ForwardRecord,
  type ForwardState,
} from "@/lib/forward/forward";
import { installRpcMeter, MeterStop, type Meter } from "@/lib/forward/rpc-meter";
import { getCreatorBehavior, type CreatorBehaviorResult } from "@/lib/tools/creator-behavior";
import { launcherInternalCalls } from "@/lib/tools/launch-discovery";
import { loadLaunchRecord } from "@/lib/tools/launches";
import { LAUNCHPADS } from "@/lib/tools/launchpads";
import { getTokenOutcome } from "@/lib/tools/token-outcomes";

const MAX_DISCOVERY_PAGES = 10; // 10,000 direct launch transactions, several days of launches
const BEHAVIOR_TRIES = 3; // the assessment is asked again while it reports "call again to continue"
const MEASURE_MAX_PAGES = 20;

const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
const safe = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/https?:\/\/\S+/g, "[url]").slice(0, 200);

const command = process.argv[2];
const maxPerDay = intSetting(process.env.FORWARD_MAX_LAUNCHES_PER_DAY, DEFAULT_MAX_LAUNCHES_PER_DAY, "FORWARD_MAX_LAUNCHES_PER_DAY");
const budget = intSetting(process.env.FORWARD_MONTHLY_CU_BUDGET, DEFAULT_MONTHLY_CU_BUDGET, "FORWARD_MONTHLY_CU_BUDGET");
for (const n of [maxPerDay.note, budget.note]) if (n) log(n);

if (!["record", "measure", "report"].includes(command ?? "")) {
  console.log("Usage: npm run forward -- record | measure | report");
  process.exit(1);
}

// ---- report (no network) ---------------------------------------------------------------------------------------

if (command === "report") {
  const records = readRecords();
  const outcomes = readOutcomes();
  const out = path.join(process.cwd(), "docs", "forward-test.md");
  writeFileSync(out, buildReport(records, outcomes, new Date()));
  log(`Wrote docs/forward-test.md: ${records.length} records, ${Object.values(outcomes).filter((o) => o.status === "measured").length} measured.`);
  process.exit(0);
}

if (!isRpcConfigured) {
  log("ELYSIUM_RPC_URL is not set.");
  process.exit(1);
}

const startedAt = new Date();
let usage = readUsage();
const usedBefore = monthCu(usage, startedAt);
// Recording stops at the monthly budget; measuring is cheap and keeps going, but is still counted.
const ceiling = command === "record" ? Math.max(0, budget.value - usedBefore) : Number.MAX_SAFE_INTEGER;
const meter: Meter = installRpcMeter({ cuCeiling: ceiling });

function finish(note: string, code = 0): never {
  meter.uninstall();
  usage = addUsage(usage, new Date(), command!, meter.cu, meter.calls, note);
  writeUsage(usage);
  const month = monthCu(usage, new Date());
  log(`${note}`);
  log(`This run: ${meter.calls} calls, about ${meter.cu.toLocaleString("en-US")} CU (estimated from Alchemy's CU per method). This month: ${month.toLocaleString("en-US")} of ${budget.value.toLocaleString("en-US")} CU.`);
  process.exit(code);
}

// ---- record ----------------------------------------------------------------------------------------------------

type DirectRow = { hash: string; from: string; blockNum: string; metadata?: { blockTimestamp?: string } };

/** Direct launch transactions (newest first) back to the window start, plus launches made through a contract. */
async function discover(startMs: number): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const pad of LAUNCHPADS) {
    let pageKey: string | undefined;
    for (let page = 0; page < MAX_DISCOVERY_PAGES; page++) {
      const res = (await getPublicClient().request({
        method: "alchemy_getAssetTransfers" as "eth_chainId",
        params: [
          { fromBlock: "0x0", toBlock: "latest", toAddress: pad.launcher, category: ["external"], order: "desc", maxCount: "0x3e8", withMetadata: true, ...(pageKey ? { pageKey } : {}) },
        ] as unknown as undefined,
      })) as unknown as { transfers: DirectRow[]; pageKey?: string };
      for (const t of res.transfers) {
        const time = t.metadata?.blockTimestamp;
        if (time) out.push({ txHash: t.hash.toLowerCase(), block: Number(BigInt(t.blockNum)), time, from: t.from.toLowerCase(), kind: "direct" });
      }
      const oldest = res.transfers.at(-1)?.metadata?.blockTimestamp;
      pageKey = res.pageKey;
      if (!pageKey || (oldest && Date.parse(oldest) <= startMs)) break;
      if (page === MAX_DISCOVERY_PAGES - 1) log(`Discovery stopped after ${MAX_DISCOVERY_PAGES} pages; older launches in the window are skipped.`);
    }
  }
  for (const c of await launcherInternalCalls({ calls: 0 })) {
    if (c.timestamp && Date.parse(c.timestamp) > startMs) {
      out.push({ txHash: c.txHash.toLowerCase(), block: c.block, time: c.timestamp, from: c.caller.toLowerCase(), kind: "via-contract" });
    }
  }
  return out;
}

function freeze(c: Candidate, rec: { token: string; txFrom: string; launcherCaller?: string | null }, b: CreatorBehaviorResult, now: Date): ForwardRecord {
  const own = b.launches.find((l) => l.txHash.toLowerCase() === c.txHash);
  return {
    schema: 1,
    txHash: c.txHash,
    token: rec.token,
    creator: rec.txFrom,
    launcherCaller: rec.launcherCaller ?? null,
    discovery: c.kind,
    launchedAt: c.time,
    recordedAt: now.toISOString(),
    configVersion: b.configVersion,
    assessment: {
      label: b.assessment.label,
      points: b.assessment.points,
      confidence: b.assessment.confidence,
      status: b.status,
      launchesSelected: b.coverage.launchesSelected,
      launchesMeasured: b.coverage.launchesMeasured,
    },
    rules: b.rules.map((r) => ({
      id: r.id,
      launchesChecked: r.launchesChecked,
      launchesWithPattern: r.launchesWithPattern,
      launchesCloseToThreshold: r.launchesCloseToThreshold,
      repeats: r.repeats,
      points: r.points,
    })),
    thisLaunch:
      own && (own.status === "measured" || own.status === "partial")
        ? { status: own.status, patterns: own.patterns.map((p) => ({ rule: p.rule, value: p.value, closeToThreshold: p.closeToThreshold })) }
        : null,
  };
}

async function record(): Promise<never> {
  if (ceiling <= 0) finish(`Recording skipped: this month's forward-test usage (${usedBefore.toLocaleString("en-US")} CU) has reached FORWARD_MONTHLY_CU_BUDGET.`);
  let state: ForwardState = readState();
  const known = new Set(readRecords().map((r) => r.txHash.toLowerCase()));
  // Drop pending launches that a previous, interrupted run already recorded.
  state = { ...state, pending: state.pending.filter((p) => !known.has(p.txHash)) };
  let now = new Date();
  let discovered = 0;
  let skippedByCap = 0;

  try {
    const room = maxPerDay.value - (state.recordedPerDay[localDay(now)] ?? 0) - state.pending.length;
    if (room > 0) {
      const { startMs } = recordWindow(state, now);
      const found = await discover(startMs);
      const sel = selectCandidates(state, found, { now, maxPerDay: maxPerDay.value, known });
      state = sel.state;
      writeState(state); // cursor and pending are saved together, before any record is made
      discovered = sel.inWindow;
      skippedByCap = sel.skippedByCap;
      log(`Window ${sel.windowStart.slice(0, 16)} to ${sel.cutoff.slice(0, 16)} UTC: ${sel.inWindow} new launches, ${sel.added.length} queued, ${sel.skippedByCap} skipped by the daily cap.`);
    } else {
      log(`Today's cap (${maxPerDay.value}) is already used or reserved by pending launches; no new discovery.`);
    }
  } catch (err) {
    if (err instanceof MeterStop) finish(`Stopped during discovery: ${err.message}. Nothing was lost; run again later.`);
    finish(`Discovery failed: ${safe(err)}. Nothing was changed; run again later.`, 1);
  }

  let recorded = 0;
  const dropped: string[] = [];
  for (const item of [...state.pending].sort((a, b) => Date.parse(b.time) - Date.parse(a.time))) {
    now = new Date();
    if (!capAllowsRecord(state, now, maxPerDay.value)) {
      log("Today's cap is reached; the remaining pending launches wait for the next run.");
      break;
    }
    const before = meter.cu;
    try {
      const rec = await loadLaunchRecord({ calls: 0 }, item.txHash);
      if (rec.kind !== "launch") {
        dropped.push(`${item.txHash.slice(0, 10)}: not a launch (${rec.reason})`);
        state = { ...state, pending: state.pending.filter((p) => p.txHash !== item.txHash) };
        writeState(state);
        continue;
      }
      let b = await getCreatorBehavior(rec.txFrom, { now: now.getTime() });
      for (let t = 1; t < BEHAVIOR_TRIES && b.status === "partial"; t++) b = await getCreatorBehavior(rec.txFrom, { now: now.getTime() });
      // A request refused by the meter part-way would leave a degraded assessment: never freeze that.
      if (meter.stopReason) throw new MeterStop(meter.stopReason);
      const appended = appendRecord(freeze(item, rec, b, new Date()));
      if (appended) {
        state = countRecorded(state, now);
        recorded++;
      }
      state = { ...state, pending: state.pending.filter((p) => p.txHash !== item.txHash) };
      writeState(state);
      log(`Recorded ${rec.token.slice(0, 10)}: ${b.assessment.label} (${b.status}), about ${(meter.cu - before).toLocaleString("en-US")} CU.`);
    } catch (err) {
      if (err instanceof MeterStop || meter.stopReason) {
        writeState(state);
        finish(`Stopped: ${meter.stopReason ?? safe(err)}. Recorded ${recorded}; ${state.pending.length} launches stay pending for the next run.`);
      }
      const attempts = item.attempts + 1;
      if (attempts >= MAX_RECORD_ATTEMPTS) {
        dropped.push(`${item.txHash.slice(0, 10)}: ${safe(err)}`);
        state = { ...state, pending: state.pending.filter((p) => p.txHash !== item.txHash) };
      } else {
        state = { ...state, pending: state.pending.map((p) => (p.txHash === item.txHash ? { ...p, attempts, lastError: safe(err) } : p)) };
      }
      writeState(state);
      log(`Could not record ${item.txHash.slice(0, 10)} (attempt ${attempts} of ${MAX_RECORD_ATTEMPTS}): ${safe(err)}`);
    }
  }
  for (const d of dropped) log(`Dropped ${d}`);
  finish(`Record finished: ${recorded} recorded, ${discovered} new in the window, ${skippedByCap} skipped by the daily cap, ${state.pending.length} pending, ${dropped.length} dropped.`);
}

// ---- measure ---------------------------------------------------------------------------------------------------

async function measure(): Promise<never> {
  const records = readRecords();
  let outcomes = readOutcomes();
  const now = new Date();
  const due = records.filter((r) => isDueForMeasure(r, outcomes[r.txHash], now));
  log(`${due.length} of ${records.length} records are due for measuring.`);
  let measured = 0;
  let notRead = 0;
  for (const r of due) {
    try {
      const rec = await loadLaunchRecord({ calls: 0 }, r.txHash);
      if (rec.kind !== "launch") throw new Error(`not a launch (${rec.reason})`);
      const o = await getTokenOutcome(rec, { earlyBuyers: "skip", checkPrice: true, maxPages: MEASURE_MAX_PAGES });
      const fo = forwardOutcome(o, outcomes[r.txHash], new Date());
      outcomes = { ...outcomes, [r.txHash]: fo };
      if (fo.status === "measured") measured++;
      else notRead++;
    } catch (err) {
      if (err instanceof MeterStop || meter.stopReason) {
        writeOutcomes(outcomes);
        finish(`Stopped: ${meter.stopReason ?? safe(err)}. Measured ${measured}; run again later.`);
      }
      const prev = outcomes[r.txHash];
      const attempts = (prev?.attempts ?? 0) + 1;
      outcomes = { ...outcomes, [r.txHash]: { status: "not fully read", measuredAt: new Date().toISOString(), attempts, reason: `could not be read (${safe(err)})`, final: attempts >= MAX_MEASURE_ATTEMPTS } };
      notRead++;
    }
    writeOutcomes(outcomes);
  }
  finish(`Measure finished: ${measured} measured, ${notRead} not fully read (retried on the next run unless final).`);
}

await (command === "record" ? record() : measure());

// Outcome survey: what happened to Montra launches after the launch (Stage 13). Read-only; RPC only; no AI.
//
// Run from the project root:
//   node --env-file=.env.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//        --import ./scripts/register-alias.mjs scripts/survey-outcomes.mts [--estimate]
//
// Phases (each saved under .cache/survey/, git-ignored, so a stopped run resumes without repeating work):
//   1. random    outcomes for the 100 launches of the Stage 9 sample (sample rows in rows.json), with their
//                early buyers (already cached by Stage 9) and the Stage 10 launch-behavior patterns.
//   2. scan      a cheap pass over SCAN_SIZE more launches, picked at random (fixed seed) from the launches older
//                than 8 days that are not in the Stage 9 sample: one receipt plus one transfer page each, no early
//                buyers, no price check. The rebuilt price path gives each launch's peak and fall from peak.
//                The scan is also a second, larger random sample for the price numbers alone.
//   3. targeted  full outcomes (early buyers, price check, more pages) for 100 scanned launches chosen for their
//                extremes: the 50 highest peaks, then the 50 largest falls from peak among the rest.
//   Then outcomes-report.json: the comparisons used in docs/base-rates.md.
//
// Budget: every HTTP request is counted with Alchemy's compute units per method, throttled below the free plan's
// 300 CU/s, retried with backoff on 429/5xx, and the run stops cleanly (after saving) on a quota error or at the
// call cap. Never prints the RPC URL.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isRpcConfigured } from "@/lib/chain";
import { evaluateLaunch, type LaunchFacts } from "@/lib/scoring/launch-behavior";
import { getEarlyBuyers, type EarlyBuyersResult } from "@/lib/tools/early-buyers";
import { cacheDir } from "@/lib/tools/json-store";
import { sharePct, type LaunchRecord } from "@/lib/tools/launch-parse";
import { loadLaunchRecord } from "@/lib/tools/launches";
import { getTokenOutcome, type TokenOutcome } from "@/lib/tools/token-outcomes";

const OUT = path.join(cacheDir(), "survey");
const CALL_CAP = 5800; // hard cap for this survey, across resumed runs (the task allows 6,000)
const TARGETED_RESERVE = 2200; // the scan stops early when fewer calls than this would be left for phase 3
const WORST_CASE_TARGETED = 90; // 20 transfer pages + early buyers (up to about 65) + receipt + price check
const SCAN_SIZE = 1200;
const TARGETED_PEAKS = 50;
const TARGETED_FALLS = 50;
const MIN_AGE_DAYS = 8; // older than the longest horizon (7 days), so every horizon is final
const CU_PER_SECOND = 250;
const SEED = 20261212;
const DAY_MS = 24 * 3600 * 1000;

// Alchemy compute units per method (alchemy.com/docs/reference/compute-unit-costs, read 2026-12-11).
const CU: Record<string, number> = {
  alchemy_getAssetTransfers: 120,
  eth_getTransactionByHash: 20,
  eth_getTransactionReceipt: 20,
  eth_call: 26,
  eth_blockNumber: 10,
  eth_getCode: 20,
};
const cuOf = (method: string) => CU[method] ?? 26;
const ESTIMATE = process.argv.includes("--estimate");

// ---- Budget, throttle, retries (same pattern as survey-base-rates.mts) -------------------------------------

type State = { calls: number; cu: number; byMethod: Record<string, number>; retries: number; runs: number; elapsedMs: number };
mkdirSync(OUT, { recursive: true });
const statePath = path.join(OUT, "outcomes-state.json");
const state: State = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, "utf8"))
  : { calls: 0, cu: 0, byMethod: {}, retries: 0, runs: 0, elapsedMs: 0 };
const saveState = () => writeFileSync(statePath, JSON.stringify(state, null, 1));

class StopSurvey extends Error {}
let stopReason: string | null = null;

let bucket = CU_PER_SECOND;
let bucketAt = Date.now();
async function takeCu(cu: number) {
  for (;;) {
    const now = Date.now();
    bucket = Math.min(CU_PER_SECOND, bucket + ((now - bucketAt) / 1000) * CU_PER_SECOND);
    bucketAt = now;
    if (bucket >= cu) {
      bucket -= cu;
      return;
    }
    await new Promise((r) => setTimeout(r, Math.ceil(((cu - bucket) / CU_PER_SECOND) * 1000)));
  }
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  let methods: string[] = ["unknown"];
  try {
    const body = JSON.parse(String(init?.body ?? "null"));
    methods = (Array.isArray(body) ? body : [body]).map((b: { method?: string }) => b?.method ?? "unknown");
  } catch {
    // not JSON-RPC
  }
  const cu = methods.reduce((s, m) => s + cuOf(m), 0);
  for (let attempt = 0; ; attempt++) {
    if (stopReason) throw new StopSurvey(stopReason);
    if (state.calls + 1 > CALL_CAP) {
      stopReason = `call cap of ${CALL_CAP} reached`;
      throw new StopSurvey(stopReason);
    }
    await takeCu(cu);
    state.calls++;
    state.cu += cu;
    for (const m of methods) state.byMethod[m] = (state.byMethod[m] ?? 0) + 1;
    let res: Response;
    try {
      res = await realFetch(input, init);
    } catch (err) {
      if (attempt >= 4) throw err;
      state.retries++;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    if (res.status === 402 || res.status === 401 || res.status === 403) {
      stopReason = `provider refused requests (HTTP ${res.status}); quota or access problem`;
      throw new StopSurvey(stopReason);
    }
    if (res.status === 429 || res.status >= 500) {
      const text = await res.clone().text().catch(() => "");
      if (/monthly|capacity|quota|exceeded your/i.test(text)) {
        stopReason = `provider quota reached (HTTP ${res.status})`;
        throw new StopSurvey(stopReason);
      }
      if (attempt >= 5) {
        stopReason = `HTTP ${res.status} after ${attempt + 1} attempts; stopping to protect the quota`;
        throw new StopSurvey(stopReason);
      }
      state.retries++;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt + Math.random() * 500));
      continue;
    }
    return res;
  }
};

// ---- Helpers -----------------------------------------------------------------------------------------------

const load = <T,>(file: string): T | null => (existsSync(path.join(OUT, file)) ? (JSON.parse(readFileSync(path.join(OUT, file), "utf8")) as T) : null);
const save = (file: string, data: unknown) => writeFileSync(path.join(OUT, file), JSON.stringify(data, null, 1));
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/https?:\/\/\S+/g, "[url]").slice(0, 200);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Number((sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)).toFixed(2));
}

type PopRow = { hash: string; block: number; time: string | null; from: string; kind: "direct" | "via-contract" };
type SampleRow = { token: string; txHash: string; launchedAt: string | null };

/** The parts of one outcome the analysis uses. */
type OutcomeRow = {
  group: "random" | "targeted";
  selection: string;
  token: string;
  txHash: string;
  launchedAt: string;
  status: TokenOutcome["status"];
  transfers: number;
  peakMultiple: number | null;
  minutesToPeak: number | null;
  nowMultiple: number | null;
  changeFromPeakPct: number | null;
  horizons: Record<string, number | null>;
  boughtAtPeakPct: number | null;
  boughtNowPct: number | null;
  stillHeldPctOfPeak: number | null;
  creatorSoldPct: number | null;
  earlyBuyers: number | null;
  earlyBuyersBoughtPct: number | null;
  earlyBuyersSoldPct: number | null;
  earlyBuyersSoldPctOfTheirBuys: number | null;
  priceCheck: string;
  patterns: string[];
  patternsMeasured: boolean;
  rpcCalls: number;
};

type ScanRow =
  | { txHash: string; token: string; launchedAt: string; status: TokenOutcome["status"]; transfers: number; peakMultiple: number | null; nowMultiple: number | null; changeFromPeakPct: number | null }
  | { txHash: string; skipped: string };

function factsOf(rec: LaunchRecord, eb: EarlyBuyersResult): LaunchFacts {
  return {
    token: rec.token,
    txHash: rec.txHash,
    launchedAt: null,
    discoveryPath: "survey",
    status: eb.status === "complete" ? "measured" : "partial",
    note: null,
    creatorFirstBuyPct: sharePct(BigInt(rec.creatorFirstBuyTokensRaw), BigInt(rec.mintedSupplyRaw)),
    earlyBuyers: eb.counts.earlyBuyers,
    otherBuyers: eb.counts.otherBuyers,
    linkedToCreatorCount: eb.counts.linkedToCreator,
    linkedToCreatorPct: eb.sharesOfSupplyPct.linkedToCreator ?? 0,
    fundedByCreatorCount: eb.counts.fundedByCreator,
    sharesCreatorFunderCount: eb.counts.sharingCreatorFunder,
    signedByCreatorCount: eb.counts.boughtInTransactionSignedByCreator,
    launchOrNextBlockPct: eb.sharesOfSupplyPct.launchOrNextBlockBuyers ?? 0,
    allEarlyBuyersPct: eb.sharesOfSupplyPct.allEarlyBuyers ?? 0,
  };
}

async function record(txHash: string): Promise<LaunchRecord | string> {
  const r = await loadLaunchRecord({ calls: 0 }, txHash);
  if (r.kind !== "launch") return `not a launch (${r.reason})`;
  if (r.tokenIsCurrency0) return "token is the pool's first currency";
  return r;
}

/** Full outcome with early buyers and the Stage 10 patterns. */
async function fullRow(txHash: string, group: OutcomeRow["group"], selection: string): Promise<OutcomeRow | { txHash: string; skipped: string }> {
  const before = state.calls;
  const rec = await record(txHash);
  if (typeof rec === "string") return { txHash, skipped: rec };
  const o = await getTokenOutcome(rec, { earlyBuyers: "compute", checkPrice: true, maxPages: 20 });
  let patterns: string[] = [];
  let measured = false;
  try {
    const eb = await getEarlyBuyers({ token: rec.token, txHash: rec.txHash, blockNumber: rec.blockNumber, txFrom: rec.txFrom, mintedSupplyRaw: rec.mintedSupplyRaw });
    patterns = evaluateLaunch(factsOf(rec, eb)).map((h) => h.rule);
    measured = true;
  } catch (err) {
    if (err instanceof StopSurvey) throw err;
  }
  const eb = o.earlyBuyers.status === "computed" ? o.earlyBuyers : null;
  return {
    group,
    selection,
    token: o.token,
    txHash: rec.txHash,
    launchedAt: o.launch.launchedAt,
    status: o.status,
    transfers: o.coverage.transfersApplied,
    peakMultiple: o.price.peakMultiple,
    minutesToPeak: o.price.minutesFromLaunchToPeak,
    nowMultiple: o.price.nowMultiple,
    changeFromPeakPct: o.price.changeFromPeakPct,
    horizons: Object.fromEntries(o.price.horizons.map((h) => [h.id, h.multiple])),
    boughtAtPeakPct: o.supply.boughtAtPeakPctOfSupply,
    boughtNowPct: o.supply.boughtNowPctOfSupply,
    stillHeldPctOfPeak: o.supply.stillHeldPctOfPeak,
    creatorSoldPct: o.creator.soldPctOfSupply,
    earlyBuyers: eb?.buyers ?? null,
    earlyBuyersBoughtPct: eb?.boughtPctOfSupply ?? null,
    earlyBuyersSoldPct: eb?.soldPctOfSupply ?? null,
    earlyBuyersSoldPctOfTheirBuys: eb?.soldPctOfTheirBuys ?? null,
    priceCheck: o.price.check.status,
    patterns,
    patternsMeasured: measured,
    rpcCalls: state.calls - before,
  };
}

// ---- Plan and estimate -------------------------------------------------------------------------------------

const sample = (load<SampleRow[]>("rows.json") ?? []).filter((r) => r.txHash);
const pop = load<PopRow[]>("population.json") ?? [];
if (sample.length === 0 || pop.length === 0) {
  console.log("Missing .cache/survey/rows.json or population.json: run scripts/survey-base-rates.mts first.");
  process.exit(1);
}

const sampleHashes = new Set(sample.map((r) => r.txHash.toLowerCase()));
const cutoff = Date.now() - MIN_AGE_DAYS * DAY_MS;
const eligible = pop.filter((p) => p.time && Date.parse(p.time) < cutoff && !sampleHashes.has(p.hash.toLowerCase()));
const rand = rng(SEED);
const shuffled = eligible.map((p) => ({ p, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.p);
// Saved on the first run, so a resumed run (with a later "now") scans the same launches.
const scanList = load<PopRow[]>("outcomes-scan-list.json") ?? shuffled.slice(0, SCAN_SIZE);
if (!ESTIMATE && !existsSync(path.join(OUT, "outcomes-scan-list.json"))) save("outcomes-scan-list.json", scanList);

const randomRows = load<(OutcomeRow | { txHash: string; skipped: string })[]>("outcomes-random.json") ?? [];
const scanRows = load<ScanRow[]>("outcomes-scan.json") ?? [];
const targetedRows = load<(OutcomeRow | { txHash: string; skipped: string })[]>("outcomes-targeted.json") ?? [];

// Expected calls: random launches have cached receipts and early buyers (about 2 calls: a transfer page and the
// price check); scanned launches need a receipt and one page (2 calls); targeted ones add early buyers (about 9
// calls at the Stage 9 median), the price check and sometimes more pages (about 13 in all).
const left = { random: sample.length - randomRows.length, scan: scanList.length - scanRows.length, targeted: TARGETED_PEAKS + TARGETED_FALLS - targetedRows.length };
const est = {
  calls: left.random * 2 + left.scan * 2 + left.targeted * 13,
  cu: left.random * (120 + 26) + left.scan * (20 + 120) + left.targeted * (20 + 120 * 2 + 26 + 9 * 70),
};
console.log(`Outcome survey. Launches older than ${MIN_AGE_DAYS} days in the population: ${eligible.length} (Stage 9 sample excluded).`);
console.log(`Left to do: ${left.random} random, ${left.scan} scanned, ${left.targeted} targeted.`);
console.log(`Estimate: about ${est.calls} calls and ${(est.cu / 1e6).toFixed(2)}M CU (free plan: 30M CU per month). Hard cap: ${CALL_CAP} calls; used so far: ${state.calls} calls, ${(state.cu / 1e6).toFixed(3)}M CU.`);
if (ESTIMATE) process.exit(0);
if (!isRpcConfigured) {
  console.log("ELYSIUM_RPC_URL is not set.");
  process.exit(1);
}

// ---- Run ---------------------------------------------------------------------------------------------------

const started = Date.now();
state.runs++;
const finish = (note: string) => {
  state.elapsedMs += Date.now() - started;
  saveState();
  save("outcomes-random.json", randomRows);
  save("outcomes-scan.json", scanRows);
  save("outcomes-targeted.json", targetedRows);
  console.log(`${note} Calls: ${state.calls} (${(state.cu / 1e6).toFixed(3)}M CU), retries: ${state.retries}.`);
};

try {
  // Phase 1: the Stage 9 random sample.
  for (const r of sample.slice(randomRows.length)) {
    try {
      randomRows.push(await fullRow(r.txHash, "random", "Stage 9 sample"));
    } catch (err) {
      if (err instanceof StopSurvey) throw err;
      randomRows.push({ txHash: r.txHash, skipped: errText(err) });
    }
    if (randomRows.length % 10 === 0) {
      save("outcomes-random.json", randomRows);
      saveState();
      console.log(`random ${randomRows.length}/${sample.length}, calls ${state.calls}`);
    }
  }
  save("outcomes-random.json", randomRows);

  // Phase 2: cheap scan.
  for (const p of scanList.slice(scanRows.length)) {
    if (state.calls + TARGETED_RESERVE >= CALL_CAP) {
      console.log(`Scan stopped at ${scanRows.length} launches to keep ${TARGETED_RESERVE} calls for the targeted phase.`);
      break;
    }
    try {
      const rec = await record(p.hash);
      if (typeof rec === "string") scanRows.push({ txHash: p.hash, skipped: rec });
      else {
        const o = await getTokenOutcome(rec, { earlyBuyers: "skip", checkPrice: false, maxPages: 1 });
        scanRows.push({
          txHash: rec.txHash,
          token: o.token,
          launchedAt: o.launch.launchedAt,
          status: o.status,
          transfers: o.coverage.transfersApplied,
          peakMultiple: o.price.peakMultiple,
          nowMultiple: o.price.nowMultiple,
          changeFromPeakPct: o.price.changeFromPeakPct,
        });
      }
    } catch (err) {
      if (err instanceof StopSurvey) throw err;
      scanRows.push({ txHash: p.hash, skipped: errText(err) });
    }
    if (scanRows.length % 50 === 0) {
      save("outcomes-scan.json", scanRows);
      saveState();
      console.log(`scan ${scanRows.length}/${scanList.length}, calls ${state.calls}`);
    }
  }
  save("outcomes-scan.json", scanRows);

  // Phase 3: targeted extremes, chosen from the scan (fixed once phase 3 starts, so a resumed run keeps them).
  type Pick = { txHash: string; selection: string };
  let picks = load<Pick[]>("outcomes-targeted-picks.json");
  if (!picks) {
    const measured = scanRows.filter((r): r is Extract<ScanRow, { token: string }> => "token" in r && r.peakMultiple !== null);
    const byPeak = [...measured].sort((a, b) => (b.peakMultiple ?? 0) - (a.peakMultiple ?? 0)).slice(0, TARGETED_PEAKS);
    const taken = new Set(byPeak.map((r) => r.txHash));
    const byFall = measured
      .filter((r) => !taken.has(r.txHash) && r.changeFromPeakPct !== null)
      .sort((a, b) => (a.changeFromPeakPct ?? 0) - (b.changeFromPeakPct ?? 0))
      .slice(0, TARGETED_FALLS);
    picks = [
      ...byPeak.map((r) => ({ txHash: r.txHash, selection: `highest peak in scan (×${r.peakMultiple?.toFixed(2)})` })),
      ...byFall.map((r) => ({ txHash: r.txHash, selection: `largest fall from peak in scan (${r.changeFromPeakPct}%)` })),
    ];
    save("outcomes-targeted-picks.json", picks);
  }
  for (const p of picks.slice(targetedRows.length)) {
    if (state.calls + WORST_CASE_TARGETED > CALL_CAP) {
      console.log("Targeted phase stopped: not enough calls left under the cap.");
      break;
    }
    try {
      targetedRows.push(await fullRow(p.txHash, "targeted", p.selection));
    } catch (err) {
      if (err instanceof StopSurvey) throw err;
      targetedRows.push({ txHash: p.txHash, skipped: errText(err) });
    }
    if (targetedRows.length % 10 === 0) {
      save("outcomes-targeted.json", targetedRows);
      saveState();
      console.log(`targeted ${targetedRows.length}/${picks.length}, calls ${state.calls}`);
    }
  }
  finish("Survey finished.");
} catch (err) {
  finish(err instanceof StopSurvey ? `Stopped: ${err.message}. Run again to resume.` : `Stopped by an error: ${errText(err)}. Run again to resume.`);
  if (!(err instanceof StopSurvey)) process.exit(1);
}

// ---- Analysis ----------------------------------------------------------------------------------------------

const isRow = (r: object): r is OutcomeRow => "group" in r;
const random = randomRows.filter(isRow);
const targeted = targetedRows.filter(isRow);
// The scan reads one page (1,000 transfers) per launch, so for busy launches its "now" is part-way through
// their history. Launches re-read in full in the targeted phase use those full figures instead.
const fullByHash = new Map(targeted.map((r) => [r.txHash.toLowerCase(), r]));
const scan = scanRows
  .filter((r): r is Extract<ScanRow, { token: string }> => "token" in r)
  .map((r) => {
    const full = fullByHash.get(r.txHash.toLowerCase());
    return full ? { ...r, status: full.status, transfers: full.transfers, peakMultiple: full.peakMultiple, nowMultiple: full.nowMultiple, changeFromPeakPct: full.changeFromPeakPct } : r;
  });

const dist = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  return { n: v.length, p10: quantile(v, 0.1), median: quantile(v, 0.5), p90: quantile(v, 0.9), max: v.length ? v[v.length - 1] : null };
};
const countIf = <T,>(xs: T[], f: (x: T) => boolean) => ({ count: xs.filter(f).length, of: xs.length });
const fallsOver = (xs: { changeFromPeakPct: number | null }[], pct: number) => countIf(xs, (r) => r.changeFromPeakPct !== null && r.changeFromPeakPct <= -pct);
const peaksOver = (xs: { peakMultiple: number | null }[], m: number) => countIf(xs, (r) => (r.peakMultiple ?? 0) >= m);

function outcomeTable(rows: OutcomeRow[]) {
  return {
    n: rows.length,
    peakMultiple: dist(rows.map((r) => r.peakMultiple)),
    changeFromPeakPct: dist(rows.map((r) => r.changeFromPeakPct)),
    stillHeldPctOfPeak: dist(rows.map((r) => r.stillHeldPctOfPeak)),
    earlyBuyersSoldPctOfTheirBuys: dist(rows.map((r) => r.earlyBuyersSoldPctOfTheirBuys)),
    creatorSoldPct: dist(rows.map((r) => r.creatorSoldPct)),
    fallOver50: fallsOver(rows, 50),
    fallOver90: fallsOver(rows, 90),
    nothingHeld: countIf(rows, (r) => r.stillHeldPctOfPeak === 0),
  };
}

function patternSplit(rows: OutcomeRow[]) {
  const m = rows.filter((r) => r.patternsMeasured);
  return {
    withPattern: outcomeTable(m.filter((r) => r.patterns.length > 0)),
    without: outcomeTable(m.filter((r) => r.patterns.length === 0)),
    byRule: Object.fromEntries(
      ["linkedToCreatorSupply", "earlyBuyerSupply", "creatorFirstBuy"].map((id) => [id, outcomeTable(m.filter((r) => r.patterns.includes(id)))]),
    ),
    notMeasured: rows.length - m.length,
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  budget: { calls: state.calls, cu: state.cu, byMethod: state.byMethod, retries: state.retries, runs: state.runs, elapsedMinutes: Math.round(state.elapsedMs / 60000) },
  counts: {
    random: random.length,
    randomSkipped: randomRows.length - random.length,
    scanned: scan.length,
    scanSkipped: scanRows.length - scan.length,
    scanPartial: scan.filter((r) => r.status === "partial").length,
    scanReplacedByFullRead: scan.filter((r) => fullByHash.has(r.txHash.toLowerCase())).length,
    scanPeakNotComputed: scan.filter((r) => r.peakMultiple === null).length,
    targeted: targeted.length,
    targetedSkipped: targetedRows.length - targeted.length,
    priceCheckDiffers: [...random, ...targeted].filter((r) => r.priceCheck === "differs").length,
  },
  scan: {
    peakMultiple: dist(scan.map((r) => r.peakMultiple)),
    changeFromPeakPct: dist(scan.map((r) => r.changeFromPeakPct)),
    peakAtLeast2: peaksOver(scan, 2),
    peakAtLeast5: peaksOver(scan, 5),
    peakAtLeast10: peaksOver(scan, 10),
    p99PeakMultiple: quantile(scan.map((r) => r.peakMultiple).filter((x): x is number => x !== null).sort((x, y) => x - y), 0.99),
    byPeak: Object.fromEntries([2, 5, 10].map((m) => {
      const g = scan.filter((r) => (r.peakMultiple ?? 0) >= m);
      return [`atLeast${m}x`, { n: g.length, fallOver50: fallsOver(g, 50).count, fallOver80: fallsOver(g, 80).count, fallOver90: fallsOver(g, 90).count, medianFall: quantile(g.map((r) => r.changeFromPeakPct ?? 0).sort((x, y) => x - y), 0.5) }];
    })),
    fallOver50: fallsOver(scan, 50),
    fallOver80: fallsOver(scan, 80),
    fallOver90: fallsOver(scan, 90),
  },
  random: { all: outcomeTable(random), patterns: patternSplit(random), horizons: horizonTable(random) },
  targeted: { all: outcomeTable(targeted), patterns: patternSplit(targeted) },
  combined: { patterns: patternSplit([...random, ...targeted]) },
  examples: [...random, ...targeted]
    .filter((r) => r.changeFromPeakPct !== null)
    .sort((a, b) => (a.changeFromPeakPct ?? 0) - (b.changeFromPeakPct ?? 0))
    .slice(0, 8)
    .map((r) => ({ launchedAt: r.launchedAt, group: r.group, peakMultiple: r.peakMultiple, minutesToPeak: r.minutesToPeak, changeFromPeakPct: r.changeFromPeakPct, stillHeldPctOfPeak: r.stillHeldPctOfPeak, earlyBuyersSoldPctOfTheirBuys: r.earlyBuyersSoldPctOfTheirBuys, patterns: r.patterns })),
};

function horizonTable(rows: OutcomeRow[]) {
  const ids = ["1h", "6h", "24h", "7d"];
  return Object.fromEntries(ids.map((id) => [id, { ...dist(rows.map((r) => r.horizons[id] ?? null)), atLaunchPrice: countIf(rows.filter((r) => r.horizons[id] != null), (r) => (r.horizons[id] ?? 0) <= 1.0001) }]));
}

save("outcomes-report.json", report);
console.log(JSON.stringify({ counts: report.counts, scan: report.scan, budget: report.budget }, null, 1));

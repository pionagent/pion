// Base-rate survey: what is normal across ordinary Montra launches (Stage 9). Read-only; RPC only; no AI.
//
// Run from the project root:
//   node --env-file=.env.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//        --import ./scripts/register-alias.mjs scripts/survey-base-rates.mts [--estimate] [--sample=100]
//
// Steps (each saved under .cache/survey/, git-ignored, so a stopped run resumes without repeating work):
//   1. population.json  every Montra launch transaction: direct calls to the launcher (paged transfer index)
//                       plus launches made through a contract (the Stage 8 launcher index).
//   2. sample.json      about 100 launches older than 24 hours, one per equal-count slice of history
//                       (seeded random pick inside each slice), so old and new launches are both covered.
//   3. rows.json        one summary row per launch, from the existing code (loadLaunchRecord, getEarlyBuyers),
//                       plus the price path (launch -> peak -> now) rebuilt from the pool's token balance.
//   4. rows-repeat.json for up to 5 serial creators in the sample (10+ launches), 3 more of their launches each,
//                       to see whether the metrics repeat for the same creator.
//   5. report.json      distributions, group comparisons and the per-creator repetition check.
//
// Budget: every HTTP request to the RPC is counted, with Alchemy's published compute units per method.
// Requests are throttled below the free plan's 300 CU/s, retried with backoff on 429/5xx, and the run stops
// cleanly (after saving) on a quota error or when the call cap is reached. Never prints the RPC URL.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { type Address } from "viem";
import { getPublicClient, isRpcConfigured } from "@/lib/chain";
import { getEarlyBuyers, type EarlyBuyersResult } from "@/lib/tools/early-buyers";
import { launcherInternalCalls } from "@/lib/tools/launch-discovery";
import { type LaunchRecord } from "@/lib/tools/launch-parse";
import { loadLaunchRecord } from "@/lib/tools/launches";
import { LAUNCHPADS, TOPICS, UNISWAP_V4 } from "@/lib/tools/launchpads";
import { cacheDir } from "@/lib/tools/json-store";

const OUT = path.join(cacheDir(), "survey");
const CALL_CAP = 5800; // hard cap for the whole survey, across resumed runs (the task allows 6,000)
const WORST_CASE_PER_LAUNCH = 75; // a launch is only started when this many calls are still left
const CU_PER_SECOND = 250; // below the free plan's 300 CU/s
const SEED = 20261211;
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

const args = new Map(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=") as [string, string | undefined]));
const SAMPLE_SIZE = Number(args.get("sample") ?? 100);

// ---- Budget, throttle, retries -----------------------------------------------------------------------------

type State = { calls: number; cu: number; byMethod: Record<string, number>; retries: number; runs: number; elapsedMs: number };
const statePath = path.join(OUT, "state.json");
mkdirSync(OUT, { recursive: true });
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

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type PopRow = { hash: string; block: number; time: string | null; from: string; kind: "direct" | "via-contract" };

async function population(): Promise<PopRow[]> {
  const cached = load<PopRow[]>("population.json");
  if (cached) return cached;
  const rows: PopRow[] = [];
  for (const pad of LAUNCHPADS) {
    let pageKey: string | undefined;
    let pages = 0;
    do {
      const res = (await getPublicClient().request({
        method: "alchemy_getAssetTransfers" as "eth_chainId",
        params: [
          { fromBlock: "0x0", toBlock: "latest", toAddress: pad.launcher, category: ["external"], order: "asc", maxCount: "0x3e8", withMetadata: true, ...(pageKey ? { pageKey } : {}) },
        ] as unknown as undefined,
      })) as unknown as { transfers: { hash: string; from: string; blockNum: string; metadata?: { blockTimestamp?: string } }[]; pageKey?: string };
      for (const t of res.transfers) rows.push({ hash: t.hash.toLowerCase(), block: Number(BigInt(t.blockNum)), time: t.metadata?.blockTimestamp ?? null, from: t.from, kind: "direct" });
      pageKey = res.pageKey;
      pages++;
      if (pages % 10 === 0) console.log(`  population: ${rows.length} direct launch transactions so far`);
    } while (pageKey && pages < 200);
  }
  const ctx = { calls: 0 };
  for (const c of await launcherInternalCalls(ctx)) {
    rows.push({ hash: c.txHash, block: c.block, time: c.timestamp, from: c.caller, kind: "via-contract" });
  }
  const unique = [...new Map(rows.map((r) => [r.hash, r])).values()].sort((a, b) => a.block - b.block);
  save("population.json", unique);
  return unique;
}

/** One candidate per equal-count slice of the (older than 24 h) population; spares come from the same slice. */
function sampleSlices(pop: PopRow[], n: number): PopRow[][] {
  const cutoff = Date.now() - DAY_MS;
  const old = pop.filter((r) => r.time && Date.parse(r.time) < cutoff);
  const rand = rng(SEED);
  const slices: PopRow[][] = [];
  for (let i = 0; i < n; i++) {
    const slice = old.slice(Math.floor((i * old.length) / n), Math.floor(((i + 1) * old.length) / n));
    const order = slice.map((r) => ({ r, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.r);
    slices.push(order.slice(0, 4)); // first is the pick; the rest replace it if it is not a launch
  }
  return slices;
}

type Row = {
  slice: number;
  token: Address;
  txHash: string;
  creator: Address;
  kind: "direct" | "via-contract";
  launchBlock: number;
  launchedAt: string | null;
  status: EarlyBuyersResult["status"];
  selection: EarlyBuyersResult["coverage"]["selection"];
  creatorFirstBuySharePct: number;
  earlyBuyers: number;
  otherBuyers: number;
  counts: EarlyBuyersResult["counts"];
  shares: EarlyBuyersResult["sharesOfSupplyPct"];
  poolId: string;
  tokenIsCurrency0: boolean;
  initialSqrtPriceX96: string;
  priceChangePct: number | null; // unused (kept for files written by the first run); see price below
  rpcCalls: number;
  price?: PricePath;
};

/**
 * Price path from the pool's token balance. Montra pools start with the whole supply on one side, so the
 * launch price is the lowest possible price and the pool's stored price is unreliable once it leaves the
 * liquidity range. Inside the range, sqrtPrice = sqrtPrice0 - tokensOut * 2^96 / L exactly (checked against
 * swap events), and the token's price in HYPE is proportional to 1 / sqrtPrice^2.
 */
type PricePath = {
  status: "computed" | "too-many-transfers" | "unsupported";
  transfersRead: number;
  liquiditySource: "launch-swap-event" | "montra-default";
  liquidity: string;
  launchToPeakPct: number | null;
  peakToNowPct: number | null;
  launchToNowPct: number | null;
  /** Tokens outside the pool now, as % of the most that was ever outside. */
  stillHeldOfPeakPct: number | null;
};

const pctOf = (a: bigint, b: bigint) => (b === BigInt(0) ? 0 : Number((a * BigInt(1_000_000)) / b) / 10_000);

async function surveyLaunch(slice: number, candidates: PopRow[]): Promise<Row | { slice: number; skipped: string }> {
  const reasons: string[] = [];
  for (const c of candidates) {
    const ctx = { calls: 0 };
    const rec = await loadLaunchRecord(ctx, c.hash);
    if (rec.kind !== "launch") {
      reasons.push(rec.reason);
      continue;
    }
    const r = rec as LaunchRecord;
    const before = state.calls;
    const eb = await getEarlyBuyers(r);
    return {
      slice,
      token: r.token,
      txHash: r.txHash,
      creator: r.txFrom,
      kind: c.kind,
      launchBlock: r.blockNumber,
      launchedAt: eb.launch.launchedAt,
      status: eb.status,
      selection: eb.coverage.selection,
      creatorFirstBuySharePct: pctOf(BigInt(r.creatorFirstBuyTokensRaw), BigInt(r.mintedSupplyRaw)),
      earlyBuyers: eb.counts.earlyBuyers,
      otherBuyers: eb.counts.otherBuyers,
      counts: eb.counts,
      shares: eb.sharesOfSupplyPct,
      poolId: r.poolId,
      tokenIsCurrency0: r.tokenIsCurrency0,
      initialSqrtPriceX96: r.initialSqrtPriceX96,
      priceChangePct: null,
      rpcCalls: state.calls - before + ctx.calls,
    };
  }
  return { slice, skipped: `no launch among ${candidates.length} candidates (${reasons.join("; ")})` };
}

const MONTRA_L = BigInt("205600513195795932137885"); // seen in every launch swap event checked
const Q96 = BigInt(2) ** BigInt(96);
const PRICE_PAGES = 5;

async function pricePath(r: Row): Promise<PricePath> {
  // Liquidity of the launch range, from the launch transaction's swap event when there is one.
  const rc = await getPublicClient().getTransactionReceipt({ hash: r.txHash as `0x${string}` });
  const swap = rc.logs.find((l) => l.address.toLowerCase() === UNISWAP_V4.poolManager.toLowerCase() && l.topics[0] === TOPICS.swap && l.topics[1] === r.poolId);
  const L = swap ? BigInt(`0x${swap.data.slice(2 + 64 * 3, 2 + 64 * 4)}`) : MONTRA_L;
  const base = { liquiditySource: swap ? ("launch-swap-event" as const) : ("montra-default" as const), liquidity: L.toString() };
  if (r.tokenIsCurrency0) return { status: "unsupported", transfersRead: 0, ...base, launchToPeakPct: null, peakToNowPct: null, launchToNowPct: null, stillHeldOfPeakPct: null };

  // The PoolManager's balance of the token over time, from every transfer of the token.
  const pm = UNISWAP_V4.poolManager.toLowerCase();
  let balance = BigInt(0);
  let maxIn = BigInt(0);
  let minAfterDeposit: bigint | null = null;
  let read = 0;
  let pageKey: string | undefined;
  for (let page = 0; page < PRICE_PAGES; page++) {
    const res = (await getPublicClient().request({
      method: "alchemy_getAssetTransfers" as "eth_chainId",
      params: [{ fromBlock: `0x${r.launchBlock.toString(16)}`, toBlock: "latest", contractAddresses: [r.token], category: ["erc20"], order: "asc", maxCount: "0x3e8", withMetadata: false, ...(pageKey ? { pageKey } : {}) }] as unknown as undefined,
    })) as unknown as { transfers: { from: string; to: string | null; rawContract?: { value: string | null } }[]; pageKey?: string };
    for (const t of res.transfers) {
      const v = BigInt(t.rawContract?.value ?? "0x0");
      if (t.to?.toLowerCase() === pm) balance += v;
      if (t.from.toLowerCase() === pm) balance -= v;
      if (balance > maxIn) maxIn = balance; // the supply deposited at launch
      if (maxIn > BigInt(0) && (minAfterDeposit === null || balance < minAfterDeposit)) minAfterDeposit = balance;
    }
    read += res.transfers.length;
    pageKey = res.pageKey;
    if (!pageKey) break;
  }
  if (pageKey || minAfterDeposit === null) {
    return { status: "too-many-transfers", transfersRead: read, ...base, launchToPeakPct: null, peakToNowPct: null, launchToNowPct: null, stillHeldOfPeakPct: null };
  }
  const s0 = BigInt(r.initialSqrtPriceX96);
  const sqrtAt = (outRaw: bigint) => Number(s0 - (outRaw * Q96) / L);
  const outPeak = maxIn - minAfterDeposit;
  const outNow = maxIn - balance;
  const p = (sq: number) => 1 / (sq * sq); // token price in HYPE, up to a constant
  const pct = (a: number, b: number) => Math.round(((b - a) / a) * 10_000) / 100;
  const pLaunch = p(Number(s0));
  const pPeak = p(sqrtAt(outPeak));
  const pNow = p(sqrtAt(outNow));
  return {
    status: "computed",
    transfersRead: read,
    ...base,
    launchToPeakPct: pct(pLaunch, pPeak),
    peakToNowPct: pct(pPeak, pNow),
    launchToNowPct: pct(pLaunch, pNow),
    stillHeldOfPeakPct: outPeak > BigInt(0) ? Number((outNow * BigInt(10_000)) / outPeak) / 100 : null,
  };
}

// ---- Statistics --------------------------------------------------------------------------------------------

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const v = sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  return Math.round(v * 100) / 100;
}

const METRICS: Record<string, (r: Row) => number | null> = {
  "creator first buy, % of supply": (r) => r.creatorFirstBuySharePct,
  "early buyers (wallets, max 20)": (r) => r.earlyBuyers,
  "early buyers other than the creator": (r) => r.otherBuyers,
  "all early buyers, % of supply": (r) => r.shares.allEarlyBuyers,
  "bought in launch or next block, % of supply": (r) => r.shares.launchOrNextBlockBuyers,
  "buyers in launch or next block (count)": (r) => r.counts.boughtInLaunchBlock + r.counts.boughtInNextBlock,
  "bought in the launch transaction (count)": (r) => r.counts.boughtInLaunchTransaction,
  "buys signed by the creator (count)": (r) => r.counts.boughtInTransactionSignedByCreator,
  "funded by the creator (count)": (r) => r.counts.fundedByCreator,
  "share the creator's funder (count)": (r) => r.counts.sharingCreatorFunder,
  "linked to creator (count)": (r) => r.counts.linkedToCreator,
  "linked to creator, % of supply": (r) => r.shares.linkedToCreator,
  "linked to other buyers (count)": (r) => r.counts.linkedToOtherBuyers,
  "linked to other buyers, % of supply": (r) => r.shares.linkedToOtherBuyers,
  "shared high-volume funders (count)": (r) => r.counts.sharedHighVolumeFunders,
  "price, launch to peak, %": (r) => r.price?.launchToPeakPct ?? null,
  "price, peak to now, %": (r) => r.price?.peakToNowPct ?? null,
  "price, launch to now, %": (r) => r.price?.launchToNowPct ?? null,
  "bought supply still held, % of peak": (r) => r.price?.stillHeldOfPeakPct ?? null,
};

function distribution(rows: Row[]) {
  return Object.entries(METRICS).map(([metric, f]) => {
    const v = rows.map(f).filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
    return {
      metric,
      n: v.length,
      median: quantile(v, 0.5),
      p75: quantile(v, 0.75),
      p90: quantile(v, 0.9),
      p95: quantile(v, 0.95),
      max: v.length ? v[v.length - 1] : null,
      zeroSharePct: v.length ? Math.round((v.filter((x) => x === 0).length / v.length) * 1000) / 10 : null,
    };
  });
}

/** Compares two groups of launches split by `inGroup` (rows without price data are left out). */
function compare(rows: Row[], inGroup: (r: Row) => boolean) {
  const priced = rows.filter((r) => r.price?.status === "computed");
  const fell = priced.filter(inGroup);
  const rest = priced.filter((r) => !inGroup(r));
  const stat = (g: Row[], f: (r: Row) => number | null) => {
    const v = g.map(f).filter((x): x is number => x !== null).sort((a, b) => a - b);
    return { median: quantile(v, 0.5), p90: quantile(v, 0.9), nonZeroPct: v.length ? Math.round((v.filter((x) => x > 0).length / v.length) * 1000) / 10 : null };
  };
  return {
    nGroup: fell.length,
    nRest: rest.length,
    metrics: Object.entries(METRICS)
      .filter(([m]) => !m.startsWith("price"))
      .map(([metric, f]) => ({ metric, group: stat(fell, f), rest: stat(rest, f) })),
  };
}

/** How often creators launch more than once, over every direct launch transaction on the chain. */
function creatorStats(pop: PopRow[], rows: Row[]) {
  const count = new Map<string, number>();
  for (const p of pop) if (p.kind === "direct") count.set(p.from.toLowerCase(), (count.get(p.from.toLowerCase()) ?? 0) + 1);
  const counts = [...count.values()].sort((a, b) => a - b);
  const sampled = rows.map((r) => count.get(r.creator.toLowerCase()) ?? 0).sort((a, b) => a - b);
  return {
    note: "Direct launch transactions only (failed or non-launch calls to the launcher may be included); contract-made launches are not attributed to a signer here.",
    distinctCreators: counts.length,
    creatorsWithTwoOrMorePct: Math.round((counts.filter((c) => c >= 2).length / counts.length) * 1000) / 10,
    creatorsWithTenOrMorePct: Math.round((counts.filter((c) => c >= 10).length / counts.length) * 1000) / 10,
    launchesByCreatorsWithTenOrMorePct: Math.round((counts.filter((c) => c >= 10).reduce((a, b) => a + b, 0) / counts.reduce((a, b) => a + b, 0)) * 1000) / 10,
    perCreatorMedian: quantile(counts, 0.5),
    perCreatorP90: quantile(counts, 0.9),
    perCreatorMax: counts[counts.length - 1] ?? 0,
    sampledCreatorsLaunchCount: { median: quantile(sampled, 0.5), p90: quantile(sampled, 0.9), withTwoOrMore: sampled.filter((c) => c >= 2).length, n: sampled.length },
  };
}

function repeatedCreators(rows: Row[], pop: PopRow[]) {
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(r.creator, [...(by.get(r.creator) ?? []), r]);
  const launchesInPopulation = new Map<string, number>();
  for (const p of pop) if (p.kind === "direct") launchesInPopulation.set(p.from.toLowerCase(), (launchesInPopulation.get(p.from.toLowerCase()) ?? 0) + 1);
  return [...by.entries()]
    .filter(([, rs]) => rs.length >= 2)
    .map(([creator, rs]) => ({
      creator,
      launchesInSample: rs.length,
      directLaunchTransactionsOnChain: launchesInPopulation.get(creator.toLowerCase()) ?? 0,
      perLaunch: rs.map((r) => ({
        creatorFirstBuySharePct: r.creatorFirstBuySharePct,
        earlyBuyers: r.earlyBuyers,
        linkedToCreatorPct: r.shares.linkedToCreator,
        linkedToOtherBuyersPct: r.shares.linkedToOtherBuyers,
        launchOrNextBlockPct: r.shares.launchOrNextBlockBuyers,
        launchToPeakPct: r.price?.launchToPeakPct ?? null,
        stillHeldOfPeakPct: r.price?.stillHeldOfPeakPct ?? null,
      })),
    }));
}

// ---- Main --------------------------------------------------------------------------------------------------

async function main() {
  if (!isRpcConfigured) throw new Error("ELYSIUM_RPC_URL is not set (run with --env-file=.env.local).");
  const t0 = Date.now();
  state.runs++;
  try {
    const pop = await population();
    const direct = pop.filter((p) => p.kind === "direct").length;
    console.log(`Population: ${pop.length} launch transactions (${direct} direct, ${pop.length - direct} through a contract).`);
    const slices = load<PopRow[][]>("sample.json") ?? sampleSlices(pop, SAMPLE_SIZE);
    save("sample.json", slices);

    const done = load<(Row | { slice: number; skipped: string })[]>("rows.json") ?? [];
    const doneSlices = new Set(done.map((d) => d.slice));
    const todo = slices.map((s, i) => ({ s, i })).filter((x) => !doneSlices.has(x.i));
    const perLaunch = done.filter((d): d is Row => "token" in d).map((d) => d.rpcCalls);
    const avg = perLaunch.length ? perLaunch.reduce((a, b) => a + b, 0) / perLaunch.length : 35;
    const estCalls = Math.round(todo.length * (avg + 1) + 2);
    console.log(
      `Estimate for the remaining ${todo.length} launches: about ${estCalls} calls (worst case ${todo.length * WORST_CASE_PER_LAUNCH}). ` +
        `Used so far: ${state.calls} calls, ${state.cu} CU. Cap: ${CALL_CAP} calls.`,
    );
    if (args.has("estimate")) return;

    for (const { s, i } of todo) {
      if (state.calls + WORST_CASE_PER_LAUNCH > CALL_CAP) {
        stopReason = `fewer than ${WORST_CASE_PER_LAUNCH} calls left under the cap`;
        break;
      }
      try {
        const row = await surveyLaunch(i, s);
        done.push(row);
        save("rows.json", done);
        saveState();
        if ("token" in row) console.log(`  [${done.length}/${slices.length}] slice ${i}: ${row.earlyBuyers} early buyers, ${row.rpcCalls} calls (total ${state.calls})`);
        else console.log(`  [${done.length}/${slices.length}] slice ${i}: skipped (${row.skipped})`);
      } catch (err) {
        if (err instanceof StopSurvey || stopReason) break;
        const msg = err instanceof Error ? err.message.split("\n")[0].replace(/https?:\/\/\S+/g, "[url]").slice(0, 160) : "error";
        done.push({ slice: i, skipped: `error: ${msg}` });
        save("rows.json", done);
        console.log(`  slice ${i}: error (${msg})`);
      }
    }

    const rows = done.filter((d): d is Row => "token" in d);

    // Repetition check: more launches from serial creators that are in the sample.
    const repeat = load<Row[]>("rows-repeat.json") ?? [];
    if (!stopReason) {
      const perCreator = new Map<string, PopRow[]>();
      for (const p of pop) if (p.kind === "direct" && p.time && Date.parse(p.time) < Date.now() - DAY_MS) perCreator.set(p.from.toLowerCase(), [...(perCreator.get(p.from.toLowerCase()) ?? []), p]);
      const serial = rows
        .map((r) => ({ r, launches: perCreator.get(r.creator.toLowerCase()) ?? [] }))
        .filter((x) => x.launches.length >= 10)
        .sort((a, b) => b.launches.length - a.launches.length)
        .slice(0, 5);
      const rand = rng(SEED + 1);
      for (const { r, launches } of serial) {
        const others = launches.filter((p) => p.hash !== r.txHash);
        const picks = [0, 1, 2].map((k) => others.slice(Math.floor((k * others.length) / 3), Math.floor(((k + 1) * others.length) / 3)))
          .map((slice) => slice.map((x) => ({ x, k: rand() })).sort((a, b) => a.k - b.k).map((y) => y.x).slice(0, 3));
        for (const [k, cands] of picks.entries()) {
          const key = 1000 + rows.indexOf(r) * 10 + k;
          if (repeat.some((x) => x.slice === key)) continue;
          if (state.calls + WORST_CASE_PER_LAUNCH + PRICE_PAGES + 1 > CALL_CAP) {
            stopReason = "call cap reached during the repetition check";
            break;
          }
          try {
            const row = await surveyLaunch(key, cands);
            if ("token" in row) {
              row.price = await pricePath(row);
              repeat.push(row);
              save("rows-repeat.json", repeat);
              saveState();
            }
          } catch (err) {
            if (err instanceof StopSurvey || stopReason) break;
          }
        }
        if (stopReason) break;
      }
    }
    for (const r of rows) {
      if (stopReason || r.price) continue;
      if (state.calls + PRICE_PAGES + 1 > CALL_CAP) {
        stopReason = "call cap reached during the price step";
        break;
      }
      try {
        r.price = await pricePath(r);
      } catch (err) {
        if (err instanceof StopSurvey || stopReason) break;
      }
      save("rows.json", done);
      saveState();
    }
    const priceStatus: Record<string, number> = {};
    for (const r of rows) priceStatus[r.price?.status ?? "missing"] = (priceStatus[r.price?.status ?? "missing"] ?? 0) + 1;
    const liquiditySources: Record<string, number> = {};
    for (const r of rows) if (r.price) liquiditySources[r.price.liquiditySource] = (liquiditySources[r.price.liquiditySource] ?? 0) + 1;
    const report = {
      generatedAt: new Date().toISOString(),
      complete: !stopReason && rows.length + done.filter((d) => !("token" in d)).length === slices.length,
      stopReason,
      population: { total: pop.length, direct, viaContract: pop.length - direct },
      sample: { requested: slices.length, surveyed: rows.length, skipped: done.filter((d) => !("token" in d)) },
      sampleKinds: { direct: rows.filter((r) => r.kind === "direct").length, viaContract: rows.filter((r) => r.kind === "via-contract").length },
      partialResults: rows.filter((r) => r.status !== "complete").length,
      priceStatus,
      liquiditySources,
      distinctLiquidityValuesFromSwapEvents: [...new Set(rows.filter((r) => r.price?.liquiditySource === "launch-swap-event").map((r) => r.price?.liquidity))],
      distribution: distribution(rows),
      // Launches with at least one buyer other than the creator (the rest are mostly dust launches nobody traded).
      distributionWithOtherBuyers: { n: rows.filter((r) => r.otherBuyers > 0).length, rows: distribution(rows.filter((r) => r.otherBuyers > 0)) },
      dustLaunches: {
        definition: "creator first buy below 0.01% of supply and no other early buyer",
        n: rows.filter((r) => r.creatorFirstBuySharePct < 0.01 && r.otherBuyers === 0).length,
      },
      // "Fell more than 90%" is measured from the peak: a fall below the launch price is impossible on these pools.
      priceFell90FromPeakVsRest: compare(rows, (r) => (r.price?.peakToNowPct ?? 0) <= -90),
      // Everything bought was sold back into the pool (price is back at the launch price).
      soldBackVsRest: compare(rows, (r) => (r.price?.stillHeldOfPeakPct ?? 100) <= 10),
      creatorsInPopulation: creatorStats(pop, rows),
      repeatedCreators: repeatedCreators([...rows, ...repeat], pop),
      budget: { calls: state.calls, computeUnits: state.cu, byMethod: state.byMethod, retries: state.retries, runs: state.runs },
    };
    save("report.json", report);
    console.log(stopReason ? `Stopped cleanly: ${stopReason}. Progress is saved; run again to continue.` : "Survey finished.");
  } finally {
    state.elapsedMs += Date.now() - t0;
    saveState();
    console.log(`Calls: ${state.calls}, compute units: ${state.cu}, retries: ${state.retries}, time: ${Math.round(state.elapsedMs / 1000)} s.`);
  }
}

await main();

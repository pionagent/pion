import { getAddress, type Address } from "viem";
import { transfers, type TransferRow } from "@/lib/tools/launch-discovery";
import { loadLaunchRecord } from "@/lib/tools/launches";
import { explorerApiUrl } from "@/lib/tools/explorer-api";
import { LAUNCHPADS, TOPICS } from "@/lib/tools/launchpads";
import { sharedCache, withTimeout, type CacheRead } from "@/lib/tools/shared-cache";
import { HOUR_MS } from "@/lib/ui/explorer-format";

// The newest Pons launches on the whole chain, for the home page's stat cards, chart and launch list.
// Facts only: token, creator, time. Read in server code only, shared by all visitors, refreshed at most every
// 10 minutes.
//
// How, preferred (no Alchemy CU): the Pons factory's TokenLaunched events of the last 24 hours from the
// explorer's logs API (explorer-api.ts; up to 1,000 per call, about 290 launches a day on 2026-12-16). Each
// event names the token, its curve and the deployer (the signer), with its time: no receipt is needed.
// Two explorer calls per refresh: the block at "24 hours ago", then the logs.
//
// Fallback, when the explorer key is missing or the explorer fails: ONE page of the provider's transfer
// index into the Pons factory and router (newest first), then launch receipts through loadLaunchRecord
// (cached on disk forever). Cost (fallback only, without the explorer key): about 2 x 120 CU plus up to 20 x 20 CU per refresh, about 92,000 CU a day.

export const LAUNCHES_TTL_MS = 10 * 60_000;
export const WINDOW_HOURS = 24;
/** Launches shown in the list. */
export const LIST_SIZE = 8;
/** Newest transactions whose receipts are read to fill the list (a few may turn out not to be launches). */
export const RECEIPT_CANDIDATES = 20;
/** Rows in one page of the transfer index. */
export const PAGE_ROWS = 1000;

export type RecentLaunch = { txHash: string; token: Address; creator: Address; launchedAtMs: number };

export type RecentLaunches = {
  /** Launch times (ms) within the window when loaded, newest first: the count and chart are built from them. */
  timesMs: number[];
  /** True when the page was full, so the window may hold more launches than counted. */
  capped: boolean;
  /** Up to LIST_SIZE newest launches, newest first. */
  launches: RecentLaunch[];
  /** Newest transactions whose receipt could not be read this time. */
  missingDetails: number;
  /** Tokens that graduated from the curve in the window (PoolGraduated events), or null when unknown. */
  graduatedCount?: number | null;
  /** Lowercase addresses of the listed tokens that graduated in the window. */
  graduatedTokens?: string[];
  /** Name and symbol of listed tokens, by lowercase address, when the explorer knows them. */
  names?: Record<string, { name: string; symbol: string }>;
  /** Every launch found in the window, newest first (explorer path only), for the /launches page. */
  all?: RecentLaunch[];
  /** Every graduation in the window, newest first (explorer path only). */
  graduations?: Graduation[];
};

export type Graduation = { token: Address; graduatedAtMs: number };

/** Graduations from PoolGraduated logs (token is topic 1), newest first, one per token, or null for a failed answer. Pure. */
export function graduationsFromLogs(body: unknown, topic0: string): Graduation[] | null {
  const b = body as { status?: unknown; message?: unknown; result?: unknown };
  if (typeof b !== "object" || b === null) return null;
  if (b.status === "0" && typeof b.message === "string" && /no logs found/i.test(b.message)) return [];
  if (b.status !== "1" || !Array.isArray(b.result)) return null;
  const byToken = new Map<string, Graduation>();
  for (const l of b.result as ExplorerLog[]) {
    if (!Array.isArray(l.topics) || l.topics.length < 2 || String(l.topics[0]).toLowerCase() !== topic0) continue;
    const t = typeof l.timeStamp === "string" && /^(0x[0-9a-f]+|\d+)$/i.test(l.timeStamp) ? Number(BigInt(l.timeStamp)) * 1000 : NaN;
    let token: Address;
    try {
      token = getAddress(`0x${String(l.topics[1]).slice(26)}`);
    } catch {
      continue;
    }
    const prev = byToken.get(token.toLowerCase());
    const at = Number.isFinite(t) ? t : 0;
    if (!prev || at > prev.graduatedAtMs) byToken.set(token.toLowerCase(), { token, graduatedAtMs: at });
  }
  return [...byToken.values()].sort((x, y) => y.graduatedAtMs - x.graduatedAtMs);
}

/** Lowercase token addresses from PoolGraduated logs (token is topic 1), or null for a failed answer. Pure. */
export function graduatedFromLogs(body: unknown, topic0: string): string[] | null {
  const b = body as { status?: unknown; message?: unknown; result?: unknown };
  if (typeof b !== "object" || b === null) return null;
  if (b.status === "0" && typeof b.message === "string" && /no logs found/i.test(b.message)) return [];
  if (b.status !== "1" || !Array.isArray(b.result)) return null;
  const out = new Set<string>();
  for (const l of b.result as ExplorerLog[]) {
    if (!Array.isArray(l.topics) || l.topics.length < 2 || String(l.topics[0]).toLowerCase() !== topic0) continue;
    out.add(`0x${String(l.topics[1]).slice(26)}`.toLowerCase());
  }
  return [...out];
}

/** Name and symbol from an explorer token/getToken answer, or null. Pure. */
export function tokenNameFromAnswer(body: unknown): { name: string; symbol: string } | null {
  const r = (body as { result?: unknown } | null)?.result as { name?: unknown; symbol?: unknown } | undefined;
  if (!r || typeof r !== "object") return null;
  const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, "").trim().slice(0, max) : "");
  const name = clean(r.name, 40);
  const symbol = clean(r.symbol, 16);
  return name || symbol ? { name, symbol } : null;
}

/** Unique launch transactions within the window, newest first. Pure. */
export function launchTxsInWindow(rows: readonly TransferRow[], nowMs: number, hours = WINDOW_HOURS): { txHash: string; timeMs: number }[] {
  const seen = new Set<string>();
  const out: { txHash: string; timeMs: number }[] = [];
  for (const r of rows) {
    const t = Date.parse(r.metadata?.blockTimestamp ?? "");
    const hash = r.hash?.toLowerCase();
    if (!hash || !Number.isFinite(t) || seen.has(hash)) continue;
    if (nowMs - t >= hours * HOUR_MS || t > nowMs + 60_000) continue;
    seen.add(hash);
    out.push({ txHash: hash, timeMs: t });
  }
  return out.sort((a, b) => b.timeMs - a.timeMs);
}

type ExplorerLog = { topics?: unknown; transactionHash?: unknown; timeStamp?: unknown };

/** Launches from TokenLaunched logs (explorer answer), newest first. Pure. */
export function launchesFromLogs(
  body: unknown,
  nowMs: number,
  factory: string,
  topic0: string,
  hours = WINDOW_HOURS,
): { launches: RecentLaunch[]; capped: boolean } | null {
  const b = body as { status?: unknown; message?: unknown; result?: unknown };
  if (typeof b !== "object" || b === null) return null;
  if (b.status === "0" && typeof b.message === "string" && /no logs found/i.test(b.message)) return { launches: [], capped: false };
  if (b.status !== "1" || !Array.isArray(b.result)) return null;
  const out: RecentLaunch[] = [];
  for (const l of b.result as (ExplorerLog & { address?: unknown })[]) {
    if (!Array.isArray(l.topics) || l.topics.length < 4 || String(l.topics[0]).toLowerCase() !== topic0) continue;
    if (typeof l.address === "string" && l.address.toLowerCase() !== factory.toLowerCase()) continue;
    const t = typeof l.timeStamp === "string" ? Number(BigInt(l.timeStamp)) * 1000 : NaN;
    if (!Number.isFinite(t) || nowMs - t >= hours * HOUR_MS || typeof l.transactionHash !== "string") continue;
    out.push({
      txHash: l.transactionHash.toLowerCase(),
      token: getAddress(`0x${String(l.topics[1]).slice(26)}`),
      creator: getAddress(`0x${String(l.topics[3]).slice(26)}`),
      launchedAtMs: t,
    });
  }
  out.sort((x, y) => y.launchedAtMs - x.launchedAtMs);
  return { launches: out, capped: (b.result as unknown[]).length >= PAGE_ROWS };
}

/**
 * Every Pons launch of the last `hours` (newest first) from the explorer's logs API, or null when the
 * explorer key is missing or the explorer fails. No Alchemy CU. Also used by the alert run.
 */
export async function launchesFromExplorer(
  nowMs: number,
  hours = WINDOW_HOURS,
  opts: { graduations?: boolean } = {},
): Promise<{ launches: RecentLaunch[]; capped: boolean; graduated?: string[] | null; graduations?: Graduation[] | null } | null> {
  const pad = LAUNCHPADS[0];
  const getJson = async (url: string | null) => {
    if (!url) return null;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
      // A rate-limited answer (429) gets one more try after a short pause.
      if (res.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1_500));
        continue;
      }
      return res.ok ? ((await res.json()) as unknown) : null;
    }
  };
  try {
    const since = Math.floor((nowMs - hours * HOUR_MS) / 1000);
    const blockBody = (await getJson(explorerApiUrl({ module: "block", action: "getblocknobytime", timestamp: String(since), closest: "after" }))) as {
      result?: unknown;
    } | null;
    const r = blockBody?.result;
    const fromBlock = typeof r === "object" && r !== null ? (r as { blockNumber?: unknown }).blockNumber : r;
    if (fromBlock === undefined || fromBlock === null || !/^\d+$/.test(String(fromBlock))) return null;
    const logs = await getJson(
      explorerApiUrl({ module: "logs", action: "getLogs", fromBlock: String(fromBlock), toBlock: "latest", address: pad.factory, topic0: TOPICS.tokenLaunched }),
    );
    const parsed = launchesFromLogs(logs, nowMs, pad.factory, TOPICS.tokenLaunched, hours);
    if (!parsed || !opts.graduations) return parsed;
    let graduations: Graduation[] | null = null;
    try {
      graduations = graduationsFromLogs(
        await getJson(explorerApiUrl({ module: "logs", action: "getLogs", fromBlock: String(fromBlock), toBlock: "latest", address: pad.factory, topic0: TOPICS.poolGraduated })),
        TOPICS.poolGraduated,
      );
    } catch {
      graduations = null;
    }
    return { ...parsed, graduated: graduations ? graduations.map((g) => g.token.toLowerCase()) : null, graduations };
  } catch {
    return null;
  }
}

/** At most this many explorer calls at once for names: the free key allows 5 requests a second in all. */
const NAME_CONCURRENCY = 2;

/**
 * Name and symbol per token (lowercase address), read a few at a time. `answered` holds the tokens the
 * explorer answered for (named or not); a token whose call failed is left out, so it can be tried again.
 */
async function tokenNames(tokens: string[]): Promise<{ names: Record<string, { name: string; symbol: string }>; answered: Set<string> }> {
  const names: Record<string, { name: string; symbol: string }> = {};
  const answered = new Set<string>();
  const queue = [...tokens];
  const worker = async () => {
    for (let t = queue.shift(); t !== undefined; t = queue.shift()) {
      const url = explorerApiUrl({ module: "token", action: "getToken", contractaddress: t });
      if (!url) return;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" } });
        if (!res.ok) continue;
        const body = (await res.json()) as { status?: unknown; message?: unknown };
        const n = tokenNameFromAnswer(body);
        if (n) names[t.toLowerCase()] = n;
        // A rate-limit or error answer is not remembered as "no name".
        if (n || body?.status === "1") answered.add(t.toLowerCase());
      } catch {
        // Timed out or failed: tried again on a later visit.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(NAME_CONCURRENCY, queue.length) }, worker));
  return { names, answered };
}

// Token names never change, so names read for the /launches page are kept in memory (per server instance).
const NAME_CACHE_MAX = 5_000;
/** New names read per /launches page view at most, so visitors never use up the explorer key's limits. */
export const NEW_NAMES_PER_VIEW = 10;
const nameCache = new Map<string, { name: string; symbol: string } | null>();

/**
 * Name and symbol for one page of tokens, by lowercase address. Names already known are used at once; up to
 * NEW_NAMES_PER_VIEW unknown ones are read from the explorer (no Alchemy CU) and remembered, so a page fills
 * in over a few visits. Never throws; gives up on slow reads after a few seconds.
 */
export async function namesForTokens(tokens: readonly string[], timeoutMs = 5_000): Promise<Record<string, { name: string; symbol: string }>> {
  const want = [...new Set(tokens.map((t) => t.toLowerCase()))].slice(0, 60);
  const missing = want.filter((t) => !nameCache.has(t)).slice(0, NEW_NAMES_PER_VIEW);
  if (missing.length > 0) {
    const fetched = await withTimeout(tokenNames(missing), timeoutMs).catch(() => null);
    if (fetched) {
      if (nameCache.size > NAME_CACHE_MAX) nameCache.clear();
      for (const t of fetched.answered) nameCache.set(t, fetched.names[t] ?? null);
    }
  }
  const out: Record<string, { name: string; symbol: string }> = {};
  for (const t of want) {
    const n = nameCache.get(t);
    if (n) out[t] = n;
  }
  return out;
}

async function fromExplorer(nowMs: number): Promise<RecentLaunches | null> {
  const parsed = await launchesFromExplorer(nowMs, WINDOW_HOURS, { graduations: true });
  if (!parsed) return null;
  const launches = parsed.launches.slice(0, LIST_SIZE);
  const grad = parsed.graduated ?? null;
  const gradSet = new Set(grad ?? []);
  // Explorer calls only (no CU): one getToken per listed token, every 10 minutes.
  const names = (await tokenNames(launches.map((l) => l.token)).catch(() => null))?.names ?? {};
  return {
    timesMs: parsed.launches.map((l) => l.launchedAtMs),
    capped: parsed.capped,
    launches,
    missingDetails: 0,
    graduatedCount: grad ? grad.length : null,
    graduatedTokens: launches.map((l) => l.token.toLowerCase()).filter((t) => gradSet.has(t)),
    names,
    all: parsed.launches,
    graduations: parsed.graduations ?? undefined,
  };
}

/** When the explorer last gave the full 24 hours (per server instance). */
let lastExplorerOkMs: number | null = null;
/** How long a full explorer result is preferred over the much thinner fallback after an explorer failure. */
export const KEEP_EXPLORER_RESULT_MS = 3 * HOUR_MS;

export async function loadRecentLaunches(nowMs = Date.now()): Promise<RecentLaunches> {
  const viaExplorer = await fromExplorer(nowMs);
  if (viaExplorer) {
    lastExplorerOkMs = nowMs;
    return viaExplorer;
  }
  // One failed explorer call (a busy moment, a rate limit) must not swap the full 24 hours for the fallback's
  // few launches: failing here makes the shared cache keep serving the last full result, and retry later.
  if (lastExplorerOkMs !== null && nowMs - lastExplorerOkMs < KEEP_EXPLORER_RESULT_MS) {
    throw new Error("Explorer unavailable; keeping the last full result");
  }
  const pad = LAUNCHPADS[0];
  const ctx = { calls: 0 };
  const rows: TransferRow[] = [];
  let truncated = false;
  for (const launcher of pad.launchers) {
    const res = await withTimeout(transfers(ctx, { toAddress: launcher, category: ["external"], order: "desc", maxCount: `0x${PAGE_ROWS.toString(16)}` }, 1));
    rows.push(...res.rows);
    truncated ||= res.truncated;
  }
  rows.sort((a, b) => (b.metadata?.blockTimestamp ?? "").localeCompare(a.metadata?.blockTimestamp ?? ""));
  const res = { rows, truncated };
  const txs = launchTxsInWindow(res.rows, nowMs);
  // A full page whose oldest row is still inside the window: older launches in the window were not read.
  const oldest = Date.parse(res.rows.at(-1)?.metadata?.blockTimestamp ?? "");
  const capped = (res.rows.length >= PAGE_ROWS || res.truncated) && Number.isFinite(oldest) && nowMs - oldest < WINDOW_HOURS * HOUR_MS;

  const candidates = txs.slice(0, RECEIPT_CANDIDATES);
  const records = await Promise.allSettled(candidates.map((c) => withTimeout(loadLaunchRecord(ctx, c.txHash))));
  const launches: RecentLaunch[] = [];
  let missingDetails = 0;
  records.forEach((r, i) => {
    if (r.status === "rejected") {
      missingDetails++;
      return;
    }
    if (r.value.kind !== "launch" || launches.length >= LIST_SIZE) return;
    launches.push({ txHash: candidates[i].txHash, token: getAddress(r.value.token), creator: getAddress(r.value.txFrom), launchedAtMs: candidates[i].timeMs });
  });
  // The router also receives ETH for ordinary curve buys, so in this fallback only launches confirmed by
  // their receipt are counted, and the count is marked as capped (it is a lower bound).
  void capped;
  return { timesMs: launches.map((l) => l.launchedAtMs), capped: true, launches, missingDetails };
}

const cache = sharedCache({ ttlMs: LAUNCHES_TTL_MS, load: () => loadRecentLaunches() });

/** The cached launch data. Never throws; `value` is null while unavailable. */
export function getRecentLaunches(): Promise<CacheRead<RecentLaunches>> {
  return cache.read();
}

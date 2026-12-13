import { getAddress, type Address } from "viem";
import { transfers, type TransferRow } from "@/lib/tools/launch-discovery";
import { loadLaunchRecord } from "@/lib/tools/launches";
import { LAUNCHPADS } from "@/lib/tools/launchpads";
import { sharedCache, withTimeout, type CacheRead } from "@/lib/tools/shared-cache";
import { HOUR_MS } from "@/lib/ui/explorer-format";

// The newest Montra launches on the whole chain, for the home page's stat cards, chart and launch list.
// Facts only: token, creator, time. Read in server code only, shared by all visitors, refreshed at most every
// 10 minutes.
//
// How: the same discovery signal as the forward test and launch-discovery.ts. Every Montra launch sends HYPE to
// the launcher, so ONE page of the provider's transfer index into the launcher (newest first, up to 1,000
// rows, direct and contract-made launches together) lists the launch transactions and their times. eth_getLogs
// is not an option on the free plan (10 blocks per call). The token and the creator (the signer) of the
// newest few come from the launch receipt, through loadLaunchRecord, which caches receipts on disk forever.
//
// Cost of one refresh (Alchemy compute units): alchemy_getAssetTransfers (120) plus one receipt read (20) for
// each of the newest RECEIPT_CANDIDATES launches not cached yet: at most 120 + 10 x 20 = 320 CU, usually 120
// plus a few receipts. At most 144 refreshes a day per server instance: about 17,000 to 46,000 CU a day.

export const LAUNCHES_TTL_MS = 10 * 60_000;
export const WINDOW_HOURS = 24;
/** Launches shown in the list. */
export const LIST_SIZE = 8;
/** Newest transactions whose receipts are read to fill the list (a few may turn out not to be launches). */
export const RECEIPT_CANDIDATES = 10;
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
};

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

export async function loadRecentLaunches(nowMs = Date.now()): Promise<RecentLaunches> {
  const pad = LAUNCHPADS[0];
  const ctx = { calls: 0 };
  const res = await withTimeout(
    transfers(ctx, { toAddress: pad.launcher, category: ["external", "internal"], order: "desc", maxCount: `0x${PAGE_ROWS.toString(16)}` }, 1),
  );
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
  return { timesMs: txs.map((t) => t.timeMs), capped, launches, missingDetails };
}

const cache = sharedCache({ ttlMs: LAUNCHES_TTL_MS, load: () => loadRecentLaunches() });

/** The cached launch data. Never throws; `value` is null while unavailable. */
export function getRecentLaunches(): Promise<CacheRead<RecentLaunches>> {
  return cache.read();
}

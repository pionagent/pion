import { type Address } from "viem";
import { plural } from "@/lib/plural";
import { CHAIN_ID, isRpcConfigured } from "@/lib/chain";
import { LAUNCH_BEHAVIOR_CONFIG, type LaunchBehaviorConfig } from "@/lib/scoring/config";
import { assessCreatorBehavior, type CreatorBehaviorAssessment, type LaunchFacts } from "@/lib/scoring/launch-behavior";
import { EARLY_WINDOW_SECONDS, EarlyBuyersError, getEarlyBuyers } from "@/lib/tools/early-buyers";
import { sharePct } from "@/lib/tools/launch-parse";
import { discoverLaunchRecords, LaunchDataError, RPC_BUSY_NOTE, type DiscoveredLaunch } from "@/lib/tools/launches";
import { DIRECT_PAGE_LIMIT, SIGNED_SCAN_PAGE_LIMIT } from "@/lib/tools/launch-discovery";
import { safeRpcReason } from "@/lib/tools/rpc-errors";
import { parseAddress } from "@/lib/tools/wallet-history";

// Loader for the launch-behavior assessment of a creator wallet. Read-only; RPC only; no AI.
//
// Calls are kept small: launch discovery and receipts reuse launches.ts and its disk cache (newest first, a few
// receipts per request), and early-buyer facts reuse early-buyers.ts and its disk cache. Launches not cached yet
// are computed one by one until the request's call budget is spent; the rest are marked "not computed yet" and
// the result is partial, so calling again continues where this request stopped.

export class CreatorBehaviorError extends Error {
  readonly status: 400;
  constructor(message: string) {
    super(message);
    this.status = 400;
    this.name = "CreatorBehaviorError";
  }
}

export type CreatorBehaviorResult = { address: Address; chainId: number } & CreatorBehaviorAssessment & {
    rpcCalls: number;
    fetchedAt: string;
  };

function launchFactsBase(r: DiscoveredLaunch): LaunchFacts {
  return {
    token: r.token,
    txHash: r.txHash,
    launchedAt: r.timestamp,
    discoveryPath: r.path,
    status: "not-computed-yet",
    note: null,
    creatorFirstBuyPct: sharePct(BigInt(r.creatorFirstBuyTokensRaw), BigInt(r.mintedSupplyRaw)),
    earlyBuyers: null,
    otherBuyers: null,
    linkedToCreatorCount: null,
    linkedToCreatorPct: null,
    fundedByCreatorCount: null,
    sharesCreatorFunderCount: null,
    signedByCreatorCount: null,
    launchOrNextBlockPct: null,
    allEarlyBuyersPct: null,
  };
}

export async function getCreatorBehavior(
  input: string,
  opts: { recent?: number; now?: number } = {},
  cfg: LaunchBehaviorConfig = LAUNCH_BEHAVIOR_CONFIG,
): Promise<CreatorBehaviorResult> {
  const address = parseAddress(input);
  const recent = opts.recent ?? cfg.creator.recentLaunches;
  if (!Number.isInteger(recent) || recent < 1 || recent > cfg.creator.maxRecentLaunches) {
    throw new CreatorBehaviorError(`n must be a whole number from 1 to ${cfg.creator.maxRecentLaunches}.`);
  }
  if (!isRpcConfigured) throw new LaunchDataError("ROBINHOOD_RPC_URL is not set.");
  const now = opts.now ?? Date.now();
  const ctx = { calls: 0 };

  // 1. Launches (full-history discovery; receipts newest first, within a small budget).
  const d = await discoverLaunchRecords(ctx, address, {
    maxNewReceipts: cfg.budget.maxNewReceipts,
    newestFirst: true,
    // Only the newest launch transactions matter here; a margin covers launches still in the early window and
    // transactions that turn out not to be launches.
    readNewest: recent + cfg.budget.receiptMargin,
  });
  const isOldEnough = (r: DiscoveredLaunch) => r.timestamp !== null && now - Date.parse(r.timestamp) >= EARLY_WINDOW_SECONDS * 1000;
  const tooRecent = d.records.filter((r) => !isOldEnough(r)).length;
  const selected = d.records.filter(isOldEnough).slice(0, recent);

  const gaps: string[] = [];
  if (d.discoveryTruncated) gaps.push(`The wallet has more than ${DIRECT_PAGE_LIMIT} transfers into the launchpad; only the first ${DIRECT_PAGE_LIMIT} were read.`);
  if (d.signedCoverage.error) gaps.push(d.signedCoverage.error);
  else if (!d.signedCoverage.complete) {
    gaps.push(`Launches signed through a contract were checked only partly (at most ${SIGNED_SCAN_PAGE_LIMIT} signed transactions per request); call again to continue.`);
  }
  // Receipts are read newest first, so unread launch transactions are usually older than the checked ones and
  // only make the total count approximate. If any is newer (or too few launches were read), the selection itself
  // may miss recent launches, which counts as incomplete discovery.
  const notes: string[] = [];
  const oldestSelected = selected.at(-1)?.timestamp ?? null;
  const pendingFound = d.found.filter((f) => d.pending.includes(f.hash));
  const unreadNewer = pendingFound.filter((f) => oldestSelected === null || selected.length < recent || (f.timestamp ?? "") > oldestSelected).length;
  if (d.rpcBusy) gaps.push(RPC_BUSY_NOTE);
  if (unreadNewer > 0) {
    gaps.push(`${plural(unreadNewer, "launch transaction")} that may be among the most recent ${unreadNewer === 1 ? "was" : "were"} not read yet in this request; call again to continue.`);
  } else if (pendingFound.length > 0) {
    notes.push(`${plural(pendingFound.length, "older launch transaction")} ${pendingFound.length === 1 ? "was" : "were"} not read yet, so the total launch count is approximate (they are counted but may include failed launches).`);
  }

  // 2. Early-buyer facts: cached ones cost nothing; cold ones are computed until the call budget is spent.
  let earlyBuyerCalls = 0;
  const launches: LaunchFacts[] = [];
  for (const r of selected) {
    const facts = launchFactsBase(r);
    if (earlyBuyerCalls >= cfg.budget.maxEarlyBuyerCalls) {
      facts.note = `Not computed in this request: the call budget (${cfg.budget.maxEarlyBuyerCalls} calls) was spent. Call again to continue.`;
      launches.push(facts);
      continue;
    }
    try {
      const eb = await getEarlyBuyers({ token: r.token, txHash: r.txHash, blockNumber: r.blockNumber, txFrom: r.txFrom, mintedSupplyRaw: r.mintedSupplyRaw, curve: r.curve });
      earlyBuyerCalls += eb.rpcCalls;
      facts.status = eb.status === "complete" ? "measured" : "partial";
      facts.note =
        eb.status === "complete"
          ? eb.cached
            ? "From the early-buyer cache."
            : "Computed in this request and cached."
          : `Partial early-buyer facts (${eb.coverage.selection}); values are lower bounds.`;
      facts.earlyBuyers = eb.counts.earlyBuyers;
      facts.otherBuyers = eb.counts.otherBuyers;
      facts.linkedToCreatorCount = eb.counts.linkedToCreator;
      facts.linkedToCreatorPct = eb.sharesOfSupplyPct.linkedToCreator ?? 0;
      facts.fundedByCreatorCount = eb.counts.fundedByCreator;
      facts.sharesCreatorFunderCount = eb.counts.sharingCreatorFunder;
      facts.signedByCreatorCount = eb.counts.boughtInTransactionSignedByCreator;
      facts.launchOrNextBlockPct = eb.sharesOfSupplyPct.launchOrNextBlockBuyers ?? 0;
      facts.allEarlyBuyersPct = eb.sharesOfSupplyPct.allEarlyBuyers ?? 0;
    } catch (err) {
      facts.status = "unavailable";
      facts.note = `Early buyers could not be read: ${err instanceof EarlyBuyersError ? err.message : safeRpcReason(err)}`;
    }
    launches.push(facts);
  }
  ctx.calls += earlyBuyerCalls;

  const assessment = assessCreatorBehavior(
    {
      address,
      launches,
      launchesConfirmed: d.records.length,
      launchTransactionsNotRead: d.pending.length,
      launchesTooRecent: tooRecent,
      requestedRecent: recent,
      discoveryGaps: gaps,
      notes,
    },
    cfg,
  );
  return { address, chainId: CHAIN_ID, ...assessment, rpcCalls: ctx.calls, fetchedAt: new Date().toISOString() };
}

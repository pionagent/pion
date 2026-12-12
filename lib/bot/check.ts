import type { ScoreResult } from "@/lib/scoring/types";
import type { CreatorBehaviorResult } from "@/lib/tools/creator-behavior";
import type { FundingResult } from "@/lib/tools/funding";
import type { LaunchesResult } from "@/lib/tools/launches";
import type { CachedOutcome } from "@/lib/tools/token-outcomes";
import type { WalletHistory } from "@/lib/tools/wallet-history";
import { safeErrorText } from "@/lib/bot/safe-error";
import { isValidAddressInput } from "@/lib/ui/format";

// One wallet check for the bot: the same library functions the web API routes call, run in-process (so the
// disk caches are shared with the web app), in parallel, under one total deadline. Never throws.

export type CheckDeps = {
  getWalletHistory(address: string): Promise<WalletHistory>;
  scoreWallet(history: WalletHistory): ScoreResult;
  findFundingSource(address: string): Promise<FundingResult>;
  findLaunchesByCreator(address: string): Promise<LaunchesResult>;
  getCreatorBehavior(address: string): Promise<CreatorBehaviorResult>;
  /** Optional, cache only (never a network call): what happened after a launch, as last read. */
  cachedOutcome?(token: string): CachedOutcome | null;
};

/** Cached outcome of the wallet's most recent launch that has one, and how many launches have one. */
export type OutcomeLine = { latest: CachedOutcome; cachedLaunches: number; launches: number };

export type PartState<T> =
  | { state: "ok"; value: T; ms: number }
  | { state: "error"; reason: string; ms: number }
  | { state: "timeout" };

export type CheckOutcome = {
  address: string;
  wallet: PartState<{ history: WalletHistory; score: ScoreResult }>;
  funding: PartState<FundingResult>;
  launches: PartState<LaunchesResult>;
  behavior: PartState<CreatorBehaviorResult>;
  outcome?: OutcomeLine | null;
  timeoutSeconds: number;
  totalMs: number;
};

export class InvalidCheckAddressError extends Error {}

export async function runCheck(
  address: string,
  deps: CheckDeps,
  opts: { timeoutMs: number; secrets?: readonly string[]; now?: () => number },
): Promise<CheckOutcome> {
  // Validate before any network call (the handler already did; this guards direct callers).
  if (!isValidAddressInput(address)) throw new InvalidCheckAddressError("Not a valid address.");
  const now = opts.now ?? Date.now;
  const started = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<{ state: "timeout" }>((resolve) => {
    timer = setTimeout(() => resolve({ state: "timeout" }), opts.timeoutMs);
  });

  // Each part settles to ok/error; the deadline turns anything still running into "timeout". Work that
  // misses the deadline keeps running in the background and fills the caches for the next check.
  const part = <T>(run: () => Promise<T>): Promise<PartState<T>> => {
    const t0 = now();
    const settled = (async (): Promise<PartState<T>> => {
      try {
        return { state: "ok", value: await run(), ms: now() - t0 };
      } catch (err) {
        return { state: "error", reason: safeErrorText(err, opts.secrets), ms: now() - t0 };
      }
    })();
    return Promise.race([settled, deadline]);
  };

  const [wallet, funding, launches, behavior] = await Promise.all([
    part(async () => {
      const history = await deps.getWalletHistory(address);
      return { history, score: deps.scoreWallet(history) };
    }),
    part(() => deps.findFundingSource(address)),
    part(() => deps.findLaunchesByCreator(address)),
    part(() => deps.getCreatorBehavior(address)),
  ]);
  clearTimeout(timer);
  const outcome = launches.state === "ok" ? outcomeLine(launches.value, deps) : null;
  return { address, wallet, funding, launches, behavior, outcome, timeoutSeconds: Math.round(opts.timeoutMs / 1000), totalMs: now() - started };
}

function outcomeLine(l: LaunchesResult, deps: CheckDeps): OutcomeLine | null {
  const list = l.launches ?? [];
  if (!deps.cachedOutcome || list.length === 0) return null;
  const found: CachedOutcome[] = [];
  for (const x of list) {
    try {
      const o = deps.cachedOutcome(x.token);
      if (o) found.push(o);
    } catch {
      // A cache read problem only hides this optional line.
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => b.launchedAt.localeCompare(a.launchedAt));
  return { latest: found[0], cachedLaunches: found.length, launches: list.length };
}

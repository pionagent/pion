import {
  ALERT_MIN_AGE_MS,
  formatAlert,
  formatWatchAlert,
  KEYS,
  MAX_ATTEMPTS,
  MAX_LAUNCHES_PER_RUN,
  RUN_WORK_MS,
  SEEN_TTL_SECONDS,
  selectDue,
  shouldAlert,
  utcDay,
  type AlertFacts,
  type LaunchTx,
} from "@/lib/alerts/logic";
import type { AlertStore } from "@/lib/alerts/store";

// One alert run, step by step (app/api/alerts/run/route.ts starts it; an outside scheduler calls that route
// every 10 minutes):
//  1. Take the run lock (one run at a time) and stop if today's compute-unit ceiling is reached.
//  2. Read the newest launch transactions (one page of the transfer index) and keep the ones from the cursor up
//     to one hour ago, oldest first.
//  3. For each: skip it if already checked; read the launch receipt (token, creator); assess the creator's launch
//     behavior; post to the channel when the label reports unusual patterns; mark it checked; move the cursor.
//  4. Stop early when the run's time, the per-run count or the daily ceiling is reached: the cursor stays at the
//     last launch checked, so the next run continues there. A launch whose check fails is tried again on the
//     next run, and skipped after MAX_ATTEMPTS failures.

export type LaunchFound = { kind: "launch"; token: string; creator: string } | { kind: "not-launch" };

export type Assessment = Omit<AlertFacts, "token" | "name" | "symbol" | "creator" | "launchedAtMs">;

export type RunDeps = {
  store: AlertStore;
  discover(): Promise<LaunchTx[]>;
  launch(txHash: string): Promise<LaunchFound>;
  assess(creator: string, txHash: string): Promise<Assessment>;
  tokenMeta(token: string): Promise<{ name: string | null; symbol: string | null }>;
  send(html: string): Promise<void>;
  /**
   * Watchlists of PION holders (lib/holder/watchlist.ts): every launch whose creator someone follows gets a
   * private message to each follower, whatever the assessment says. Absent when the watchlist is off.
   */
  watch?: {
    watchers(creator: string): Promise<string[]>;
    noteLaunch(creator: string, sec: number): Promise<void>;
    /** Sends to the follower's linked chat if they still hold enough PION; false when nothing was sent. */
    notify(owner: string, html: string): Promise<boolean>;
  };
  /** Compute units spent by this run so far. */
  cuUsed(): number;
  dailyCuBudget: number;
  now(): number;
  log(line: string): void;
};

export type RunSummary =
  | { status: "busy" }
  | { status: "paused"; reason: string }
  | {
      status: "done" | "stopped-early";
      due: number;
      checked: number;
      alerted: number;
      notLaunches: number;
      /** Private messages sent to followers of the creators. */
      watchAlerts: number;
      skippedAfterFailures: number;
      failed: number;
      skippedBacklog: boolean;
      cu: number;
      stopReason: string | null;
    };

/** Launches newer than this before the cutoff are looked at again on the next run (index delay margin). */
export const INDEX_LAG_MARGIN_MS = 10 * 60_000;
const LOCK_SECONDS = 90;

export async function runAlerts(deps: RunDeps): Promise<RunSummary> {
  const { store } = deps;
  const startedAt = deps.now();
  if (!(await store.set(KEYS.lock, String(startedAt), { nx: true, exSeconds: LOCK_SECONDS }))) return { status: "busy" };

  const day = utcDay(startedAt);
  try {
    const usedToday = Number((await store.get(KEYS.cu(day))) ?? "0") || 0;
    if (usedToday >= deps.dailyCuBudget) {
      return { status: "paused", reason: `today's compute-unit ceiling (${deps.dailyCuBudget}) is reached; runs continue after 00:00 UTC` };
    }
    const rawCursor = await store.get(KEYS.cursor);
    const cursorMs = rawCursor && Number.isFinite(Date.parse(rawCursor)) ? Date.parse(rawCursor) : null;

    const rows = await deps.discover();
    const sel = selectDue(rows, cursorMs, startedAt);
    if (sel.skippedBacklog) deps.log("Alert run: the cursor was more than 3 hours behind; older launches were skipped.");

    let cursor = sel.startMs;
    let checked = 0;
    let alerted = 0;
    let notLaunches = 0;
    let watchAlerts = 0;
    let skippedAfterFailures = 0;
    let failed = 0;
    let stopReason: string | null = null;

    for (const item of sel.due) {
      if (checked >= MAX_LAUNCHES_PER_RUN) stopReason = "per-run limit";
      else if (deps.now() - startedAt > RUN_WORK_MS) stopReason = "time limit";
      else if (usedToday + deps.cuUsed() >= deps.dailyCuBudget) stopReason = "daily compute-unit ceiling";
      if (stopReason) break;

      if (await store.get(KEYS.seen(item.txHash))) {
        cursor = Math.max(cursor, item.timeMs);
        continue;
      }
      try {
        const found = await deps.launch(item.txHash);
        if (found.kind !== "launch") {
          notLaunches++;
        } else {
          const a = await deps.assess(found.creator, item.txHash);
          let meta: { name: string | null; symbol: string | null } | null = null;
          const metaOf = async () => (meta ??= await deps.tokenMeta(found.token).catch(() => ({ name: null, symbol: null })));
          if (shouldAlert(a.label)) {
            await deps.send(formatAlert({ ...a, ...(await metaOf()), token: found.token, creator: found.creator, launchedAtMs: item.timeMs }));
            alerted++;
          }
          if (deps.watch) {
            // A follower's message never holds up the channel: failures are logged and not tried again.
            try {
              const owners = await deps.watch.watchers(found.creator);
              if (owners.length > 0) {
                await deps.watch.noteLaunch(found.creator, Math.floor(item.timeMs / 1000));
                const html = formatWatchAlert({ ...a, ...(await metaOf()), token: found.token, creator: found.creator, launchedAtMs: item.timeMs });
                for (const owner of owners) {
                  try {
                    if (await deps.watch.notify(owner, html)) watchAlerts++;
                  } catch (err) {
                    deps.log(`Alert run: a watchlist message could not be sent (${err instanceof Error ? err.message : String(err)}).`);
                  }
                }
              }
            } catch (err) {
              deps.log(`Alert run: watchlists could not be read (${err instanceof Error ? err.message : String(err)}).`);
            }
          }
        }
        await store.set(KEYS.seen(item.txHash), "1", { exSeconds: SEEN_TTL_SECONDS });
        checked++;
        cursor = Math.max(cursor, item.timeMs);
      } catch (err) {
        const fails = await store.incrBy(KEYS.fails(item.txHash), 1, 24 * 3600);
        const reason = err instanceof Error ? err.message : String(err);
        if (fails >= MAX_ATTEMPTS) {
          deps.log(`Alert run: a launch failed ${fails} times and is skipped (${reason}).`);
          await store.set(KEYS.seen(item.txHash), "skipped", { exSeconds: SEEN_TTL_SECONDS });
          skippedAfterFailures++;
          cursor = Math.max(cursor, item.timeMs);
          continue;
        }
        deps.log(`Alert run: a launch check failed (attempt ${fails} of ${MAX_ATTEMPTS}); it is tried again on the next run (${reason}).`);
        failed++;
        stopReason = "a check failed";
        break;
      }
    }

    // Everything due was handled: move up to the cutoff, minus a margin for launches the index shows late.
    if (!stopReason) cursor = Math.max(cursor, sel.cutoffMs - INDEX_LAG_MARGIN_MS);
    // The cursor starts at the window start (never before the last cursor) and never passes the cutoff.
    cursor = Math.min(cursor, startedAt - ALERT_MIN_AGE_MS);
    await store.set(KEYS.cursor, new Date(cursor).toISOString());

    const summary: RunSummary = {
      status: stopReason ? "stopped-early" : "done",
      due: sel.due.length,
      checked,
      alerted,
      notLaunches,
      watchAlerts,
      skippedAfterFailures,
      failed,
      skippedBacklog: sel.skippedBacklog,
      cu: deps.cuUsed(),
      stopReason,
    };
    await store.set(KEYS.last, JSON.stringify({ at: new Date(startedAt).toISOString(), ...summary }), { exSeconds: 7 * 24 * 3600 });
    return summary;
  } finally {
    try {
      if (deps.cuUsed() > 0) await store.incrBy(KEYS.cu(day), deps.cuUsed(), 2 * 24 * 3600);
    } finally {
      await store.del(KEYS.lock).catch(() => undefined);
    }
  }
}

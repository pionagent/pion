import { erc20Abi, getAddress, type Address } from "viem";
import { ALERT_MIN_CREATOR_LAUNCHES, ALERT_RECENT_LAUNCHES, readAlertSettings, launchTxsFromRows, redact, type AlertSettings } from "@/lib/alerts/logic";
import { runAlerts, type Assessment, type RunSummary } from "@/lib/alerts/run";
import { createRestStore } from "@/lib/alerts/store";
import { getPublicClient, isRpcConfigured } from "@/lib/chain";
import { getCreatorBehavior, type CreatorBehaviorResult } from "@/lib/tools/creator-behavior";
import { findViaExplorerTxlist, transfers } from "@/lib/tools/launch-discovery";
import { cachedTokenMeta, loadLaunchRecord, saveTokenMeta } from "@/lib/tools/launches";
import { LAUNCHPADS, MULTICALL3 } from "@/lib/tools/launchpads";
import { launchesFromExplorer } from "@/lib/tools/recent-launches";
import { cuOf } from "@/lib/tools/token-budget";
import { holderAccessFromEnv } from "@/lib/holder/telegram";
import { watchStoreFromEnv } from "@/lib/holder/watchlist";

// The real dependencies of an alert run: the chain (same loaders and disk caches as the web app), Telegram's
// sendMessage and the alert database. Used only by app/api/alerts/run/route.ts.

const rpcUrl = process.env.ROBINHOOD_RPC_URL?.trim() ?? "";
/** The assessment is asked again while it reports "call again to continue", within the run's time. */
const ASSESS_TRIES = 3;
/** Launches older than this are not looked up again by discovery. */
const DISCOVERY_HOURS = 6;

export const alertLog = (line: string) => console.log(`[alerts] ${redact(line)}`);

/**
 * Counts the compute units of RPC requests (only requests to ROBINHOOD_RPC_URL) while installed. The count may
 * include other requests served by the same instance at the same time, which only makes it more careful.
 */
function installCuCounter(): { cu: () => number; uninstall: () => void } {
  const realFetch = globalThis.fetch;
  let cu = 0;
  globalThis.fetch = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (rpcUrl && url === rpcUrl) {
      try {
        const body = JSON.parse(String(init?.body ?? "null"));
        for (const b of Array.isArray(body) ? body : [body]) cu += cuOf(String(b?.method ?? "unknown"));
      } catch {
        cu += cuOf("unknown");
      }
    }
    return realFetch(input, init);
  };
  return { cu: () => cu, uninstall: () => void (globalThis.fetch = realFetch) };
}

function toAssessment(b: CreatorBehaviorResult, txHash: string): Assessment {
  const own = b.launches.find((l) => l.txHash.toLowerCase() === txHash.toLowerCase());
  const ruleLabel = new Map(b.rules.map((r) => [r.id, r.label]));
  return {
    label: b.assessment.label,
    confidence: b.assessment.confidence,
    status: b.status,
    launchesConfirmed: b.coverage.launchesConfirmed,
    launchesMeasured: b.coverage.launchesMeasured,
    rules: b.rules.map((r) => ({ label: r.label, launchesWithPattern: r.launchesWithPattern, launchesChecked: r.launchesChecked })),
    thisLaunch: own ? own.patterns.map((p) => ruleLabel.get(p.rule) ?? String(p.rule)) : [],
  };
}

/** What a skipped creator counts as: quiet, so nothing is posted, and no compute units are spent. */
function notAssessed(launchesFound: number): Assessment {
  return {
    label: "insufficient data",
    confidence: "low",
    status: "complete",
    launchesConfirmed: launchesFound,
    launchesMeasured: 0,
    rules: [],
    thisLaunch: [],
  };
}

async function sendTelegram(settings: AlertSettings, html: string, chatId: string | number = settings.chatId): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${settings.botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("Telegram could not be reached.");
  }
  if (!res.ok) {
    let description = "";
    try {
      description = String(((await res.json()) as { description?: unknown }).description ?? "").slice(0, 120);
    } catch {
      // no body
    }
    throw new Error(`Telegram refused the message (HTTP ${res.status}${description ? `: ${description}` : ""}).`);
  }
}

/**
 * Watchlist messages (lib/holder/watchlist.ts): null until the PION token is launched and Redis is connected. A
 * follower gets the message only in the chat linked to their wallet, and only while it holds enough PION.
 */
function watchDeps(settings: AlertSettings) {
  const store = watchStoreFromEnv(process.env);
  const holders = holderAccessFromEnv(process.env);
  if (!store || !holders) return undefined;
  return {
    watchers: (creator: string) => store.watchers(getAddress(creator)),
    noteLaunch: (creator: string, sec: number) => store.noteLaunch(getAddress(creator), sec),
    async notify(owner: string, html: string) {
      const chat = await store.chatOf(getAddress(owner));
      if (chat === null) return false;
      const access = await holders.access(chat);
      if (!access.ok || access.address.toLowerCase() !== owner.toLowerCase()) return false;
      await sendTelegram(settings, html, chat);
      return true;
    },
  };
}

/** Runs one alert run with the real dependencies. Never throws; returns what happened. */
export async function runLiveAlerts(): Promise<(RunSummary & { skippedFewLaunches?: number }) | { status: "not-configured"; problems: string[] } | { status: "error"; reason: string }> {
  const read = readAlertSettings(process.env);
  if (!read.ok) return { status: "not-configured", problems: read.problems };
  if (!isRpcConfigured) return { status: "not-configured", problems: ["ROBINHOOD_RPC_URL"] };
  const settings = read.settings;
  const counter = installCuCounter();
  const ctx = { calls: 0 };
  const pad = LAUNCHPADS[0];
  let skippedFewLaunches = 0;
  try {
    const summary = await runAlerts({
      store: createRestStore(settings.storeUrl, settings.storeToken),
      dailyCuBudget: settings.dailyCuBudget,
      now: Date.now,
      log: alertLog,
      cuUsed: counter.cu,
      async discover() {
        // Preferred: the Pons factory's TokenLaunched events of the last 6 hours from the explorer (no CU).
        const viaExplorer = await launchesFromExplorer(Date.now(), DISCOVERY_HOURS);
        if (viaExplorer) return viaExplorer.launches.map((l) => ({ txHash: l.txHash, timeMs: l.launchedAtMs }));
        // Fallback: the newest transfers into the factory and the router (the router also sees curve buys,
        // which the launch step reports as not-launch).
        const rows = [];
        for (const launcher of pad.launchers) rows.push(...(await transfers(ctx, { toAddress: launcher, category: ["external"], order: "desc" }, 1)).rows);
        return launchTxsFromRows(rows);
      },
      async launch(txHash) {
        const r = await loadLaunchRecord(ctx, txHash);
        return r.kind === "launch" ? { kind: "launch", token: getAddress(r.token), creator: getAddress(r.txFrom) } : { kind: "not-launch" };
      },
      async assess(creator, txHash) {
        // Free first look (explorer, no CU): a creator with fewer than ALERT_MIN_CREATOR_LAUNCHES launches, or one
        // the explorer cannot count right now, is not assessed.
        const pre = await findViaExplorerTxlist(getAddress(creator));
        if (!pre || pre.found.length < ALERT_MIN_CREATOR_LAUNCHES) {
          skippedFewLaunches++;
          return notAssessed(pre?.found.length ?? 0);
        }
        const opts = { recent: ALERT_RECENT_LAUNCHES };
        let b = await getCreatorBehavior(creator, opts);
        for (let i = 1; i < ASSESS_TRIES && b.status === "partial"; i++) b = await getCreatorBehavior(creator, opts);
        return toAssessment(b, txHash);
      },
      async tokenMeta(token) {
        const cached = cachedTokenMeta(token as Address);
        if (cached) return { name: cached.name, symbol: cached.symbol };
        const res = await getPublicClient().multicall({
          contracts: [
            { address: token as Address, abi: erc20Abi, functionName: "name" },
            { address: token as Address, abi: erc20Abi, functionName: "symbol" },
            { address: token as Address, abi: erc20Abi, functionName: "decimals" },
          ] as const,
          multicallAddress: MULTICALL3,
          allowFailure: true,
          batchSize: 0,
        });
        const name = res[0].status === "success" && typeof res[0].result === "string" ? res[0].result : null;
        const symbol = res[1].status === "success" && typeof res[1].result === "string" ? res[1].result : null;
        if (res[2].status === "success" && typeof res[2].result === "number") await saveTokenMeta(token as Address, { name, symbol, decimals: res[2].result });
        return { name, symbol };
      },
      send: (html) => sendTelegram(settings, html),
      watch: watchDeps(settings),
    });
    return "checked" in summary ? { ...summary, skippedFewLaunches } : summary;
  } catch (err) {
    return { status: "error", reason: redact(err instanceof Error ? err.message : String(err)).slice(0, 200) };
  } finally {
    counter.uninstall();
  }
}

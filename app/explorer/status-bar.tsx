import { connection } from "next/server";
import type { Lang } from "@/lib/i18n/config";
import { makeT } from "@/lib/i18n/translate";
import { CHAIN_ID } from "@/lib/chain";
import { getNetworkStats, type NetworkStats } from "@/lib/tools/network-stats";
import { Icon } from "./icons";
import ThemeToggle from "../theme-toggle";
import { formatBlockNumber, formatGwei, formatSeconds } from "@/lib/ui/explorer-format";

// The slim bar at the very top of every page: network name, latest block, average block time and gas price.
// The figures come from the shared 5-minute cache (lib/tools/network-stats.ts), never from a chain read per
// visitor. Rendered at request time inside Suspense, so the rest of the page never waits for it.

export default async function StatusBar({ lang }: { lang: Lang }) {
  await connection();
  const { value } = await getNetworkStats();
  return <StatusBarView state={value ? { kind: "ok", stats: value } : { kind: "unavailable" }} lang={lang} />;
}

type State = { kind: "loading" } | { kind: "unavailable" } | { kind: "ok"; stats: NetworkStats };

export function StatusBarView({ state, lang = "en" }: { state: State; lang?: Lang }) {
  const t = makeT(lang);
  const tone = state.kind === "ok" ? "ok" : state.kind === "unavailable" ? "warn" : "idle";
  return (
    <div className={`status-bar ${tone}`} role="status" aria-label={t("Robinhood Chain status")}>
      <div className="wrap status-bar-inner">
        <span className="status-item">
          <span className="dot" aria-hidden="true" />
          <Icon name="globe" size={14} />
          <span className="status-name">Robinhood Chain</span>
          <span className="status-extra muted">{t("chain {id}", { id: CHAIN_ID })}</span>
        </span>
        {state.kind === "unavailable" && <span className="status-item muted">{t("Network data unavailable")}</span>}
        {state.kind === "ok" && (
          <>
            <span className="status-item">{t("Block #{n}", { n: formatBlockNumber(state.stats.latestBlock) })}</span>
            {state.stats.avgBlockTimeS !== null && (
              <span className="status-item status-extra">{t("Avg block time {s} s", { s: formatSeconds(state.stats.avgBlockTimeS) })}</span>
            )}
            {typeof state.stats.ethUsd === "number" && (
              <span className="status-item">
                <Icon name="eth" size={14} />
                ETH <b>${state.stats.ethUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}</b>
              </span>
            )}
            <span className="status-item status-extra"><Icon name="gas" size={14} />{t("Gas {g} gwei", { g: formatGwei(BigInt(state.stats.gasPriceWei)) })}</span>
          </>
        )}
        <span className="status-theme">
          <ThemeToggle />
        </span>
        <a className="status-item status-alerts" href="https://t.me/pionalerts" target="_blank" rel="noopener noreferrer">
          <Icon name="send" size={14} />
          @pionalerts
        </a>
      </div>
    </div>
  );
}

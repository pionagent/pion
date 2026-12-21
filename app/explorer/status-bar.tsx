import { connection } from "next/server";
import type { Lang } from "@/lib/i18n/config";
import { makeT, type T } from "@/lib/i18n/translate";
import { CHAIN_ID } from "@/lib/chain";
import { getNetworkStats, type NetworkStats } from "@/lib/tools/network-stats";
import { Icon } from "./icons";
import ThemeToggle from "../theme-toggle";
import WalletButton from "../wallet-button";
import { holderEnabled } from "@/lib/holder/config";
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
          // Phones: the figures run slowly to the left in a loop (the second copy closes the gap), while the dot and
          // the network name stay put. Wider screens show the first copy as plain items (CSS).
          <div className="status-ticker">
            <div className="status-track">
              <StatusFigures stats={state.stats} t={t} />
              <span className="status-item status-ticker-only">{t("chain {id}", { id: CHAIN_ID })}</span>
              <span className="status-copy" aria-hidden="true">
                <StatusFigures stats={state.stats} t={t} />
                <span className="status-item">{t("chain {id}", { id: CHAIN_ID })}</span>
              </span>
            </div>
          </div>
        )}
        {holderEnabled() && <WalletButton place="bar" />}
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

function StatusFigures({ stats, t }: { stats: NetworkStats; t: T }) {
  return (
    <>
      <span className="status-item">{t("Block #{n}", { n: formatBlockNumber(stats.latestBlock) })}</span>
      {stats.avgBlockTimeS !== null && <span className="status-item status-extra">{t("Avg block time {s} s", { s: formatSeconds(stats.avgBlockTimeS) })}</span>}
      {typeof stats.ethUsd === "number" && (
        <span className="status-item">
          <Icon name="eth" size={14} />
          ETH <b>${stats.ethUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}</b>
        </span>
      )}
      <span className="status-item status-extra">
        <Icon name="gas" size={14} />
        {t("Gas {g} gwei", { g: formatGwei(BigInt(stats.gasPriceWei)) })}
      </span>
    </>
  );
}

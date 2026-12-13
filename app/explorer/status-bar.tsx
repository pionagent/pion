import { connection } from "next/server";
import { ELYSIUM_CHAIN_ID } from "@/lib/chain";
import { getNetworkStats, type NetworkStats } from "@/lib/tools/network-stats";
import { formatBlockNumber, formatGwei, formatSeconds } from "@/lib/ui/explorer-format";

// The slim bar at the very top of every page: network name, latest block, average block time and gas price.
// The figures come from the shared 5-minute cache (lib/tools/network-stats.ts), never from a chain read per
// visitor. Rendered at request time inside Suspense, so the rest of the page never waits for it.

export default async function StatusBar() {
  await connection();
  const { value } = await getNetworkStats();
  return <StatusBarView state={value ? { kind: "ok", stats: value } : { kind: "unavailable" }} />;
}

type State = { kind: "loading" } | { kind: "unavailable" } | { kind: "ok"; stats: NetworkStats };

export function StatusBarView({ state }: { state: State }) {
  const tone = state.kind === "ok" ? "ok" : state.kind === "unavailable" ? "warn" : "idle";
  return (
    <div className={`status-bar ${tone}`} role="status" aria-label="Elysium network status">
      <div className="wrap status-bar-inner">
        <span className="status-item">
          <span className="dot" aria-hidden="true" />
          <span className="status-name">Elysium</span>
          <span className="status-extra muted">chain {ELYSIUM_CHAIN_ID}</span>
        </span>
        {state.kind === "unavailable" && <span className="status-item muted">Network data unavailable</span>}
        {state.kind === "ok" && (
          <>
            <span className="status-item">Block #{formatBlockNumber(state.stats.latestBlock)}</span>
            {state.stats.avgBlockTimeS !== null && (
              <span className="status-item status-extra">Avg block time {formatSeconds(state.stats.avgBlockTimeS)} s</span>
            )}
            <span className="status-item status-extra">Gas {formatGwei(BigInt(state.stats.gasPriceWei))} gwei</span>
          </>
        )}
      </div>
    </div>
  );
}

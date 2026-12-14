import Link from "next/link";
import { connection } from "next/server";
import { requestTimeMs, type CacheRead } from "@/lib/tools/shared-cache";
import { getNetworkStats, type NetworkStats } from "@/lib/tools/network-stats";
import { getRecentLaunches, WINDOW_HOURS, type RecentLaunches } from "@/lib/tools/recent-launches";
import {
  describeHourly,
  formatBlockNumber,
  formatGwei,
  formatSeconds,
  hourlyBuckets,
  relativeTime,
  shortAddress,
} from "@/lib/ui/explorer-format";
import type { CountKind } from "@/lib/motion";
import CountUp from "../motion/count-up";
import CopyButton from "./copy-button";
import { Icon, type IconName } from "./icons";

// The home page's explorer block: four stat cards, the launches-per-hour chart and the latest launches. Every
// figure comes from the shared caches (lib/tools/network-stats.ts, 5 minutes; lib/tools/recent-launches.ts,
// 10 minutes), never from a chain read per visitor. Facts only: numbers, addresses and times, no assessment.

const DASH = "—";

// ---- Stat cards and chart ----------------------------------------------------------------------------------

export async function StatCards() {
  await connection();
  const [stats, launches] = await Promise.all([getNetworkStats(), getRecentLaunches()]);
  return <StatCardsView stats={stats} launches={launches} nowMs={requestTimeMs()} />;
}

/** One stat card. With `count`, the value counts up once as it comes into view (app/motion/count-up.tsx); the
 *  final text is `value`, formatted exactly as before. */
function StatCard({ icon, label, value, unit, count }: { icon: IconName; label: string; value: string; unit?: string; count?: { value: number | null; kind: CountKind } }) {
  const missing = value === DASH;
  return (
    <div className="stat-card panel">
      <p className="stat-label">
        <Icon name={icon} size={16} />
        {label}
      </p>
      <p className={missing ? "stat-value muted" : "stat-value"}>
        {count && !missing ? <CountUp value={count.value} final={value} kind={count.kind} /> : value}
        {!missing && unit && <span className="stat-unit"> {unit}</span>}
      </p>
    </div>
  );
}

export function StatCardsView({
  stats,
  launches,
  nowMs,
}: {
  stats: CacheRead<NetworkStats> | null;
  launches: CacheRead<RecentLaunches> | null;
  nowMs: number;
}) {
  const s = stats?.value ?? null;
  const l = launches?.value ?? null;
  const buckets = l ? hourlyBuckets(l.timesMs, nowMs, WINDOW_HOURS) : null;
  const count = buckets ? buckets.reduce((a, b) => a + b, 0) : null;
  const countText = count === null ? DASH : `${count.toLocaleString("en-US")}${l?.capped ? "+" : ""}`;

  return (
    <section className="explorer-stats" aria-label="Network figures">
      <div className="stat-grid">
        <StatCard icon="cube" label="Latest block" value={s ? formatBlockNumber(s.latestBlock) : DASH} count={{ value: s ? Number(s.latestBlock) : null, kind: "int" }} />
        <StatCard
          icon="clock"
          label="Average block time"
          value={s && s.avgBlockTimeS !== null ? formatSeconds(s.avgBlockTimeS) : DASH}
          unit="s"
          count={{ value: s?.avgBlockTimeS ?? null, kind: "fixed1" }}
        />
        <StatCard
          icon="gas"
          label="Gas price"
          value={s ? formatGwei(BigInt(s.gasPriceWei)) : DASH}
          unit="gwei"
          count={{ value: s ? Number(BigInt(s.gasPriceWei)) / 1e9 : null, kind: "fixed2" }}
        />
        <StatCard icon="rocket" label={`Launches in ${WINDOW_HOURS} hours`} value={countText} count={{ value: count, kind: "int" }} />
      </div>
      <LaunchChart buckets={buckets} capped={Boolean(l?.capped)} loading={launches === null} />
    </section>
  );
}

const CHART_W = 480;
const CHART_H = 150;
const CHART_PAD = 6;

/** Area chart of launches per hour, oldest on the left. Inline SVG; the caption carries the same facts. */
function LaunchChart({ buckets, capped, loading }: { buckets: number[] | null; capped: boolean; loading: boolean }) {
  const title = `Launches per hour, last ${WINDOW_HOURS} hours`;
  if (!buckets) {
    return (
      <figure className="chart-card panel">
        <figcaption className="chart-title">{title}</figcaption>
        <div className="chart-empty muted">{loading ? "Loading launch data…" : "Launch data unavailable right now."}</div>
      </figure>
    );
  }
  const max = Math.max(1, ...buckets);
  const step = (CHART_W - CHART_PAD * 2) / (buckets.length - 1);
  const pts = buckets.map((v, i) => [CHART_PAD + i * step, CHART_H - CHART_PAD - (v / max) * (CHART_H - CHART_PAD * 2)] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts.at(-1)![0].toFixed(1)} ${CHART_H - CHART_PAD} L${pts[0][0].toFixed(1)} ${CHART_H - CHART_PAD} Z`;
  const summary = describeHourly(buckets) + (capped ? " Older launches in the window were not counted." : "");
  return (
    <figure className="chart-card panel">
      <p className="chart-title">{title}</p>
      <svg className="chart" viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} className="chart-grid" x1={0} x2={CHART_W} y1={CHART_PAD + f * (CHART_H - CHART_PAD * 2)} y2={CHART_PAD + f * (CHART_H - CHART_PAD * 2)} />
        ))}
        <path className="chart-area" d={area} />
        <path className="chart-line" d={line} />
      </svg>
      <div className="chart-axis muted" aria-hidden="true">
        <span>{WINDOW_HOURS} h ago</span>
        <span>{WINDOW_HOURS / 2} h ago</span>
        <span>now</span>
      </div>
      <figcaption className="chart-summary muted">{summary}</figcaption>
    </figure>
  );
}

// ---- Latest launches ---------------------------------------------------------------------------------------

export async function LatestLaunches() {
  await connection();
  const launches = await getRecentLaunches();
  return <LatestLaunchesView launches={launches} nowMs={requestTimeMs()} />;
}

export function LatestLaunchesView({ launches, nowMs }: { launches: CacheRead<RecentLaunches> | null; nowMs: number }) {
  const l = launches?.value ?? null;
  const rows = l ? l.launches.filter((x) => nowMs - x.launchedAtMs < WINDOW_HOURS * 3_600_000) : [];
  const anyInWindow = l ? l.timesMs.some((t) => nowMs - t < WINDOW_HOURS * 3_600_000) : false;

  let body;
  if (launches === null) {
    body = <p className="muted launches-state">Loading the latest launches…</p>;
  } else if (!l || (rows.length === 0 && anyInWindow)) {
    body = <p className="muted launches-state">Launch data unavailable right now.</p>;
  } else if (rows.length === 0) {
    body = <p className="muted launches-state">No launches found in the last {WINDOW_HOURS} hours.</p>;
  } else {
    body = (
      <table className="launch-table">
        <thead>
          <tr>
            <th scope="col">Token</th>
            <th scope="col">Creator</th>
            <th scope="col">Launched</th>
            <th scope="col">
              <span className="visually-hidden">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.txHash}>
              <td data-label="Token">
                <Link href={`/token/${r.token}`} className="addr mono" title={r.token} aria-label={`Token report for ${r.token}`}>
                  {shortAddress(r.token)}
                </Link>
                <CopyButton value={r.token} label="Copy token address" />
              </td>
              <td data-label="Creator">
                <span className="addr mono" title={r.creator}>
                  {shortAddress(r.creator)}
                </span>
                <CopyButton value={r.creator} label="Copy creator address" />
              </td>
              <td data-label="Launched">
                <time dateTime={new Date(r.launchedAtMs).toISOString()} title={new Date(r.launchedAtMs).toUTCString()}>
                  {relativeTime(r.launchedAtMs, nowMs)}
                </time>
              </td>
              <td className="launch-action">
                <Link href={`/wallet/${r.creator}`} className="btn btn-quiet">
                  Check creator
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <section className="panel launches" aria-labelledby="launches-title">
      <div className="launches-head">
        <h2 id="launches-title">Latest launches</h2>
        <span className="muted small">Montra · last {WINDOW_HOURS} hours</span>
      </div>
      {body}
      <p className="muted small launches-note">
        Showing the latest launches found on Montra. Listing a launch is not an assessment of it. See the <Link href="/disclaimer">Disclaimer</Link>.
      </p>
    </section>
  );
}

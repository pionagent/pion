import Link from "next/link";
import { connection } from "next/server";
import { requestTimeMs, type CacheRead } from "@/lib/tools/shared-cache";
import type { NetworkStats } from "@/lib/tools/network-stats";
import { getRecentLaunches, WINDOW_HOURS, type RecentLaunches } from "@/lib/tools/recent-launches";
import {
  describeHourly,
  hourlyBuckets,
  relativeTime,
  shortAddress,
} from "@/lib/ui/explorer-format";
import CopyButton from "./copy-button";
import { Icon } from "./icons";

// The home page's explorer block: four stat cards, the launches-per-hour chart and the latest launches. Every
// figure comes from the shared caches (lib/tools/network-stats.ts, 5 minutes; lib/tools/recent-launches.ts,
// 10 minutes), never from a chain read per visitor. Facts only: numbers, addresses and times, no assessment.

const DASH = "—";

/** A two-color gradient picked from the address, so each token gets its own stable avatar. Pure. */
export function avatarStyle(address: string): { background: string } {
  const colors = ["#4fe3a6", "#2fc4a0", "#9b8cff", "#5cb8ff", "#ff8a5c", "#ffc857", "#ff7eb6"];
  const h = parseInt(address.slice(2, 10), 16) || 0;
  const a = colors[h % colors.length];
  const b = colors[Math.floor(h / 7) % colors.length];
  return { background: `linear-gradient(135deg, ${a}, ${b === a ? colors[(h + 3) % colors.length] : b})` };
}

// ---- Stat cards and chart ----------------------------------------------------------------------------------

export async function StatCards() {
  await connection();
  const launches = await getRecentLaunches();
  return <StatCardsView launches={launches} nowMs={requestTimeMs()} />;
}

export function StatCardsView({
  launches,
  nowMs,
}: {
  /** Not shown any more (the status bar has block, block time and gas); kept so callers need not change. */
  stats?: CacheRead<NetworkStats> | null;
  launches: CacheRead<RecentLaunches> | null;
  nowMs: number;
}) {
  const l = launches?.value ?? null;
  const buckets = l ? hourlyBuckets(l.timesMs, nowMs, WINDOW_HOURS) : null;
  const count = buckets ? buckets.reduce((a, b) => a + b, 0) : null;
  const countText = count === null ? DASH : `${count.toLocaleString("en-US")}${l?.capped ? "+" : ""}`;
  const grad = l?.graduatedCount;
  const gradText = typeof grad === "number" ? grad.toLocaleString("en-US") : DASH;

  // Block, block time and gas are in the status bar on every page, so the home page shows only the launches.
  return (
    <section className="home-stats" aria-label="Launch activity">
      <div className="panel mini-stat">
        <span className="icon-box" aria-hidden="true">
          <Icon name="rocket" size={20} />
        </span>
        <div>
          <p className="stat-label">Launches {WINDOW_HOURS}h</p>
          <p className={countText === DASH ? "stat-value muted" : "stat-value"}>{countText}</p>
        </div>
      </div>
      <div className="panel mini-stat">
        <span className="icon-box" aria-hidden="true">
          <Icon name="cap" size={20} />
        </span>
        <div>
          <p className="stat-label">Graduated {WINDOW_HOURS}h</p>
          <p className={gradText === DASH ? "stat-value muted" : "stat-value"}>{gradText}</p>
        </div>
      </div>
      <LaunchChart buckets={buckets} capped={Boolean(l?.capped)} loading={launches === null} />
    </section>
  );
}

const CHART_W = 480;
const CHART_H = 110;
const BAR_GAP = 5;

/** Bar chart of launches per hour, oldest on the left, the current hour brightest. Inline SVG; the caption carries the same facts. */
function LaunchChart({ buckets, capped, loading }: { buckets: number[] | null; capped: boolean; loading: boolean }) {
  const title = `Launches per hour, last ${WINDOW_HOURS} hours`;
  const head = (
    <p className="stat-label">
      <span className="icon-box small" aria-hidden="true">
        <Icon name="bars" size={16} />
      </span>
      Launches per hour
    </p>
  );
  if (!buckets) {
    return (
      <figure className="chart-card panel">
        {head}
        <figcaption className="visually-hidden">{title}</figcaption>
        <div className="chart-empty muted">{loading ? "Loading launch data…" : "Launch data unavailable right now."}</div>
      </figure>
    );
  }
  const max = Math.max(1, ...buckets);
  const w = CHART_W / buckets.length;
  const summary = describeHourly(buckets) + (capped ? " Older launches in the window were not counted." : "");
  return (
    <figure className="chart-card panel">
      {head}
      <p className="visually-hidden">{title}</p>
      <svg className="chart bars" viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {buckets.map((v, i) => {
          const h = v === 0 ? 2 : Math.max(4, (v / max) * (CHART_H - 4));
          return (
            <rect
              key={i}
              className={i === buckets.length - 1 ? "hbar now" : "hbar"}
              x={(i * w + BAR_GAP / 2).toFixed(1)}
              y={(CHART_H - h).toFixed(1)}
              width={(w - BAR_GAP).toFixed(1)}
              height={h.toFixed(1)}
              rx={3}
            />
          );
        })}
      </svg>
      <div className="chart-axis muted" aria-hidden="true">
        <span>{WINDOW_HOURS} h ago</span>
        <span>now</span>
      </div>
      <figcaption className="visually-hidden">{summary}</figcaption>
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
    const graduated = new Set(l.graduatedTokens ?? []);
    body = (
      <ul className="launch-list">
        {rows.map((r) => {
          const n = l.names?.[r.token.toLowerCase()];
          const isNew = nowMs - r.launchedAtMs < 3_600_000;
          const tag = graduated.has(r.token.toLowerCase()) ? { cls: "tag-teal", text: "Graduated" } : isNew ? { cls: "tag-violet", text: "New" } : null;
          return (
            <li key={r.txHash} className="launch-row">
              <span className="avatar" style={avatarStyle(r.token)} aria-hidden="true" />
              <div className="launch-main">
                <Link href={`/token/${r.token}`} className="launch-name" title={r.token} aria-label={`Token report for ${r.token}`}>
                  {n ? (
                    <>
                      {n.name || n.symbol}
                      {n.name && n.symbol ? <span className="muted"> · {n.symbol}</span> : null}
                    </>
                  ) : (
                    <span className="mono">{shortAddress(r.token)}</span>
                  )}
                </Link>
                <p className="launch-sub mono">
                  by{" "}
                  <span className="addr" title={r.creator}>
                    {shortAddress(r.creator)}
                  </span>
                  <CopyButton value={r.creator} label="Copy creator address" /> ·{" "}
                  <time dateTime={new Date(r.launchedAtMs).toISOString()} title={new Date(r.launchedAtMs).toUTCString()}>
                    {relativeTime(r.launchedAtMs, nowMs)}
                  </time>
                </p>
              </div>
              {tag && <span className={`tag ${tag.cls}`}>{tag.text}</span>}
              <Link href={`/wallet/${r.creator}`} className="btn btn-quiet launch-check">
                Check creator
              </Link>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section className="panel launches" aria-labelledby="launches-title">
      <div className="launches-head">
        <h2 id="launches-title">
          <span className="icon-box small" aria-hidden="true">
            <Icon name="rocket" size={16} />
          </span>
          Latest launches on Pons
        </h2>
      </div>
      {body}
      <p className="muted small launches-note">
        Showing the latest launches found on Pons. Listing a launch is not an assessment of it. See the <Link href="/disclaimer">Disclaimer</Link>.
      </p>
    </section>
  );
}

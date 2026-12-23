import Link from "next/link";
import { connection } from "next/server";
import { requestTimeMs, type CacheRead } from "@/lib/tools/shared-cache";
import type { NetworkStats } from "@/lib/tools/network-stats";
import { getRecentLaunches, WINDOW_HOURS, type RecentLaunches } from "@/lib/tools/recent-launches";
import {
  clockHourBuckets,
  describeHourly,
  hourlyBuckets,
  relativeTime,
  shortAddress,
} from "@/lib/ui/explorer-format";
import type { Lang } from "@/lib/i18n/config";
import { makeT, NUMBER_LOCALE, tAgo, type T } from "@/lib/i18n/translate";
import CopyButton from "./copy-button";
import { Icon } from "./icons";
import LaunchBars from "./launch-chart";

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

export async function StatCards({ lang }: { lang: Lang }) {
  await connection();
  const launches = await getRecentLaunches();
  return <StatCardsView launches={launches} nowMs={requestTimeMs()} lang={lang} />;
}

export function StatCardsView({
  launches,
  nowMs,
  lang = "en",
}: {
  /** Not shown any more (the status bar has block, block time and gas); kept so callers need not change. */
  stats?: CacheRead<NetworkStats> | null;
  launches: CacheRead<RecentLaunches> | null;
  nowMs: number;
  lang?: Lang;
}) {
  const t = makeT(lang);
  const loc = NUMBER_LOCALE[lang];
  const l = launches?.value ?? null;
  const buckets = l ? hourlyBuckets(l.timesMs, nowMs, WINDOW_HOURS) : null;
  const clock = l ? clockHourBuckets(l.timesMs, nowMs, WINDOW_HOURS) : null;
  const count = buckets ? buckets.reduce((a, b) => a + b, 0) : null;
  const countText = count === null ? DASH : `${count.toLocaleString(loc)}${l?.capped ? "+" : ""}`;
  const grad = l?.graduatedCount;
  const gradText = typeof grad === "number" ? grad.toLocaleString(loc) : DASH;

  // Block, block time and gas are in the status bar on every page, so the home page shows only the launches.
  return (
    <section className="home-stats" aria-label={t("Launch activity")}>
      <div className="panel mini-stat">
        <span className="icon-box" aria-hidden="true">
          <Icon name="rocket" size={20} />
        </span>
        <div>
          <p className="stat-label">{t("Launches {h}h", { h: WINDOW_HOURS })}</p>
          <p className={countText === DASH ? "stat-value muted" : "stat-value"}>{countText}</p>
          {l && (
            <Link href="/launches" className="stat-more">
              {t("View all")} →
            </Link>
          )}
        </div>
      </div>
      <div className="panel mini-stat">
        <span className="icon-box" aria-hidden="true">
          <Icon name="cap" size={20} />
        </span>
        <div>
          <p className="stat-label">{t("Graduated {h}h", { h: WINDOW_HOURS })}</p>
          <p className={gradText === DASH ? "stat-value muted" : "stat-value"}>{gradText}</p>
          {l && (
            <Link href="/launches?tab=graduated" className="stat-more">
              {t("View all")} →
            </Link>
          )}
        </div>
      </div>
      <LaunchChart buckets={buckets} clock={clock} capped={Boolean(l?.capped)} loading={launches === null} t={t} locale={loc} />
    </section>
  );
}

/** Bar chart of launches per clock hour, oldest on the left, the current hour brightest; each bar can be tapped (launch-chart.tsx). The caption carries the same facts. */
function LaunchChart({
  buckets,
  clock,
  capped,
  loading,
  t,
  locale,
}: {
  buckets: number[] | null;
  clock: { counts: number[]; firstStartMs: number } | null;
  capped: boolean;
  loading: boolean;
  t: T;
  locale: string;
}) {
  const title = t("Launches per hour, last {h} hours", { h: WINDOW_HOURS });
  const head = (
    <p className="stat-label">
      <span className="icon-box small" aria-hidden="true">
        <Icon name="bars" size={16} />
      </span>
      {t("Launches per hour")}
    </p>
  );
  if (!buckets) {
    return (
      <figure className="chart-card panel">
        {head}
        <figcaption className="visually-hidden">{title}</figcaption>
        <div className="chart-empty muted">{t(loading ? "Loading launch data…" : "Launch data unavailable right now.")}</div>
      </figure>
    );
  }
  const summary = describeHourly(buckets, t) + (capped ? " " + t("Older launches in the window were not counted.") : "");
  return (
    <figure className="chart-card panel">
      {head}
      <p className="visually-hidden">{title}</p>
      {clock && <LaunchBars counts={clock.counts} firstStartMs={clock.firstStartMs} locale={locale} launchesWord={t("launches")} hint={t("Tap a bar")} nowWord={t("now")} />}
      <figcaption className="visually-hidden">{summary}</figcaption>
    </figure>
  );
}

// ---- Latest launches ---------------------------------------------------------------------------------------

export async function LatestLaunches({ lang }: { lang: Lang }) {
  await connection();
  const launches = await getRecentLaunches();
  return <LatestLaunchesView launches={launches} nowMs={requestTimeMs()} lang={lang} />;
}

export function LatestLaunchesView({ launches, nowMs, lang = "en" }: { launches: CacheRead<RecentLaunches> | null; nowMs: number; lang?: Lang }) {
  const t = makeT(lang);
  const l = launches?.value ?? null;
  const rows = l ? l.launches.filter((x) => nowMs - x.launchedAtMs < WINDOW_HOURS * 3_600_000) : [];
  const anyInWindow = l ? l.timesMs.some((t) => nowMs - t < WINDOW_HOURS * 3_600_000) : false;

  let body;
  if (launches === null) {
    body = <p className="muted launches-state">{t("Loading the latest launches…")}</p>;
  } else if (!l || (rows.length === 0 && anyInWindow)) {
    body = <p className="muted launches-state">{t("Launch data unavailable right now.")}</p>;
  } else if (rows.length === 0) {
    body = <p className="muted launches-state">{t("No launches found in the last {h} hours.", { h: WINDOW_HOURS })}</p>;
  } else {
    const graduated = new Set(l.graduatedTokens ?? []);
    body = (
      <ul className="launch-list">
        {rows.map((r) => {
          const isNew = nowMs - r.launchedAtMs < 3_600_000;
          const tag = graduated.has(r.token.toLowerCase()) ? ("graduated" as const) : isNew ? ("new" as const) : null;
          return <LaunchRow key={r.txHash} launch={r} name={l.names?.[r.token.toLowerCase()]} tag={tag} nowMs={nowMs} t={t} />;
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
          {t("Latest launches on Pons")}
        </h2>
      </div>
      {body}
      <p className="muted small launches-note">
        {t("Showing the latest launches found on Pons. Listing a launch is not an assessment of it. See the")} <Link href="/disclaimer">{t("Disclaimer")}</Link>.
      </p>
    </section>
  );
}

/** One launch: avatar, name (or address), creator with a copy button, time, an optional tag and Check creator. */
export function LaunchRow({
  launch: r,
  name: n,
  tag,
  nowMs,
  t,
}: {
  launch: { token: string; creator: string; launchedAtMs: number };
  name?: { name: string; symbol: string };
  tag: "graduated" | "new" | null;
  nowMs: number;
  t: T;
}) {
  const tagView = tag === "graduated" ? { cls: "tag-teal", text: t("Graduated") } : tag === "new" ? { cls: "tag-violet", text: t("New") } : null;
  return (
    <li className="launch-row">
      <span className="avatar" style={avatarStyle(r.token)} aria-hidden="true" />
      <div className="launch-main">
        <Link href={`/token/${r.token}`} className="launch-name" title={r.token} aria-label={t("Token report for {address}", { address: r.token })}>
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
          {t("by")}{" "}
          <span className="addr" title={r.creator}>
            {shortAddress(r.creator)}
          </span>
          <CopyButton value={r.creator} label={t("Copy creator address")} /> ·{" "}
          <time dateTime={new Date(r.launchedAtMs).toISOString()} title={new Date(r.launchedAtMs).toUTCString()}>
            <Icon name="clock" size={13} className="time-icon" />
            {tAgo(t, relativeTime(r.launchedAtMs, nowMs))}
          </time>
        </p>
      </div>
      {tagView && <span className={`tag ${tagView.cls}`}>{tagView.text}</span>}
      <Link href={`/wallet/${r.creator}`} className="btn btn-quiet launch-check">
        {t("Check creator")}
      </Link>
    </li>
  );
}

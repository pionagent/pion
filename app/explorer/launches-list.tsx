import Link from "next/link";
import type { Lang } from "@/lib/i18n/config";
import { makeT, NUMBER_LOCALE, tAgo, type T } from "@/lib/i18n/translate";
import type { Graduation, RecentLaunch } from "@/lib/tools/recent-launches";
import { WINDOW_HOURS } from "@/lib/tools/recent-launches";
import { relativeTime, shortAddress } from "@/lib/ui/explorer-format";
import { avatarStyle, LaunchRow } from "./home-explorer";
import CopyButton from "./copy-button";
import { Icon } from "./icons";

// /launches: every Pons launch of the last 24 hours (tab "all") or every graduation (tab "graduated"), 50 per
// page, newest first. Read from the same shared cache as the home page (lib/tools/recent-launches.ts, 10
// minutes); names come from the explorer for the visible page only. Facts only, no assessment.

export const PAGE_SIZE = 50;

export type LaunchesQuery = { tab: "all" | "graduated"; page: number };

/** The tab and page from the query string; anything odd falls back to the first page of all launches. Pure. */
export function parseLaunchesQuery(q: Record<string, string | string[] | undefined>): LaunchesQuery {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const tab = one(q.tab) === "graduated" ? "graduated" : "all";
  const n = Number(one(q.page));
  return { tab, page: Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1 };
}

function href(q: LaunchesQuery): string {
  const p = new URLSearchParams();
  if (q.tab === "graduated") p.set("tab", "graduated");
  if (q.page > 1) p.set("page", String(q.page));
  const s = p.toString();
  return s ? `/launches?${s}` : "/launches";
}

export function LaunchesListView({
  lang,
  query,
  all,
  graduations,
  loaded,
  capped,
  names,
  nowMs,
}: {
  lang: Lang;
  query: LaunchesQuery;
  all: RecentLaunch[];
  graduations: Graduation[];
  loaded: boolean;
  capped: boolean;
  names: Record<string, { name: string; symbol: string }>;
  nowMs: number;
}) {
  const t = makeT(lang);
  const loc = NUMBER_LOCALE[lang];
  const items = query.tab === "graduated" ? graduations : all;
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const from = (query.page - 1) * PAGE_SIZE;
  const shown = items.slice(from, from + PAGE_SIZE);
  const gradSet = new Set(graduations.map((g) => g.token.toLowerCase()));
  const byToken = new Map(all.map((x) => [x.token.toLowerCase(), x]));

  const tabs = (
    <nav className="launch-tabs" aria-label={t("Launch lists")}>
      <Link href={href({ tab: "all", page: 1 })} className={query.tab === "all" ? "launch-tab on" : "launch-tab"} aria-current={query.tab === "all" ? "page" : undefined}>
        {t("All launches")} · {all.length.toLocaleString(loc)}
        {capped ? "+" : ""}
      </Link>
      <Link
        href={href({ tab: "graduated", page: 1 })}
        className={query.tab === "graduated" ? "launch-tab on" : "launch-tab"}
        aria-current={query.tab === "graduated" ? "page" : undefined}
      >
        {t("Graduated")} · {graduations.length.toLocaleString(loc)}
      </Link>
    </nav>
  );

  let body;
  if (!loaded) body = <p className="muted launches-state">{t("Launch data unavailable right now.")}</p>;
  else if (shown.length === 0)
    body = (
      <p className="muted launches-state">
        {query.tab === "graduated" ? t("No graduations found in the last {h} hours.", { h: WINDOW_HOURS }) : t("No launches found in the last {h} hours.", { h: WINDOW_HOURS })}
      </p>
    );
  else
    body = (
      <ul className="launch-list">
        {query.tab === "all"
          ? (shown as RecentLaunch[]).map((r) => (
              <LaunchRow
                key={r.txHash}
                launch={r}
                name={names[r.token.toLowerCase()]}
                tag={gradSet.has(r.token.toLowerCase()) ? "graduated" : nowMs - r.launchedAtMs < 3_600_000 ? "new" : null}
                nowMs={nowMs}
                t={t}
              />
            ))
          : (shown as Graduation[]).map((g) => <GraduatedRow key={g.token} g={g} launch={byToken.get(g.token.toLowerCase())} name={names[g.token.toLowerCase()]} nowMs={nowMs} t={t} />)}
      </ul>
    );

  return (
    <>
      {tabs}
      <section className="panel launches launches-full" aria-label={query.tab === "graduated" ? t("Graduated") : t("All launches")}>
        {body}
        {items.length > 0 && (
          <div className="launch-pager">
            <span className="muted small">
              {t("Showing {a}–{b} of {n}", { a: (from + 1).toLocaleString(loc), b: Math.min(from + PAGE_SIZE, items.length).toLocaleString(loc), n: items.length.toLocaleString(loc) })}
            </span>
            <span className="launch-pager-links">
              {query.page > 1 ? (
                <Link className="btn btn-quiet" href={href({ ...query, page: query.page - 1 })}>
                  ← {t("Newer")}
                </Link>
              ) : null}
              {query.page < pages ? (
                <Link className="btn btn-quiet" href={href({ ...query, page: query.page + 1 })}>
                  {t("Older")} →
                </Link>
              ) : null}
            </span>
          </div>
        )}
        <p className="muted small launches-note">
          {t("Showing the latest launches found on Pons. Listing a launch is not an assessment of it. See the")} <Link href="/disclaimer">{t("Disclaimer")}</Link>.
        </p>
      </section>
    </>
  );
}

/** A graduated token: name, when it graduated, its creator when the launch is in the window, and a link to check it. */
function GraduatedRow({ g, launch, name: n, nowMs, t }: { g: Graduation; launch?: RecentLaunch; name?: { name: string; symbol: string }; nowMs: number; t: T }) {
  return (
    <li className="launch-row">
      <span className="avatar" style={avatarStyle(g.token)} aria-hidden="true" />
      <div className="launch-main">
        <Link href={`/token/${g.token}`} className="launch-name" title={g.token} aria-label={t("Token report for {address}", { address: g.token })}>
          {n ? (
            <>
              {n.name || n.symbol}
              {n.name && n.symbol ? <span className="muted"> · {n.symbol}</span> : null}
            </>
          ) : (
            <span className="mono">{shortAddress(g.token)}</span>
          )}
        </Link>
        <p className="launch-sub mono">
          {launch ? (
            <>
              {t("by")}{" "}
              <span className="addr" title={launch.creator}>
                {shortAddress(launch.creator)}
              </span>
              <CopyButton value={launch.creator} label={t("Copy creator address")} />
            </>
          ) : null}
        </p>
        <p className="launch-sub mono">
          {g.graduatedAtMs > 0 ? (
            <time dateTime={new Date(g.graduatedAtMs).toISOString()} title={new Date(g.graduatedAtMs).toUTCString()}>
              <Icon name="cap" size={13} className="time-icon" />
              {tAgo(t, relativeTime(g.graduatedAtMs, nowMs))}
            </time>
          ) : null}
        </p>
      </div>
      <span className="tag tag-teal">{t("Graduated")}</span>
      <Link href={launch ? `/wallet/${launch.creator}` : `/token/${g.token}`} className="btn btn-quiet launch-check">
        {launch ? t("Check creator") : t("Check token")}
      </Link>
    </li>
  );
}

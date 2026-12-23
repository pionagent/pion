import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { langOf, type Lang } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import { makeT } from "@/lib/i18n/translate";
import { requestTimeMs } from "@/lib/tools/shared-cache";
import { getRecentLaunches, namesForTokens, WINDOW_HOURS, type Graduation, type RecentLaunch } from "@/lib/tools/recent-launches";
import { LaunchesListView, PAGE_SIZE, parseLaunchesQuery } from "@/app/explorer/launches-list";

export const pageMetadata = { title: "Launches, last 24 hours", description: "Every token launched on Pons in the last 24 hours, and the ones that graduated." };
export const generateMetadata = localizedMetadata(pageMetadata);

export default async function Page({ params, searchParams }: PageProps<"/[lang]/launches">) {
  const lang = langOf((await params).lang);
  const t = makeT(lang);
  return (
    <main className="page launches-page">
      <header className="page-head">
        <p className="eyebrow">
          <Link href="/">← {t("Home")}</Link>
        </p>
        <h1>{t("Launches on Pons, last {h} hours", { h: WINDOW_HOURS })}</h1>
        <p className="page-intro">{t("Facts only: token, creator and time. Updated every 10 minutes.")}</p>
      </header>
      <Suspense fallback={<p className="muted launches-state">{t("Loading the latest launches…")}</p>}>
        <LaunchesList lang={lang} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function LaunchesList({ lang, searchParams }: { lang: Lang; searchParams: PageProps<"/[lang]/launches">["searchParams"] }) {
  await connection();
  const q = parseLaunchesQuery(await searchParams);
  const cache = await getRecentLaunches();
  const nowMs = requestTimeMs();
  const l = cache.value;
  const all = (l?.all ?? l?.launches ?? []).filter((x) => nowMs - x.launchedAtMs < WINDOW_HOURS * 3_600_000);
  const grads = l?.graduations ?? [];
  const items: (RecentLaunch | Graduation)[] = q.tab === "graduated" ? grads : all;
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(q.page, pages);
  const shown = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const names = l ? { ...(l.names ?? {}), ...(await namesForTokens(shown.map((x) => x.token))) } : {};
  return <LaunchesListView lang={lang} query={{ tab: q.tab, page }} all={all} graduations={grads} loaded={Boolean(l)} capped={Boolean(l?.capped)} names={names} nowMs={nowMs} />;
}

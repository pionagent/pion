import Link from "next/link";
import { Suspense } from "react";
import { LAUNCHES_ID } from "@/lib/rail";
import { shortAddress } from "@/lib/ui/explorer-format";
import { HOME } from "@/lib/ui/strings";
import { langOf } from "@/lib/i18n/config";
import { makeT } from "@/lib/i18n/translate";
import { LatestLaunches, LatestLaunchesView, StatCards, StatCardsView } from "@/app/explorer/home-explorer";
import RecentChecks from "@/app/explorer/recent-checks";
import HashForward from "@/app/hash-forward";
import Hero from "@/app/hero";

// Home: the search card and the 24-hour launch figures side by side, then the recent checks and the latest
// launches. Solid cards, little text.
export default async function Home({ params }: PageProps<"/[lang]">) {
  const lang = langOf((await params).lang);
  const t = makeT(lang);
  return (
    <main className="page home">
      <HashForward />
      <div className="home-top">
        <Hero card>
          <ul className="examples" aria-label={t(HOME.examplesTitle)}>
            <li className="examples-title muted">{t(HOME.examplesTitle)}</li>
            {HOME.examples.map((e) => (
              <li key={e.address}>
                <Link href={`/${e.kind}/${e.address}`} className="example-chip" title={`${t(e.note)}: ${e.address}`}>
                  <span className="mono">{shortAddress(e.address)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Hero>
        <Suspense fallback={<StatCardsView launches={null} nowMs={0} lang={lang} />}>
          <StatCards lang={lang} />
        </Suspense>
      </div>
      <div className="home-bottom">
        <Suspense fallback={null}>
          <RecentChecks lang={lang} />
        </Suspense>
        {/* The #launches target is this stable wrapper, so links to /#launches find it while the list loads too. */}
        <div id={LAUNCHES_ID} className="launches-anchor">
          <Suspense fallback={<LatestLaunchesView launches={null} nowMs={0} lang={lang} />}>
            <LatestLaunches lang={lang} />
          </Suspense>
        </div>
      </div>
    </main>
  );
}

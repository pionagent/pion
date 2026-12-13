import Link from "next/link";
import { Fragment, Suspense } from "react";
import { NAV } from "@/lib/site";
import { HOME, NEUTRAL_NOTE } from "@/lib/ui/strings";
import { LatestLaunches, LatestLaunchesView, StatCards, StatCardsView } from "./explorer/home-explorer";
import HashForward from "./hash-forward";
import Hero from "./hero";

/** The text links under the latest launches, so the information pages are easy to find. */
const PAGE_LINKS = [NAV.about, NAV.docs, NAV.faq, NAV.litepaper, NAV.privacy, NAV.terms, NAV.disclaimer];

export default function Home() {
  return (
    <main className="page">
      <HashForward />
      <Hero>
        <div className="examples">
          <p>{HOME.examplesTitle}</p>
          <ul>
            {HOME.examples.map((e) => (
              <li key={e.address}>
                <Link href={`/wallet/${e.address}`}>{e.address}</Link>
                <span> · {e.note}</span>
              </li>
            ))}
          </ul>
          <p className="neutral-note">{NEUTRAL_NOTE}</p>
          <p>
            <Link href="/method">{HOME.methodLink}</Link>
          </p>
        </div>
      </Hero>
      <Suspense fallback={<StatCardsView stats={null} launches={null} nowMs={0} />}>
        <StatCards />
      </Suspense>
      <Suspense fallback={<LatestLaunchesView launches={null} nowMs={0} />}>
        <LatestLaunches />
      </Suspense>
      <nav className="page-links" aria-label="About Pion">
        {PAGE_LINKS.map((l, i) => (
          <Fragment key={l.href}>
            {i > 0 && (
              <span className="page-links-sep" aria-hidden="true">
                ·
              </span>
            )}
            <Link href={l.href}>{l.label}</Link>
          </Fragment>
        ))}
      </nav>
    </main>
  );
}

import Link from "next/link";
import { Suspense } from "react";
import { LAUNCHES_ID } from "@/lib/rail";
import { shortAddress } from "@/lib/ui/explorer-format";
import { HOME } from "@/lib/ui/strings";
import { LatestLaunches, LatestLaunchesView, StatCards, StatCardsView } from "./explorer/home-explorer";
import RecentChecks from "./explorer/recent-checks";
import HashForward from "./hash-forward";
import Hero from "./hero";

// Home: the search card and the 24-hour launch figures side by side, then the recent checks and the latest
// launches. Solid cards, little text.
export default function Home() {
  return (
    <main className="page home">
      <HashForward />
      <div className="home-top">
        <Hero card>
          <ul className="examples" aria-label={HOME.examplesTitle}>
            <li className="examples-title muted">{HOME.examplesTitle}</li>
            {HOME.examples.map((e) => (
              <li key={e.address}>
                <Link href={`/${e.kind}/${e.address}`} className="example-chip" title={`${e.note}: ${e.address}`}>
                  <span className="mono">{shortAddress(e.address)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Hero>
        <Suspense fallback={<StatCardsView launches={null} nowMs={0} />}>
          <StatCards />
        </Suspense>
      </div>
      <div className="home-bottom">
        <Suspense fallback={null}>
          <RecentChecks />
        </Suspense>
        {/* The #launches target is this stable wrapper, so links to /#launches find it while the list loads too. */}
        <div id={LAUNCHES_ID} className="launches-anchor">
          <Suspense fallback={<LatestLaunchesView launches={null} nowMs={0} />}>
            <LatestLaunches />
          </Suspense>
        </div>
      </div>
    </main>
  );
}

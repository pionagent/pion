import Link from "next/link";
import { Suspense } from "react";
import { LAUNCHES_ID } from "@/lib/rail";
import { HOME, NEUTRAL_NOTE } from "@/lib/ui/strings";
import { LatestLaunches, LatestLaunchesView, StatCards, StatCardsView } from "./explorer/home-explorer";
import HashForward from "./hash-forward";
import Hero from "./hero";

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
                <Link href={`/${e.kind}/${e.address}`}>{e.address}</Link>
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
      {/* The #launches target is this stable wrapper, so links to /#launches find it while the list loads too. */}
      <div id={LAUNCHES_ID} className="launches-anchor">
        <Suspense fallback={<LatestLaunchesView launches={null} nowMs={0} />}>
          <LatestLaunches />
        </Suspense>
      </div>
    </main>
  );
}

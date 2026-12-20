import type { Metadata } from "next";
import { PageSection, StaticPage } from "@/app/static-page";

export const metadata: Metadata = {
  title: "Disclaimer",
  description: "How to read Pion's reports, and what they are not.",
};

export default function DisclaimerPage() {
  return (
    <StaticPage label="Disclaimer" title="Disclaimer" intro="Please read this before you rely on anything Pion shows.">
      <PageSection title="Not financial advice">
        <p>Pion describes public chain data. Nothing on this site is financial, investment, legal or tax advice, and nothing here is a recommendation to buy, sell or hold any token.</p>
      </PageSection>

      <PageSection title="What “unusual” means">
        <p>
          &ldquo;Unusual&rdquo; means rare compared with ordinary launches. It is a statement about how often a pattern appears, not a judgment of
          anyone&apos;s intent.
        </p>
      </PageSection>

      <PageSection title="Confidence">
        <p>Every result states its confidence. A result is never presented as certain, and a high score or a clean launch history is not a guarantee of anything.</p>
      </PageSection>

      <PageSection title="Data can be incomplete">
        <p>
          Chain data can be incomplete or delayed, data sources can be unavailable, and some signals cannot be checked at all. Each report lists its
          limitations and the signals it could not check.
        </p>
      </PageSection>

      <PageSection title="Scores can be wrong">
        <p>Scores and labels come from simple rules and can be wrong. They should never be the only input to any decision.</p>
      </PageSection>

      <PageSection title="Independence">
        <p>Pion is independent. It is not affiliated with, endorsed by or sponsored by the networks or launchpads it reads from, such as Robinhood Chain or Pons.</p>
      </PageSection>
    </StaticPage>
  );
}

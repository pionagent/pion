import type { Metadata } from "next";
import Link from "next/link";
import { PageSection, StaticPage } from "../static-page";

export const metadata: Metadata = {
  title: "About",
  description: "What Pion is, what it reads and what it never does.",
};

export default function AboutPage() {
  return (
    <StaticPage
      label="About"
      title="About Pion"
      intro="Pion is an independent, read-only tool that reads public on-chain data from the Elysium network and explains what it finds about a wallet and the tokens it launched."
    >
      <PageSection title="What Pion is">
        <p>
          Pion looks up a wallet on Elysium and turns public chain data into a readable report. It explains wallet signals and launch signals in plain
          words, with the numbers behind each one, so you can check them yourself.
        </p>
      </PageSection>

      <PageSection title="What it does">
        <ul>
          <li>
            <strong>Wallet age:</strong> how long ago the wallet sent its first transaction.
          </li>
          <li>
            <strong>Activity:</strong> on how many days the wallet was active.
          </li>
          <li>
            <strong>HYPE balance:</strong> the wallet&apos;s current balance of the native token.
          </li>
          <li>
            <strong>Funding source:</strong> where the wallet&apos;s first HYPE came from, with one step back.
          </li>
          <li>
            <strong>Launch behavior:</strong> the tokens the wallet launched on Montra, compared with ordinary launches.
          </li>
        </ul>
      </PageSection>

      <PageSection title="What it never does">
        <ul>
          <li>It never signs or sends transactions.</li>
          <li>It never holds funds.</li>
          <li>It never asks for private keys, seed phrases or a wallet connection.</li>
        </ul>
        <p>Pion only reads public data. It is read-only from end to end.</p>
      </PageSection>

      <PageSection title="How results are made">
        <p>
          Every result comes from fixed rules over chain data, not from an AI model. Each point in a score and each launch pattern comes from a named rule
          with a stated threshold, and every result lists its confidence, its limitations and the signals it could not check.
        </p>
        <p>
          The <Link href="/method">Method</Link> page explains the data sources, the rules and their known limits.
        </p>
      </PageSection>
    </StaticPage>
  );
}

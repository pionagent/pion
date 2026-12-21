import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import { StaticPage } from "../static-page";
import { SubSection } from "./section";

// The About page (/about).
export default function AboutContent() {
  return (
    <StaticPage
      label="About"
      title="About Pion"
      intro="Pion is an independent, read-only tool that reads public on-chain data from Robinhood Chain and explains what it finds about a wallet and the tokens it launched."
    >
      <div className="section-grid">
        <SubSection title="What Pion is">
          <p>
            Pion looks up a wallet on Robinhood Chain and turns public chain data into a readable report. It explains wallet signals and launch signals in plain
            words, with the numbers behind each one, so you can check them yourself.
          </p>
        </SubSection>

        <SubSection title="What it does">
          <ul>
            <li>
              <strong>Wallet age:</strong> how long ago the wallet sent its first transaction.
            </li>
            <li>
              <strong>Activity:</strong> on how many days the wallet was active.
            </li>
            <li>
              <strong>ETH balance:</strong> the wallet&apos;s current balance of the native token.
            </li>
            <li>
              <strong>Funding source:</strong> where the wallet&apos;s first ETH came from, with one step back.
            </li>
            <li>
              <strong>Launch behavior:</strong> the tokens the wallet launched on Pons, compared with ordinary launches.
            </li>
          </ul>
        </SubSection>

        <SubSection title="What it never does">
          <ul>
            <li>It never signs or sends transactions.</li>
            <li>It never holds funds.</li>
            <li>
              {pionLaunched()
                ? "It never asks for private keys, seed phrases, transactions or approvals. Connecting a wallet is optional and only proves you hold PION."
                : "It never asks for private keys, seed phrases or a wallet connection."}
            </li>
          </ul>
          <p>Pion only reads public data. It is read-only from end to end.</p>
        </SubSection>

        <SubSection title="How results are made">
          <p>
            Every result comes from fixed rules over chain data, not from an AI model. Each point in a score and each launch pattern comes from a named rule
            with a stated threshold, and every result lists its confidence, its limitations and the signals it could not check. The{" "}
            <Link href="/method">Method</Link> page explains the data sources, the rules and their known limits.
          </p>
        </SubSection>
      </div>
    </StaticPage>
  );
}

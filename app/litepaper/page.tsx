import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, LAST_UPDATED } from "@/lib/site";
import { LAUNCHPADS } from "@/lib/tools/launchpads";
import { LastUpdated } from "../home-sections/section";

export const metadata: Metadata = {
  title: "Litepaper",
  description: "What Pion is, how it works, its principles and its limits.",
};

// The litepaper: a short, plain description of the project. No numbers are claimed here; facts that come from
// the configuration are imported. Contact is shown only when CONTACT_EMAIL (lib/site.ts) is set.

const launchpadNames = LAUNCHPADS.map((l) => l.name).join(", ");

const SECTIONS = [
  { id: "summary", title: "Summary" },
  { id: "problem", title: "The problem" },
  { id: "what", title: "What Pion does" },
  { id: "how", title: "How it works" },
  { id: "principles", title: "Principles" },
  { id: "limits", title: "Honest limits" },
  { id: "testing", title: "Testing in public" },
  { id: "not", title: "What Pion is not" },
  { id: "roadmap", title: "Roadmap" },
  ...(CONTACT_EMAIL ? [{ id: "contact", title: "Contact" }] : []),
] as const;

function Part({ id, children }: { id: (typeof SECTIONS)[number]["id"]; children: React.ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)?.title ?? id;
  return (
    <section id={id} className="panel page-section litepaper-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

export default function LitepaperPage() {
  return (
    <main className="page">
      <header className="page-head">
        <p className="eyebrow">Litepaper</p>
        <h1>Pion litepaper</h1>
        <p className="page-intro">A short description of what Pion is, how it works, and what it does not do.</p>
        <LastUpdated date={LAST_UPDATED} />
      </header>

      <div className="litepaper">
        <nav className="litepaper-toc" aria-label="Litepaper contents">
          <p className="footer-heading">Contents</p>
          <ol>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.title}</a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="page-sections">
          <Part id="summary">
            <p>
              Pion is a read-only tool that looks at a wallet on the Elysium network and explains, in plain language, what its public history shows: how
              old it is, how active it has been, how it was funded, and how the tokens it launched behaved. Every result comes with its reasons, its
              confidence and its limits.
            </p>
          </Part>

          <Part id="problem">
            <p>
              On a new network, most wallets are new too. Before interacting with a token or its creator, people often want to know who is behind a
              wallet, but the raw chain data is hard to read: long lists of transactions, unfamiliar contracts, no context about what is ordinary.
            </p>
          </Part>

          <Part id="what">
            <ul>
              <li>Reads the public history of one wallet at a time.</li>
              <li>Gives a reputation score with a short explanation of where each point came from.</li>
              <li>Describes how the wallet was funded and which tokens it launched on supported launchpads ({launchpadNames}).</li>
              <li>Points out launch patterns that are rare compared with ordinary launches, without judging intent.</li>
              <li>States what it could not check, so missing data is never shown as a clean result.</li>
            </ul>
          </Part>

          <Part id="how">
            <p>
              Pion reads data directly from the chain through a data provider, applies fixed, published rules, and shows the result. The same input gives
              the same output; there is no hidden model and no AI in the scoring. The <Link href="/method">Method</Link> page and the{" "}
              <Link href="/#docs">Docs</Link> describe every rule and weight.
            </p>
          </Part>

          <Part id="principles">
            <ul>
              <li>
                <strong>Read-only.</strong> Pion never asks you to connect a wallet, sign anything or send funds.
              </li>
              <li>
                <strong>Explain everything.</strong> Every score shows its reasons; nothing is a black box.
              </li>
              <li>
                <strong>Neutral language.</strong> Results describe what the data shows, not what anyone intended.
              </li>
              <li>
                <strong>Show the gaps.</strong> Confidence is lowered when data is missing, and the report says what was missing.
              </li>
              <li>
                <strong>Collect as little as possible.</strong> No accounts, no tracking, no analytics. See <Link href="/#privacy">Privacy</Link>.
              </li>
            </ul>
          </Part>

          <Part id="limits">
            <ul>
              <li>The rules have not yet been validated as predictors of how a token or a wallet will behave later. They describe the past.</li>
              <li>&ldquo;Unusual&rdquo; means rare compared with ordinary launches. It is not a statement about anyone&apos;s intent.</li>
              <li>Chain data can be incomplete or delayed, and some launchpads and signals are not checked at all.</li>
              <li>A high score is not a guarantee, and a low score is not an accusation.</li>
            </ul>
          </Part>

          <Part id="testing">
            <p>
              To find out whether the rules mean anything, Pion runs a forward test: it records its results now and measures what happened later, without
              changing the rules in between. Results will be published on the <Link href="/forward-test">Forward test</Link> page once outcomes have been
              measured.
            </p>
          </Part>

          <Part id="not">
            <ul>
              <li>Not a trading tool and not a signal service.</li>
              <li>Not financial advice. See the <Link href="/disclaimer">Disclaimer</Link>.</li>
              <li>No token. Pion does not have one.</li>
              <li>No custody. Pion never holds, moves or has access to anyone&apos;s funds.</li>
            </ul>
          </Part>

          <Part id="roadmap">
            <p>The direction, in plain words. There are no dates and no promises.</p>
            <ul>
              <li>Support for more launchpads.</li>
              <li>Clearer reports that are easier to read at a glance.</li>
              <li>Published forward-test results, whatever they show.</li>
            </ul>
          </Part>

          {CONTACT_EMAIL && (
            <Part id="contact">
              <p>
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              </p>
            </Part>
          )}
        </div>
      </div>
    </main>
  );
}

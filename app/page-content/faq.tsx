import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import type { ReactNode } from "react";
import { CHAIN_ID } from "@/lib/chain";
import { SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { LOOKUP_RULE, REPORT_RULE, REQUESTS_PER_REPORT } from "@/lib/rate-limit";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED } from "@/lib/tools/launchpads";
import { StaticPage } from "../static-page";

// FAQ: native <details>/<summary> accordions (no JavaScript). Numbers come from the config, not from this file.

const pads = LAUNCHPADS.map((p) => p.name).join(", ");

const GROUPS: { title: string; items: { q: string; a: ReactNode }[] }[] = [
  {
    title: "Basics",
    items: [
      {
        q: "What is Pion?",
        a: (
          <>
            An independent, read-only tool that reads public data from Robinhood Chain and explains what it finds about a wallet and the tokens it
            launched. See <Link href="/about">About</Link> and the <Link href="/docs">Docs</Link>.
          </>
        ),
      },
      {
        q: "Does Pion sign or send transactions?",
        a: "No. Pion only reads public chain data. It never signs or sends transactions and never holds funds.",
      },
      {
        q: "Does Pion need my private key or a wallet connection?",
        a: pionLaunched()
          ? "No. You only paste a public wallet address. Connecting a wallet is optional: PION holders can sign a free message to unlock more reports. Pion never asks for private keys, seed phrases, transactions or approvals."
          : "No. You only paste a public wallet address. Pion never asks for private keys, seed phrases or a wallet connection.",
      },
      {
        q: "Is there a token or an account?",
        a: pionLaunched() ? (
          <>
            There is one token, PION. Its only official address is on the <Link href="/pion">PION token</Link> page. There are no user accounts.
          </>
        ) : (
          "No. Pion has no token and no user accounts."
        ),
      },
    ],
  },
  {
    title: "Reading results",
    items: [
      {
        q: "What does the score mean?",
        a: (
          <>
            It sums simple factors: wallet age (up to {SC.age.maxPoints} points), activity in active days (up to {SC.activity.maxPoints}) and ETH balance
            (up to {SC.balance.maxPoints}). It describes the wallet&apos;s history, not the person behind it. <Link href="/docs#docs-factors">Score factors</Link>{" "}
            explains each one.
          </>
        ),
      },
      {
        q: "Why is confidence often low?",
        a: (
          <>
            Robinhood Chain is a young network, so many wallets have little history, and some signals are not available yet. Wallet score confidence is at most{" "}
            {SC.maxConfidenceWhileMissing} while signals are missing, and lower when data is thin or partial.
          </>
        ),
      },
      {
        q: "What does “unusual” mean?",
        a: (
          <>
            Rare compared with ordinary launches. It describes how often a pattern appears, not anyone&apos;s intent. See the{" "}
            <Link href="/disclaimer">Disclaimer</Link>.
          </>
        ),
      },
      {
        q: "Does “no unusual patterns observed” mean a launch is safe?",
        a: "No. It only means none of the checked patterns stood out in the launches Pion could measure. It says nothing about what will happen next, and it is not a recommendation.",
      },
      {
        q: "What is a flag, such as “serial deployer”?",
        a: (
          <>
            A short note about a notable pattern in the wallet&apos;s activity, shown with its reason. &ldquo;Serial deployer&rdquo; means at least{" "}
            {SC.deployments.serialMinCount} contracts created recently, at {SC.deployments.serialMinPerDay} or more per day. A flag describes activity; it
            is not a judgment.
          </>
        ),
      },
    ],
  },
  {
    title: "Tokens",
    items: [
      {
        q: "What does a token report show?",
        a: (
          <>
            For a token launched on {pads}: its basic facts and creator, its transfers and distinct addresses over time, and its largest holders, with
            the share of the supply outside the pool held by the 10 largest and of the total supply. When almost all of the supply is still in the
            pool, it says how much is outside it instead. See <Link href="/docs#docs-token">Docs</Link> for details.
          </>
        ),
      },
      {
        q: "Does a token report show a price or a rating?",
        a: "No. It lists facts rebuilt from the token's transfers. It shows no price and is not an assessment of the token.",
      },
      {
        q: "Why is a token report marked partial?",
        a: "A token with many transfers is read in steps, so the figures run up to a block that the report names; checking again continues from there. A report is also partial when the balances read from the token contract do not match the rebuilt ones. The concentration figure is shown only for a complete report.",
      },
    ],
  },
  {
    title: "Data and privacy",
    items: [
      {
        q: "Which networks and launchpads are covered?",
        a: `Only Robinhood Chain (chain ID ${CHAIN_ID}). Launches are checked on ${pads}; ${LAUNCHPADS_NOT_CHECKED.join(", ")} are not checked yet.`,
      },
      {
        q: "How fresh is the data?",
        a: "It is read from the chain when you open a report. Facts that cannot change, such as a wallet's first transaction, are cached; a few results are reused for some minutes, and a section can lag if a data source is slow or unavailable.",
      },
      {
        q: "Why does Pion ask me to wait a minute?",
        a: `Every report reads the chain, so each visitor can open about ${REPORT_RULE.perWindow / REQUESTS_PER_REPORT} reports and make about ${LOOKUP_RULE.perWindow} searches per ${Math.round(REPORT_RULE.windowMs / 60_000)} minutes. Past that, Pion asks you to wait a minute and try again. The counter is short-lived, kept in memory only and keyed by hashed values; see Privacy.`,
      },
      {
        q: "Does Pion store the addresses I check?",
        a: (
          <>
            Pion keeps no list of who checked what and has no accounts. To save work, the server caches public facts it read about wallets and tokens, keyed
            by their addresses. <Link href="/privacy">Privacy</Link> has the details.
          </>
        ),
      },
    ],
  },
  {
    title: "Limits",
    items: [
      {
        q: "Why might a wallet show “insufficient history”?",
        a: `A wallet younger than ${SC.insufficientHistory.minAgeDays} day, or with fewer than ${SC.insufficientHistory.minTransactions} sent transactions in its whole life, has too little history to judge. It keeps its score, but the band says so. Being new is not a negative signal by itself.`,
      },
      {
        q: "What is the forward test?",
        a: (
          <>
            A public test of the launch-behavior rules: assessments are recorded before outcomes are known and measured later against metrics chosen in
            advance. See <Link href="/forward-test">Forward test</Link>.
          </>
        ),
      },
    ],
  },
];

export const FAQ_QUESTION_COUNT = GROUPS.reduce((n, g) => n + g.items.length, 0);

/** The question groups as native accordions; shared by the translated FAQ pages. */
export function FaqGroups({ groups }: { groups: readonly { title: string; items: readonly { q: string; a: ReactNode }[] }[] }) {
  return groups.map((g) => (
    <section className="panel page-section faq-group" key={g.title}>
      <h2>{g.title}</h2>
      {g.items.map((item) => (
        <details className="faq-item" key={item.q}>
          <summary>{item.q}</summary>
          <div className="faq-answer">
            <p>{item.a}</p>
          </div>
        </details>
      ))}
    </section>
  ));
}

export default function FaqContent() {
  return (
    <StaticPage label="FAQ" title="Frequently asked questions" intro="Short answers. The Docs and the Method page have the details.">
      <FaqGroups groups={GROUPS} />
    </StaticPage>
  );
}

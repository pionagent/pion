import Link from "next/link";
import { ELYSIUM_CHAIN_ID } from "@/lib/chain";
import { LOOKUP_RULE, REPORT_RULE, REQUESTS_PER_REPORT } from "@/lib/rate-limit";
import { OUTSIDE_POOL_MIN_PCT_OF_SUPPLY } from "@/lib/tools/token-check-parse";
import { LAUNCH_BEHAVIOR_CONFIG as LB, SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED } from "@/lib/tools/launchpads";
import { StaticPage } from "../static-page";
import { CollapsibleSection } from "./section";
import Toc, { ExpandAll } from "./toc";

// Docs: a practical guide to the report. Every number shown here is imported from the scoring config, the chain
// definition or the launchpad list, so this text cannot drift from what the code does.

const TOTAL_POINTS = SC.age.maxPoints + SC.activity.maxPoints + SC.balance.maxPoints;
const RULES = Object.values(LB.rules);
const CHECKED_PADS = LAUNCHPADS.map((p) => p.name).join(", ");
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

export const DOCS_TOC = [
  { id: "docs-start", title: "Getting started" },
  { id: "docs-reading", title: "Reading a report" },
  { id: "docs-factors", title: "Score factors" },
  { id: "docs-funding", title: "Funding" },
  { id: "docs-launches", title: "Launches" },
  { id: "docs-token", title: "Checking a token" },
  { id: "docs-behavior", title: "Launch behavior" },
  { id: "docs-limits", title: "Limitations and missing signals" },
  { id: "docs-sources", title: "Data sources" },
  { id: "docs-glossary", title: "Glossary" },
] as const;

const title = (id: (typeof DOCS_TOC)[number]["id"]) => DOCS_TOC.find((t) => t.id === id)!.title;

export default function DocsContent() {
  return (
    <StaticPage
      label="Docs"
      title="How to use Pion"
      intro="A practical guide to checking a wallet and reading its report."
      aside={<Toc items={DOCS_TOC} label="Docs contents" extra={<ExpandAll />} />}
    >

      <CollapsibleSection id="docs-start" title={title("docs-start")} open>
        <p>
          Paste a wallet address (0x followed by 40 hexadecimal characters) into the search field on the home page and choose <strong>Check wallet</strong>.
          The report opens on its own page and fills in section by section, because each part reads its own data.
        </p>
        <p>
          You get a wallet score with its factors, the wallet&apos;s basic facts, where its first HYPE came from, the tokens it launched, how those launches
          compare with ordinary launches, and a list of limitations and missing signals. A section marked <strong>Partial result</strong> could not finish in
          one request; <strong>Check again to continue</strong> picks up where it stopped.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-reading" title={title("docs-reading")}>
        <ul>
          <li>
            <strong>Summary:</strong> the wallet score and the launch-behavior label side by side.
          </li>
          <li>
            <strong>Score ring:</strong> the wallet score out of {TOTAL_POINTS}, the sum of the factor points below.
          </li>
          <li>
            <strong>Band:</strong> the score&apos;s range, from the top: {list(SC.bands.map((b) => `${b.band} (${b.min} or more)`))}. A wallet that is too new
            or has sent too few transactions keeps its score but gets the band &ldquo;insufficient history&rdquo;; a smart contract is &ldquo;not a
            wallet&rdquo;; a wallet whose age cannot be read is &ldquo;insufficient data&rdquo;.
          </li>
          <li>
            <strong>Confidence:</strong> how much the result can be relied on, given the data behind it. It is stated with every result.
          </li>
          <li>
            <strong>Flag:</strong> a short note about a notable pattern, such as &ldquo;serial deployer&rdquo; or &ldquo;likely automated&rdquo;, with the
            reason. A flag describes activity; it is not a judgment.
          </li>
        </ul>
      </CollapsibleSection>

      <CollapsibleSection id="docs-factors" title={title("docs-factors")}>
        <div className="factor-table">
          <div>
            <p className="factor-name">Wallet age</p>
            <p className="mono muted">up to {SC.age.maxPoints} points</p>
            <p>
              Days since the wallet sent its first transaction. The first week counts the most; the points level off for older wallets. Age is the strongest
              signal, because a wallet cannot fake having existed for weeks.
            </p>
          </div>
          <div>
            <p className="factor-name">Activity (active days)</p>
            <p className="mono muted">up to {SC.activity.maxPoints} points</p>
            <p>
              The number of separate UTC days with at least one sent transaction, not the number of transactions, so a burst of activity in one afternoon is
              still one day. Activity points are limited by age: full points need a wallet at least {SC.activity.fullActivityAgeDays} days old.
            </p>
          </div>
          <div>
            <p className="factor-name">HYPE balance</p>
            <p className="mono muted">up to {SC.balance.maxPoints} points</p>
            <p>
              The current balance of the native token. A small weight only: a balance says little about intent. A near-zero balance earns no points but never
              takes any away, because long-lived wallets are often emptied after use.
            </p>
          </div>
        </div>
        <p className="small muted">
          Flags do not add points. A &ldquo;likely automated&rdquo; flag (about {SC.automation.likelyAutomatedPerDay} or more sent transactions per day) caps
          the score at the top of the &ldquo;{SC.automation.capAtBand}&rdquo; band; &ldquo;serial deployer&rdquo; means at least{" "}
          {SC.deployments.serialMinCount} contracts created recently, at {SC.deployments.serialMinPerDay} or more per day.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-funding" title={title("docs-funding")}>
        <p>
          Where the wallet&apos;s first HYPE came from: the first funder&apos;s address, the amount and time, whether the funder is a contract or a wallet, and
          how many addresses that funder has sent HYPE to. A funder that sends to very many addresses is usually a shared service such as an exchange or a
          bridge, and says little about who controls the wallet. The report also goes one step back: who funded the funder.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-launches" title={title("docs-launches")}>
        <p>
          The tokens the wallet launched on the launchpads Pion checks ({CHECKED_PADS}). For each launch: when it happened, how much of the supply the
          creator bought in the launch transaction, what the creator did with it later, the holders, the first buyers and their links to the creator, and
          what happened to the price after the launch. Launches on {list(LAUNCHPADS_NOT_CHECKED)} are not checked yet.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-token" title={title("docs-token")}>
        <p>
          Enter a token address in the search box (it takes a wallet or a token), or open <Link href="/token">Check a token</Link>. Pion checks whether
          the address is a contract and whether its first transfer is a launch on {CHECKED_PADS}; if not, it says so and links to the wallet report for
          that address.
        </p>
        <ul>
          <li>
            <strong>Token facts:</strong> name, symbol, decimals, total supply, launch time and block, the launch transaction and the creator, with a
            link to the creator&apos;s wallet report.
          </li>
          <li>
            <strong>Transfer activity:</strong> the number of transfers and of distinct addresses that sent or received the token, by hour for the
            first 72 hours after the launch and by day.
          </li>
          <li>
            <strong>Holders:</strong> the largest balances with their share of the supply, the number of addresses with a non-zero balance, and how
            much of the supply outside the pool the 10 largest holders hold, together with their share of the total supply. The Uniswap v4 pool, the
            Montra launcher, Uniswap routers and the zero and burn addresses are labelled and left out of these figures. When less than {OUTSIDE_POOL_MIN_PCT_OF_SUPPLY}% of the
            supply is outside the pool, the report says how much is outside it instead of a top-10 share, because a share of a very small amount
            says little.
          </li>
        </ul>
        <p>
          Balances are rebuilt from every transfer since the launch and then checked against the balances the token contract reports at the same
          block. A token with many transfers is read in steps: the report is then marked <em>partial</em>, says which block the figures run up to,
          and leaves out the concentration figure until every transfer is read. The same applies when the check does not match.
        </p>
        <p>
          A token report shows no price and is not an assessment of the token. An address is not a person: one person can use many addresses, and
          one address can hold for many people.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-behavior" title={title("docs-behavior")}>
        <p>
          Launch behavior compares the wallet&apos;s {LB.creator.recentLaunches} most recent launches (those at least one hour old) with ordinary launches. Pion checks {RULES.length}{" "}
          patterns, each rare among ordinary launches:
        </p>
        <ul>
          {RULES.map((r) => (
            <li key={r.label}>
              {r.label}: above {r.thresholdPct}% of supply.
            </li>
          ))}
        </ul>
        <p>
          A pattern counts for the wallet when it repeats in at least {LB.creator.repeatsWhenShareAtLeastPct}% of the launches checked. The result is one of
          these labels:
        </p>
        <ul>
          <li>
            <strong>{LB.labels[2].label}:</strong> no pattern repeats often enough to count. It does not mean the launches were good, only that none of
            these patterns stood out.
          </li>
          <li>
            <strong>{LB.labels[1].label}:</strong> at least one pattern repeats across the wallet&apos;s launches.
          </li>
          <li>
            <strong>{LB.labels[0].label}:</strong> more than one pattern repeats across the wallet&apos;s launches.
          </li>
        </ul>
        <p className="small muted">Unusual means rare compared with ordinary launches. It is not a judgment of intent.</p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-limits" title={title("docs-limits")}>
        <ul>
          <li>Pion sees only the Elysium network: not other chains, not off-chain identity, and never anyone&apos;s intent.</li>
          <li>History can be incomplete: data sources have limits, and very busy wallets or tokens are read in parts.</li>
          <li>
            Confidence is capped. A wallet score&apos;s confidence is at most {SC.maxConfidenceWhileMissing} while signals are missing, and launch behavior is
            never rated high: its thresholds come from one small survey and no outcome data yet.
          </li>
          <li>Every report lists the limitations of each section and the signals it could not check.</li>
          <li>
            Reading the chain takes time and has a cost, so each visitor can open about {REPORT_RULE.perWindow / REQUESTS_PER_REPORT} reports and make
            about {LOOKUP_RULE.perWindow} searches per {Math.round(REPORT_RULE.windowMs / 60_000)} minutes, with room for a few at once. Past that, Pion
            asks you to wait a minute. Answers that come from the cache are not counted.
          </li>
        </ul>
      </CollapsibleSection>

      <CollapsibleSection id="docs-sources" title={title("docs-sources")}>
        <p>
          Everything comes from public data on the Elysium network (chain ID {ELYSIUM_CHAIN_ID}, native token HYPE), read through an RPC provider and its
          transfer index. Launches are read from the launch transactions on {CHECKED_PADS} themselves. An optional indexing service can add transaction types
          when it is configured; reports work without it. The <Link href="/method">Method</Link> page has the details.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-glossary" title={title("docs-glossary")}>
        <dl className="glossary">
          <div>
            <dt>Band</dt>
            <dd>The range a wallet score falls in, such as &ldquo;neutral&rdquo; or &ldquo;caution&rdquo;.</dd>
          </div>
          <div>
            <dt>Confidence</dt>
            <dd>How much a result can be relied on, given the data behind it. Never presented as certainty.</dd>
          </div>
          <div>
            <dt>Flag</dt>
            <dd>A short note about a notable pattern in the wallet&apos;s activity, with its reason.</dd>
          </div>
          <div>
            <dt>Active day</dt>
            <dd>A UTC calendar day on which the wallet sent at least one transaction.</dd>
          </div>
          <div>
            <dt>Unusual</dt>
            <dd>Rare compared with ordinary launches. Not a judgment of intent.</dd>
          </div>
          <div>
            <dt>Forward test</dt>
            <dd>
              A public test of the launch-behavior rules: assessments are recorded before outcomes are known and measured later. See{" "}
              <Link href="/forward-test">Forward test</Link>.
            </dd>
          </div>
        </dl>
      </CollapsibleSection>
    </StaticPage>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { LAUNCH_BEHAVIOR_CONFIG as LB, SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { NEUTRAL_NOTE } from "@/lib/ui/strings";

export const metadata: Metadata = {
  title: "Method",
  description: "How Pion reads Robinhood Chain data, what the wallet score and the launch-behavior labels mean, and what they cannot show.",
};

// Thresholds and weights are read from the scoring config, so this page always matches the code.
export default function MethodPage() {
  const r = LB.rules;
  const bands = SC.bands.map((b) => `${b.band} (${b.min} or more)`).join(", ");
  return (
    <main className="page">
      <article className="panel prose">
        <h1>How Pion works</h1>
        <p className="neutral-note">{NEUTRAL_NOTE}</p>

        <h2>Data sources</h2>
        <ul>
          <li>
            <strong>Robinhood Chain RPC</strong> (chain 4663, native token ETH): balances, transaction counts, contract code, launch transaction receipts and
            the state of each Pons bonding curve, read directly from the chain.
          </li>
          <li>
            <strong>Alchemy&apos;s transfer index</strong> for Robinhood Chain (<code>alchemy_getAssetTransfers</code>): full-history lists of ETH and token
            transfers. It finds a wallet&apos;s first funder, its launches on Pons and each token&apos;s first buyers.
          </li>
          <li>
            <strong>The Robinhood Chain explorer</strong> (robinhoodchain.blockscout.com, Blockscout): whether a token&apos;s source code is published there, and the
            contract names published with source code, shown as name tags next to a funder or a holder. Only the addresses on the report are
            sent; it uses no Alchemy credits, and when the explorer does not answer, the report says so or shows no name.
          </li>
          <li>
            <strong>Uniswap v2 and v3 pools</strong> of a token are found from the official Uniswap factories&apos; own creation events, read
            through the explorer&apos;s logs API. They are listed as pools on the token report, not counted as holders.
          </li>
          <li>
            <strong>Name tags</strong> come from Pion&apos;s own short list of contracts it already relies on (Uniswap v4, Pons, Multicall3) or
            from contract names published on the explorer, which whoever published the code chose. An address without a name is ordinary.
          </li>
          <li>
            Bitquery is optional and is off for now: it does not cover Robinhood Chain yet. Reports call it &quot;an optional data source&quot; and
            work without it.
          </li>
          <li>Nothing is guessed: every number on a report comes from these sources through Pion&apos;s own API, and read-only.</li>
        </ul>

        <h2>Wallet score (0 to 100)</h2>
        <ul>
          <li>
            <strong>Age</strong> (up to {SC.age.maxPoints} points): time since the first sent transaction. Robinhood Chain&apos;s public mainnet opened in July 2026, so the scale is
            short on purpose; full points from {SC.age.curve.at(-1)?.[0]} days.
          </li>
          <li>
            <strong>Activity</strong> (up to {SC.activity.maxPoints} points): distinct days with a sent transaction, not the number of transactions, so
            volume in one afternoon cannot be farmed. Capped by age until the wallet is {SC.activity.fullActivityAgeDays} days old.
          </li>
          <li>
            <strong>Balance</strong> (up to {SC.balance.maxPoints} points): a small weight, because a balance says little about intent.
          </li>
          <li>
            <strong>Flags</strong> do not add points: &quot;likely automated&quot; ({SC.automation.likelyAutomatedPerDay}+ transactions a day) and
            &quot;serial deployer&quot; ({SC.deployments.serialMinCount}+ contracts or launches at {SC.deployments.serialMinPerDay}+ a day).
          </li>
          <li>
            Bands: {bands}. A wallet younger than {SC.insufficientHistory.minAgeDays} day or with fewer than {SC.insufficientHistory.minTransactions}{" "}
            sent transactions is &quot;insufficient history&quot;: being new is not evidence of anything.
          </li>
          <li>Confidence is at most medium while these signals are not part of the wallet score: {SC.missingSignals.join("; ")}.</li>
        </ul>

        <h2>Launch behavior</h2>
        <p>
          For a wallet that launched tokens on Pons, Pion checks its {LB.creator.recentLaunches} most recent launches older than one hour, using the
          first 20 buyers within one hour of each launch. It compares them with ordinary launches. Rules (rules version {LB.version}):
        </p>
        <ul>
          <li>
            <strong>{r.linkedToCreatorSupply.label}</strong>: above {r.linkedToCreatorSupply.thresholdPct}% of supply ({r.linkedToCreatorSupply.weight}{" "}
            points), plus {r.linkedToCreatorSupply.strongWeight} at {r.linkedToCreatorSupply.strongThresholdPct}% or more, plus{" "}
            {r.linkedToCreatorSupply.signedEvidence.weight} when linked buys were signed by the creator. A buyer is linked when it was first funded by the
            creator, shares its first funder with the creator (busy funders excluded), or bought in a transaction the creator signed.
          </li>
          <li>
            <strong>{r.earlyBuyerSupply.label}</strong>: above {r.earlyBuyerSupply.thresholdPct}% of supply ({r.earlyBuyerSupply.weight} point).
          </li>
          <li>
            <strong>{r.creatorFirstBuy.label}</strong>: above {r.creatorFirstBuy.thresholdPct}% of supply ({r.creatorFirstBuy.weight} point, a weak signal).
          </li>
          <li>
            Launch-block buying (supply bought in the launch block or the next) is shown as a fact and earns no points.
          </li>
          <li>
            A pattern counts when it appears in at least {LB.creator.repeatsWhenShareAtLeastPct}% of checked launches. A value just above a threshold
            (within {LB.soft.closeMarginOfThresholdPct}% of it) is &quot;close to the threshold&quot; and earns {LB.soft.closeCredit * 100}% of the points.
          </li>
          <li>
            Rules that can fire from the same buys are grouped, so one action cannot earn points twice: a group earns its highest rule plus{" "}
            {LB.groups[0].bonusPerAdditionalRule} for each other repeating rule.
          </li>
          <li>
            Labels: &quot;no unusual patterns observed&quot;, &quot;some unusual patterns&quot; (from {LB.labels.find((l) => l.label === "some unusual patterns")?.minPoints}{" "}
            points) and &quot;several unusual patterns&quot; (from {LB.labels.find((l) => l.label === "several unusual patterns")?.minPoints} points). With
            fewer than {LB.creator.minMeasuredForMedium} launches measured the label says &quot;unusual patterns in the only launch checked&quot; (or in the
            N launches checked) instead, and confidence is low.
          </li>
          <li>
            Wallets with {LB.creator.serialLauncherMinLaunches} or more launches get a note: the result describes the wallet&apos;s routine, not any one
            token.
          </li>
        </ul>

        <h2>The base-rate survey</h2>
        <p>
          The thresholds come from a survey made before Pion moved to Robinhood Chain: 100 launches on the launchpad Pion read on its previous network,
          older than 24 hours and picked at random across the whole history of 60,361 launch transactions; the sampled launches date from 5 Nov
          to 9 Dec 2026. They have not been measured again on Pons yet, so treat them as a starting point. 37 of the 100 had early buyers other than the creator. Each threshold sits near the 95th
          percentile of that sample:
        </p>
        <ul>
          <li>Creator first buy: median 0.35% of supply, 95th percentile 6.2%.</li>
          <li>All early buyers: median 0.77% of supply, 95th percentile 24.6% (launches with outside buyers run higher: 90th percentile 39.2%).</li>
          <li>Supply linked to the creator: 0% in 94 of 100 launches.</li>
          <li>Buys signed by the creator for another wallet: none in 95 of 100 launches.</li>
          <li>Bought in the launch block or the next: 0% in 77 of 100 launches, 95th percentile 10.0%.</li>
        </ul>
        <p>
          The full tables are in <code>docs/base-rates.md</code> in the project. The sample is small: the tails rest on about 5 launches each, and the
          weights and the repeat level are judgments, not measured.
        </p>

        <h2>Known limits</h2>
        <ul>
          <li>Only Pons is checked. Other Robinhood Chain launchpads are not, so a wallet&apos;s launch list is never its complete history.</li>
          <li>There is no outcome data: &quot;unusual&quot; means rare among ordinary launches, not bad, and nothing here predicts how a token will do.</li>
          <li>Links are found through first ETH funders, direct ETH transfers and transaction signers only. Wallets linked in other ways are not seen.</li>
          <li>
            On Pons the launch price is the lowest price the curve allows, so the price change since launch is 0 or positive by construction and is
            not scored. After graduation Pons sends the pool position to its own locker contract; how long that lock holds was not checked yet,
            so liquidity removal is not scored either.
          </li>
          <li>Funder addresses are not labelled: no exchange, bridge or owner names are assigned.</li>
          <li>Large wallets may need more than one request: a result marked &quot;Partial result&quot; can be continued with &quot;Check again to continue&quot;.</li>
          <li>Every report lists its own limitations and missing signals; they are never hidden.</li>
        </ul>

        <p>
          <Link href="/">Check a wallet</Link>
        </p>
      </article>
    </main>
  );
}

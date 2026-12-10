# Base rates for Montra launches (Stage 9 survey)

Survey date: 2026-12-11. Script: `scripts/survey-base-rates.mts` (read-only, resumable, no AI calls).
Raw rows stay in `.cache/survey/` (git-ignored) because they contain many wallet addresses.

## What was measured

- **Population:** every launch transaction sent to the Montra launcher, 60,361 in total.
  58,025 were sent directly and 2,336 went through a contract or an EIP-7702 wallet.
- **Sample:** 100 launches older than 24 hours, spread across the whole history. The
  history was cut into 100 slices of equal count, and one launch was picked at random
  from each slice (fixed seed). 94 launches are direct and 6 went through a contract.
  Launch dates run from 2026-11-05 to 2026-12-09.
- **Test wallets:** the three wallets used in tests were *not* excluded. The busiest of
  them made 135 of the 58,025 direct launches (0.2%). None of them landed in the
  sample, so they cannot skew the result.
- **Early-buyer facts:** these come from the existing Stage 7 code: the first 20
  buyers within 1 hour of launch, with the same link checks as the API.
- **Price:** this is rebuilt from the pool's token balance on the Montra curve. The
  launch price is the *lowest* price the curve allows, so "price change since launch"
  can never be negative and is almost always 0. The useful price facts are:
  - **launch to peak:** how far the price rose;
  - **peak to now:** how far it fell from that peak;
  - **bought supply still held:** the share of the peak's sold supply that buyers
    have not sold back to the pool.
- **Coverage:** 100 of 100 launches were complete. No launch was skipped or partial.

## Percentile table (all 100 launches)

| Metric | median | p75 | p90 | p95 | max | zero |
|---|---|---|---|---|---|---|
| Creator first buy, % of supply | 0.35 | 2.24 | 3.36 | 6.17 | 41.27 | 5% |
| Early buyers (max 20) | 1 | 3 | 6.1 | 20 | 20 | 0% |
| Early buyers other than the creator | 0 | 2 | 5.1 | 19 | 19 | 63% |
| All early buyers, % of supply | 0.77 | 6.33 | 11.41 | 24.56 | 91.23 | 5% |
| Bought in launch or next block, % of supply | 0 | 0 | 2.03 | 10.02 | 49.07 | 77% |
| Buyers in launch or next block | 0 | 0 | 2 | 3 | 9 | 77% |
| Buys inside the launch transaction | 0 | 0 | 0 | 0.05 | 4 | 95% |
| Buys signed by the creator (other wallets) | 0 | 0 | 0 | 0.05 | 4 | 95% |
| Buyers funded by the creator | 0 | 0 | 0 | 0 | 0 | 100% |
| Buyers sharing the creator's funder | 0 | 0 | 0 | 0 | 3 | 99% |
| Buyers linked to the creator | 0 | 0 | 0 | 1 | 4 | 94% |
| Linked to the creator, % of supply | 0 | 0 | 0 | 0.33 | 41.77 | 94% |
| Buyers linked to other buyers | 0 | 0 | 0 | 0.15 | 10 | 95% |
| Linked to other buyers, % of supply | 0 | 0 | 0 | 0 | 19.15 | 95% |
| Shared high-volume funders (not a link) | 0 | 0 | 0.1 | 1.05 | 3 | 90% |
| Price, launch to peak, % | 1.65 | 13.93 | 27.39 | 98.31 | 630.34 | 40% |
| Price, peak to now, % | −1.62 | 0 | 0 | 0 | 0 | 41% |
| Price, launch to now, % | 0 | 0 | 0 | 0 | 9.39 | 97% |
| Bought supply still held, % of peak | 0 | 100 | 100 | 100 | 100 | 54% |

## Launches that were traded (37 of 100)

40 of the 100 launches are "dust" launches: the creator bought less than 0.01% of
supply and nobody else bought early. Most of them come from a few wallets that each
launch hundreds of tokens. Those launches pull every median toward zero. The table
below keeps only the 37 launches with at least one early buyer other than the creator.

| Metric | median | p75 | p90 | p95 | max | zero |
|---|---|---|---|---|---|---|
| Creator first buy, % of supply | 2.02 | 2.95 | 4.42 | 6.44 | 41.27 | 0% |
| Early buyers (max 20) | 4 | 7 | 20 | 20 | 20 | 0% |
| All early buyers, % of supply | 7.23 | 12.11 | 39.19 | 45.82 | 91.23 | 0% |
| Bought in launch or next block, % of supply | 0.16 | 2.12 | 12.4 | 20.99 | 49.07 | 38% |
| Buys signed by the creator (other wallets) | 0 | 0 | 1 | 2 | 4 | 86% |
| Linked to the creator, % of supply | 0 | 0 | 3.05 | 13.12 | 41.77 | 84% |
| Linked to other buyers, % of supply | 0 | 0 | 1.7 | 14.59 | 19.15 | 86% |
| Price, launch to peak, % | 17.02 | 29.12 | 160.25 | 505.27 | 630.34 | 0% |
| Price, peak to now, % | −14.54 | −4.48 | −1.52 | −0.07 | 0 | 3% |
| Bought supply still held, % of peak | 0 | 0 | 0.47 | 10.8 | 67.08 | 78% |

## Comparisons (descriptive only, not causal)

- **Price fell more than 90% from its peak:** no launch in the sample qualifies
  (0 against 100). On this curve, a 90% fall needs a peak at least 10 times the
  launch price, which is a rise of more than 900%. The highest peak in the sample
  was +630%. This comparison cannot be filled with a random sample of 100. It would
  need a targeted sample of launches with large peaks.
- **Bought supply sold back (at most 10% still held), 60 launches, against the other 40:**

  | Metric | sold back: median / p90 / non-zero | rest: median / p90 / non-zero |
  |---|---|---|
  | Creator first buy, % | 1.71 / 4.64 / 100% | 0 / 0 / 87.5% |
  | Early buyers other than the creator | 1 / 14.5 / 58% | 0 / 0 / 5% |
  | All early buyers, % | 3.18 / 20.53 / 100% | 0 / 0 / 87.5% |
  | Launch or next block, % | 0 / 8.7 / 37% | 0 / 0 / 2.5% |
  | Buys signed by the creator | 0 / 0 / 8% | 0 / 0 / 0% |
  | Linked to the creator | 0 / 0.1 / 10% | 0 / 0 / 0% |
  | Linked to other buyers | 0 / 0 / 8% | 0 / 0 / 0% |
  | Shared high-volume funders | 0 / 1 / 15% | 0 / 0 / 2.5% |

  "Sold back" is the common case for any launch that was traded at all. The other
  40 are mostly untouched dust launches. So this split mainly separates traded
  launches from untraded ones. It says nothing about intent.

## Creators with several launches

- **Population:** there are 31,906 distinct creators of direct launches. 9% of them
  made 2 or more launches and 1.2% made 10 or more, but that 1.2% made 37.3% of all
  launches. The busiest single wallet made 478.
- **Sample:** 51 of the 100 sampled creators made 2 or more launches. The median
  sampled creator made 2 launches and the p90 was 184. A launch picked at random is
  likely to come from a serial launcher.
- **Repeat check:** the five busiest sampled creators (292 to 474 launches each) were
  checked on 3 more launches each, 4 per creator. The metrics repeat almost exactly
  every time:
  - the creator buys 0.0002–0.0004% of supply;
  - the creator is the only early buyer;
  - there are no links;
  - nothing is sold.

  One launch out of the 20 had 3 buyers and a +1.67% peak. For these wallets a
  launch's metrics describe the wallet's routine more than the token.

## What looks normal

- The creator buys a small part of the supply first: median 0.35%, and 2% when the
  launch is traded. A first buy of up to about 5% is ordinary.
- Most launches get few early buyers. 63% get none apart from the creator.
- Buying in the launch block or the next one happens in about 1 launch in 4, usually
  for a small share of supply.
- When a launch is traded, the price peaks shortly after launch (median +17%) and the
  bought supply is sold back to the pool. Falling back to near the launch price is
  the normal outcome, so it is not a signal by itself.
- Shared high-volume funders (exchanges, bridges and routers) show up in 10% of
  launches. They are not links, which is how the code already treats them.

## What looks unusual

- **Buyers linked to the creator** (shared funder, funded by the creator, or a buy
  signed by the creator): this happened in 6 of 100 launches, and in 16% of traded
  launches.
- **Buys signed by the creator through another wallet** or inside the launch
  transaction: 5 of 100 launches.
- **Early buyers linked to each other:** 5 of 100 launches.
- **A large share bought in the launch block or the next one:** above about 10% of
  supply happened in 5 of 100 launches.
- **A large creator first buy:** above about 6% of supply happened in 5 of 100
  launches. The maximum was 41%.
- **Direct funding of an early buyer by the creator:** this never happened in the
  sample (0 of 100).

## Thresholds that look defensible (with caveats)

These are candidates for later score rules. They mark values that are rare among
ordinary launches. They are not proof of anything.

1. **Linked to the creator, % of supply > 0.** 94% of launches show 0. Any link is
   rare, and the amount is what matters. A second step at about 10% of supply sits
   near the p95 of traded launches.
2. **Buys signed by the creator for another wallet ≥ 1.** 95% of launches show 0.
   This is a direct on-chain fact and does not depend on a funding guess.
3. **Bought in the launch block or the next one > 10% of supply.** This is the p95
   of all launches and close to the p90 of traded launches.
4. **All early buyers > 25% of supply.** This is the p95 of all launches. Traded
   launches go higher (p90 39%), so compare like with like before using it.
5. **Creator first buy > 6% of supply.** This is the p95 of both views. It is weak on
   its own, because a large first buy is also simply a confident creator.

**Not ready to use:**

- Funded by the creator: it never occurred, so its rate is unknown.
- The fall of more than 90%: no data.
- Price since launch: it is 0 by construction.
- Price "peak to now": a fall back to the launch price is normal.

*Since Stage 10c, the signed-by-creator item is an evidence step of the linked rule,
and launch-block buying is a fact with no points (see "Stage 10c changes" below).*

## Where these thresholds are used

The five thresholds above are in `LAUNCH_BEHAVIOR_CONFIG` (lib/scoring/config.ts) and drive the separate
launch-behavior assessment at `GET /api/creator-behavior/:address`. The wallet score does not use them yet.

## Label distribution check (Stage 10b, config 2026-12-11.2, superseded below)

The launch-behavior rules were run on the saved survey rows, with no new RPC calls
(`scripts/label-distribution.mts`). This shows what the current weights produce on
ordinary launches. The weights were **not** tuned to reach any target.

Scheme being checked:

- **Groups:** the four early-buyer rules form one group, because they are measured on
  the same first 20 buys. The group earns the points of its highest rule, plus 0.5 for
  each other repeating rule (at most 4.5). The creator's own first buy is its own group
  (at most 1).
- **Close to the threshold:** a value above a threshold but within 10% of it (for
  example 25–27.5% against 25%) earns half credit.

**Each sampled launch on its own (n = 100).** The circularity caveat at the end of
this section applies to all these counts.

| Label by points | Launches | Of the 37 with outside buyers |
|---|---|---|
| no unusual patterns observed | 86 | 26 |
| some unusual patterns | 11 | 8 |
| several unusual patterns | 3 | 3 |

With only one launch measured, the reported label is never "some" or "several". All
14 of these launches would be reported as "unusual patterns in the only launch
checked", with their points kept. Points per launch:

| Points | 0 | 0.5 | 1 | 1.5 | 2 | 2.5 | 4 | 4.5 |
|---|---|---|---|---|---|---|---|---|
| Launches | 86 | 2 | 2 | 1 | 2 | 4 | 2 | 1 |

**How often each rule fires (n = 100):**

| Rule | Fires | Close to the threshold |
|---|---|---|
| Linked to the creator, above 0% (second step at 10% in 3) | 6 | 0 |
| Buys signed by the creator for another wallet | 5 | 0 |
| Launch or next block, above 10% | 5 | 0 |
| Early buyers, above 25% | 5 | 0 |
| Creator first buy, above 6% | 6 | 3 |

**Rules that fire together on the same launch:**

| Rules firing together | Launches |
|---|---|
| Creator first buy alone | 4 |
| Linked, second step + signed + launch block | 2 |
| Linked + signed | 2 |
| Launch block + early buyers | 2 |
| Early buyers + creator first buy | 2 |
| Linked alone | 1 |
| Linked, second step + signed + launch block + early buyers | 1 |

- 7 of the 10 launches with an early-buyer pattern fire two or more rules of that
  group. Grouping therefore matters: without it, the one 0x63ab-like launch would
  score 8 points instead of 4.5.
- **Signed for another wallet never fires alone.** It always comes with "linked to
  the creator", because a buy signed by the creator counts as a link. Inside the
  group it only adds the 0.5 bonus.
- **Launch-block buying never fires alone either.** It always comes with linked
  supply or with early-buyer supply.
- **Half of the creator-first-buy hits are close to the threshold** (6–6.6%).

**Creators.** Every one of the 100 sampled launches has a different creator, so each
creator has a single sampled launch and the creator view equals the launch view:
- by points: 86 / 11 / 3;
- as reported: 86 "no unusual patterns observed" and 14 "unusual patterns in the
  only launch checked".

The 5 busiest creators from the repeat check (4 launches each) all get "no unusual
patterns observed".

**Caveat.** Each threshold sits at about the 95th percentile of this same sample, so
5–6 firings per rule out of 100 is expected by construction. It is not an independent
check. Seeing whether the labels hold up needs launches outside this sample.

## Stage 10c changes (config 2026-12-11.3)

Three decisions based on the check above:

1. **"Signed for another wallet" is merged into "linked to the creator".** It is now
   a stronger evidence step of that rule (+0.5 when it repeats), because a buy signed
   by the creator is a direct on-chain fact. It is no longer a separate rule and earns
   no bonus by itself. Each launch now shows the evidence type behind its linked buyers:
   "funded by creator", "shares creator's funder" or "buy signed by creator". In the
   survey, the 6 launches with linked supply showed:
   - buy signed by creator: 5;
   - shares creator's funder: 1;
   - funded by creator: 0.
2. **Launch-block buying is a plain fact with no points.** It is still shown for every
   launch, with the 10% reference level as context (5 of 100 surveyed launches were
   above it).
3. **Creator first buy keeps its 6% threshold and weight 1.** The limitations now say
   that this threshold rests on a small sample.

The linked-supply rule can now earn 2 + 1 (10% step) + 0.5 (signed evidence) = 3.5.
The early-buy group, which now holds linked supply and early-buyer supply, can earn
at most 4. The creator's own buy can earn at most 1.

**Label distribution with these rules** (same 100 survey rows, no new RPC calls):

| Label by points | All 100 | 37 with outside buyers |
|---|---|---|
| no unusual patterns observed | 86 | 26 |
| some unusual patterns | 13 | 10 |
| several unusual patterns | 1 | 1 |

| Points | 0 | 0.5 | 1 | 1.5 | 2 | 2.5 | 3.5 | 4 |
|---|---|---|---|---|---|---|---|---|
| Launches | 86 | 2 | 4 | 1 | 2 | 2 | 2 | 1 |

| Rule | Fires | Close to the threshold |
|---|---|---|
| Linked to the creator | 6 | 0 |
| Early buyers, above 25% | 5 | 0 |
| Creator first buy, above 6% | 6 | 3 |

- **Labels as reported:** with one measured launch each, these are 86 "no unusual
  patterns observed" and 14 "unusual patterns in the only launch checked".
- **Creators:** each sampled creator has one sampled launch, so the creator view
  matches the launch view.
- **Busiest creators:** the 5 from the repeat check all get "no unusual patterns
  observed".
- **Overlap:** only 1 launch now fires both rules of the early-buy group, against 7
  under the old rule set.

The circularity caveat above still applies.

## Caveats

- **Small sample:** 100 launches gives one launch per percentile point. The p95 and
  the max rest on 5 launches or fewer. A tail estimate can move a lot with another
  sample.
- **Serial launchers:** dust launches from a few wallets dominate the population.
  Thresholds should be checked separately on traded launches, and creators with
  hundreds of launches may need their own handling.
- **One month only:** all sampled launches date from 2026-11-05 to 2026-12-09.
  Behaviour may change.
- **Lower bounds:** the early-buyer window is capped at 20 buyers and 1 hour, so
  launches at the cap (p95 = 20) are counted from the bottom.
- **Price assumptions:** the price path assumes the standard Montra curve. All 100
  launches showed the same liquidity value, which supports that assumption, but a
  changed launcher would break it.
- **No causation:** nothing here shows that any metric causes, or predicts, a later
  loss. Links are facts about funding and signing, not statements about intent.

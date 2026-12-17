# Base rates for Pons launches (Robinhood Chain)

Survey date: 2026-12-18. Script: `scripts/survey-base-rates.mts` (read-only, resumable, no AI calls).
Raw rows stay in `.cache/survey-pons/` (git-ignored) because they contain many wallet addresses.
Cost: 2,320 RPC calls, 156,216 compute units, 44 minutes, 0 retries.

## What was measured (Pons)

- **Population:** every `TokenLaunched` event of the Pons factory in the last 30 days, read from the
  explorer's log API: 13,407 launches from 2026-11-17 to 2026-12-16 (all sent directly).
  11,226 distinct creators; 5% of them launched two or more times, 0.4% ten or more (those made 9.6% of
  all launches; the busiest creator made 171).
- **Sample:** 100 launches, one picked at random from each of 100 equal slices (fixed seed). 85 had early
  buyers other than the creator; 8 were dust launches (creator first buy below 0.01% and no other buyer).
- **Early-buyer facts:** the first 20 buyers within 1 hour of launch, with the same link checks as the API.
- **Price:** rebuilt from the Pons bonding curve for all 100 launches.

## Percentile table (all 100 Pons launches)

| Metric | n | Median | p75 | p90 | p95 | Max | Share at 0 |
|---|---|---|---|---|---|---|---|
| creator first buy, % of supply | 100 | 1.69 | 5.55 | 12.15 | 14.67 | 27.0375 | 12% |
| early buyers (wallets, max 20) | 100 | 6.5 | 18 | 20 | 20 | 20 | 6% |
| early buyers other than the creator | 100 | 6 | 17 | 19 | 19 | 20 | 15% |
| all early buyers, % of supply | 100 | 12.87 | 25.94 | 32.42 | 40.67 | 60.3246 | 6% |
| bought in launch or next block, % of supply | 100 | 0 | 0 | 0.05 | 9.01 | 26.9999 | 90% |
| buyers in launch or next block (count) | 100 | 0 | 0 | 0.1 | 2 | 4 | 90% |
| bought in the launch transaction (count) | 100 | 0 | 0 | 0 | 0 | 2 | 98% |
| buys signed by the creator (count) | 100 | 0 | 0 | 0 | 0 | 5 | 97% |
| funded by the creator (count) | 100 | 0 | 0 | 0 | 0 | 2 | 99% |
| share the creator's funder (count) | 100 | 0 | 0 | 0 | 0 | 4 | 96% |
| linked to creator (count) | 100 | 0 | 0 | 0 | 1.05 | 5 | 93% |
| linked to creator, % of supply | 100 | 0 | 0 | 0 | 1.62 | 9.7015 | 93% |
| linked to other buyers (count) | 100 | 0 | 0 | 2 | 2 | 6 | 87% |
| linked to other buyers, % of supply | 100 | 0 | 0 | 0.79 | 4.18 | 9.7015 | 87% |
| shared high-volume funders (count) | 100 | 0 | 1 | 2 | 2 | 4 | 61% |
| price, launch to peak, % | 100 | 24.73 | 68.54 | 125.1 | 270.8 | 1125 | 7% |
| price, peak to now, % | 100 | -17.94 | -2.21 | -0.01 | 0 | 0 | 10% |
| price, launch to now, % | 100 | 0 | 0.01 | 1.36 | 3.01 | 1125 | 68% |
| bought supply still held, % of peak | 95 | 0 | 0.09 | 4.07 | 20.67 | 100 | 63.2% |

## Launches with outside buyers (85 of 100)

| Metric | n | Median | p75 | p90 | p95 | Max | Share at 0 |
|---|---|---|---|---|---|---|---|
| creator first buy, % of supply | 85 | 1.98 | 6.45 | 12.31 | 14.62 | 27.0375 | 7.1% |
| early buyers (wallets, max 20) | 85 | 9 | 20 | 20 | 20 | 20 | 0% |
| early buyers other than the creator | 85 | 8 | 19 | 19 | 19 | 20 | 0% |
| all early buyers, % of supply | 85 | 14.96 | 28.52 | 33.6 | 40.85 | 60.3246 | 0% |
| bought in launch or next block, % of supply | 85 | 0 | 0 | 4.63 | 9.13 | 26.9999 | 88.2% |
| buyers in launch or next block (count) | 85 | 0 | 0 | 1 | 2 | 4 | 88.2% |
| bought in the launch transaction (count) | 85 | 0 | 0 | 0 | 0 | 2 | 97.6% |
| buys signed by the creator (count) | 85 | 0 | 0 | 0 | 0 | 5 | 96.5% |
| funded by the creator (count) | 85 | 0 | 0 | 0 | 0 | 2 | 98.8% |
| share the creator's funder (count) | 85 | 0 | 0 | 0 | 0 | 4 | 95.3% |
| linked to creator (count) | 85 | 0 | 0 | 0 | 1.8 | 5 | 91.8% |
| linked to creator, % of supply | 85 | 0 | 0 | 0 | 1.7 | 9.7015 | 91.8% |
| linked to other buyers (count) | 85 | 0 | 0 | 2 | 2 | 6 | 84.7% |
| linked to other buyers, % of supply | 85 | 0 | 0 | 1.18 | 4.3 | 9.7015 | 84.7% |
| shared high-volume funders (count) | 85 | 0 | 1 | 2 | 2 | 4 | 54.1% |
| price, launch to peak, % | 85 | 33.26 | 77.89 | 158.64 | 290.74 | 1125 | 0% |
| price, peak to now, % | 85 | -22.32 | -7.06 | -0.43 | -0.11 | 0 | 3.5% |
| price, launch to now, % | 85 | 0 | 0.01 | 1.57 | 3.59 | 1125 | 63.5% |
| bought supply still held, % of peak | 85 | 0 | 0.09 | 4.07 | 17.3 | 100 | 61.2% |

## Thresholds set from this survey (config 2026-12-18.1)

Each threshold sits near the 95th percentile, so each pattern appears in about 5-7% of ordinary launches.

| Rule | Old (previous network) | New (Pons) | Pons launches above it |
|---|---|---|---|
| Creator first buy | > 6% | > 15% | 5 of 100 (2 within 10% of it) |
| All early buyers | > 25% | > 40% | 6 of 100 (5 within 10% of it) |
| Linked to the creator | > 0% (second step 10%) | unchanged | 7 of 100 (none at 10%; max 9.7%) |
| Buy signed by the creator for another wallet | 1 or more | unchanged | 3 of 100, all with linked supply |
| Launch-block buying (fact, no points) | reference 10% | unchanged | 10 of 100 had any, 3 above 10% |

Other findings:
- Early buyers funded by the creator: 1 of 100 launches (2 buyers). Still too rare for a threshold.
- No launch fell 90% from its peak. Median launch-to-peak +24.7%, highest +1,125%; median fall from the peak 17.9%.
- Launch-block buying appeared without linked supply or a large early-buyer share in 2 launches, so the
  earlier note that it never appears alone no longer holds. It stays a plain fact.
- Pons launches are traded far more than the previous network's (85 vs 37 of 100 had outside buyers), which is
  why both supply thresholds rose.

The sample is small: each tail rests on about 5 launches. Weights and the repeat level (20% of checked
launches) are judgments, not measured.

---

# Previous network survey (history)

The sections below are the original Stage 9 survey on the previous network (Montra launches on Elysium).
They are kept for reference only; the thresholds above replace them.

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
  need a targeted sample of launches with large peaks. *Filled in Stage 13: see
  "Outcomes after launch (Stage 13)" below.*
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
- The fall of more than 90%: no data here. Stage 13 measured it (about 1.3% of random
  launches; see "Outcomes after launch (Stage 13)" below).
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

## Outcomes after launch (Stage 13)

Survey run on 2026-12-12 with `scripts/survey-outcomes.mts` (code in
`lib/tools/token-outcomes.ts`). Rows are saved in `.cache/survey/` (not committed).
The scoring rules were not changed.

### How outcomes are measured

- **Price path:** on Montra the pool starts with the whole supply in one range, at
  the lowest possible price. Inside that range the price depends only on how many
  tokens have left the pool. Rebuilding the pool's token balance from the token's
  transfers therefore gives the price after every transfer, including the true peak.
  The result was checked against the pool's own current price (getSlot0) for 173
  launches and agreed every time. The 2 partly read launches could not be checked. Earlier, in Phase A, it was
  also checked against getSlot0 at historical blocks.
- **Peak multiple:** the highest price after any transfer, divided by the launch
  price. A peak that happens inside a single transaction is not seen.
- **Fall from peak:** the price now compared with the peak. The launch price is a
  floor, so the largest possible fall is 1 - 1/peak. A fall of more than 90% is
  only possible after a peak above ×10.
- **Horizons:** the price at 1 hour, 6 hours, 24 hours and 7 days after launch. These
  are samples at fixed times, **not the peak**. Peaks usually happen within minutes,
  and most prices are back near the launch price long before the first sample.
- **Bought supply:** tokens out of the pool, at the peak and now, as a share of
  supply. This includes the creator's own buys. *Still held* is the amount out of the
  pool now divided by the most that was ever out.
- **Sells:** tokens a wallet sent to the pool, a Uniswap router or the launcher, as a
  share of supply. Tokens moved to another wallet are counted separately as moved
  and are not followed.
  - *Creator sells* cover the launch signer and, if different, the contract that
    called the launcher.
  - *Early-buyer sells* cover the early buyers from Stage 7, without the creator.
    They are also shown as a share of the early buyers' own buys, capped at 100%.

### Samples

| Group | Launches | How chosen | Calls |
|---|---|---|---|
| Random | 100 | The Stage 9 sample (launches 2026-11-05 to 2026-12-09) | about 200 |
| Scan | 1,200 | Random, fixed seed, from the 49,000 launches older than 8 days, excluding the Stage 9 sample | about 2,400 |
| Targeted | 75 | From the scan: the 50 highest peaks, then 25 of the 50 largest falls among the rest | about 3,100 |

- **Scan:** one receipt and one transfer page (1,000 transfers) per launch, with no
  early buyers. A launch with more transfers was later read in full when it was
  picked for the targeted sample, and the scan tables below use those full figures.
- **Targeted:** planned with 100 launches but stopped at 75 by the survey's call cap.
  Traded launches needed a median of 43 calls each for early buyers, against the 13
  estimated.
- **Not fully read:** 2 very busy launches (about 21,000 transfers each) are partial,
  with figures as far as read. 2 scanned launches had tokens out beyond the launch
  range, so their price could not be computed.
- **Totals:** 5,711 calls and 404,538 compute units (about 1.3% of the free plan's
  30M CU a month), with no retries.

### How often prices collapse (scan, 1,198 launches measured)

| | Launches | Share |
|---|---|---|
| Peak at least ×2 | 99 | 8.3% |
| Peak at least ×5 | 35 | 2.9% |
| Peak at least ×10 | 16 | 1.3% |
| Fell more than 50% from peak | 98 | 8.2% |
| Fell more than 80% from peak | 33 | 2.8% |
| **Fell more than 90% from peak** | **15** | **1.3%** |

Peak multiple: median ×1.03, p90 ×1.72, p99 ×14.0, max ×243.7. 810 of 1,198 launches
had some outside buying.

| Peak | Launches | Fell >50% | Fell >80% | Fell >90% | Median fall |
|---|---|---|---|---|---|
| ×2 or more | 99 | 98 | 33 | 15 | -68% |
| ×5 or more | 35 | 34 | 33 | 15 | -88% |
| ×10 or more | 16 | 15 | 15 | 15 | -94% |

**In plain words:**

- A large rise is almost always followed by a large fall. Of the 16 launches that
  went above ×10, 15 fell more than 90%. The 16th is one of the 2 busy launches that
  were not read to the end.
- The random sample of 100 had no fall of more than 90% because only about 1 launch
  in 75 reaches the ×10 a fall that large needs.

### Random sample (100 launches): outcomes

| Metric | median | p90 | max |
|---|---|---|---|
| Peak multiple | ×1.02 | ×1.27 | ×7.30 |
| Fall from peak | -1.6% | (p10: -21.5%) | -86.3% |
| Bought supply still held, % of most bought | 0% | 100% | 100% |
| Creator sells, % of supply | 0.1% | 3.3% | 41.3% |
| Early-buyer sells, % of their buys (37 launches with outside buyers) | 100% | 100% | 100% |

- **Still held:** 51 of 100 launches have none of the bought supply still held. All 38
  launches at 100% had no outside buyers and a peak of at most ×1.001: only the
  creator's own buy, never sold.
- **Horizon samples miss the peak.** At 1 hour, 90 of 100 launches were back at the
  launch price; at 24 hours, 95 of 100; at 7 days, 84 of the 87 old enough. The
  highest 1-hour sample was ×2.88, against a highest true peak of ×7.30.
- **Targeted launches show the same:** the median time to peak was 3.1 minutes
  (p10 6 seconds, p90 3 hours). The median 24-hour sample was ×1.00, against a
  median peak of ×4.65.

### Unusual patterns (Stage 10 rules) against the rest

A launch "has a pattern" when it crosses at least one Stage 10 threshold:

- buyers linked to the creator hold more than 0% of supply;
- early buyers hold more than 25% of supply;
- the creator's first buy is more than 6% of supply.

The patterns use the current config (2026-12-11.3) and are measured on the first 20
buyers.

**Random sample (base rates):**

| | Launches | Median peak | Median fall | Fell >50% | Fell >90% | Median still held | Median creator sells | Median early-buyer sells, % of buys |
|---|---|---|---|---|---|---|---|---|
| With a pattern | 14 | ×1.38 | -27.8% | 5 of 14 | 0 | 0% | 3.6% | 100% (n=11) |
| Without | 86 | ×1.00 | -0.1% | 0 of 86 | 0 | 0.02% | 0% | 100% (n=26) |

By rule (random sample; a launch can have more than one pattern):

| Rule | Launches | Median peak | Median fall | Fell >50% |
|---|---|---|---|---|
| Linked to the creator | 6 | ×1.38 | -27.8% | 1 of 6 |
| Early-buyer supply above 25% | 5 | ×5.96 | -83.1% | 5 of 5 |
| Creator first buy above 6% | 6 | ×1.19 | -15.9% | 2 of 6 |

**Targeted sample (selected for extremes, so it says nothing about rates):** 74 of 75
launches have at least one pattern, mostly early-buyer supply above 25% (73 of 75),
with linked buyers in 28. Of the 16 targeted launches that peaked above ×10, 15 have
a pattern and 15 fell more than 90%.

**How to read this (honest caveats):**

- **Part of the link is mechanical.** On Montra, the price rises only when tokens
  leave the pool, and early buyers who take more than 25% of supply are exactly what
  makes a high peak. A big fall needs a big peak first, so launches with large early
  buys will fall further almost by construction. This says nothing about intent.
- **Early buyers sell almost everything.** The median is 100% of their buys in every
  group, so early-buyer sells do not separate launches with patterns from the rest.
- **The creator-first-buy pattern goes with larger creator sells:** a median of 6.8%
  of supply against 0% (6 launches in the random sample). The creator has more
  tokens to sell, so this too is partly mechanical.
- **Sample sizes are small:** 14 launches with patterns in the random sample, and 5
  or 6 per rule. One more launch can move a median a lot.
- **No causation, and no prediction tested yet.** These are descriptions of the same
  launches the patterns were measured on. Whether a pattern predicts a later collapse
  has not been tested on fresh launches.

### What this means for scoring (not changed in this stage)

- **Outcomes describe tokens, not creators.** A serial creator's launches would need
  outcomes across many launches before outcome data could say anything about the
  creator.
- **Fall from peak alone is a poor signal.** Most launches never rise, so they cannot
  fall. A rule would need to condition on the peak, for example "fell more than 90%
  after a peak above ×10", and that happens to about 1 launch in 80.


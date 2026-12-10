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

## Where these thresholds are used

The five thresholds above are in `LAUNCH_BEHAVIOR_CONFIG` (lib/scoring/config.ts) and drive the separate
launch-behavior assessment at `GET /api/creator-behavior/:address`. The wallet score does not use them yet.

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

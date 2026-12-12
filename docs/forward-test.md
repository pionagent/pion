# Forward test: launch behavior and what happened afterwards

Pion records the launch-behavior assessment of new Montra launches as they happen, then measures each
token's price 7 days later with the Stage 13 outcome code. Each assessment is frozen before its outcome
exists, so the outcome cannot shape it. Run it with `npm run forward -- record | measure | report`
(see the README).

This is an observational comparison. It can show whether groups of launches differ afterwards, not why,
and it does not show anyone's intent.

## Pre-registration (fixed on 2026-12-12)

These definitions were written on 2026-12-12, before any outcome of the forward test existed, and will not be changed. A change would need a new, separately dated pre-registration and new records.

**What is recorded (frozen at record time, never edited):** for each new Montra launch, once it is at least one hour old, the creator's launch-behavior assessment (label, points, confidence, the individual rule results and the scoring config version) and whether the recorded launch itself crossed any rule threshold.

**Groups:**

1. Main: the assessment label at record time.
2. Secondary: whether the recorded launch itself crossed at least one rule threshold.

**Metrics (measured once the record is at least 7 days old, from the token's transfers):**

1. Peak multiple within 7 days: the highest price up to day 7, divided by the launch price.
2. Time to that peak, in minutes after launch.
3. Fall from peak at day 7: the price at day 7 compared with the 7-day peak, in percent.
4. Change from 1 hour to day 7: the price at day 7 compared with the price 1 hour after launch, in percent. This reduces the mechanical link between large early buys and a high early peak.

**Thresholds:** for metrics 3 and 4, the share of launches that fell by more than 50% and by more than 90%.

**Rules for reading the results:**

- Launches whose transfers could not be read to the end, or whose rebuilt price does not match the pool, are counted as "not fully read" and left out of medians and shares.
- A group with fewer than 30 measured launches is too small to conclude anything.
- The results are observational. They can show whether groups differ, not why, and they say nothing about anyone's intent.

Fingerprint of the text above (SHA-256): `14fd887f8846f888f1749573e74b945b925f224f1aa1cfab923a79f0ffed039b`

## Results

Generated 2026-12-12 16:55 UTC.

- Launches recorded: 100 (launched 2026-12-12 12:24 to 2026-12-12 15:42 UTC).
- Measured: 0 (launched none yet).
- Not fully read: 0. Waiting for day 7 or a retry: 100.
- Scoring config versions in the records: 2026-12-11.3.

### By assessment label at record time (main groups)

| Group | Recorded | Measured | Not fully read | Waiting | Median peak (7 days) | Median minutes to peak | Median fall from peak at day 7 | Fell >50% from peak | Fell >90% from peak | Median change 1 h to day 7 | Fell >50% from 1 h | Fell >90% from 1 h |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| no unusual patterns observed | 95 | 0 | 0 | 95 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| unusual patterns in the only launch checked | 5 | 0 | 0 | 5 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |

**The sample is too small to conclude anything** for: "no unusual patterns observed" (0 measured), "unusual patterns in the only launch checked" (0 measured). A group needs at least 30 measured launches.

### By the recorded launch's own rule results (secondary groups)

| Group | Recorded | Measured | Not fully read | Waiting | Median peak (7 days) | Median minutes to peak | Median fall from peak at day 7 | Fell >50% from peak | Fell >90% from peak | Median change 1 h to day 7 | Fell >50% from 1 h | Fell >90% from 1 h |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| launch crossed no rule threshold | 95 | 0 | 0 | 95 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| launch crossed a rule threshold | 5 | 0 | 0 | 5 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |

**The sample is too small to conclude anything** for: "launch crossed no rule threshold" (0 measured), "launch crossed a rule threshold" (0 measured). A group needs at least 30 measured launches.

### All launches

| Group | Recorded | Measured | Not fully read | Waiting | Median peak (7 days) | Median minutes to peak | Median fall from peak at day 7 | Fell >50% from peak | Fell >90% from peak | Median change 1 h to day 7 | Fell >50% from 1 h | Fell >90% from 1 h |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| All launches | 100 | 0 | 0 | 100 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |

## How to read this

- Shares and medians use measured launches only. "Not fully read" launches are counted but left out.
- A fall from the 7-day peak is limited by Montra's price floor: the price cannot go below the launch price,
  so a fall of more than 90% needs a peak above ×10. The change from 1 hour to day 7 is not tied to the early
  peak in the same way.
- Launches are recorded newest first, up to a daily cap, so busy hours are sampled more thinly than quiet ones.
- The assessment describes the creator's recent launches, not only the recorded one; the secondary groups use
  the recorded launch's own rule results.
- Prices are in HYPE, not USD. Nothing here is a judgment about any person; differences between groups are
  observations, not proof of intent.

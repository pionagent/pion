# Telegram alert channel

The public channel **@pionalerts** gets one message for each new Pons launch whose creator's launch-behavior
assessment shows unusual patterns (any label except "no unusual patterns observed" and "insufficient data"). About
7% of launches qualify (forward-test records, December 2026), so expect roughly 20 to 30 messages a day.

Each message stands on its own: token name and symbol, token and creator addresses, launch time, the label, its
confidence, the patterns seen and a neutral note. It links to nothing, because the site and the bot are private.
"Unusual" means rare among ordinary Pons launches; it is not a judgment of intent and not financial advice.

## How it runs

- `POST /api/alerts/run` on the hosted site does one run. Vercel's free plan only allows daily cron jobs, so an
  outside scheduler (for example cron-job.org) calls it every 10 minutes with the header
  `Authorization: Bearer <ALERTS_CRON_SECRET>`. The access gate lets only this path and only POST through without a
  session; the route refuses everything when the secret is missing, shorter than 32 characters or wrong.
- The route answers `202` at once and the run continues in the background (up to the 60 s function limit).
- A run reads the newest launch transactions (one transfer-index page, 120 CU), keeps those from the cursor up to
  one hour ago (the assessment needs the first hour of buyers), and checks them oldest first: launch receipt,
  a free count of the creator's Pons launches from the explorer (creators with fewer than 2 launches, or when the
  explorer cannot count them, are skipped without spending compute units), then the creator assessment over their
  3 most recent launches (up to 3 tries while partial), and a post when the label reports unusual patterns.
- A run stops after 20 launches, 45 seconds, or the daily compute-unit ceiling, and the next run continues there.
  A check that fails is tried again on the next run and skipped after 3 failures. When the cursor falls more than
  3 hours behind (for example after the daily ceiling), older launches are skipped.

## Memory (Upstash Redis)

Vercel functions keep no files between runs, so a small Redis database holds: the cursor, a "checked" marker
per launch (kept 7 days, so nothing is posted twice), failure counts, the run lock, the daily CU count and a
summary of the last run (`pion:alerts:last-run`). Upstash's free plan is far above what this needs (about 1,500
commands a day).

## Settings (Vercel → Settings → Environment Variables)

| Variable | Required | Notes |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | Already set for the bot. The bot must be an admin of the channel with "Post messages". |
| `ALERTS_CHAT_ID` | yes | `@pionalerts` |
| `ALERTS_CRON_SECRET` | yes | At least 32 random characters of A-Z, a-z, 0-9, `_`, `-`. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | yes | Filled in by Vercel when the Upstash database is connected (`UPSTASH_REDIS_REST_URL` / `_TOKEN` also work). |
| `ALERTS_DAILY_CU_BUDGET` | no | Default 400,000 compute units per UTC day. |

Redeploy after changing a variable. Logs (Vercel → Logs, search `[alerts]`) show each run's summary with addresses
removed.

## Cost

Robinhood Chain is busy (about 250 to 300 Pons launches a day in December 2026), and most creators launch only
once, so the run skips first-time creators (free explorer count) and measures only 3 recent launches of the rest.
This keeps the run under the ceiling; the figures below were measured on the previous network and are a rough
guide only.

Assessments reuse the web app's loaders. On a warm cache one costs about 120 to 2,000 CU, sometimes 7,000; Vercel's
cache is short-lived, so expect more. At 350 to 450 launches a day that is roughly 300,000 to 500,000 CU a day,
which is why the default ceiling is 400,000. When it is reached, runs pause until 00:00 UTC.

To stop the channel, disable the job at the scheduler (or remove `ALERTS_CRON_SECRET`).

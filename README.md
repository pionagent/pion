# Pion

**Check a wallet before you buy.** Pion reads a creator's track record on **Robinhood Chain** (chain ID `4663`)
and explains it in plain words: a wallet score, where the wallet's first ETH came from, the tokens it
launched on Pons, and how those launches compare with ordinary launches.

**Live site:** [pionagent.xyz](https://www.pionagent.xyz) · **Alerts:** [@pionalerts](https://t.me/pionalerts) on Telegram

## What you get

- **Wallet report.** A score out of 100 (wallet age, active days, ETH balance) with the reason behind every
  point, the wallet's first funder one step back, its Pons launches and their early buyers.
- **Launch behavior.** Whether patterns that are rare among ordinary launches (supply bought by early buyers
  linked to the creator, a large creator first buy, a large early-buyer share) repeat across the creator's
  launches.
- **Token report.** Basic facts, transfer activity and the largest holders of a token launched on Pons,
  rebuilt from its transfers and checked against the token contract. No price and no rating.
- **Home explorer.** Network status, the latest Pons launches and the wallets checked most recently.
- **Three languages.** English, 简体中文 and Español, chosen in Settings. English is the reference version.

## Principles

- **Read-only.** Pion only reads public chain data. It never asks for a wallet connection or private keys,
  never holds funds and never sends transactions.
- **Rules, not AI.** Every number and sentence comes from fixed, published rules over chain data. The
  thresholds are in `lib/scoring/config.ts`; the survey of 100 Pons launches behind them is summarized in
  `docs/base-rates.md`.
- **Neutral wording.** "Unusual" means rare compared with ordinary launches. It is not a judgment of intent
  and not financial advice.
- **Honest about gaps.** Every result lists its confidence, its limitations and the signals it could not
  check. A result that could not finish in one request is marked "Partial result".
- **Tested in public.** The forward test records assessments before outcomes are known and measures them
  later against metrics fixed in advance (`docs/forward-test.md`).

Only the Pons launchpad is checked so far; reports say which launchpads are not.

## Built with

Next.js 16 and React 19 (TypeScript), [viem](https://viem.sh) for chain reads, Alchemy's transfer index,
the Robinhood Chain Blockscout explorer, Upstash Redis for shared counters, and Vitest for tests. Hosted on
Vercel.

---

## Run it yourself

### Requirements

- Node.js 20 or newer
- A Robinhood Chain RPC URL (for example from Alchemy)

### Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill in the values:

   | Variable | Required | What it is |
   |---|---|---|
   | `ROBINHOOD_RPC_URL` | yes | Robinhood Chain RPC endpoint. Alchemy is recommended: Pion also uses its transfer index. |
   | `BLOCKSCOUT_API_KEY` | no | Free key from dev.blockscout.com for the Robinhood Chain explorer API (source code, names, pools, recent launches). |
   | `BITQUERY_TOKEN` | no | Optional extra data source, off for now (it does not cover Robinhood Chain). |
   | `PION_CACHE_DIR` | no | Where cached chain facts are stored. Default: `.cache/` in the project folder (on Vercel: a folder in the system temp directory). |
   | `PION_ACCESS_PASSWORD` | for hosting | The shared password for the sign-in page. Leave it empty for local development. |
   | `PION_SESSION_SECRET` | for hosting | A random string of at least 32 characters used to sign session cookies. |
   | `PION_PUBLIC` | no | `1` makes the hosted site public (no password). See "Make the site public" below. |
   | `SITE_DAILY_CU_BUDGET` | no | Daily compute-unit ceiling for all website requests together. Default 600000. |

   `.env.local` and `.cache/` are git-ignored. No keys, tokens or RPC URLs are stored in this repository.

### Run

On Windows (PowerShell or Command Prompt):

```
npm.cmd run dev
```

On macOS or Linux: `npm run dev`.

Open http://localhost:3000, enter a wallet address (0x followed by 40 hexadecimal characters) and choose
**Check wallet**. The **Method** page explains the data sources, the scores and the known limits.

If you change `.env.local`, stop the server (Ctrl+C) and start it again.

**Access gate.** With `PION_ACCESS_PASSWORD` empty, `npm run dev` has no sign-in page. In production
(`next start`, or any Vercel deployment) Pion fails closed: without both `PION_ACCESS_PASSWORD` and
`PION_SESSION_SECRET` every page shows the sign-in page with a "not configured" note and every API route
answers 401. Set both to try the gate locally. A session lasts 7 days; **Sign out** in the header ends it.

### Test

```
npm.cmd test
```

(`npm test` on macOS or Linux.) Use `npm test` rather than `npx vitest`: on Windows it starts the tests from
the uppercase drive path, which avoids a test-runner startup error in VS Code terminals. Type checks and lint:
`npx tsc --noEmit` and `npx eslint .`.

## Telegram bot

A private Telegram bot that replies to a wallet address with a short report (score, launch behavior, first
funder, Pons launches, observations, limitations). It reuses the same code and cache as the web app (no AI
calls, read-only). It runs in one of two ways, with the same message handling:

- **Local polling** on your own computer, for development (below).
- **A webhook on the hosted site**: Telegram sends messages to `POST /api/telegram/webhook`, guarded by a
  secret header. Setup, the switch between the two modes and the known limits are in
  [docs/telegram-bot.md](docs/telegram-bot.md). Only that route imports the bot code (a test checks this).

Local polling:

1. Create a bot with @BotFather and put its token in `.env.local` as `TELEGRAM_BOT_TOKEN`.
2. Put your numeric Telegram user ID in `TELEGRAM_ALLOWED_USER_IDS` (comma-separated for several people).
   If it is empty, the bot refuses everyone.
3. Optional: `TELEGRAM_CHECKS_PER_MINUTE` (default 3 per user) and `TELEGRAM_CHECK_TIMEOUT_SECONDS`
   (default 60).
4. Start it with `npm.cmd run bot` (Windows) or `npm run bot`, and stop it with Ctrl+C.

In Telegram, send `/help`, `/check 0x...` or just a wallet address. The bot needs Node.js 22.18 or newer
(it runs the TypeScript sources directly). Only one copy of the bot can poll at a time. While a webhook is set,
Telegram refuses polling: remove it first with `npm.cmd run telegram:webhook -- delete`.

## Telegram alert channel

The hosted site can post new Pons launches whose creator shows unusual launch patterns to a public Telegram
channel, called every 10 minutes by an outside scheduler. Setup, settings and costs:
[docs/telegram-alerts.md](docs/telegram-alerts.md).

## Forward test

The forward test runs only on your own computer and is not part of the Vercel deployment.

Checks, without hindsight, whether the launch-behavior patterns relate to what happens to a token
afterwards. New launches are recorded as they happen and measured 7 days later. The metrics and thresholds
are fixed in advance in [docs/forward-test.md](docs/forward-test.md). Read-only, no AI calls.

In Windows PowerShell use `npm.cmd`, because `npm` may be blocked by the script execution policy:

```
npm.cmd run forward -- record    # new Pons launches at least 1 hour old: freeze one assessment each
npm.cmd run forward -- measure   # outcomes for records at least 7 days old (retries reads that are not complete)
npm.cmd run forward -- report    # rewrite docs/forward-test.md from the records and outcomes (no network)
```

On macOS or Linux use `npm run forward -- <command>`. Run `record` at least once a day (for example with
Task Scheduler), then `measure` and `report` whenever you like. Every command is safe to run again: a
launch is recorded only once, records are never edited, and an interrupted run continues where it stopped.

- `record` keeps a cursor, so each run looks only at launches since the last run (the first run looks back
  one day). It takes the newest launches first, up to `FORWARD_MAX_LAUNCHES_PER_DAY` per local day
  (default 100). The rest of the window is skipped.
- Each run logs its estimated compute units, and `.cache/forward/usage.json` keeps a total per month.
  Recording stops once the month's forward-test usage reaches `FORWARD_MONTHLY_CU_BUDGET` (default
  6,000,000). A cold assessment can cost several thousand CU, so 100 launches a day can reach the default
  budget in the second half of a month.
- Files are kept in `.cache/forward/` (git-ignored): `records.jsonl` (append-only), `outcomes.json`,
  `state.json` and `usage.json`.

### Run it daily on Windows

`scripts/forward-daily.cmd` runs `record`, then `measure`, then `report`. Each step runs even if an earlier
one failed. It writes a timestamped log with each step's output and exit code to `.cache/forward/daily.log`.
At about 1 MB the log moves to `daily.log.1` and a new log starts. The script finds the project folder from
its own location, so it still works if the folder moves. You can also run it by hand (double-click it, or
run `scripts\forward-daily.cmd`).

Pion does not create the scheduled task. To register it yourself:

1. Open **Task Scheduler** and choose **Create Task...** (not "Create Basic Task").
2. **General:** give it a name such as "Pion forward test" and leave "Run only when user is logged on"
   selected.
3. **Triggers:** add two triggers:
   - **At log on**, for your user;
   - **Daily**, starting today at **12:00**, recurring every 1 day.
4. **Actions:** add **Start a program**. In **Program/script**, enter the full path to the script, for
   example `C:\path\to\pion\scripts\forward-daily.cmd`. In **Start in**, enter the project
   folder, for example `C:\path\to\pion`.
5. **Settings:** tick **Run task as soon as possible after a scheduled start is missed**.
6. **Conditions:** optional: "Start the task only if the computer is on AC power". Untick it if the task
   should also run on battery.

Running it twice in a day is harmless: the daily cap and the cursor stop duplicate records. Check
`.cache/forward/daily.log` after the first scheduled run. A non-zero "Last Run Result" in Task Scheduler means
at least one step failed, and the log shows which one.

## Deploy to Vercel

Pion can be hosted on Vercel, either as a private site behind one shared password or as a public site (see
"Make the site public" below). Checklist:

- [ ] Import the repository in Vercel (framework: Next.js; the default build and output settings are right).
- [ ] In the Vercel dashboard, under Settings → Environment Variables, set:

  | Variable | Required | Notes |
  |---|---|---|
  | `ROBINHOOD_RPC_URL` | yes | Your Robinhood Chain RPC endpoint. |
  | `BLOCKSCOUT_API_KEY` | no | Free key from dev.blockscout.com for the explorer API. |
  | `BITQUERY_TOKEN` | no | Optional extra data source, off for now. |
  | `PION_ACCESS_PASSWORD` | yes | The shared password. Use a long one. |
  | `PION_SESSION_SECRET` | yes | At least 32 random characters, for example the output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |

  Without the last two, the deployment fails closed (every page shows the sign-in page, every API route answers 401).
  Changing either one signs everyone out. Do not set `PION_CACHE_DIR`: the default on Vercel is the temp folder.
- [ ] Never upload `.env.local`. It is git-ignored, and `.vercelignore` also keeps it (and `.cache/`) out of
  deployments made with the Vercel CLI. Enter the values in the dashboard instead.
- [ ] Redeploy after changing a variable, then open the site: you should see the sign-in page.

What changes when hosted:

- **Cache.** Cached chain facts go to the temp folder of each function instance, never into the project folder.
  That cache is short-lived, so hosted reports recompute more often than local ones.
- **Time limit.** The long API routes set `maxDuration = 60` seconds. A route still running after about 55
  seconds answers with a clear "took longer than the hosted time limit" message, shown in the section that ran
  out of time; trying again is often faster because finished parts may be cached. Locally there is no limit.
- **Sign-in throttle.** After 5 failed sign-ins from one IP within 15 minutes, that IP is blocked for 15
  minutes. This is kept in memory, so on serverless hosting it is best effort: each instance counts on its
  own and a restart forgets it. A strong password is the real protection.
- **Privacy.** Every response carries `X-Robots-Tag: noindex, nofollow`, `/robots.txt` disallows everything,
  and pages send `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`.
- **Not deployed.** The Telegram bot and the forward test keep running on your own computer.

### Make the site public

Set `PION_PUBLIC=1` in the Vercel dashboard and redeploy. Then:

- Anyone can use Pion without the password; `/login` goes to the home page and **Sign out** is hidden.
  Keep `PION_ACCESS_PASSWORD` and `PION_SESSION_SECRET` set: remove `PION_PUBLIC` (and redeploy) to make the
  site private again. The session secret also keys the hashed visitor counters.
- Search engines may index the pages: `/robots.txt` allows them (except `/api/`), and the `noindex` header and
  meta tag are no longer sent.
- **Per-visitor limit.** Reports and searches are limited per visitor (lib/rate-limit.ts). With the Upstash
  database connected (the same one as the alert channel), every server instance shares one count; without it,
  or when it cannot be reached, each instance counts on its own.
- **Daily ceiling.** All chain-reading website requests together may use `SITE_DAILY_CU_BUDGET` Alchemy compute
  units per UTC day (default 600,000). After that, reports answer "Pion has used today's data allowance" until
  00:00 UTC. The alert channel has its own ceiling, so a busy site never stops the alerts. Check that both
  ceilings together fit your Alchemy plan. Each website request costs about two database commands.

## API

The web page only calls these routes. All are `GET` and read-only. Every route needs a signed-in
session when the access gate is on (see Run).

| Route | Returns |
|---|---|
| `/api/health` | Chain ID and latest block |
| `/api/wallet/[address]` | Age, transactions, active days, balance, contract or wallet |
| `/api/score/[address]` | Wallet score, band, factors, flags, limitations |
| `/api/funding/[address]` | First funder of the wallet and its type |
| `/api/launches/[address]` | Tokens the wallet launched on Pons |
| `/api/early-buyers/[token]` | Early buyers of one launched token |
| `/api/outcome/[token]` | What happened to a launched token afterwards: true price peak, fall from peak, sampled horizons, supply bought and still held, creator and early-buyer sells |
| `/api/creator-behavior/[address]` | Launch-behavior assessment for a creator wallet |
| `/api/token/[address]` | Token report: facts, transfer activity and holders of a token launched on Pons |

Sign-in routes (`POST`, used by the sign-in page and the **Sign out** button): `/api/login` checks the
password and sets the session cookie; `/api/logout` clears it.

## Project structure

```
app/            Pages and API routes; pages live under app/[lang] (en, zh, es)
app/page-content/  Text of the information pages, one folder per translation
proxy.ts        Access gate: runs before every page and API route
lib/auth/       Gate rules, signed session cookies, sign-in throttle
lib/chain.ts    Robinhood Chain chain definition and read-only client
lib/tools/      Chain data: wallet history, funding, launches, early buyers
lib/scoring/    Rule-based wallet score and launch-behavior assessment
lib/forward/    Forward test: selection, metrics, files and report (local only, not deployed)
lib/bot/        Telegram bot (local polling or the webhook route)
lib/alerts/     Telegram alert channel (the alert-run route)
lib/ui/         Formatting helpers and all page texts
lib/i18n/       Languages: phrase tables for Chinese and Spanish, keyed by the English text
docs/           Base-rate survey summary and forward-test results
scripts/        Survey and test helper scripts
```

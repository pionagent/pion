# Pion

Pion checks a wallet on **Elysium** (Kinetiq's Hyperliquid L2, chain ID `99901`) and shows a readable
report: a wallet score, where the wallet's first HYPE came from, the tokens it launched on Montra, and how
those launches compare with ordinary launches.

- **Read-only.** Pion only reads public chain data. It never holds funds, never uses private keys and never
  sends transactions.
- **Rule-based, no AI calls.** Every number and sentence comes from fixed rules over chain data. The rules
  and thresholds are in `lib/scoring/config.ts`; the base-rate survey behind the launch thresholds is
  summarized in `docs/base-rates.md`.
- **Neutral wording.** "Unusual" means rare compared with ordinary launches. It is not a judgment of intent
  and not financial advice.
- **Honest about gaps.** Each result lists its limitations and missing signals, and a result that could not
  be finished in one request is marked "Partial result".

Only the Montra launchpad is checked so far; the report says which launchpads are not.

## Requirements

- Node.js 20 or newer
- An Elysium RPC URL (for example from Alchemy)

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill in the values:

   | Variable | Required | What it is |
   |---|---|---|
   | `ELYSIUM_RPC_URL` | yes | Elysium RPC endpoint. Alchemy is recommended: Pion also uses its transfer index. |
   | `BITQUERY_TOKEN` | no | Optional extra data source. Without it, every report still works. |
   | `PION_CACHE_DIR` | no | Where cached chain facts are stored. Default: `.cache/` in the project folder. |

   `.env.local` and `.cache/` are git-ignored. No keys, tokens or RPC URLs are stored in this repository.

## Run

On Windows (PowerShell or Command Prompt):

```
npm.cmd run dev
```

On macOS or Linux: `npm run dev`.

Open http://localhost:3000, enter a wallet address (0x followed by 40 hexadecimal characters) and choose
**Check wallet**. The **Method** page explains the data sources, the scores and the known limits.

If you change `.env.local`, stop the server (Ctrl+C) and start it again.

## Test

```
npm.cmd test
```

(`npm test` on macOS or Linux.) Use `npm test` rather than `npx vitest`: on Windows it starts the tests from
the uppercase drive path, which avoids a test-runner startup error in VS Code terminals. Type checks and lint:
`npx tsc --noEmit` and `npx eslint .`.

## Telegram bot

A private Telegram bot that replies to a wallet address with a short report (score, launch behavior, first
funder, Montra launches, observations, limitations). It runs on your computer with long polling, so no
server or webhook is needed, and it reuses the same code and `.cache/` as the web app (no AI calls,
read-only).

1. Create a bot with @BotFather and put its token in `.env.local` as `TELEGRAM_BOT_TOKEN`.
2. Put your numeric Telegram user ID in `TELEGRAM_ALLOWED_USER_IDS` (comma-separated for several people).
   If it is empty, the bot refuses everyone.
3. Optional: `TELEGRAM_CHECKS_PER_MINUTE` (default 3 per user) and `TELEGRAM_CHECK_TIMEOUT_SECONDS`
   (default 60).
4. Start it with `npm.cmd run bot` (Windows) or `npm run bot`, and stop it with Ctrl+C.

In Telegram, send `/help`, `/check 0x...` or just a wallet address. The bot needs Node.js 22.18 or newer
(it runs the TypeScript sources directly). Only one copy of the bot can poll at a time.

## Forward test

Checks, without hindsight, whether the launch-behavior patterns relate to what happens to a token
afterwards. New launches are recorded as they happen and measured 7 days later. The metrics and thresholds
are fixed in advance in [docs/forward-test.md](docs/forward-test.md). Read-only, no AI calls.

In Windows PowerShell use `npm.cmd`, because `npm` may be blocked by the script execution policy:

```
npm.cmd run forward -- record    # new Montra launches at least 1 hour old: freeze one assessment each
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
   example `C:\Users\LENOVO\token-page\scripts\forward-daily.cmd`. In **Start in**, enter the project
   folder, for example `C:\Users\LENOVO\token-page`.
5. **Settings:** tick **Run task as soon as possible after a scheduled start is missed**.
6. **Conditions:** optional: "Start the task only if the computer is on AC power". Untick it if the task
   should also run on battery.

Running it twice in a day is harmless: the daily cap and the cursor stop duplicate records. Check
`.cache/forward/daily.log` after the first scheduled run. A non-zero "Last Run Result" in Task Scheduler means
at least one step failed, and the log shows which one.

## API

The web page only calls these routes. All are `GET` and read-only.

| Route | Returns |
|---|---|
| `/api/health` | Chain ID and latest block |
| `/api/wallet/[address]` | Age, transactions, active days, balance, contract or wallet |
| `/api/score/[address]` | Wallet score, band, factors, flags, limitations |
| `/api/funding/[address]` | First funder of the wallet and its type |
| `/api/launches/[address]` | Tokens the wallet launched on Montra |
| `/api/early-buyers/[token]` | Early buyers of one launched token |
| `/api/outcome/[token]` | What happened to a launched token afterwards: true price peak, fall from peak, sampled horizons, supply bought and still held, creator and early-buyer sells |
| `/api/creator-behavior/[address]` | Launch-behavior assessment for a creator wallet |

## Project structure

```
app/            Pages (home, wallet report, method) and API routes
lib/chain.ts    Elysium chain definition and read-only client
lib/tools/      Chain data: wallet history, funding, launches, early buyers
lib/scoring/    Rule-based wallet score and launch-behavior assessment
lib/forward/    Forward test: selection, metrics, files and report
lib/bot/        Telegram bot
lib/ui/         Formatting helpers and all page texts
docs/           Base-rate survey summary and forward-test results
scripts/        Survey and test helper scripts
```

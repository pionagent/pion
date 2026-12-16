# Telegram bot

Pion's Telegram bot answers a wallet address with a short, read-only report: wallet score, launch behavior on
Pons, first funder, launches and limitations. It never asks for keys and never signs or sends
transactions. It runs in one of two ways, with the same code (`lib/bot/bot.ts`, `createHandler`):

- **Local polling**, for development: `npm run bot` on your own computer (`scripts/bot.mts`).
- **Webhook**, for the hosted site: Telegram sends each message to `POST /api/telegram/webhook` on the
  deployment (`app/api/telegram/webhook/route.ts`), and the reply is sent after the response. No process
  has to stay on.

Only one of the two can be active at a time: while a webhook is set, Telegram refuses polling.

## Settings

Names only. Never put the values in code, docs, commits or chat.

| Name | Local polling | Hosted webhook | What it is |
| --- | --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | required | required | The bot token from @BotFather. |
| `TELEGRAM_ALLOWED_USER_IDS` | required | required | Numeric Telegram user IDs, comma-separated. Empty: the bot refuses everyone. |
| `TELEGRAM_WEBHOOK_SECRET` | only to run `set` | required | Shared secret Telegram sends in the `X-Telegram-Bot-Api-Secret-Token` header. |
| `TELEGRAM_CHECKS_PER_MINUTE` | optional | optional | Checks per user per minute (default 3). |
| `TELEGRAM_CHECK_TIMEOUT_SECONDS` | optional | optional | Time per check (default 60; on the webhook at most 45). |
| `ROBINHOOD_RPC_URL` | required | required | Already set for the web app. |

Locally they go in `.env.local`. On Vercel: Project → Settings → Environment Variables (Production), then
redeploy so the functions see them.

### A strong webhook secret

32 to 256 characters of `A-Z`, `a-z`, `0-9`, `_` and `-`. Shorter or other characters: the webhook refuses
every request. Generate one locally and paste it straight into the settings; do not save it anywhere else:

```
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

That gives 43 characters of the allowed alphabet. Use the same value in Vercel and, when you run the `set`
command, in your local environment.

## How the webhook works

1. **Access gate.** The site is behind a password (`proxy.ts`). Telegram cannot sign in, so exactly one path
   is let through without a session: `POST /api/telegram/webhook`. Any other method on that path, and every
   other path, still needs a session (tests check every API route).
2. **Secret check.** The route compares the header with `TELEGRAM_WEBHOOK_SECRET` in constant time. A missing
   or weak secret answers 403 to everything; a missing or wrong header answers 401. Either way nothing else
   happens and nothing is logged about it.
3. **Only text messages.** Anything else (edited messages, photos, stickers, bots, other update types,
   malformed or oversized bodies) is answered 200 and dropped, so Telegram does not resend it.
4. **Once per update.** Telegram resends an update when it gets no 2xx in time. The route remembers recent
   `update_id`s (10 minutes, in memory) and answers a repeat with 200 without processing it again.
5. **Fast answer.** The route answers 200 at once and runs the reply with Next.js `after()`. The check then
   has up to the route's `maxDuration` (60 seconds). Errors reach the user as a short neutral message, never a
   stack trace.
6. **Same rules as locally.** Allowlist, per-user limit, one check at a time per user, the same report.

If `TELEGRAM_BOT_TOKEN` is missing, the route answers 503 and Telegram retries for a while.

## Switch from local polling to the webhook

1. Stop the local bot (Ctrl+C in its window).
2. In Vercel, set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_IDS` and `TELEGRAM_WEBHOOK_SECRET` (and the
   optional limits). `ROBINHOOD_RPC_URL`, `PION_ACCESS_PASSWORD` and `PION_SESSION_SECRET` are already there.
3. Redeploy.
4. With the same `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in your local `.env.local` (or the
   environment), run:

   ```
   npm.cmd run telegram:webhook -- set https://your-project.vercel.app
   npm.cmd run telegram:webhook -- info
   ```

   (`npm run` on macOS or Linux.) `set` accepts the site address or the full webhook URL, https only, and
   limits updates to messages. `info` shows the URL, the number of waiting updates and the last delivery
   error. Neither prints the token or the secret.
5. Send `/help` to the bot.

## Switch back to local polling

```
npm.cmd run telegram:webhook -- delete
npm.cmd run bot
```

`delete --drop-pending` also drops updates Telegram has not delivered yet.

## Known limits

- **Per-instance memory.** The per-user limit, the "check in progress" guard and the repeat filter live in
  the memory of each server instance. A cold start resets them, and two instances count separately, so the
  limit is approximate under load. The site's own visitor limit (`lib/rate-limit.ts`) does not apply to the
  bot.
- **60 seconds.** Vercel Hobby stops a function after 60 seconds, so a webhook check gets at most 45 seconds;
  the parts not finished in time are reported as such, and their results fill the cache for the next check.
- **Cold starts.** The first message after a quiet period starts a new instance: the reply can take a few
  seconds longer, and the cache (in the instance's temporary folder) starts empty.
- **Best effort.** `after()` is not retried. If an instance stops mid-check, that one reply is lost; send the
  address again.

## Data

The bot reads the message text to answer it. It keeps nothing on disk on Vercel besides the shared cache of
public chain facts (temporary, per instance). Telegram user and chat IDs are used only in memory for the
allowlist and the limits. Log lines say only what happened (a check started, finished or failed, and how
long it took), never message text, user IDs, chat IDs or addresses. Telegram itself sees the whole
conversation.

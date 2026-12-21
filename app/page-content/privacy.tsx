import { BLOCK_MS, MAX_FAILURES } from "@/lib/auth/throttle";
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from "@/lib/auth/session";
import { ENTRY_LIFETIME_MS } from "@/lib/rate-limit";
import { SECURITY_HEADERS } from "@/lib/security-headers";
import { LANG_COOKIE } from "@/lib/i18n/config";
import { HOLDER_COOKIE, HOLDER_NONCE_COOKIE, HOLDER_TTL_SECONDS } from "@/lib/holder/cookie";
import { pionLaunched } from "@/lib/holder/launched";
import { CONTACT_EMAIL, LAST_UPDATED } from "@/lib/site";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { StaticPage } from "../static-page";
import { LastUpdated, SubSection } from "./section";

// Privacy: a plain-language summary of what this site stores and sends, written from the code. Names, lifetimes
// and limits are imported from the modules that use them:
//   session cookie  lib/auth/session.ts (name, lifetime) and app/api/login/route.ts (flags)
//   theme choice    lib/theme.ts
//   sign-in limit   lib/auth/throttle.ts (in memory only)
//   request counter lib/rate-limit.ts (hashed keys in the site's database, or in memory without one; deleted
//                   after ENTRY_LIFETIME_MS idle) and the site's daily total (one number per day, no visitor data)
//   server caches   lib/tools/json-store.ts (folder, never expire) and the lib/tools/* stores
//   logging         lib/tools/json-store.ts (the only log line the app writes: cache read/write warnings)
//   referrer        lib/security-headers.ts
//   Telegram bot    lib/bot/webhook.ts, lib/bot/webhook-bot.ts, lib/bot/bot.ts (allowlist, per-user limit and
//                   repeat filter in memory only; log lines without message text, IDs or addresses)

const sessionDays = Math.round(SESSION_TTL_SECONDS / 86_400);
const blockMinutes = Math.round(BLOCK_MS / 60_000);
const counterMinutes = Math.round(ENTRY_LIFETIME_MS / 60_000);
const referrerPolicy = SECURITY_HEADERS.find((h) => h.key === "Referrer-Policy")?.value;

export default function PrivacyContent() {
  return (
    <StaticPage label="Privacy" title="Privacy" intro="This is a plain-language summary of how this site works." meta={<LastUpdated date={LAST_UPDATED} />}>
      <SubSection title="What Pion collects">
        <ul>
          <li>
            <strong>The wallet addresses you submit.</strong> They are used to read that wallet&apos;s public data. Wallet addresses and everything Pion
            shows about them are public on-chain data that anyone can read.
          </li>
          <li>
            <strong>Messages to the Telegram bot.</strong> If you use Pion&apos;s private Telegram bot, the server receives your message, your
            Telegram user ID and the chat ID, as Telegram delivers them. The text is read to answer it, and the user ID is used to check that you are
            allowed to use the bot and to limit how many checks you run per minute.
          </li>
          <li>
            <strong>Standard request data.</strong> Like any website, the server receives your IP address, the page requested, the time and your
            browser&apos;s user agent.
          </li>
        </ul>
      </SubSection>

      <SubSection title="What Pion does not collect">
        <p>
          No accounts, no names, no email addresses, {pionLaunched() ? "no wallet connection unless you choose one" : "no wallet connections"}, no tracking cookies, no advertising and no analytics. Links to other sites carry no referrer information (the site sends <code>Referrer-Policy: {referrerPolicy}</code>).
        </p>
      </SubSection>

      <SubSection title="Cookies and browser storage">
        <ul>
          <li>
            <strong>
              Session cookie <code>{SESSION_COOKIE}</code>.
            </strong>{" "}
            Set only when you sign in to a private copy of Pion. It proves you entered the shared password and holds nothing else: an expiry time and a
            signature, no personal data. It is httpOnly (page scripts cannot read it), sent only over secure connections, limited to this site
            (SameSite=Lax), and expires after {sessionDays} days or when you choose <strong>Sign out</strong>.
          </li>
          <li>
            <strong>
              Theme choice <code>{THEME_STORAGE_KEY}</code>.
            </strong>{" "}
            Saved in your browser&apos;s local storage when you switch between day and night mode, as &ldquo;day&rdquo; or &ldquo;night&rdquo;. It never
            leaves your browser.
          </li>
          <li>
            <strong>
              Language choice <code>{LANG_COOKIE}</code>.
            </strong>{" "}
            Set when you choose a language in Settings, as &ldquo;en&rdquo;, &ldquo;zh&rdquo; or &ldquo;es&rdquo;, and kept for one year. It is sent to
            this site only so that pages come back in that language, and holds nothing else.
          </li>
          {pionLaunched() && (
            <li>
              <strong>
                PION holder cookies <code>{HOLDER_COOKIE}</code> and <code>{HOLDER_NONCE_COOKIE}</code>.
              </strong>{" "}
              Set only if you choose Connect wallet. The first holds a one-time code for five minutes while you sign. The second holds your public wallet
              address, your PION tier and balance, and when the balance was read, signed by the site; it lasts {HOLDER_TTL_SECONDS / 86400} days or until you choose{" "}
              <strong>Disconnect</strong>. Both are httpOnly and sent only to this site. Pion never sees your private key and never asks for a transaction. If you open the Pion bot from the wallet panel, the bot keeps your Telegram user ID with that wallet address and its last PION reading for up to 30 days after last use; <code>/unlink</code> deletes it at once. If you follow wallets (the watchlist), Pion keeps the followed addresses with your wallet address, and the time of each followed wallet&apos;s last Pons launch, until you remove them.
            </li>
          )}
        </ul>
      </SubSection>

      <SubSection title="What the server keeps, and for how long">
        <ul>
          <li>
            <strong>Cached chain facts.</strong> To avoid reading the same data twice, the server saves public facts it has read, such as a wallet&apos;s
            first transaction, its first funder, a token&apos;s launch and its early buyers. They are stored by wallet or token address and do not expire,
            because these facts do not change. On the hosted site they live in temporary storage on the server instance and disappear when it restarts.
          </li>
          <li>
            <strong>Network figures and the latest launches.</strong> The status bar, the stat cards and the launch list on the home page come from
            public network data that the server reads at most once every few minutes for all visitors together, and keeps in memory. No
            visitor data is involved.
          </li>
          <li>
            <strong>Short-lived results in memory,</strong> such as a wallet&apos;s active-day count, are reused for a few minutes and then dropped.
          </li>
          <li>
            <strong>Failed sign-ins.</strong> After {MAX_FAILURES} failed sign-in attempts, the IP address involved is kept in memory for {blockMinutes}{" "}
            minutes to slow down guessing. It is not written to disk.
          </li>
          <li>
            <strong>A short-lived request counter.</strong> To keep reports fast for everyone, the server counts how many reports and searches each
            visitor requests in the last few minutes. The counter is keyed by a hashed form of your session cookie and of your IP address, never the
            raw values. It is kept in the site&apos;s own database (or, when that cannot be reached, in memory on the server instance that answered): it
            is not logged and not shared, and it is deleted at the latest {counterMinutes} minutes after your last request. Answers served from the
            cache without reading the chain are not counted. The site also keeps one total per day of how much chain data all visitors together
            used, with nothing about any visitor in it.
          </li>
          <li>
            <strong>The Telegram bot&apos;s memory.</strong> The bot keeps, in memory only on the server instance that answered, the times of your
            recent checks by Telegram user ID (for the per-minute limit) and the numbers of recent messages for 10 minutes (so a message Telegram
            delivers twice is answered once). Nothing is written to disk, and all of it is gone when the instance restarts. Message text is not kept
            after the answer.
          </li>
          <li>
            <strong>Logs.</strong> Pion itself writes no request logs and no list of addresses checked. The only messages it writes are short warnings
            when a cache file cannot be read or saved, without addresses, and short status lines from the Telegram bot (a check started, finished or
            failed, and how long it took), without message text, Telegram IDs or addresses. The hosting provider keeps its own standard server logs.
          </li>
        </ul>
      </SubSection>

      <SubSection title="Third parties">
        <ul>
          <li>
            <strong>The blockchain data provider (RPC).</strong> To read a wallet, Pion sends the queries it needs, which include the wallet and token
            addresses, to its RPC provider.
          </li>
          <li>
            <strong>An optional indexing service.</strong> When it is configured, the wallet address is also sent to it to read transaction types.
          </li>
          <li>
            <strong>The hosting provider.</strong> It processes every request to run the site and keeps standard server logs.
          </li>
          <li>
            <strong>Telegram.</strong> If you use the bot, Telegram carries the conversation and sees everything in it, under its own privacy
            policy.
          </li>
        </ul>
        <p>Nothing is sold or shared for advertising.</p>
      </SubSection>

      <SubSection title="Your choices">
        <ul>
          <li>Choose Sign out to remove the session cookie, or clear this site&apos;s cookies in your browser to remove it and the language choice.</li>
          <li>Clear this site&apos;s data in your browser to remove the saved theme.</li>
          <li>Only submit addresses you are comfortable having looked up through the providers above.</li>
        </ul>
      </SubSection>

      {CONTACT_EMAIL && (
        <SubSection title="Contact">
          <p>
            Questions about privacy: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </p>
        </SubSection>
      )}
    </StaticPage>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import { makeT, NUMBER_LOCALE } from "@/lib/i18n/translate";
import { REPORTS_PER_WINDOW } from "@/lib/holder/config";
import { WATCH_LIMIT } from "@/lib/holder/watchlist";
import { officialToken } from "@/lib/holder/official";
import { socialItems } from "@/lib/site";
import { StaticPage } from "@/app/static-page";
import CopyButton from "@/app/explorer/copy-button";

export const pageMetadata = { title: "PION token", description: "The official PION token address, what holding it gives you and how to spot a fake." };
export const generateMetadata = localizedMetadata(pageMetadata);

// The PION token page (/pion). It exists only once PION_TOKEN_ADDRESS is set (lib/holder/official.ts); before
// the launch it answers 404, so no address can be shown by mistake.

export default async function Page({ params }: PageProps<"/[lang]/pion">) {
  const token = officialToken();
  if (!token) notFound();
  const lang = langOf((await params).lang);
  const t = makeT(lang);
  const n = (v: number) => v.toLocaleString(NUMBER_LOCALE[lang]);
  const channels = socialItems().map((s) => (
    <a key={s.id} href={s.url} target="_blank" rel="noopener noreferrer">
      {t(s.label)}
    </a>
  ));
  return (
    <StaticPage
      label={t("PION token")}
      title={t("The PION token")}
      intro={t("PION unlocks more reports for the people who hold it. Check the address below before you buy.")}
    >
      <section className="panel page-section sub-section" id="official">
        <h2>{t("Official contract")}</h2>
        <div className="pion-official">
          <span className="pion-badge">✓ {t("Official")}</span>
          <code className="pion-address">{token.address}</code>
          <span className="pion-actions">
            <CopyButton value={token.address} label={t("Copy the PION address")} />
            {token.ponsUrl && (
              <a className="pion-link" href={token.ponsUrl} target="_blank" rel="noopener noreferrer">
                {t("View on Pons")} ↗
              </a>
            )}
            <a className="pion-link" href={`https://robinhoodchain.blockscout.com/token/${token.address}`} target="_blank" rel="noopener noreferrer">
              {t("View on Blockscout")} ↗
            </a>
          </span>
        </div>
        <p>{t("This is the only PION token. Any other token named PION or Pion is not ours, even if it has more volume.")}</p>
        {channels.length > 0 && (
          <p className="pion-channels">
            {t("The same address is posted on our official channels:")}{" "}
            {channels.map((c, i) => (
              <span key={i}>
                {i > 0 && " · "}
                {c}
              </span>
            ))}
          </p>
        )}
      </section>

      <section className="panel page-section sub-section">
        <h2>{t("What holding PION gives you")}</h2>
        <div className="pion-tiers-wrap">
          <table className="pion-tiers">
            <thead>
              <tr>
                <th>{t("Tier")}</th>
                <th>{t("You hold")}</th>
                <th>{t("Reports per 10 min")}</th>
                <th>{t("Telegram bot")}</th>
                <th>{t("Watchlist")}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{t("Free")}</td>
                <td>—</td>
                <td>{REPORTS_PER_WINDOW.free}</td>
                <td>—</td>
                <td>—</td>
              </tr>
              <tr>
                <td>{t("Holder")}</td>
                <td>{n(token.holderMin)} PION</td>
                <td>{REPORTS_PER_WINDOW.holder}</td>
                <td>{t("Included")}</td>
                <td>{t("{n} wallets", { n: WATCH_LIMIT.holder })}</td>
              </tr>
              <tr>
                <td>{t("Pro")}</td>
                <td>{n(token.proMin)} PION</td>
                <td>{REPORTS_PER_WINDOW.pro}</td>
                <td>{t("Included")}</td>
                <td>{t("{n} wallets", { n: WATCH_LIMIT.pro })}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>{t("Connect your wallet with the button at the top of the page. It asks only for a free signature, never for a transaction.")}</p>
        <p>{t("Holders open the Telegram bot from the wallet panel. Access is checked against the PION balance once an hour.")}</p>
        <p>{t("Holders can follow wallets from a wallet report, the wallet panel or the bot (/watch), and get a private message from the bot when one of them launches a token on Pons, about an hour after the launch.")}</p>
        <p>{t("Scores can never be bought. A wallet's report is the same whoever looks at it.")}</p>
      </section>

      <section className="panel page-section sub-section">
        <h2>{t("How to spot a fake PION")}</h2>
        <ul>
          <li>{t("Its address is not the one above.")}</li>
          <li>{t("Pion's token report marks it with a red warning.")}</li>
          <li>{t("It is promoted only in replies, direct messages or by new accounts.")}</li>
        </ul>
        <p>
          <Link href="/token">{t("Check a token")}</Link>
        </p>
      </section>

      <section className="panel page-section sub-section">
        <h2>{t("Not an investment")}</h2>
        <p>{t("PION is a utility token for Pion's features. It promises no return and no price. Only buy what you can afford to lose.")}</p>
        <p>
          <Link href="/disclaimer">{t("Disclaimer")}</Link>
        </p>
      </section>
    </StaticPage>
  );
}

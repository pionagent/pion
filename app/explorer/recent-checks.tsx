import Link from "next/link";
import { connection } from "next/server";
import { readRecentChecks, type RecentCheck } from "@/lib/recent-checks";
import { relativeTime, shortAddress } from "@/lib/ui/explorer-format";
import { requestTimeMs } from "@/lib/tools/shared-cache";
import type { Lang } from "@/lib/i18n/config";
import { makeT, tAgo } from "@/lib/i18n/translate";
import { Icon } from "./icons";

// The home page's "Recent checks" card: the last wallets scored on this site, each with its score and band as
// the report gave it. Left out entirely when the database is not set up.

export default async function RecentChecks({ lang }: { lang: Lang }) {
  await connection();
  const checks = await readRecentChecks();
  if (checks === null) return null;
  return <RecentChecksView checks={checks} nowMs={requestTimeMs()} lang={lang} />;
}

/** Card color for a band (matches the report's tone). */
function tone(c: RecentCheck): string {
  if (c.score === null || c.band === "insufficient history" || c.band === "insufficient data") return "tone-violet";
  if (c.band === "established") return "tone-teal";
  if (c.band === "neutral") return "tone-acc";
  return "tone-coral";
}

export function RecentChecksView({ checks, nowMs, lang = "en" }: { checks: RecentCheck[]; nowMs: number; lang?: Lang }) {
  const t = makeT(lang);
  return (
    <section className="panel recent-checks" aria-labelledby="recent-checks-title">
      <div className="launches-head">
        <h2 id="recent-checks-title">
          <span className="icon-box small" aria-hidden="true">
            <Icon name="shield" size={16} />
          </span>
          {t("Recent checks")}
        </h2>
      </div>
      {checks.length === 0 ? (
        <p className="muted launches-state">{t("No wallets checked yet.")}</p>
      ) : (
        <ul className="check-list">
          {checks.map((c) => (
            <li key={c.address}>
              <Link href={`/wallet/${c.address}`} className={`check-row ${tone(c)}`}>
                <span className="check-score">{c.score === null ? "—" : Math.round(c.score)}</span>
                <span className="check-main">
                  <span className="check-addr mono">{shortAddress(c.address)}</span>
                  {c.score === null ? (
                    <span className="check-sub muted">{t(c.band)}</span>
                  ) : (
                    <span className="check-bar" aria-hidden="true">
                      <i style={{ width: `${Math.max(2, Math.min(100, c.score))}%` }} />
                    </span>
                  )}
                </span>
                <span className="check-time muted">
                  <Icon name="clock" size={13} className="time-icon" />
                  {tAgo(t, relativeTime(c.atMs, nowMs))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

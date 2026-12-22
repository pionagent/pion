import { cacheLife } from "next/cache";
import { Suspense, type ReactNode } from "react";
import { socialItems, type SocialId } from "@/lib/site";
import { LAYOUT } from "@/lib/ui/strings";
import type { Lang } from "@/lib/i18n/config";
import { makeT } from "@/lib/i18n/translate";
import FooterLinks, { FooterLinksView } from "./footer-links";
import { holderEnabled } from "@/lib/holder/config";

// The site footer: brand and tagline, optional social icons (from lib/site.ts), two link columns, then the
// note and the copyright line.

/** The current year, computed when the footer is rendered and refreshed daily (Next.js needs a cache here). */
async function CurrentYear() {
  "use cache";
  cacheLife("days");
  return <>{new Date().getFullYear()}</>;
}

const ICONS: Record<SocialId, ReactNode> = {
  x: <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.2h1.7L7.4 4.73H5.58L16.67 19.2Z" />,
  telegram: (
    <path d="M21.94 4.3 18.9 19.04c-.23 1.02-.83 1.27-1.69.79l-4.66-3.44-2.25 2.17c-.25.25-.46.46-.94.46l.33-4.77 8.68-7.84c.38-.34-.08-.53-.59-.19L7.05 13.04 2.43 11.6c-1-.31-1.02-1 .21-1.48L20.6 3.2c.84-.31 1.57.19 1.34 1.1Z" />
  ),
  github: (
    <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
  ),
};

export default function SiteFooter({ brand, lang }: { brand: ReactNode; lang: Lang }) {
  const t = makeT(lang);
  // The PION token page is linked once the token is launched (PION_TOKEN_ADDRESS set).
  const pion = holderEnabled();
  const social = socialItems();
  return (
    <footer className="site-footer">
      <div className="wrap footer-inner">
        <div className="footer-top">
          <div className="footer-brand">
            {brand}
            <p className="footer-tagline">{t(LAYOUT.footer.tagline)}</p>
            {social.length > 0 && (
              <ul className="footer-social" aria-label={t(LAYOUT.footer.socialLabel)}>
                {social.map((s) => (
                  <li key={s.id}>
                    {/* X and Telegram show their @name next to the icon, so the account can be found without a click. */}
                    <a href={s.url} target="_blank" rel="noopener noreferrer" aria-label={t(s.label)} className={s.handle ? "with-handle" : undefined}>
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                        {ICONS[s.id]}
                      </svg>
                      {s.handle && <span className="footer-handle">{s.handle}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Suspense fallback={<FooterLinksView pathname="" pion={pion} />}>
            <FooterLinks pion={pion} />
          </Suspense>
        </div>
        <div className="footer-bottom">
          <p>{t(LAYOUT.footer.note)}</p>
          <p>
            © <CurrentYear /> {t(LAYOUT.footer.rights)}
          </p>
        </div>
      </div>
    </footer>
  );
}

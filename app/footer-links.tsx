"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isCurrentPath, LINK_GROUPS, NAV } from "@/lib/site";
import { useT } from "./lang-provider";

// The footer's link columns, with the current page highlighted. usePathname() needs a Suspense boundary on
// dynamic routes, so the footer renders FooterLinksView with no current page as the fallback.

export default function FooterLinks({ pion = false }: { pion?: boolean }) {
  return <FooterLinksView pathname={usePathname()} pion={pion} />;
}

/** `pion`: the PION token is launched, so the Company column starts with its page. */
export function FooterLinksView({ pathname, pion = false }: { pathname: string; pion?: boolean }) {
  const t = useT();
  const groups = pion ? LINK_GROUPS.map((g) => (g.title === "Company" ? { ...g, links: [NAV.pion, ...g.links] } : g)) : LINK_GROUPS;
  return (
    <div className="footer-columns">
      {groups.map((col) => (
        <nav key={col.title} className="footer-col" aria-label={t(col.title)}>
          <p className="footer-heading">{t(col.title)}</p>
          <ul>
            {col.links.map((l) => {
              const current = isCurrentPath(l.href, pathname);
              return (
                <li key={l.href}>
                  <Link href={l.href} className={current ? "current" : undefined} aria-current={current ? "page" : undefined}>
                    {t(l.label)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ))}
    </div>
  );
}

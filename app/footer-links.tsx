"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isCurrentPath, LINK_GROUPS } from "@/lib/site";

// The footer's link columns, with the current page highlighted. usePathname() needs a Suspense boundary on
// dynamic routes, so the footer renders FooterLinksView with no current page as the fallback.

export default function FooterLinks() {
  return <FooterLinksView pathname={usePathname()} />;
}

export function FooterLinksView({ pathname }: { pathname: string }) {
  return (
    <div className="footer-columns">
      {LINK_GROUPS.map((col) => (
        <nav key={col.title} className="footer-col" aria-label={col.title}>
          <p className="footer-heading">{col.title}</p>
          <ul>
            {col.links.map((l) => {
              const current = isCurrentPath(l.href, pathname);
              return (
                <li key={l.href}>
                  <Link href={l.href} className={current ? "current" : undefined} aria-current={current ? "page" : undefined}>
                    {l.label}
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

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HOME_SECTIONS, NAV } from "@/lib/site";

// The bar under the hero: plain anchor links to the home page sections, plus the Litepaper page. It sticks under
// the header and scrolls sideways on narrow screens. With JavaScript, the section in view is highlighted
// (IntersectionObserver); without it, the links still work as ordinary anchors.

export default function SectionNav() {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const targets = HOME_SECTIONS.map((s) => document.getElementById(s.id)).filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0 || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<string, boolean>();
    // A section counts as "in view" while it crosses a band near the top of the viewport.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible.set(e.target.id, e.isIntersecting);
        const first = HOME_SECTIONS.find((s) => visible.get(s.id));
        setActive(first ? first.id : null);
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    targets.forEach((t) => observer.observe(t));
    return () => observer.disconnect();
  }, []);

  return (
    <nav className="section-nav" aria-label="On this page">
      <ul>
        {HOME_SECTIONS.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`} className={active === s.id ? "active" : undefined} aria-current={active === s.id ? "location" : undefined}>
              {s.label}
            </a>
          </li>
        ))}
        <li>
          <Link href={NAV.litepaper.href}>{NAV.litepaper.label}</Link>
        </li>
      </ul>
    </nav>
  );
}

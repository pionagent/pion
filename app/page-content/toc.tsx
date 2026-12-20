"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useT } from "@/app/lang-provider";

// Table of contents for the Docs and Litepaper pages: plain anchor links (they work without JavaScript), a sticky
// column on wide screens and a simple list at the top on phones (CSS). With JavaScript, the section in view is
// highlighted, and following a link to a closed <details> section opens it first.

export type TocItem = { id: string; title: string };

function openTarget(id: string) {
  const el = document.getElementById(id);
  if (el instanceof HTMLDetailsElement) el.open = true;
}

export default function Toc({ items, label, extra }: { items: readonly TocItem[]; label: string; extra?: ReactNode }) {
  const t = useT();
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const targets = items.map((i) => document.getElementById(i.id)).filter((el): el is HTMLElement => el !== null);
    // An old link straight to a sub-section (/docs#docs-factors) opens it.
    const onHash = () => openTarget(decodeURIComponent(window.location.hash.slice(1)));
    onHash();
    window.addEventListener("hashchange", onHash);
    if (targets.length === 0 || typeof IntersectionObserver === "undefined") return () => window.removeEventListener("hashchange", onHash);

    const visible = new Map<string, boolean>();
    // A section counts as "in view" while it crosses a band near the top of the viewport.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible.set(e.target.id, e.isIntersecting);
        const first = items.find((i) => visible.get(i.id));
        if (first) setActive(first.id);
      },
      { rootMargin: "-20% 0px -70% 0px" },
    );
    targets.forEach((t) => observer.observe(t));
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", onHash);
    };
  }, [items]);

  return (
    <nav className="toc" aria-label={label}>
      <p className="toc-label">{t("Contents")}</p>
      <ol>
        {items.map((i) => (
          <li key={i.id}>
            <a
              href={`#${i.id}`}
              className={active === i.id ? "active" : undefined}
              aria-current={active === i.id ? "location" : undefined}
              onClick={() => openTarget(i.id)}
            >
              {i.title}
            </a>
          </li>
        ))}
      </ol>
      {extra}
    </nav>
  );
}

// "Expand all / Collapse all" for the collapsible sections of a page. Rendered only once JavaScript runs (it
// does nothing without it); it reads the real open state of the <details> elements, so it stays right when a
// reader opens or closes one by hand.

const SELECTOR = "details.collapsible";
const allOpen = () => {
  const d = [...document.querySelectorAll<HTMLDetailsElement>(SELECTOR)];
  return d.length > 0 && d.every((x) => x.open);
};

export function ExpandAll() {
  const t = useT();
  // "toggle" does not bubble, so listen in the capture phase.
  const subscribe = useCallback((onChange: () => void) => {
    document.addEventListener("toggle", onChange, true);
    return () => document.removeEventListener("toggle", onChange, true);
  }, []);
  const open = useSyncExternalStore(subscribe, allOpen, () => null);
  if (open === null) return null;
  return (
    <button
      type="button"
      className="btn btn-quiet expand-all"
      onClick={() => document.querySelectorAll<HTMLDetailsElement>(SELECTOR).forEach((d) => (d.open = !open))}
    >
      {t(open ? "Collapse all" : "Expand all")}
    </button>
  );
}

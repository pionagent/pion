"use client";

import { useEffect, useRef } from "react";

// The report starts below the hero, so after a wallet is submitted (the hero form, an example address, "Check
// creator" or a direct link) the page scrolls down to it; otherwise the screen would look unchanged. It renders
// an empty marker just above the report heading (CSS gives it scroll-margin-top) and scrolls it into view
// once per report page: a new address is a new page, so the marker mounts again.
//
// It leaves the scroll position alone when the browser restores one (back/forward, a reload) and when the URL
// names a section (/wallet/0x…#launches). Under prefers-reduced-motion the jump is instant.

/**
 * A URL whose scroll position the browser restores: the one a back/forward step landed on, or the page itself
 * after a reload or a back/forward load of the whole document. The report may mount more than once for it (a
 * kept copy, then the fresh one), so it is remembered until a different URL mounts.
 */
let restoredUrl: string | null = null;
if (typeof window !== "undefined") {
  const entry = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if ((entry?.type === "reload" || entry?.type === "back_forward") && entry.name === window.location.href) restoredUrl = entry.name;
  window.addEventListener("popstate", () => {
    restoredUrl = window.location.href;
  });
}

/** Whether a report page that just mounted should scroll to its heading. */
export function shouldScrollToReport(nav: { restored: boolean; hash: string }): boolean {
  if (nav.restored) return false;
  return !nav.hash || nav.hash === "#";
}

export default function ScrollToReport() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Decide one frame later: on back/forward Next.js renders the page inside its own popstate handler, before
    // the listener above has run; by the next frame it has. Next.js's own scroll to the top is done by then too.
    let stop = () => {};
    const frame = requestAnimationFrame(() => {
      const el = ref.current;
      const restored = restoredUrl === window.location.href;
      if (!restored) restoredUrl = null;
      if (!el || !shouldScrollToReport({ restored, hash: window.location.hash })) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "instant" : "smooth", block: "start" });
      // Content above can still grow while the page streams in (the hero form replaces its placeholder), which
      // leaves the heading short of the top. Once the scroll ends, line it up again, unless the user has
      // scrolled on their own in the meantime.
      const settle = () => {
        stop();
        const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
        if (Math.abs(el.getBoundingClientRect().top - margin) > 4) el.scrollIntoView({ behavior: "instant", block: "start" });
      };
      const USER = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
      stop = () => {
        window.removeEventListener("scrollend", settle);
        for (const t of USER) window.removeEventListener(t, stop);
      };
      window.addEventListener("scrollend", settle, { once: true });
      for (const t of USER) window.addEventListener(t, stop, { once: true, passive: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, []);
  return <div ref={ref} id="report" className="report-anchor" aria-hidden="true" />;
}

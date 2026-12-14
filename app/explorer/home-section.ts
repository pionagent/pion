"use client";

import { homeSectionAt, LAUNCHES_ID, type HomeSection } from "@/lib/rail";

// Which part of the home page is in view, for the rail and bottom bar highlight (lib/rail.ts homeSectionAt).
// Read with useSyncExternalStore(subscribeHomeSection, readHomeSection, () => null).

/** Fired by the rail and bar after a link is followed; also re-read on route changes. */
export const LOCATION_EVENT = "pion-locationchange";

export function readHomeSection(): HomeSection | null {
  if (window.location.pathname !== "/") return null;
  const el = document.getElementById(LAUNCHES_ID);
  return el ? homeSectionAt(el.getBoundingClientRect().top, window.innerHeight) : null;
}

export function subscribeHomeSection(onChange: () => void) {
  const opts = { passive: true } as const;
  window.addEventListener("scroll", onChange, opts);
  window.addEventListener("resize", onChange, opts);
  window.addEventListener("popstate", onChange);
  window.addEventListener(LOCATION_EVENT, onChange);
  // Sections above the launches stream in and move it without any scroll event.
  const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => onChange());
  ro?.observe(document.body);
  return () => {
    window.removeEventListener("scroll", onChange);
    window.removeEventListener("resize", onChange);
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(LOCATION_EVENT, onChange);
    ro?.disconnect();
  };
}

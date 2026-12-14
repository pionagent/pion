"use client";

import { useEffect } from "react";
import { HASH_SCROLL_TOLERANCE_PX, HASH_SCROLL_WINDOW_MS, inPageTarget, isOffTarget, isSamePageTopLink, waitFor, type InPageTarget } from "@/lib/hash-nav";

// Makes same-site hash links (/#launches from the rail, the bottom bar or any page) land on their target, once
// per click: wait for the target to exist (up to HASH_SCROLL_WINDOW_MS), scroll to it (smoothly unless the
// visitor prefers reduced motion; the element's scroll-margin-top sets the offset), then put it back in place
// while sections above it are still streaming in. Stops as soon as the visitor scrolls, types or taps.
//
// A link without a hash to the page already shown (Home or "Check a wallet" on /#launches) goes to the very top:
// Next.js does not scroll when only the hash changes, or stops below the status bar.
//
// Only clicks and a fresh page load with a hash start it: back/forward and reloads keep the browser's own scroll
// restoration, and other links are left to Next.js. See lib/hash-nav.ts.

const SETTLE_MS = 1000;
const STILL_MS = 120;
const USER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

let run = 0;

type Place = {
  /** The element (or true for the page top) once the navigation has reached it; null until then. */
  find: () => HTMLElement | true | null;
  /** Scrolls there. */
  go: (target: HTMLElement | true, behavior: ScrollBehavior) => void;
  /** True when it is not there (yet), for example because content above it has grown. */
  off: (target: HTMLElement | true) => boolean;
};

/** Waits for the place, scrolls to it, and keeps it in place while the page settles; stops on visitor input. */
function land(place: Place) {
  const my = ++run;
  const clickedAt = performance.now();
  let userMoved = false;
  const onUser = () => {
    userMoved = true;
  };
  // Added after this click's own pointerdown, so only later input stops it.
  for (const e of USER_INPUT) window.addEventListener(e, onUser, { passive: true });
  const cleanup = () => {
    for (const e of USER_INPUT) window.removeEventListener(e, onUser);
  };
  const cancelled = () => userMoved || my !== run;
  const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";

  void waitFor(place.find, { frame: (cb) => requestAnimationFrame(cb), now: () => performance.now(), timeoutMs: HASH_SCROLL_WINDOW_MS, cancelled }).then((target) => {
    if (!target) return cleanup();
    place.go(target, behavior);
    const until = Math.max(clickedAt + HASH_SCROLL_WINDOW_MS, performance.now() + SETTLE_MS);
    let lastY = window.scrollY;
    let stillSince = performance.now();
    const settle = () => {
      const now = performance.now();
      if (cancelled() || now > until || (target !== true && !target.isConnected)) return cleanup();
      if (window.scrollY !== lastY) {
        lastY = window.scrollY;
        stillSince = now;
      } else if (now - stillSince > STILL_MS && place.off(target)) {
        place.go(target, behavior);
        stillSince = now;
      }
      requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  });
}

const elementPlace = (t: InPageTarget): Place => ({
  find: () => (window.location.pathname === t.path ? document.getElementById(t.id) : null),
  go: (el, behavior) => (el as HTMLElement).scrollIntoView({ behavior, block: "start" }),
  off: (el) => {
    const e = el as HTMLElement;
    const margin = parseFloat(getComputedStyle(e).scrollMarginTop) || 0;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 1;
    return isOffTarget(e.getBoundingClientRect().top, margin, { atBottom });
  },
});

// The page top, once the URL is this page without a hash. A focused text field means the link's own handler
// took over (the bottom bar's Check focuses the address field): the page then stays where that put it.
const topPlace = (path: string): Place => {
  const typing = () => document.activeElement instanceof HTMLInputElement;
  return {
    find: () => (window.location.pathname === path && window.location.hash.length <= 1 ? true : null),
    go: (_t, behavior) => {
      if (!typing()) window.scrollTo({ top: 0, behavior });
    },
    off: () => !typing() && window.scrollY > HASH_SCROLL_TOLERANCE_PX,
  };
};

export default function HashScroll() {
  useEffect(() => {
    // A fresh load of a URL with a hash (not a reload or back/forward): the browser jumps before the page has
    // finished streaming, so check again once it has.
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (window.location.hash && (!nav || nav.type === "navigate")) {
      const t = inPageTarget(window.location.href, window.location.href);
      if (t) land(elementPlace(t));
    }

    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || (a.getAttribute("target") ?? "_self") !== "_self" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href");
      const t = inPageTarget(href, window.location.href);
      if (t) land(elementPlace(t));
      else if (isSamePageTopLink(href, window.location.href)) land(topPlace(window.location.pathname));
    };
    // Capture phase: runs before the link's own handler navigates, whatever that handler does.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}

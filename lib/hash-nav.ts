// Pure helpers for in-page links such as /#launches (used by app/explorer/hash-scroll.tsx and the rail).
//
// Next.js scrolls to a hash target right after a client navigation, but on the home page the sections above
// #launches stream in later and push it down, and a target may not be in the page yet. So after a click on a
// same-site hash link, the page waits (briefly) for the target, scrolls to it, and corrects the position while
// the layout settles. Back/forward navigations are left alone: they never come from a click.

/** How long to wait for a target to appear and for the layout to settle after a hash link is followed. */
export const HASH_SCROLL_WINDOW_MS = 3000;
/** A target this many pixels away from where it should land is scrolled again. */
export const HASH_SCROLL_TOLERANCE_PX = 2;

export type InPageTarget = { path: string; id: string };

/**
 * The page path and element id a link leads to, when it is a same-site link with a hash ("/#launches",
 * "/docs#docs-token", "#faq"); null for anything else (no hash, an empty hash, another site, other schemes).
 */
export function inPageTarget(href: string | null | undefined, base: string): InPageTarget | null {
  if (!href) return null;
  let url: URL;
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
    url = new URL(href, baseUrl);
  } catch {
    return null;
  }
  if (url.origin !== baseUrl.origin) return null;
  let id = url.hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    return null;
  }
  if (!id) return null;
  return { path: url.pathname, id };
}

/** True when the element should be scrolled again: its top is not where its scroll margin puts it. */
export function isOffTarget(top: number, scrollMarginTop: number, maxScroll: { atBottom: boolean }): boolean {
  // At the bottom of the page a target near the end cannot reach the top: that is as far as it goes.
  if (maxScroll.atBottom && top > scrollMarginTop) return false;
  return Math.abs(top - scrollMarginTop) > HASH_SCROLL_TOLERANCE_PX;
}

export type Scheduler = { frame: (cb: () => void) => unknown; now: () => number };

/**
 * Calls `find` on every animation frame until it returns a value or `timeoutMs` passes; resolves with the
 * value, or null on timeout or when `cancelled()` becomes true.
 */
export function waitFor<T>(find: () => T | null, opts: Scheduler & { timeoutMs: number; cancelled?: () => boolean }): Promise<T | null> {
  const start = opts.now();
  return new Promise((resolve) => {
    const tick = () => {
      if (opts.cancelled?.()) return resolve(null);
      const v = find();
      if (v !== null) return resolve(v);
      if (opts.now() - start >= opts.timeoutMs) return resolve(null);
      opts.frame(tick);
    };
    tick();
  });
}

/**
 * True for a same-site link without a hash to the page already shown ("/" while on "/#launches", or "/docs" on
 * /docs). Next.js does not scroll for such a link when only the hash changes, so the page scrolls to the top.
 */
export function isSamePageTopLink(href: string | null | undefined, current: string): boolean {
  if (!href) return false;
  try {
    const cur = new URL(current);
    const url = new URL(href, cur);
    return url.origin === cur.origin && url.hash.length <= 1 && url.pathname === cur.pathname && url.search === cur.search;
  } catch {
    return false;
  }
}

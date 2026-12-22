/** The public address of the site (share cards, bot links). */
export const SITE_URL = "https://www.pionagent.xyz";

// Site-wide links: navigation, footer columns and social profiles.
//
// SOCIAL_LINKS: put the full profile URL between the quotes to show that icon in the footer, for example
//   x: "https://x.com/yourname"
// An empty string hides the icon; with all three empty the footer shows no icon row at all.

export const SOCIAL_LINKS: { x: string; telegram: string; github: string } = {
  x: "https://x.com/pionagent",
  telegram: "https://t.me/pionalerts",
  github: "https://github.com/pionagent/pion",
};

export type SocialId = keyof typeof SOCIAL_LINKS;

export const SOCIAL_LABELS: Record<SocialId, string> = {
  x: "Pion on X",
  telegram: "Pion on Telegram",
  github: "Pion on GitHub",
};

/** "@name" for an X or Telegram profile URL, shown next to its icon; null for other links (GitHub). */
export function socialHandle(id: SocialId, url: string): string | null {
  if (id === "github") return null;
  const m = /^https:\/\/(?:www\.)?(?:x\.com|twitter\.com|t\.me)\/([A-Za-z0-9_]{1,32})\/?$/.exec(url);
  return m ? `@${m[1]}` : null;
}

/** The social links to render: only those with a non-empty URL, in a fixed order. */
export function socialItems(links: Record<SocialId, string> = SOCIAL_LINKS): { id: SocialId; url: string; label: string; handle: string | null }[] {
  return (["x", "telegram", "github"] as const)
    .filter((id) => typeof links[id] === "string" && links[id].trim() !== "")
    .map((id) => ({ id, url: links[id].trim(), label: SOCIAL_LABELS[id], handle: socialHandle(id, links[id].trim()) }));
}

/**
 * Contact address shown on the Privacy section and the Litepaper. Put an email address between the quotes, for
 * example "hello@example.com". Empty means no contact line is shown.
 */
export const CONTACT_EMAIL: string = "pionagent@gmail.com";

/** Date shown as "Last updated" on Privacy, Terms and the Litepaper. Change it when their text changes. */
export const LAST_UPDATED = "16 December 2026";

export type NavLink = { href: string; label: string };

export const NAV = {
  check: { href: "/", label: "Check a wallet" },
  checkToken: { href: "/token", label: "Check a token" },
  launches: { href: "/#launches", label: "Latest launches" },
  docs: { href: "/docs", label: "Docs" },
  method: { href: "/method", label: "Method" },
  forwardTest: { href: "/forward-test", label: "Forward test" },
  about: { href: "/about", label: "About" },
  litepaper: { href: "/litepaper", label: "Litepaper" },
  faq: { href: "/faq", label: "FAQ" },
  privacy: { href: "/privacy", label: "Privacy" },
  terms: { href: "/terms", label: "Terms" },
  disclaimer: { href: "/disclaimer", label: "Disclaimer" },
  /** Shown only once the PION token is launched (lib/holder/official.ts). */
  pion: { href: "/pion", label: "PION token" },
} satisfies Record<string, NavLink>;

/** The footer's link columns. The desktop rail and the mobile bottom bar group the same links their own way (lib/rail.ts). */
export const LINK_GROUPS: { title: string; links: NavLink[] }[] = [
  { title: "Product", links: [NAV.check, NAV.checkToken, NAV.launches, NAV.docs, NAV.method, NAV.forwardTest] },
  { title: "Company", links: [NAV.about, NAV.litepaper, NAV.faq, NAV.privacy, NAV.terms, NAV.disclaimer] },
];

/** Old home page anchors (Stage 18) and the pages they moved to; app/hash-forward.tsx sends them there. */
export const HASH_PAGES: Readonly<Record<string, string>> = {
  "#about": "/about",
  "#docs": "/docs",
  "#faq": "/faq",
  "#privacy": "/privacy",
  "#terms": "/terms",
};

/** The page an old home page anchor now lives on, or null for any other hash (such as #launches). */
export function pageForHash(hash: string): string | null {
  return Object.prototype.hasOwnProperty.call(HASH_PAGES, hash) ? HASH_PAGES[hash] : null;
}

/**
 * True when `href` is the page being shown. A wallet report counts as "Check a wallet". A link to a home page
 * section ("/#launches") is never marked from the path alone.
 */
export function isCurrentPath(href: string, pathname: string): boolean {
  if (href.includes("#")) return false;
  if (href === "/") return pathname === "/" || pathname.startsWith("/wallet/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

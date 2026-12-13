// Site-wide links: navigation, footer columns and social profiles.
//
// SOCIAL_LINKS: put the full profile URL between the quotes to show that icon in the footer, for example
//   x: "https://x.com/yourname"
// An empty string hides the icon; with all three empty the footer shows no icon row at all.

export const SOCIAL_LINKS: { x: string; telegram: string; github: string } = {
  x: "",
  telegram: "",
  github: "",
};

export type SocialId = keyof typeof SOCIAL_LINKS;

export const SOCIAL_LABELS: Record<SocialId, string> = {
  x: "Pion on X",
  telegram: "Pion on Telegram",
  github: "Pion on GitHub",
};

/** The social links to render: only those with a non-empty URL, in a fixed order. */
export function socialItems(links: Record<SocialId, string> = SOCIAL_LINKS): { id: SocialId; url: string; label: string }[] {
  return (["x", "telegram", "github"] as const)
    .filter((id) => typeof links[id] === "string" && links[id].trim() !== "")
    .map((id) => ({ id, url: links[id].trim(), label: SOCIAL_LABELS[id] }));
}

/**
 * Contact address shown on the Privacy section and the Litepaper. Put an email address between the quotes, for
 * example "hello@example.com". Empty means no contact line is shown.
 */
export const CONTACT_EMAIL: string = "";

/** Date shown as "Last updated" on Privacy, Terms and the Litepaper. Change it when their text changes. */
export const LAST_UPDATED = "13 December 2026";

export type NavLink = { href: string; label: string };

export const NAV = {
  check: { href: "/", label: "Check a wallet" },
  launches: { href: "/#launches", label: "Latest launches" },
  docs: { href: "/#docs", label: "Docs" },
  method: { href: "/method", label: "Method" },
  forwardTest: { href: "/forward-test", label: "Forward test" },
  about: { href: "/#about", label: "About" },
  litepaper: { href: "/litepaper", label: "Litepaper" },
  faq: { href: "/#faq", label: "FAQ" },
  privacy: { href: "/#privacy", label: "Privacy" },
  terms: { href: "/#terms", label: "Terms" },
  disclaimer: { href: "/disclaimer", label: "Disclaimer" },
} satisfies Record<string, NavLink>;

/** Desktop header, in order (the theme toggle and Sign out follow). Other pages are in the footer. */
export const HEADER_LINKS: NavLink[] = [NAV.check, NAV.docs, NAV.method, NAV.forwardTest];

/** Link groups, used by the desktop rail flyout, the mobile menu (then the theme row and Sign out) and the footer columns. */
export const LINK_GROUPS: { title: string; links: NavLink[] }[] = [
  { title: "Product", links: [NAV.check, NAV.launches, NAV.docs, NAV.method, NAV.forwardTest] },
  { title: "Company", links: [NAV.about, NAV.litepaper, NAV.faq, NAV.privacy, NAV.terms, NAV.disclaimer] },
];

/** The home page sections, in page order, for the section bar (the Litepaper is its own page). */
export const HOME_SECTIONS = [
  { id: "about", label: "About" },
  { id: "docs", label: "Docs" },
  { id: "faq", label: "FAQ" },
  { id: "privacy", label: "Privacy" },
  { id: "terms", label: "Terms" },
] as const;

/** Old routes that are now home page sections: permanent redirects (see next.config.ts). */
export const SECTION_REDIRECTS = HOME_SECTIONS.map((s) => ({ source: `/${s.id}`, destination: `/#${s.id}` }));

/**
 * True when `href` is the page being shown. A wallet report counts as "Check a wallet". Links to a home page
 * section ("/#docs") are never marked from the path alone: the section bar highlights the section in view.
 */
export function isCurrentPath(href: string, pathname: string): boolean {
  if (href.includes("#")) return false;
  if (href === "/") return pathname === "/" || pathname.startsWith("/wallet/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

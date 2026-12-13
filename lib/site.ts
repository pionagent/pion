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

export type NavLink = { href: string; label: string };

export const NAV = {
  check: { href: "/", label: "Check a wallet" },
  method: { href: "/method", label: "Method" },
  forwardTest: { href: "/forward-test", label: "Forward test" },
  about: { href: "/about", label: "About" },
  disclaimer: { href: "/disclaimer", label: "Disclaimer" },
} satisfies Record<string, NavLink>;

/** Desktop header, in order (the theme toggle and Sign out follow). */
export const HEADER_LINKS: NavLink[] = [NAV.check, NAV.method, NAV.forwardTest];
/** Mobile menu, in order (then the theme toggle row, then Sign out). */
export const MENU_LINKS: NavLink[] = [NAV.check, NAV.method, NAV.forwardTest, NAV.about, NAV.disclaimer];

export const FOOTER_COLUMNS: { title: string; links: NavLink[] }[] = [
  { title: "Product", links: [NAV.check, NAV.method, NAV.forwardTest] },
  { title: "Company", links: [NAV.about, NAV.disclaimer] },
];

/** True when `href` is the page being shown. A wallet report counts as "Check a wallet". */
export function isCurrentPath(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/" || pathname.startsWith("/wallet/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

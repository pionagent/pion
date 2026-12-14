import { isCurrentPath, NAV, type NavLink } from "@/lib/site";
import { shortAddress } from "@/lib/ui/explorer-format";
import { HOME } from "@/lib/ui/strings";

// The desktop icon rail (app/explorer/side-rail.tsx): a Home link, then five group icons. Each icon opens its
// own flyout with only its group's links; clicking the icon goes to the group's first link. Every link is in
// exactly one group. The mobile bottom bar (below) reuses these groups; the footer keeps its own Product/Company
// grouping (lib/site.ts).

export type RailGroupId = "check" | "launches" | "learn" | "research" | "company";

export type RailGroup = {
  id: RailGroupId;
  /** Flyout title (shown in small capitals) and the icon's label and tooltip. */
  title: string;
  links: NavLink[];
  /** Extra sub-list under the links (the example wallets of the Check group). */
  sub?: { title: string; links: NavLink[] };
};

export const RAIL_HOME: NavLink = { href: "/", label: "Home" };

export const RAIL_GROUPS: readonly RailGroup[] = [
  {
    id: "check",
    title: "Check",
    links: [NAV.check, NAV.checkToken],
    sub: {
      title: "Example wallets",
      links: HOME.examples.filter((e) => e.kind === "wallet").map((e) => ({ href: `/wallet/${e.address}`, label: shortAddress(e.address) })),
    },
  },
  { id: "launches", title: "Launches", links: [NAV.launches] },
  { id: "learn", title: "Learn", links: [NAV.docs, NAV.method, NAV.faq] },
  { id: "research", title: "Research", links: [NAV.litepaper, NAV.forwardTest] },
  { id: "company", title: "Company", links: [NAV.about, NAV.privacy, NAV.terms, NAV.disclaimer] },
];

/** Where clicking a group icon goes: its first link. */
export const groupHref = (g: RailGroup): string => g.links[0].href;

/** Every link a group's flyout shows, in order. */
export const groupLinks = (g: RailGroup): NavLink[] => [...g.links, ...(g.sub?.links ?? [])];

/** The path a link leads to, without its hash ("/#launches" -> "/"). */
export const pathOf = (href: string): string => href.split("#")[0] || "/";

/** Where the home page is scrolled to: the top part, or the latest launches (null when unknown or elsewhere). */
export type HomeSection = "top" | "launches";

/** The id of the home page's latest launches section (a stable wrapper, present while the list loads). */
export const LAUNCHES_ID = "launches";

/**
 * "launches" once the launches section's top has reached the upper 40% of the window (or gone above it), else
 * "top". Simple and stable: no flicker while the section is partly visible.
 */
export function homeSectionAt(launchesTop: number, viewportHeight: number): HomeSection {
  return launchesTop <= viewportHeight * 0.4 ? "launches" : "top";
}

/** The home page section to treat as current: where the page is scrolled, else what the hash says. */
function homeSection(hash: string, section: HomeSection | null): HomeSection {
  if (section) return section;
  return hash === `#${LAUNCHES_ID}` ? "launches" : "top";
}

/** True when a flyout link is the page (or home page section) being shown. */
export function isRailLinkCurrent(href: string, pathname: string, hash: string, section: HomeSection | null = null): boolean {
  const i = href.indexOf("#");
  if (i >= 0) {
    if (pathname !== href.slice(0, i)) return false;
    return href.slice(i) === `#${LAUNCHES_ID}` && pathname === "/" ? homeSection(hash, section) === "launches" : hash === href.slice(i);
  }
  if (href === "/") return (pathname === "/" && homeSection(hash, section) === "top") || pathname.startsWith("/wallet/");
  if (href.startsWith("/wallet/")) return pathname.toLowerCase() === href.toLowerCase();
  return isCurrentPath(href, pathname);
}

/**
 * The rail item shown as active. On the home page: "launches" while the latest launches are in view (or, before
 * the page can be measured, on /#launches), "home" otherwise. "check" on a wallet or token report, otherwise
 * the group holding the current page; null when none does.
 */
export function activeRailItem(pathname: string, hash: string, section: HomeSection | null = null): "home" | RailGroupId | null {
  if (pathname === "/") return homeSection(hash, section) === "launches" ? "launches" : "home";
  if (pathname.startsWith("/wallet/") || pathname === "/token" || pathname.startsWith("/token/")) return "check";
  const g = RAIL_GROUPS.find((grp) => groupLinks(grp).some((l) => !l.href.includes("#") && l.href !== "/" && isRailLinkCurrent(l.href, pathname, hash)));
  return g?.id ?? null;
}

// ---------- Mobile bottom bar (below 1024px, app/explorer/bottom-bar.tsx) ----------
// Five items built from the same groups as the desktop rail, so the two cannot drift apart: Home, Check and
// Launches are links; Learn opens a sheet with the Learn group; More opens a sheet with Research and Company.

export type BarItemId = "home" | "check" | "launches" | "learn" | "more";
export type BarSheetId = "learn" | "more";

export type BarItem = { id: BarItemId; label: string } & ({ href: string; sheet?: never } | { sheet: BarSheetId; href?: never });

export type BarSheet = {
  /** The sheet's dialog title (shown in small capitals for Learn; read by screen readers for both). */
  title: string;
  /** False when the section labels already say what the sheet holds; the title is then for screen readers only. */
  showTitle: boolean;
  sections: { title?: string; links: NavLink[] }[];
};

const railGroup = (id: RailGroupId): RailGroup => RAIL_GROUPS.find((g) => g.id === id)!;

export const BAR_ITEMS: readonly BarItem[] = [
  { id: "home", label: RAIL_HOME.label, href: RAIL_HOME.href },
  { id: "check", label: railGroup("check").title, href: groupHref(railGroup("check")) },
  { id: "launches", label: railGroup("launches").title, href: groupHref(railGroup("launches")) },
  { id: "learn", label: railGroup("learn").title, sheet: "learn" },
  { id: "more", label: "More", sheet: "more" },
];

export const BAR_SHEETS: Readonly<Record<BarSheetId, BarSheet>> = {
  learn: { title: railGroup("learn").title, showTitle: true, sections: [{ links: railGroup("learn").links }] },
  more: {
    title: "More",
    showTitle: false,
    sections: [
      { title: railGroup("research").title, links: railGroup("research").links },
      { title: railGroup("company").title, links: railGroup("company").links },
    ],
  },
};

/** The bar item shown as active: the rail's choice, with Research and Company folded into More. */
export function activeBarItem(pathname: string, hash: string, section: HomeSection | null = null): BarItemId | null {
  const item = activeRailItem(pathname, hash, section);
  return item === "research" || item === "company" ? "more" : item;
}

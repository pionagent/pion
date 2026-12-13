import { isCurrentPath, NAV, type NavLink } from "@/lib/site";
import { shortAddress } from "@/lib/ui/explorer-format";
import { HOME } from "@/lib/ui/strings";

// The desktop icon rail (app/explorer/side-rail.tsx): a Home link, then five group icons. Each icon opens its
// own flyout with only its group's links; clicking the icon goes to the group's first link. Every link is in
// exactly one group. The mobile menu and the footer keep their own Product/Company grouping (lib/site.ts).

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
    links: [NAV.check],
    sub: { title: "Example wallets", links: HOME.examples.map((e) => ({ href: `/wallet/${e.address}`, label: shortAddress(e.address) })) },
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

/** True when a flyout link is the page (or home page section) being shown. */
export function isRailLinkCurrent(href: string, pathname: string, hash: string): boolean {
  const i = href.indexOf("#");
  if (i >= 0) return pathname === href.slice(0, i) && hash === href.slice(i);
  if (href === "/") return (pathname === "/" && (hash === "" || hash === "#")) || pathname.startsWith("/wallet/");
  if (href.startsWith("/wallet/")) return pathname.toLowerCase() === href.toLowerCase();
  return isCurrentPath(href, pathname);
}

/**
 * The rail item shown as active: "home" on the home page with no hash, "launches" on /#launches, "check" on a
 * wallet report, otherwise the group holding the current page; null when none does.
 */
export function activeRailItem(pathname: string, hash: string): "home" | RailGroupId | null {
  if (pathname === "/") {
    if (hash === "" || hash === "#") return "home";
    return hash === "#launches" ? "launches" : null;
  }
  if (pathname.startsWith("/wallet/")) return "check";
  const g = RAIL_GROUPS.find((grp) => groupLinks(grp).some((l) => !l.href.includes("#") && l.href !== "/" && isRailLinkCurrent(l.href, pathname, hash)));
  return g?.id ?? null;
}

import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FlyoutContent, SideRailView } from "@/app/explorer/side-rail";
import { activeRailItem, groupHref, groupLinks, isRailLinkCurrent, RAIL_GROUPS, RAIL_HOME } from "@/lib/rail";
import { HOME } from "@/lib/ui/strings";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const A = HOME.examples[0].address;
const B = HOME.examples[1].address;

describe("rail groups", () => {
  it("five groups, in order, with exactly these links", () => {
    expect(RAIL_GROUPS.map((g) => [g.title, groupLinks(g).map((l) => `${l.label} ${l.href}`)])).toEqual([
      ["Check", ["Check a wallet /", "0xab2f…4557 /wallet/" + A, "0x63ab…72ae /wallet/" + B]],
      ["Launches", ["Latest launches /#launches"]],
      ["Learn", ["Docs /docs", "Method /method", "FAQ /faq"]],
      ["Research", ["Litepaper /litepaper", "Forward test /forward-test"]],
      ["Company", ["About /about", "Privacy /privacy", "Terms /terms", "Disclaimer /disclaimer"]],
    ]);
    expect(RAIL_GROUPS[0].sub?.title).toBe("Example wallets");
  });

  it("every link is in exactly one group", () => {
    const all = RAIL_GROUPS.flatMap((g) => groupLinks(g).map((l) => l.href));
    expect(new Set(all).size).toBe(all.length);
  });

  it("clicking an icon goes to its group's first link", () => {
    expect(RAIL_GROUPS.map(groupHref)).toEqual(["/", "/#launches", "/docs", "/litepaper", "/about"]);
    const html = renderToStaticMarkup(createElement(SideRailView, { showSignOut: true, pathname: "/" }));
    for (const g of RAIL_GROUPS) {
      const tag = html.match(new RegExp(`<a [^>]*data-group="${g.id}"[^>]*>`))?.[0] ?? "";
      expect(tag, g.id).toContain(`href="${groupHref(g)}"`);
      expect(tag, g.id).toContain(`aria-label="${g.title}"`);
    }
  });

  it("Home is a plain link to / with a tooltip and no flyout", () => {
    expect(RAIL_HOME).toEqual({ href: "/", label: "Home" });
    const html = renderToStaticMarkup(createElement(SideRailView, { showSignOut: true, pathname: "/docs" }));
    const home = html.match(/<a [^>]*aria-label="Home"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    expect(home).toContain('href="/"');
    expect(home).toContain('class="rail-tip"');
    expect(home).toContain(">Home<");
    expect(home).not.toMatch(/data-group|aria-controls|aria-expanded/);
    // Home comes right after the chevron, before the Check icon.
    expect(html.indexOf('aria-label="Home"')).toBeLessThan(html.indexOf('aria-label="Check"'));
  });
});

describe("rail highlight", () => {
  it("Home is active on / only, with no hash", () => {
    expect(activeRailItem("/", "")).toBe("home");
    expect(activeRailItem("/", "#")).toBe("home");
    expect(activeRailItem("/", "#launches")).toBe("launches");
    expect(activeRailItem("/", "#other")).toBeNull();
    expect(activeRailItem("/docs", "")).not.toBe("home");
  });

  it("the active group follows the pathname", () => {
    expect(activeRailItem(`/wallet/${A}`, "")).toBe("check");
    expect(activeRailItem("/docs", "")).toBe("learn");
    expect(activeRailItem("/method", "")).toBe("learn");
    expect(activeRailItem("/faq", "")).toBe("learn");
    expect(activeRailItem("/litepaper", "")).toBe("research");
    expect(activeRailItem("/forward-test", "")).toBe("research");
    for (const p of ["/about", "/privacy", "/terms", "/disclaimer"]) expect(activeRailItem(p, ""), p).toBe("company");
    expect(activeRailItem("/login", "")).toBeNull();
    expect(activeRailItem("", "")).toBeNull();
  });

  it("the rendered rail marks exactly one item active", () => {
    const cases: [string, string][] = [
      ["/", "Home"],
      ["/docs", "Learn"],
      ["/forward-test", "Research"],
      ["/terms", "Company"],
      [`/wallet/${A}`, "Check"],
    ];
    for (const [p, label] of cases) {
      const html = renderToStaticMarkup(createElement(SideRailView, { showSignOut: false, pathname: p }));
      const current = [...html.matchAll(/<a [^>]*class="[^"]*\bcurrent\b[^"]*"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
      expect(current, p).toEqual([label]);
    }
  });

  it("flyout links highlight the current page", () => {
    expect(isRailLinkCurrent("/docs", "/docs", "")).toBe(true);
    expect(isRailLinkCurrent("/#launches", "/", "#launches")).toBe(true);
    expect(isRailLinkCurrent("/#launches", "/", "")).toBe(false);
    expect(isRailLinkCurrent(`/wallet/${A}`, `/wallet/${A}`, "")).toBe(true);
    const html = renderToStaticMarkup(createElement(FlyoutContent, { group: RAIL_GROUPS[2], pathname: "/method", hash: "", open: true }));
    expect(html).toMatch(/<a class="current" aria-current="page" href="\/method">Method<\/a>/);
  });
});

describe("flyout", () => {
  it("each flyout renders only its own group's links and title", () => {
    for (const g of RAIL_GROUPS) {
      const html = renderToStaticMarkup(createElement(FlyoutContent, { group: g, pathname: "/", hash: "", open: true }));
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      expect(hrefs, g.id).toEqual(groupLinks(g).map((l) => l.href));
      expect(html, g.id).toContain(`<p class="flyout-label">${g.title}</p>`);
    }
  });

  it("the whole rail renders one group in the flyout, never the full menu", () => {
    const html = renderToStaticMarkup(createElement(SideRailView, { showSignOut: true, pathname: "/" }));
    const flyout = html.slice(html.indexOf('id="rail-flyout"'));
    const hrefs = [...flyout.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(RAIL_GROUPS.some((g) => JSON.stringify(groupLinks(g).map((l) => l.href)) === JSON.stringify(hrefs))).toBe(true);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="rail-flyout"');
  });

  it("the old full-menu markup and CSS are gone; the mobile menu and footer keep their grouping", () => {
    expect(read("app/explorer/side-rail.tsx")).not.toContain("LINK_GROUPS");
    expect(read("app/globals.css")).not.toContain("flyout-group");
    expect(read("app/site-header.tsx")).toContain("LINK_GROUPS.map");
    expect(read("app/footer-links.tsx")).toContain("LINK_GROUPS.map");
  });

  it("keeps the logo and short fades, with none under reduced motion", () => {
    expect(read("app/explorer/side-rail.tsx")).toContain(`<Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />`);
    const css = read("app/globals.css");
    expect(css).toContain("transition: opacity 150ms ease, transform 150ms ease");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.rail-flyout,[\s\S]*transition: none/);
  });
});

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BottomBarView, isTextEntry } from "@/app/explorer/bottom-bar";
import SiteHeader from "@/app/site-header";
import { activeBarItem, BAR_ITEMS, BAR_SHEETS, groupHref, RAIL_GROUPS } from "@/lib/rail";
import { HOME } from "@/lib/ui/strings";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const render = (pathname: string, showSignOut = true) => renderToStaticMarkup(createElement(BottomBarView, { showSignOut, pathname }));
/** The markup of one sheet, from its opening tag to the next sheet (or the end). */
const sheetHtml = (html: string, id: "learn" | "more") => {
  const start = html.indexOf(`id="bar-sheet-${id}"`);
  const next = html.indexOf('class="sheet-backdrop', start);
  return html.slice(start, next < 0 ? undefined : next);
};
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const A = HOME.examples[0].address;

describe("bottom bar items", () => {
  it("five items in order, built from the rail groups", () => {
    expect(BAR_ITEMS.map((i) => [i.id, i.label, i.href ?? `sheet:${i.sheet}`])).toEqual([
      ["home", "Home", "/"],
      ["check", "Check", "/"],
      ["launches", "Launches", "/#launches"],
      ["learn", "Learn", "sheet:learn"],
      ["more", "More", "sheet:more"],
    ]);
    expect(BAR_ITEMS[2].href).toBe(groupHref(RAIL_GROUPS[1]));
  });

  it("renders links for Home, Check and Launches and buttons that control the sheets for Learn and More", () => {
    const html = render("/docs");
    for (const [id, href] of [["home", "/"], ["check", "/"], ["launches", "/#launches"]]) {
      const tag = html.match(new RegExp(`<a [^>]*data-item="${id}"[^>]*>`))?.[0] ?? "";
      expect(tag, id).toContain(`href="${href}"`);
      expect(tag, id).toMatch(/aria-label="[A-Z][a-z]+"/);
    }
    for (const id of ["learn", "more"]) {
      const tag = html.match(new RegExp(`<button [^>]*data-item="${id}"[^>]*>`))?.[0] ?? "";
      expect(tag, id).toContain('aria-expanded="false"');
      expect(tag, id).toContain(`aria-controls="bar-sheet-${id}"`);
      expect(tag, id).toContain('type="button"');
    }
    // Each item has a 24px icon and a visible label.
    expect(html.match(/class="bar-label"/g)).toHaveLength(5);
    expect(html.match(/<svg class="icon" width="24" height="24"/g)).toHaveLength(5);
  });
});

describe("bottom bar active state", () => {
  it("follows the pathname, and the hash for Launches", () => {
    expect(activeBarItem("/", "")).toBe("home");
    expect(activeBarItem("/", "#launches")).toBe("launches");
    expect(activeBarItem(`/wallet/${A}`, "")).toBe("check");
    for (const p of ["/docs", "/method", "/faq"]) expect(activeBarItem(p, ""), p).toBe("learn");
    for (const p of ["/litepaper", "/forward-test", "/about", "/privacy", "/terms", "/disclaimer"]) expect(activeBarItem(p, ""), p).toBe("more");
    expect(activeBarItem("/login", "")).toBeNull();
    expect(activeBarItem("", "")).toBeNull();
  });

  it("the rendered bar marks exactly one item, with aria-current", () => {
    const cases: [string, string, string][] = [
      ["/", "home", "page"],
      [`/wallet/${A}`, "check", "page"],
      ["/faq", "learn", "true"],
      ["/terms", "more", "true"],
    ];
    for (const [p, id, kind] of cases) {
      const nav = render(p).split("</nav>")[0];
      const current = [...nav.matchAll(/<(?:a|button) [^>]*class="bar-item current"[^>]*>/g)].map((m) => m[0]);
      expect(current, p).toHaveLength(1);
      expect(current[0], p).toContain(`data-item="${id}"`);
      expect(current[0], p).toContain(`aria-current="${kind}"`);
      expect(nav.match(/aria-current=/g), p).toHaveLength(1);
    }
    expect(render("").split("</nav>")[0]).not.toContain("aria-current");
  });
});

describe("bottom sheets", () => {
  it("Learn holds exactly Docs, Method and FAQ under a LEARN title", () => {
    const html = sheetHtml(render("/"), "learn");
    expect(hrefs(html)).toEqual(["/docs", "/method", "/faq"]);
    expect(html).toContain('<h2 id="bar-sheet-learn-title" class="sheet-title">Learn</h2>');
    expect(html).not.toContain("<button");
    expect(BAR_SHEETS.learn.sections[0].links).toBe(RAIL_GROUPS[2].links);
  });

  it("More holds Research and Company, then the theme row and Sign out", () => {
    const html = sheetHtml(render("/"), "more");
    expect(hrefs(html)).toEqual(["/litepaper", "/forward-test", "/about", "/privacy", "/terms", "/disclaimer"]);
    expect([...html.matchAll(/<p class="sheet-label">([^<]+)<\/p>/g)].map((m) => m[1])).toEqual(["Research", "Company"]);
    expect(html).toContain('class="visually-hidden">More</h2>');
    expect(html).toMatch(/<button type="button" class="sheet-row" aria-label="Switch to day mode">[\s\S]*?Day mode<\/button>/);
    expect(html).toMatch(/<form action="\/api\/logout" method="post"><button type="submit" class="sheet-row">[\s\S]*?Sign out<\/button><\/form>/);
    expect(sheetHtml(render("/", false), "more")).not.toContain("Sign out");
  });

  it("sheets are labelled modal dialogs, closed and unreachable until opened", () => {
    const html = render("/");
    for (const id of ["learn", "more"]) {
      const tag = html.match(new RegExp(`<div [^>]*id="bar-sheet-${id}"[^>]*>`))?.[0] ?? "";
      expect(tag, id).toContain('role="dialog"');
      expect(tag, id).toContain('aria-modal="true"');
      expect(tag, id).toContain(`aria-labelledby="bar-sheet-${id}-title"`);
      expect(tag, id).toContain('aria-hidden="true"');
      expect(tag, id).toContain('inert=""');
      expect(tag, id).toContain('class="sheet"');
    }
    expect(html.match(/class="sheet-handle" aria-hidden="true"/g)).toHaveLength(2);
  });

  it("the current page's row is highlighted", () => {
    expect(sheetHtml(render("/method"), "learn")).toContain('<a class="sheet-row current" aria-current="page" href="/method">Method</a>');
    expect(sheetHtml(render("/privacy"), "more")).toContain('<a class="sheet-row current" aria-current="page" href="/privacy">Privacy</a>');
  });

  it("closes on a link tap, Escape, the backdrop, a second tap, a route change and a wide window", () => {
    const bar = read("app/explorer/bottom-bar.tsx");
    const sheet = read("app/explorer/bottom-sheet.tsx");
    // Every sheet link closes it; so does every bar link.
    expect(bar).toMatch(/className=\{current \? "sheet-row current" : "sheet-row"\}[^>]*onClick=\{closeAll\}/);
    expect(bar).toContain("closeAll();\n                announceLocation();");
    // The same bar item toggles its sheet; the open sheet is tied to the page it was opened on.
    expect(bar).toContain("open ? handlers[id].onClose(false) : setState({ sheet: id, path: pathname })");
    expect(bar).toContain("state && state.path === pathname ? state.sheet : null");
    // Escape and the backdrop close it and return focus to the bar item; 1024px and wider closes it.
    expect(sheet).toMatch(/e\.key === "Escape"\) \{\s*e\.preventDefault\(\);\s*onClose\(true\);/);
    expect(sheet).toContain('className={open ? "sheet-backdrop open" : "sheet-backdrop"} aria-hidden="true" onClick={() => onClose(true)}');
    expect(sheet).toContain('const DESKTOP_QUERY = "(min-width: 1024px)"');
    expect(sheet).toContain('document.body.style.overflow = "hidden"');
    expect(bar).toContain("if (returnFocus) triggerOf(id)?.focus();");
  });
});

describe("bar and text fields", () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra }) as unknown as Element;

  it("counts text-like inputs, textareas and editable content as typing", () => {
    expect(isTextEntry(el("INPUT", { type: "text" }))).toBe(true);
    expect(isTextEntry(el("INPUT", { type: "search" }))).toBe(true);
    expect(isTextEntry(el("INPUT", { type: "" }))).toBe(true);
    expect(isTextEntry(el("TEXTAREA"))).toBe(true);
    expect(isTextEntry(el("DIV", { isContentEditable: true }))).toBe(true);
  });

  it("does not count buttons, checkboxes or plain elements", () => {
    for (const type of ["button", "submit", "checkbox", "radio"]) expect(isTextEntry(el("INPUT", { type })), type).toBe(false);
    expect(isTextEntry(el("BUTTON"))).toBe(false);
    expect(isTextEntry(el("A"))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });

  it("the bar hides while a text field has focus", () => {
    const bar = read("app/explorer/bottom-bar.tsx");
    expect(bar).toContain('className={typing ? "bottom-bar typing" : "bottom-bar"}');
    expect(bar).toContain('document.addEventListener("focusin", onChange)');
    expect(read("app/globals.css")).toMatch(/\.bottom-bar\.typing \{\s*transform: translateY\(100%\);\s*visibility: hidden;/);
  });
});

describe("mobile header and layout", () => {
  it("the hamburger menu is gone; the header keeps the logo, the theme toggle and the settings gear", () => {
    const header = read("app/site-header.tsx");
    for (const gone of ["menu-button", "menu-panel", "menu-lines", "site-menu", "LINK_GROUPS", "usePathname"]) expect(header, gone).not.toContain(gone);
    const css = read("app/globals.css");
    for (const gone of [".menu-button", ".menu-panel", ".menu-lines", ".menu-link", ".menu-group", ".header-toggle", "@keyframes menu-in", ".site-nav"]) expect(css, gone).not.toContain(gone);
    const html = renderToStaticMarkup(createElement(SiteHeader, { brand: createElement("a", { className: "brand", href: "/" }, "Pion") }));
    expect(html).toContain('class="brand"');
    expect(html).toContain('class="theme-toggle"');
    // The only expandable control left in the header is the settings gear, which starts closed.
    expect(html).toContain('aria-label="Settings"');
    expect(html.match(/aria-expanded/g)?.length).toBe(1);
    expect(html).toContain('aria-expanded="false"');
  });

  it("keeps the logo, the chessboard and the footer; the bar sits outside the page and only below 1024px", () => {
    const layout = read("app/[lang]/layout.tsx");
    expect(layout).toContain(`<Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />`);
    expect(layout).toContain('<div className="board" />');
    expect(layout).toContain("<SiteFooter brand={brand} lang={lang} />");
    expect(layout).toMatch(/<\/div>\s*\{\/\*[^*]*\*\/\}\s*<Suspense fallback=\{<BottomBarView/);
    expect(existsSync(path.join(process.cwd(), "public/pion-logo.svg"))).toBe(true);
    const css = read("app/globals.css");
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.bottom-bar,\s*\.sheet,\s*\.sheet-backdrop \{\s*display: none;/);
    expect(css).toMatch(/@media \(max-width: 1023px\) \{[\s\S]*?\.site-footer \{\s*padding-bottom: var\(--bar-total\);/);
    expect(css).toContain("--bar-total: calc(var(--bar-h) + env(safe-area-inset-bottom));");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sheet,\s*\.sheet\.open,[\s\S]*transition: none/);
  });

  it("uses no forbidden word in the new navigation", () => {
    const FORBIDDEN = /scam|rug|fraud|risky/i;
    for (const f of ["app/explorer/bottom-bar.tsx", "app/explorer/bottom-sheet.tsx", "app/site-header.tsx", "lib/rail.ts"]) {
      expect(read(f).match(FORBIDDEN)?.[0], f).toBeUndefined();
    }
    const text = JSON.stringify([BAR_ITEMS, BAR_SHEETS]);
    expect(text).not.toMatch(FORBIDDEN);
  });
});

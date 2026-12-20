import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportSkeleton } from "@/app/[lang]/wallet/[address]/report";
import { shouldScrollToReport } from "@/app/[lang]/wallet/[address]/scroll-to-report";
import { LAYOUT, SECTION } from "@/lib/ui/strings";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const nav = (o: Partial<Parameters<typeof shouldScrollToReport>[0]> = {}) => ({ restored: false, hash: "", ...o });

describe("scroll to the report", () => {
  it("scrolls after a submit, an example or Check creator link, and on a direct link", () => {
    expect(shouldScrollToReport(nav())).toBe(true);
    expect(shouldScrollToReport(nav({ hash: "#" }))).toBe(true);
  });

  it("leaves the position alone when the browser restores it, and when a hash picks a section", () => {
    expect(shouldScrollToReport(nav({ restored: true }))).toBe(false);
    expect(shouldScrollToReport(nav({ hash: "#launches" }))).toBe(false);
    const comp = read("app/[lang]/wallet/[address]/scroll-to-report.tsx");
    expect(comp).toContain('entry?.type === "reload" || entry?.type === "back_forward"');
    expect(comp).toMatch(/addEventListener\("popstate", \(\) => \{\s*restoredUrl = window\.location\.href;/);
    // A late layout shift above the report is corrected once the scroll ends, unless the user scrolled.
    expect(comp).toContain('window.addEventListener("scrollend", settle, { once: true });');
    expect(comp).toContain('const USER = ["wheel", "touchstart", "keydown", "pointerdown"] as const;');
    // The decision waits a frame, until every popstate listener has run.
    expect(comp).toMatch(/requestAnimationFrame\(\(\) => \{\s*const el = ref\.current;\s*const restored = restoredUrl === window\.location\.href;/);
  });

  it("the marker sits between the hero and the report, so the loading state shows at the same place", () => {
    const page = read("app/[lang]/wallet/[address]/page.tsx");
    expect(page).toMatch(/<Hero \/>[\s\S]*<div className="report-area">[\s\S]*<ScrollToReport \/>\s*<Suspense fallback=\{<ReportSkeleton \/>\}>/);
    expect(read("app/globals.css")).toMatch(/\.report-area \{\s*min-height: 100vh;/);
    const comp = read("app/[lang]/wallet/[address]/scroll-to-report.tsx");
    expect(comp).toContain('behavior: reduce ? "instant" : "smooth"');
    expect(comp).toContain("(prefers-reduced-motion: reduce)");
    expect(read("app/globals.css")).toMatch(/\.report-anchor \{\s*scroll-margin-top: calc\(var\(--chrome-pin\) \+ 16px\);/);
  });

  it("the loading state says the wallet is being checked", () => {
    const html = renderToStaticMarkup(createElement(ReportSkeleton));
    expect(html).toContain("<h2>Wallet report</h2>");
    expect(html).toContain(`<span class="report-status" role="status">${LAYOUT.checking}</span>`);
    expect(read("app/[lang]/wallet/[address]/report.tsx")).toContain("{checking ? t(LAYOUT.checking) : \"\"}");
  });
});

describe("report tabs", () => {
  it("the limits tab is short; the section heading keeps the full text", () => {
    expect(LAYOUT.tabLimits).toBe("Limitations");
    expect(SECTION.limits).toBe("Limitations and missing signals");
    const report = read("app/[lang]/wallet/[address]/report.tsx");
    expect(report).toContain('["limits", LAYOUT.tabLimits]');
    expect(report).toContain('<SectionTitle id="limits" title={t(SECTION.limits)} />');
  });

  it("wrap into a two-column grid on phones (every tab visible) and leave room above the note", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/@media \(max-width: 699px\) \{\s*\.report-tabs \{\s*display: grid;\s*grid-template-columns: 1fr 1fr;/);
    expect(css).toMatch(/\.tabs \+ \.neutral-note \{\s*margin-top: 24px;/);
  });

  it("new text uses no forbidden word", () => {
    for (const t of [LAYOUT.tabLimits, LAYOUT.checking, read("app/[lang]/wallet/[address]/scroll-to-report.tsx")]) expect(t).not.toMatch(/scam|rug|fraud|risky/i);
  });
});

describe("report tabs (cream theme)", () => {
  it("show one section at a time: the first tab is open and the others are hidden", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ReportTabs } = await import("@/app/[lang]/wallet/[address]/report");
    const out = renderToStaticMarkup(createElement(ReportTabs, { tabs: [["summary", "Summary"], ["facts", "Wallet facts"], ["limits", "Limitations"]] }));
    expect(out).toContain("#facts,#limits{display:none}");
    expect(out).not.toContain("#summary,");
    expect(out).toMatch(/class="tab active"[^>]*aria-current="page"/);
    expect(out).toContain("<svg");
  });
});

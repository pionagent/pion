import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CONTACT_EMAIL, isCurrentPath, LAST_UPDATED, LINK_GROUPS, pageForHash, SOCIAL_LINKS, socialHandle, socialItems } from "@/lib/site";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
/** Renders a page under app/[lang] in one language (pages are async server components that read params). */
async function renderPage(route: string, lang = "en"): Promise<string> {
  const mod = await import(`@/app/[lang]/${route}/page`);
  return renderToStaticMarkup(await mod.default({ params: Promise.resolve({ lang }) }));
}
/** Every file under a folder, as repo-relative paths. */
const walk = (dir: string): string[] =>
  readdirSync(path.join(process.cwd(), dir)).flatMap((n) => {
    const rel = `${dir}/${n}`;
    return statSync(path.join(process.cwd(), rel)).isDirectory() ? walk(rel) : [rel];
  });

describe("social links", () => {
  it("ships the X account, the Telegram channel and the GitHub repository links (the shipped state)", () => {
    expect(SOCIAL_LINKS).toEqual({ x: "https://x.com/pionagent", telegram: "https://t.me/pionalerts", github: "https://github.com/pionagent/pion" });
    expect(socialItems().map((i) => [i.id, i.url, i.handle])).toEqual([
      ["x", "https://x.com/pionagent", "@pionagent"],
      ["telegram", "https://t.me/pionalerts", "@pionalerts"],
      ["github", "https://github.com/pionagent/pion", null],
    ]);
  });

  it("shows an @name only for a plain X or Telegram profile address", () => {
    expect(socialHandle("x", "https://twitter.com/abc_1")).toBe("@abc_1");
    expect(socialHandle("telegram", "https://t.me/abc/")).toBe("@abc");
    expect(socialHandle("x", "https://x.com/abc/status/1")).toBeNull();
    expect(socialHandle("github", "https://github.com/abc")).toBeNull();
  });

  it("renders nothing while every link is empty", () => {
    expect(socialItems({ x: "", telegram: "", github: "" })).toEqual([]);
  });

  it("renders only the links that have a URL, in a fixed order", () => {
    const items = socialItems({ x: "", telegram: " https://t.me/example ", github: "https://github.com/example" });
    expect(items.map((i) => i.id)).toEqual(["telegram", "github"]);
    expect(items[0].url).toBe("https://t.me/example");
    expect(items.every((i) => i.label.length > 0)).toBe(true);
  });

  it("opens social links in a new tab without opener access", () => {
    const footer = read("app/site-footer.tsx");
    expect(footer).toContain('target="_blank"');
    expect(footer).toContain('rel="noopener noreferrer"');
    expect(footer).toContain("aria-label={t(s.label)}");
    expect(footer).toContain("social.length > 0 &&");
  });
});

describe("navigation", () => {
  it("footer groups point to the real pages", () => {
    expect(LINK_GROUPS.map((g) => [g.title, g.links.map((l) => `${l.label} ${l.href}`)])).toEqual([
      ["Product", ["Check a wallet /", "Check a token /token", "Latest launches /#launches", "Docs /docs", "Method /method", "Forward test /forward-test"]],
      ["Company", ["About /about", "Litepaper /litepaper", "FAQ /faq", "Privacy /privacy", "Terms /terms", "Disclaimer /disclaimer"]],
    ]);
  });

  it("the footer renders the link groups; the rail and the bottom bar render the rail groups", () => {
    expect(read("app/site-header.tsx")).not.toContain("LINK_GROUPS");
    expect(read("lib/rail.ts")).toContain("RAIL_GROUPS.find");
    expect(read("app/explorer/bottom-bar.tsx")).toContain("BAR_SHEETS");
    expect(read("app/explorer/side-rail.tsx")).toContain("RAIL_GROUPS.map");
    expect(read("app/footer-links.tsx")).toContain("LINK_GROUPS.map");
    expect(read("app/site-footer.tsx")).toContain("<FooterLinks pion={pion} />");
  });

  it("no link anywhere still points to an old home page anchor", () => {
    // lib/site.ts is left out: its HASH_PAGES table names the old anchors on purpose.
    const files = walk("app").filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"));
    for (const f of files) expect(read(f), f).not.toMatch(/["'`]\/?#(about|docs|faq|privacy|terms)["'`]/);
  });

  it("highlights the current page from the path; a wallet report counts as Check a wallet", () => {
    expect(isCurrentPath("/", "/")).toBe(true);
    expect(isCurrentPath("/", "/wallet/0xab")).toBe(true);
    expect(isCurrentPath("/", "/method")).toBe(false);
    for (const p of ["/about", "/docs", "/faq", "/privacy", "/terms", "/litepaper"]) expect(isCurrentPath(p, p)).toBe(true);
    expect(isCurrentPath("/docs", "/docs-old")).toBe(false);
    expect(isCurrentPath("/disclaimer", "")).toBe(false);
    expect(isCurrentPath("/#launches", "/")).toBe(false);
  });
});

describe("information pages", () => {
  const PAGES = [
    { route: "about", title: "About", h1: "About Pion" },
    { route: "docs", title: "Docs", h1: "How to use Pion" },
    { route: "faq", title: "FAQ", h1: "Frequently asked questions" },
    { route: "privacy", title: "Privacy", h1: "Privacy" },
    { route: "terms", title: "Terms", h1: "Terms of use" },
  ];

  it("each route renders its H1 and has its title (shown as \"X · Pion\")", async () => {
    expect(read("app/[lang]/layout.tsx")).toContain("template: `%s · ${SITE.name}`");
    for (const p of PAGES) {
      const mod = await import(`@/app/[lang]/${p.route}/page`);
      expect((mod.pageMetadata ?? mod.metadata).title, p.route).toBe(p.title);
      const html = await renderPage(p.route);
      expect(html.match(/<h1[ >]/g), p.route).toHaveLength(1);
      expect(html, p.route).toContain(`<h1>${p.h1}</h1>`);
      expect(html, p.route).toContain('class="eyebrow"');
      expect(html, p.route).toContain('class="panel page-section');
    }
  }, 30_000);

  it("About, Docs, FAQ, Litepaper and Method render in Chinese and Spanish with one H1 and the same sections", async () => {
    const H1 = {
      zh: { about: "关于 Pion", docs: "如何使用 Pion", faq: "常见问题", litepaper: "Pion 简要白皮书", method: "Pion 如何工作" },
      es: { about: "Acerca de Pion", docs: "Cómo usar Pion", faq: "Preguntas frecuentes", litepaper: "Litepaper de Pion", method: "Cómo funciona Pion" },
    } as const;
    const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]).filter((id) => !id.endsWith("-title"));
    for (const lang of ["zh", "es"] as const) {
      for (const [route, h1] of Object.entries(H1[lang])) {
        const html = await renderPage(route, lang);
        expect(html.match(/<h1[ >]/g), `${lang} ${route}`).toHaveLength(1);
        expect(html, `${lang} ${route}`).toContain(`<h1>${h1}</h1>`);
        // Same anchors as English, so links such as /docs#docs-token work in every language.
        expect(ids(html), `${lang} ${route}`).toEqual(ids(await renderPage(route)));
        const faqItems = (x: string) => x.match(/<details class="faq-item"/g)?.length;
        if (route === "faq") expect(faqItems(html), lang).toBe(faqItems(await renderPage("faq")));
      }
    }
  }, 30_000);

  it("Terms, Privacy and Disclaimer in Chinese and Spanish say that the English version applies", async () => {
    const NOTE = { zh: "以英文版本为准", es: "prevalece la versión en inglés" };
    for (const lang of ["zh", "es"] as const) {
      for (const route of ["terms", "privacy", "disclaimer"]) {
        const html = await renderPage(route, lang);
        expect(html, `${lang} ${route}`).toContain(NOTE[lang]);
        expect(html.match(/<h1[ >]/g), `${lang} ${route}`).toHaveLength(1);
      }
    }
    expect(await renderPage("privacy")).not.toContain("translation-note");
  });

  it("Privacy and Terms keep their last-updated line; FAQ keeps native accordions", async () => {
    for (const r of ["privacy", "terms"]) {
      const html = await renderPage(r);
      expect(html, r).toContain(`Last updated: ${LAST_UPDATED}`);
    }
    const faq = await renderPage("faq");
    expect(faq.match(/<details class="faq-item"/g)?.length).toBeGreaterThanOrEqual(10);
    expect(faq).toContain("<summary>");
  });

  it("Docs: a table of contents and collapsible sub-sections, the first one open", async () => {
    const { DOCS_TOC } = await import("@/app/page-content/docs");
    const html = await renderPage("docs");
    expect(html).toContain('class="toc"');
    for (const t of DOCS_TOC) expect(html, t.id).toContain(`href="#${t.id}"`);
    const details = [...html.matchAll(/<details class="panel page-section sub-section collapsible" id="([^"]+)"( open="")?/g)];
    expect(details.map((d) => d[1])).toEqual(DOCS_TOC.map((t) => t.id));
    expect(details.map((d) => Boolean(d[2]))).toEqual(DOCS_TOC.map((_, i) => i === 0));
    expect(read("app/page-content/toc.tsx")).toContain("Expand all");
  });

  it("Docs show values imported from the configuration", () => {
    const docs = read("app/page-content/docs.tsx");
    expect(docs).toContain(`from "@/lib/scoring/config"`);
    expect(docs).toContain("SC.age.maxPoints");
    expect(docs).toContain("CHAIN_ID");
  });

  it("Privacy imports its facts and shows the contact line only when an address is set", () => {
    const privacy = read("app/page-content/privacy.tsx");
    expect(privacy).toContain("This is a plain-language summary of how this site works.");
    for (const name of ["SESSION_COOKIE", "SESSION_TTL_SECONDS", "THEME_STORAGE_KEY", "MAX_FAILURES", "BLOCK_MS"]) {
      expect(privacy, name).toMatch(new RegExp(`import \\{[^}]*\\b${name}\\b`));
    }
    expect(privacy).toContain("{CONTACT_EMAIL && (");
    expect(CONTACT_EMAIL).toBe("pionagent@gmail.com");
    expect(read("app/page-content/terms.tsx")).toContain(`href="/disclaimer"`);
  });

  it("the Litepaper uses the same table of contents", () => {
    const text = read("app/page-content/litepaper.tsx");
    expect(text).toContain("<Toc items={SECTIONS}");
  });
});

describe("home page", () => {
  it("no longer holds the five sections or the section bar", () => {
    const page = read("app/[lang]/page.tsx");
    expect(page).not.toMatch(/page-content|SectionNav|AboutContent|DocsContent|FaqContent|PrivacyContent|TermsContent/);
    expect(page).toContain("<LatestLaunches lang={lang} />");
    expect(page).toContain("<StatCards lang={lang} />");
    expect(() => readFileSync(path.join(process.cwd(), "app/page-content/section-nav.tsx"))).toThrow();
  });

  it("has no inline link row above the footer; the footer columns hold every information page", () => {
    const page = read("app/[lang]/page.tsx");
    expect(page).not.toMatch(/page-links|PAGE_LINKS/);
    expect(read("app/globals.css")).not.toContain(".page-links");
    const footerHrefs = LINK_GROUPS.flatMap((g) => g.links.map((l) => l.href));
    for (const href of ["/about", "/docs", "/faq", "/litepaper", "/privacy", "/terms", "/disclaimer"]) expect(footerHrefs, href).toContain(href);
  });

  it("old anchors forward to the matching page; other hashes stay", () => {
    expect(pageForHash("#about")).toBe("/about");
    expect(pageForHash("#docs")).toBe("/docs");
    expect(pageForHash("#faq")).toBe("/faq");
    expect(pageForHash("#privacy")).toBe("/privacy");
    expect(pageForHash("#terms")).toBe("/terms");
    for (const h of ["", "#", "#launches", "#docs-factors", "#toString", "#constructor"]) expect(pageForHash(h), h).toBeNull();
    expect(read("app/[lang]/page.tsx")).toContain("<HashForward />");
    expect(read("app/hash-forward.tsx")).toContain("router.replace(page)");
  });
});

describe("redirects", () => {
  it("next.config.ts has no redirects for the five routes, which are real pages now", () => {
    const config = read("next.config.ts");
    expect(config).not.toMatch(/redirects|SECTION_REDIRECTS|destination/);
    for (const r of ["about", "docs", "faq", "privacy", "terms"]) expect(read(`app/[lang]/${r}/page.tsx`)).toMatch(/export default (async )?function/);
  });
});

describe("new text", () => {
  it("uses neutral wording and never implies a token or accounts beyond saying there are none", () => {
    const sources = [
      ...walk("app/page-content"),
      ...["about", "docs", "faq", "privacy", "terms"].map((r) => `app/[lang]/${r}/page.tsx`),
      "app/[lang]/litepaper/page.tsx",
      "app/[lang]/page.tsx",
      "app/hash-forward.tsx",
      "app/footer-links.tsx",
      "lib/site.ts",
    ];
    for (const f of sources) {
      const text = read(f);
      expect(text, f).not.toMatch(/\b(scam|rug|fraud|risky)/i);
      expect(text, f).not.toMatch(/\b(airdrop|presale|tokenomics|staking|sign up|create an account)/i);
    }
  });
});

describe("static pages", () => {
  it("each page has its title, a label and sections", () => {
    for (const [file, title] of [
      ["app/page-content/disclaimer.tsx", "Disclaimer"],
      ["app/page-content/forward-test.tsx", "Forward test"],
    ]) {
      const text = read(file);
      expect(text, file).toMatch(new RegExp(`title(: |=)"${title}"`));
      expect(text, file).toContain("<StaticPage");
      expect(text, file).toContain("<PageSection");
    }
  });

  it("the litepaper is its own page with an H1 and a title", () => {
    expect(read("app/[lang]/litepaper/page.tsx")).toContain(`title: "Litepaper"`);
    const text = read("app/page-content/litepaper.tsx");
    expect(text.match(/<h1>/g)).toHaveLength(1);
    expect(text).toContain("<Toc items={SECTIONS}");
  });

  it.each(["app/page-content/forward-test.tsx", "app/page-content/zh/forward-test.tsx", "app/page-content/es/forward-test.tsx"])("the forward-test page shows no numbers and reads no data (%s)", (file) => {
    const text = read(file);
    // Visible text only: no imports and no tag names (h2 is not a number).
    const body = text
      .split("\n")
      .filter((l) => !l.startsWith("import "))
      .join("\n")
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9]*/g, "<");
    expect(body).not.toMatch(/\d/);
    expect(text).not.toMatch(/node:fs|readFile|docs\/|\.cache|fetch\(/);
    if (!file.includes("/zh/") && !file.includes("/es/")) expect(text).toContain("Results will be published here once outcomes have been measured.");
  });

  it("the copyright year is computed, not written in", () => {
    const footer = read("app/site-footer.tsx");
    expect(footer).toContain("new Date().getFullYear()");
    expect(footer).not.toMatch(/20\d\d/);
  });
});

describe("share card", () => {
  it("has a 1200 x 630 card for every language, linked from the layout with an absolute base", () => {
    for (const lang of ["en", "zh", "es"]) expect(statSync(path.join(process.cwd(), `public/og/${lang}.jpg`)).size).toBeGreaterThan(10_000);
    const layout = readFileSync(path.join(process.cwd(), "app/[lang]/layout.tsx"), "utf8");
    expect(layout).toContain("url: `/og/${lang}.jpg`, width: 1200, height: 630");
    expect(layout).toContain('card: "summary_large_image"');
    expect(layout).toContain("metadataBase: new URL(SITE_URL)");
    expect(readFileSync(path.join(process.cwd(), "proxy.ts"), "utf8")).toContain("|og/)");
  });
});

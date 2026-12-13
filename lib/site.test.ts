import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONTACT_EMAIL, HEADER_LINKS, HOME_SECTIONS, isCurrentPath, LINK_GROUPS, SECTION_REDIRECTS, SOCIAL_LINKS, socialItems } from "@/lib/site";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");

describe("social links", () => {
  it("renders nothing while every link is empty (the shipped state)", () => {
    expect(SOCIAL_LINKS).toEqual({ x: "", telegram: "", github: "" });
    expect(socialItems()).toEqual([]);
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
    expect(footer).toContain("aria-label={s.label}");
    expect(footer).toContain("social.length > 0 &&");
  });
});

describe("navigation", () => {
  it("menu and footer groups list the expected pages, with home sections as /#anchors", () => {
    expect(LINK_GROUPS.map((g) => [g.title, g.links.map((l) => `${l.label} ${l.href}`)])).toEqual([
      ["Product", ["Check a wallet /", "Latest launches /#launches", "Docs /#docs", "Method /method", "Forward test /forward-test"]],
      [
        "Company",
        ["About /#about", "Litepaper /litepaper", "FAQ /#faq", "Privacy /#privacy", "Terms /#terms", "Disclaimer /disclaimer"],
      ],
    ]);
    expect(HEADER_LINKS.map((l) => l.href)).toEqual(["/", "/#docs", "/method", "/forward-test"]);
  });

  it("the mobile menu and the footer both render the link groups", () => {
    expect(read("app/site-header.tsx")).toContain("LINK_GROUPS.map");
    expect(read("app/footer-links.tsx")).toContain("LINK_GROUPS.map");
    expect(read("app/site-footer.tsx")).toContain("<FooterLinks />");
  });

  it("highlights the current page; a wallet report counts as Check a wallet", () => {
    expect(isCurrentPath("/", "/")).toBe(true);
    expect(isCurrentPath("/", "/wallet/0xab")).toBe(true);
    expect(isCurrentPath("/", "/method")).toBe(false);
    expect(isCurrentPath("/method", "/method")).toBe(true);
    expect(isCurrentPath("/litepaper", "/litepaper")).toBe(true);
    expect(isCurrentPath("/disclaimer", "/disclaimer-old")).toBe(false);
    expect(isCurrentPath("/disclaimer", "")).toBe(false);
    // Section anchors are highlighted by the section bar, not from the path.
    expect(isCurrentPath("/#docs", "/")).toBe(false);
  });
});

describe("home page sections", () => {
  const files: Record<string, string> = {
    about: "app/home-sections/about.tsx",
    docs: "app/home-sections/docs.tsx",
    faq: "app/home-sections/faq.tsx",
    privacy: "app/home-sections/privacy.tsx",
    terms: "app/home-sections/terms.tsx",
  };

  it("the five sections are in order, each with its id and an H2", () => {
    expect(HOME_SECTIONS.map((s) => s.id)).toEqual(["about", "docs", "faq", "privacy", "terms"]);
    const section = read("app/home-sections/section.tsx");
    expect(section).toContain("<section id={id}");
    expect(section).toContain("<h2 id={`${id}-title`}>");
    for (const id of HOME_SECTIONS.map((s) => s.id)) {
      expect(read(files[id]), id).toMatch(new RegExp(`<HomeSection\\s+id="${id}"`));
      expect(read(files[id]), id).toMatch(/title="[^"]+"/);
    }
  });

  it("the home page renders the sections in order after the hero, with the section bar", () => {
    const page = read("app/page.tsx");
    const order = ["</Hero>", "<SectionNav />", "<AboutSection />", "<DocsSection />", "<FaqSection />", "<PrivacySection />", "<TermsSection />"];
    const positions = order.map((t) => page.indexOf(t));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);
    // One H1 on the home page: the sections use H2 and H3 only.
    for (const f of Object.values(files)) expect(read(f), f).not.toContain("<h1");
  });

  it("the section bar links each section and the litepaper, and works without JavaScript", () => {
    const nav = read("app/home-sections/section-nav.tsx");
    expect(nav).toContain("HOME_SECTIONS.map");
    expect(nav).toContain("href={`#${s.id}`}");
    expect(nav).toContain("NAV.litepaper.href");
    expect(nav).toContain("IntersectionObserver");
  });

  it("the wallet report page does not render the sections", () => {
    expect(read("app/wallet/[address]/page.tsx")).not.toMatch(/home-sections|Section \/>/);
  });

  it("docs show values imported from the configuration", () => {
    const docs = read("app/home-sections/docs.tsx");
    expect(docs).toContain(`from "@/lib/scoring/config"`);
    expect(docs).toContain("SC.age.maxPoints");
    expect(docs).toContain("ELYSIUM_CHAIN_ID");
  });

  it("privacy and terms carry a last-updated line; privacy imports its facts", () => {
    for (const f of [files.privacy, files.terms, "app/litepaper/page.tsx"]) expect(read(f), f).toContain("<LastUpdated date={LAST_UPDATED} />");
    const privacy = read(files.privacy);
    expect(privacy).toContain("This is a plain-language summary of how this site works.");
    for (const name of ["SESSION_COOKIE", "SESSION_TTL_SECONDS", "THEME_STORAGE_KEY", "MAX_FAILURES", "BLOCK_MS"]) expect(privacy, name).toMatch(new RegExp(`import \\{[^}]*\\b${name}\\b`));
    expect(privacy).toContain("{CONTACT_EMAIL && (");
    expect(read(files.terms)).toContain(`href="/disclaimer"`);
  });

  it("the contact address ships empty, so no contact line is shown", () => {
    expect(CONTACT_EMAIL).toBe("");
  });
});

describe("redirects", () => {
  it("old page routes redirect permanently to the home page sections", () => {
    expect(SECTION_REDIRECTS).toEqual([
      { source: "/about", destination: "/#about" },
      { source: "/docs", destination: "/#docs" },
      { source: "/faq", destination: "/#faq" },
      { source: "/privacy", destination: "/#privacy" },
      { source: "/terms", destination: "/#terms" },
    ]);
    const config = read("next.config.ts");
    expect(config).toContain("SECTION_REDIRECTS.map((r) => ({ ...r, permanent: true }))");
  });

  it("the old pages no longer exist as routes", () => {
    for (const id of HOME_SECTIONS.map((s) => s.id)) {
      expect(() => readdirSync(path.join(process.cwd(), "app", id)), id).toThrow();
    }
  });
});

describe("new text", () => {
  it("uses neutral wording and never implies a token or accounts beyond saying there are none", () => {
    const sources = [
      ...readdirSync(path.join(process.cwd(), "app/home-sections")).map((f) => `app/home-sections/${f}`),
      "app/litepaper/page.tsx",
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
      ["app/disclaimer/page.tsx", "Disclaimer"],
      ["app/forward-test/page.tsx", "Forward test"],
    ]) {
      const text = read(file);
      expect(text, file).toContain(`title: "${title}"`);
      expect(text, file).toContain("<StaticPage");
      expect(text, file).toContain("<PageSection");
    }
  });

  it("the litepaper is its own page with an H1 and a title", () => {
    const text = read("app/litepaper/page.tsx");
    expect(text).toContain(`title: "Litepaper"`);
    expect(text.match(/<h1>/g)).toHaveLength(1);
    expect(text).toContain("litepaper-toc");
  });

  it("the forward-test page shows no numbers and reads no data", () => {
    const text = read("app/forward-test/page.tsx");
    // Visible text only: no imports and no tag names (h2 is not a number).
    const body = text
      .split("\n")
      .filter((l) => !l.startsWith("import "))
      .join("\n")
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9]*/g, "<");
    expect(body).not.toMatch(/\d/);
    expect(text).not.toMatch(/node:fs|readFile|docs\/|\.cache|fetch\(/);
    expect(text).toContain("Results will be published here once outcomes have been measured.");
  });

  it("the copyright year is computed, not written in", () => {
    const footer = read("app/site-footer.tsx");
    expect(footer).toContain("new Date().getFullYear()");
    expect(footer).not.toMatch(/20\d\d/);
  });
});

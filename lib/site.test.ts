import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FOOTER_COLUMNS, isCurrentPath, MENU_LINKS, SOCIAL_LINKS, socialItems } from "@/lib/site";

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
  it("menu and footer list the expected pages in order", () => {
    expect(MENU_LINKS.map((l) => l.label)).toEqual(["Check a wallet", "Method", "Forward test", "About", "Disclaimer"]);
    expect(FOOTER_COLUMNS.map((c) => [c.title, c.links.map((l) => l.label)])).toEqual([
      ["Product", ["Check a wallet", "Method", "Forward test"]],
      ["Company", ["About", "Disclaimer"]],
    ]);
  });

  it("highlights the current page; a wallet report counts as Check a wallet", () => {
    expect(isCurrentPath("/", "/")).toBe(true);
    expect(isCurrentPath("/", "/wallet/0xab")).toBe(true);
    expect(isCurrentPath("/", "/method")).toBe(false);
    expect(isCurrentPath("/method", "/method")).toBe(true);
    expect(isCurrentPath("/about", "/about-us")).toBe(false);
    expect(isCurrentPath("/about", "")).toBe(false);
  });
});

describe("static pages", () => {
  it("each page has its title, a label and sections", () => {
    for (const [file, title] of [
      ["app/about/page.tsx", "About"],
      ["app/disclaimer/page.tsx", "Disclaimer"],
      ["app/forward-test/page.tsx", "Forward test"],
    ]) {
      const text = read(file);
      expect(text, file).toContain(`title: "${title}"`);
      expect(text, file).toContain("<StaticPage");
      expect(text, file).toContain("<PageSection");
    }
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

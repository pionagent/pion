import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HASH_SCROLL_TOLERANCE_PX, HASH_SCROLL_WINDOW_MS, inPageTarget, isOffTarget, isSamePageTopLink, waitFor } from "@/lib/hash-nav";
import { activeBarItem, activeRailItem, groupLinks, homeSectionAt, isRailLinkCurrent, LAUNCHES_ID, RAIL_GROUPS, BAR_ITEMS, BAR_SHEETS } from "@/lib/rail";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const BASE = "https://pion.test/docs";

describe("hash links", () => {
  it("finds the page and element of same-site hash links", () => {
    expect(inPageTarget("/#launches", BASE)).toEqual({ path: "/", id: "launches" });
    expect(inPageTarget("/docs#docs-token", BASE)).toEqual({ path: "/docs", id: "docs-token" });
    expect(inPageTarget("#faq", BASE)).toEqual({ path: "/docs", id: "faq" });
    expect(inPageTarget("https://pion.test/#launches", BASE)).toEqual({ path: "/", id: "launches" });
    expect(inPageTarget("/#a%20b", BASE)).toEqual({ path: "/", id: "a b" });
  });

  it("ignores links without a hash, empty hashes, other sites and other schemes", () => {
    for (const href of ["/", "/docs", "/#", "#", "https://example.com/#launches", "mailto:a@b.c", "javascript:void(0)", "", null, undefined, "/#%E0%A4%A"]) {
      expect(inPageTarget(href, BASE), String(href)).toBeNull();
    }
  });

  it("a link to the page already shown, without a hash, goes to the top", () => {
    expect(isSamePageTopLink("/", "https://pion.test/#launches")).toBe(true);
    expect(isSamePageTopLink("/", "https://pion.test/")).toBe(true);
    expect(isSamePageTopLink("/docs", "https://pion.test/docs")).toBe(true);
    expect(isSamePageTopLink("/docs", "https://pion.test/")).toBe(false);
    expect(isSamePageTopLink("/#launches", "https://pion.test/")).toBe(false);
    expect(isSamePageTopLink("https://example.com/", "https://pion.test/")).toBe(false);
    expect(isSamePageTopLink(null, "https://pion.test/")).toBe(false);
  });

  it("scrolls again only when the target is off by more than the tolerance, and not past the page end", () => {
    expect(isOffTarget(24, 24, { atBottom: false })).toBe(false);
    expect(isOffTarget(24 + HASH_SCROLL_TOLERANCE_PX, 24, { atBottom: false })).toBe(false);
    expect(isOffTarget(102, 24, { atBottom: false })).toBe(true);
    expect(isOffTarget(-300, 24, { atBottom: false })).toBe(true);
    // Near the page end the target cannot reach the top: leave it.
    expect(isOffTarget(102, 24, { atBottom: true })).toBe(false);
    expect(isOffTarget(-300, 24, { atBottom: true })).toBe(true);
  });
});

describe("waiting for a target", () => {
  /** A fake clock: every frame is 16 ms. */
  function fakeScheduler() {
    let t = 0;
    const queue: (() => void)[] = [];
    return {
      frame: (cb: () => void) => queue.push(cb),
      now: () => t,
      runFrames(n: number) {
        for (let i = 0; i < n && queue.length; i++) {
          t += 16;
          queue.shift()!();
        }
      },
      get pending() {
        return queue.length;
      },
    };
  }

  it("resolves at once when the target is there", async () => {
    const s = fakeScheduler();
    await expect(waitFor(() => "el", { ...s, timeoutMs: 3000 })).resolves.toBe("el");
  });

  it("retries every frame until the target appears", async () => {
    const s = fakeScheduler();
    let calls = 0;
    const p = waitFor(() => (++calls >= 5 ? "el" : null), { ...s, timeoutMs: 3000 });
    s.runFrames(10);
    await expect(p).resolves.toBe("el");
    expect(calls).toBe(5);
    expect(s.pending).toBe(0);
  });

  it("gives up after the time limit, and when cancelled", async () => {
    const s = fakeScheduler();
    const p = waitFor(() => null, { ...s, timeoutMs: HASH_SCROLL_WINDOW_MS });
    s.runFrames(1000);
    await expect(p).resolves.toBeNull();
    expect(s.now()).toBeGreaterThanOrEqual(HASH_SCROLL_WINDOW_MS);
    expect(s.now()).toBeLessThan(HASH_SCROLL_WINDOW_MS + 32);

    const s2 = fakeScheduler();
    let stop = false;
    const p2 = waitFor(() => null, { ...s2, timeoutMs: 3000, cancelled: () => stop });
    s2.runFrames(3);
    stop = true;
    s2.runFrames(1);
    await expect(p2).resolves.toBeNull();
    expect(s2.pending).toBe(0);
  });
});

describe("rail and bar highlight on the home page", () => {
  it("the launches section counts as in view once its top reaches the upper 40% of the window", () => {
    expect(homeSectionAt(900, 900)).toBe("top");
    expect(homeSectionAt(361, 900)).toBe("top");
    expect(homeSectionAt(360, 900)).toBe("launches");
    expect(homeSectionAt(24, 900)).toBe("launches");
    expect(homeSectionAt(-2000, 900)).toBe("launches");
  });

  it("where the page is scrolled wins over the hash; the hash decides before the page is measured", () => {
    expect(activeRailItem("/", "", "launches")).toBe("launches");
    expect(activeRailItem("/", "#launches", "top")).toBe("home");
    expect(activeRailItem("/", "#launches", null)).toBe("launches");
    expect(activeRailItem("/", "", null)).toBe("home");
    expect(activeBarItem("/", "", "launches")).toBe("launches");
    expect(activeBarItem("/", "#launches", "top")).toBe("home");
    // Elsewhere the home section plays no part.
    expect(activeRailItem("/docs", "", "launches")).toBe("learn");
  });

  it("the flyout's current link follows the same rule", () => {
    expect(isRailLinkCurrent("/#launches", "/", "", "launches")).toBe(true);
    expect(isRailLinkCurrent("/#launches", "/", "#launches", "top")).toBe(false);
    expect(isRailLinkCurrent("/", "/", "#launches", "top")).toBe(true);
    expect(isRailLinkCurrent("/", "/", "", "launches")).toBe(false);
    expect(isRailLinkCurrent("/#launches", "/docs", "#launches", null)).toBe(false);
  });
});

describe("wiring", () => {
  it("every hash link in the rail and the bar points at an id that the home page always renders", () => {
    const hashLinks = [...RAIL_GROUPS.flatMap(groupLinks), ...BAR_ITEMS.flatMap((i) => (i.href ? [{ href: i.href }] : [])), ...Object.values(BAR_SHEETS).flatMap((s) => s.sections.flatMap((x) => x.links))]
      .map((l) => l.href)
      .filter((h) => h.includes("#"));
    expect(new Set(hashLinks)).toEqual(new Set([`/#${LAUNCHES_ID}`]));
    const page = read("app/[lang]/page.tsx");
    // A stable wrapper outside Suspense, so the target exists while the list loads or when it is unavailable.
    expect(page).toMatch(/<div id=\{LAUNCHES_ID\} className="launches-anchor">\s*<Suspense fallback=\{<LatestLaunchesView/);
    expect(read("app/explorer/home-explorer.tsx")).not.toContain('id="launches"');
  });

  it("the hash scroller is mounted once for every page and only reacts to clicks and fresh loads", () => {
    expect(read("app/[lang]/layout.tsx")).toContain("<HashScroll />");
    const src = read("app/explorer/hash-scroll.tsx");
    expect(src).toContain('document.addEventListener("click", onClick, true)');
    expect(src).toContain('nav.type === "navigate"');
    expect(src).not.toContain("popstate");
    expect(src).toContain('"(prefers-reduced-motion: reduce)"');
  });

  it("following any rail icon or flyout link, or any sheet link, closes what is open", () => {
    const rail = read("app/explorer/side-rail.tsx");
    expect(rail).toMatch(/onClick=\{\(\) => \{\s*\/\/[^\n]*\n\s*hide\(\);\s*followed\(href\);/);
    expect(rail).toMatch(/onFollow=\{\(href\) => \{\s*followed\(href\);\s*hide\(\);/);
    expect(rail).not.toContain("show(g.id, pathOf(href))");
    const bar = read("app/explorer/bottom-bar.tsx");
    expect(bar).toContain("onClick={closeAll}");
  });
});

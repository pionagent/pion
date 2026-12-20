import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SkeletonGhost, useArrival, useArrivalGhost, useScoreArrival } from "@/app/motion/arrival";
import CountUp from "@/app/motion/count-up";
import Reveal from "@/app/motion/reveal";
import ScrollEffects from "@/app/motion/scroll-effects";
import {
  ARRIVAL_FACT_STAGGER_MS,
  ARRIVAL_KEYFRAMES,
  ARRIVAL_LATE_GAP_MS,
  ARRIVAL_ROW_SELECTOR,
  ARRIVAL_ROW_STAGGER_MS,
  ARRIVAL_SECTION_STAGGER_MS,
  ARRIVAL_SKIP_SELECTOR,
  ARRIVAL_STAGGER_MAX,
  arrivalDelays,
  arrivalPlan,
  arrivalStep,
  arrivalTiming,
  BAR_KEYFRAMES,
  COUNT_MS,
  countKindOf,
  GHOST_MS,
  pillDelayMs,
  POP_KEYFRAMES,
  RING_LENGTH,
  RING_RADIUS,
  ringKeyframes,
  ringOffset,
  sectionDelayMs,
  staggerMs,
  BOARD_MAX_RISE_PX,
  BOARD_MIN_OPACITY,
  BOARD_RANGE_PX,
  boardState,
  canCount,
  countFrameText,
  countPlan,
  countValueAt,
  createOnce,
  easeOutCubic,
  formatCountFrame,
  HEADER_COMPACT_AT,
  HEADER_EXPAND_AT,
  nextCompact,
  pinnedHeight,
  REVEAL_DISTANCE_PX,
  REVEAL_KEYFRAMES,
  REVEAL_MS,
  REVEAL_SELECTOR,
  revealDelayMs,
  revealTiming,
  REVEAL_STAGGER_MAX,
  REVEAL_STAGGER_MS,
  scrollProgress,
  startsHidden,
} from "@/lib/motion";
import { formatBlockNumber, formatGwei, formatSeconds } from "@/lib/ui/explorer-format";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const css = () => read("app/globals.css");

describe("counting numbers", () => {
  it("eases from 0 to 1, clamped, fast first", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(2)).toBe(1);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875);
    for (let t = 0; t < 1; t += 0.05) expect(easeOutCubic(t + 0.05)).toBeGreaterThanOrEqual(easeOutCubic(t));
  });

  it("intermediate values rise steadily and never pass the target", () => {
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = countValueAt(24_493_708, i / 100, "int");
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeLessThanOrEqual(24_493_708);
      expect(Number.isInteger(v)).toBe(true);
      prev = v;
    }
    expect(countValueAt(0.5, 0.5, "fixed2")).toBe(0.44);
    expect(countValueAt(1.0, 0.3, "fixed1")).toBe(0.7);
  });

  it("frames use the same style as the final value, and the last frame is the exact final text", () => {
    expect(formatCountFrame(12345, "int")).toBe("12,345");
    expect(formatCountFrame(0.1, "fixed1")).toBe("0.1");
    expect(formatCountFrame(1234.5, "fixed2")).toBe("1,234.50");
    // Same formatters as the stat cards for the final values.
    expect(formatCountFrame(24_493_708, "int")).toBe(formatBlockNumber(24_493_708));
    expect(formatCountFrame(0.1, "fixed1")).toBe(formatSeconds(0.1));
    expect(formatCountFrame(0.5, "fixed2")).toBe(formatGwei(BigInt(500_000_000)));
    expect(formatCountFrame(1234.56, "fixed2")).toBe(formatGwei(BigInt("1234560000000")));
    for (const [n, final] of [
      [24_493_708, "24,493,708"],
      [1000, "1,000+"],
      [0.5, "0.50"],
      [87, "87"],
    ] as const) {
      expect(countFrameText(n, final, 1, "int")).toBe(final);
      expect(countFrameText(n, final, 1.4, "int")).toBe(final);
    }
    expect(countFrameText(1000, "1,000+", 0, "int")).toBe("0");
  });

  it("only plain numbers count; anything else shows as it is", () => {
    expect(canCount(24_493_708, "24,493,708")).toBe(true);
    expect(canCount(1000, "1,000+")).toBe(true);
    expect(canCount(0.5, "0.50")).toBe(true);
    expect(canCount(0.004, "<0.01")).toBe(false);
    expect(canCount(0, "0")).toBe(false);
    expect(canCount(null, "—")).toBe(false);
    expect(canCount(Number.NaN, "1")).toBe(false);
  });

  it("reduced motion shows the final value at once; server HTML already on screen is never reset to 0", () => {
    const base = { reducedMotion: false, hydrated: false, inViewAtMount: true, canCount: true };
    expect(countPlan({ ...base, reducedMotion: true })).toBe("final");
    expect(countPlan({ ...base, reducedMotion: true, inViewAtMount: false })).toBe("final");
    expect(countPlan({ ...base, hydrated: true })).toBe("final");
    expect(countPlan({ ...base, hydrated: true, inViewAtMount: false })).toBe("on-enter");
    expect(countPlan(base)).toBe("now");
    expect(countPlan({ ...base, inViewAtMount: false })).toBe("on-enter");
    expect(countPlan({ ...base, canCount: false })).toBe("final");
  });

  it("renders the final text without JavaScript, sized by the final text, with one accessible copy", () => {
    const html = renderToStaticMarkup(createElement(CountUp, { value: 1000, final: "1,000+" }));
    expect(html).toBe(
      '<span class="count-up"><span class="count-up-size" aria-hidden="true">1,000+</span><span class="count-up-live" aria-hidden="true">1,000+</span><span class="visually-hidden">1,000+</span></span>',
    );
    expect(css()).toMatch(/\.count-up \{\s*display: inline-grid;\s*justify-items: end;\s*font-variant-numeric: tabular-nums;/);
  });
});

describe("reveal on scroll", () => {
  it("never hides what is already on screen", () => {
    expect(startsHidden(100, 900)).toBe(false);
    expect(startsHidden(900, 900)).toBe(false);
    expect(startsHidden(-400, 900)).toBe(false);
    expect(startsHidden(901, 900)).toBe(true);
  });

  it("staggers a group a little, up to a cap", () => {
    expect(revealDelayMs(0)).toBe(0);
    expect(revealDelayMs(1)).toBe(REVEAL_STAGGER_MS);
    expect(revealDelayMs(99)).toBe(REVEAL_STAGGER_MAX * REVEAL_STAGGER_MS);
    expect(revealDelayMs(-3)).toBe(0);
    expect(revealDelayMs(99)).toBeLessThanOrEqual(300);
  });

  it("animates each element once", () => {
    const once = createOnce<object>();
    const a = {};
    const b = {};
    expect(once(a)).toBe(true);
    expect(once(a)).toBe(false);
    expect(once(b)).toBe(true);
    expect(once(a)).toBe(false);
  });

  it("covers cards, sections, page blocks and footer columns, but never the anchors that are measured", () => {
    for (const sel of [".stat-card", ".chart-card", ".launches", ".page-section", ".footer-col"]) expect(REVEAL_SELECTOR).toContain(sel);
    // Report sections come in when their data arrives instead (not twice).
    expect(REVEAL_SELECTOR).not.toContain(".section");
    for (const sel of ["#launches", ".launches-anchor", ".report-anchor", ".report-head", ".tabs", ".top-chrome"]) expect(REVEAL_SELECTOR).not.toContain(sel);
  });

  it("moves only opacity and transform, from a little lower to the element's own place", () => {
    expect(REVEAL_KEYFRAMES).toEqual([
      { opacity: 0, transform: `translate3d(0, ${REVEAL_DISTANCE_PX}px, 0)` },
      { opacity: 1, transform: "translate3d(0, 0, 0)" },
    ]);
    for (const k of REVEAL_KEYFRAMES) expect(Object.keys(k).sort()).toEqual(["opacity", "transform"]);
    expect(revealTiming()).toMatchObject({ duration: REVEAL_MS, delay: 0, fill: "both" });
    expect(revealTiming(140).delay).toBe(140);
    expect(revealTiming(-5).delay).toBe(0);
  });

  // Regression: streamed Suspense content is in the DOM before React hydrates it. A class added to it then
  // ("reveal-pending") made React report "attributes of the server rendered HTML didn't match the client".
  it("never changes an attribute of the elements it reveals (hydration safe), and skips under reduced motion", () => {
    const src = read("app/motion/reveal.tsx");
    for (const banned of ["classList", ".style", "setAttribute", "removeAttribute", "className", "dataset", "toggleAttribute"]) {
      expect(src.includes(banned), banned).toBe(false);
    }
    expect(src).toContain("el.animate(REVEAL_KEYFRAMES, revealTiming())");
    expect(src).toContain('"(prefers-reduced-motion: reduce)"');
    expect(css()).not.toMatch(/\.reveal-(pending|in)\b/);
  });
});

describe("shrinking header", () => {
  it("compacts past a small scroll and returns at the top, with a gap so it does not flicker", () => {
    expect(nextCompact(0, false)).toBe(false);
    expect(nextCompact(HEADER_COMPACT_AT, false)).toBe(false);
    expect(nextCompact(HEADER_COMPACT_AT + 1, false)).toBe(true);
    // Between the two thresholds it keeps its state.
    expect(nextCompact(30, true)).toBe(true);
    expect(nextCompact(30, false)).toBe(false);
    expect(nextCompact(HEADER_EXPAND_AT, true)).toBe(false);
    expect(HEADER_EXPAND_AT).toBeLessThan(HEADER_COMPACT_AT);
  });

  it("keeps the sticky tabs and every scroll offset clear of the compact header", () => {
    const c = css();
    expect(c).toContain("--chrome-pin: 0px;");
    expect(c).toMatch(/html\.chrome-pinned \{\s*--chrome-pin: 28px;/);
    expect(c).toMatch(/html\.chrome-pinned \{\s*--chrome-pin: 51px;/);
    // 36px status bar - 8px slide = 28px; 36px + 55px header - 40px slide = 51px.
    expect(c).toContain("--chrome-shift: 8px;");
    expect(c).toContain("--chrome-shift: 40px;");
    expect(pinnedHeight(91, 40)).toBe(51);
    expect(pinnedHeight(36, 8)).toBe(28);
    expect(pinnedHeight(20, 40)).toBe(0);
    expect(c).toMatch(/\[id\] \{\s*scroll-margin-top: calc\(var\(--chrome-pin\) \+ 24px\);/);
    expect(c).toMatch(/\.tabs \{\s*position: sticky;\s*top: calc\(var\(--chrome-pin\) \+ 10px\);/);
    expect(c).toMatch(/\.report-anchor \{\s*scroll-margin-top: calc\(var\(--chrome-pin\) \+ 16px\);/);
    // Pinned only after JavaScript runs; compact is a transform, so the layout never changes.
    expect(c).toMatch(/html\.chrome-pinned \.top-chrome \{\s*position: sticky;/);
    expect(c).toMatch(/\.top-chrome\.compact \{\s*transform: translate3d\(0, calc\(-1 \* var\(--chrome-shift\)\), 0\);\s*\}/);
  });

  it("the layout wraps the status bar and header, and keeps the logo exactly as it was", () => {
    const layout = read("app/[lang]/layout.tsx");
    expect(layout).toMatch(/<div className="top-chrome">\s*\{[^}]*\}\s*<Suspense fallback=\{<StatusBarView/);
    expect(layout).toContain("<Reveal />");
    expect(layout).toContain("<ScrollEffects />");
    expect(layout).toContain('<Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />');
  });
});

describe("moving chessboard", () => {
  it("clamps scroll progress to [0, 1]", () => {
    expect(scrollProgress(-50, 1200)).toBe(0);
    expect(scrollProgress(600, 1200)).toBe(0.5);
    expect(scrollProgress(99999, 1200)).toBe(1);
    expect(scrollProgress(100, 0)).toBe(0);
    expect(scrollProgress(Number.NaN, 1200)).toBe(0);
  });

  it("rises slowly (a fifth of the scroll) and fades a little, never past the limits", () => {
    expect(boardState(0)).toEqual({ shift: 0, opacity: 1 });
    expect(Object.is(boardState(0).shift, 0)).toBe(true);
    expect(boardState(BOARD_RANGE_PX / 2)).toEqual({ shift: -BOARD_MAX_RISE_PX / 2, opacity: 1 - (1 - BOARD_MIN_OPACITY) / 2 });
    expect(boardState(1e6)).toEqual({ shift: -BOARD_MAX_RISE_PX, opacity: BOARD_MIN_OPACITY });
    expect(BOARD_MAX_RISE_PX / BOARD_RANGE_PX).toBeCloseTo(0.2);
    for (let y = 0; y <= 3000; y += 50) expect(-boardState(y).shift).toBeLessThanOrEqual(BOARD_MAX_RISE_PX);
  });

  it("the board is fixed to the window and its stage has room for the full rise (no gap at the bottom)", () => {
    const c = css();
    expect(c).toMatch(/\.bg-layer \{\s*position: fixed;\s*top: 0;\s*left: 0;\s*right: 0;\s*height: 100vh;\s*height: 100lvh;/);
    expect(c).toContain(`--board-rise: ${BOARD_MAX_RISE_PX}px;`);
    expect(c).toMatch(/\.bg-stage \{[^}]*height: calc\(100% \+ var\(--board-rise\) \+ 40px\);/);
    // The vignette never goes fully transparent, so the board shows down to the bottom edge.
    const mask = c.match(/\.bg-stage \{[^}]*?\n\s*mask-image: ([^;]+);/)?.[1] ?? "";
    expect(mask).toContain("radial-gradient");
    expect(mask).not.toContain("transparent");
  });

  it("keeps the drift and the board itself; moves only the stage, by transform and opacity", () => {
    const c = css();
    expect(c).toContain("animation: board-drift 18s linear infinite;");
    expect(c).toMatch(/\.bg-stage \{\s*transform: translate3d\(0, var\(--board-shift, 0px\), 0\);\s*opacity: var\(--board-opacity, 1\);\s*\}/);
    expect(c).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.bg-stage \{\s*transform: none;/);
    expect(read("app/motion/scroll-effects.tsx")).toContain("{ passive: true }");
  });
});

describe("wording", () => {
  it("new files use no forbidden word", () => {
    for (const f of ["lib/motion.ts", "app/motion/count-up.tsx", "app/motion/reveal.tsx", "app/motion/scroll-effects.tsx"]) {
      expect(read(f).match(/scam|rug|fraud|risky/i)?.[0], f).toBeUndefined();
    }
  });
});

// Hydration: what a component renders must not depend on the browser, so the server HTML and the first client
// render are identical. Browser reads and DOM writes belong in effects only, which run after hydration.
/** The source without comments and without every useEffect / useLayoutEffect call (matching parentheses). */
function withoutEffects(src: string): string {
  // Comments first (they mention the window freely).
  let out = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (;;) {
    const m = /use(Layout)?Effect\(/.exec(out);
    if (!m) return out;
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < out.length; end++) {
      if (out[end] === "(") depth++;
      else if (out[end] === ")" && --depth === 0) break;
    }
    out = out.slice(0, m.index) + out.slice(end + 1);
  }
}

describe("hydration: the first client render equals the server render", () => {
  const files = ["app/motion/count-up.tsx", "app/motion/reveal.tsx", "app/motion/scroll-effects.tsx", "app/motion/arrival.tsx"];

  it("the effect stripper removes whole effect calls", () => {
    expect(withoutEffects('a(); useEffect(() => { f("(x)"); }, []); b();')).toBe("a(); ; b();");
    expect(withoutEffects("useLayoutEffect(() => g(h()), [x]);c")).toBe(";c");
  });

  it.each(files)("%s reads the browser and writes the DOM only inside effects", (f) => {
    let render = withoutEffects(read(f));
    if (f.endsWith("arrival.tsx")) {
      // Its DOM helpers sit above the hooks and run only from the hooks' effects: the render code (the exported
      // hooks and the ghost, without their effects) must not call any of them.
      const start = render.indexOf("export function");
      for (const helper of ["canAnimate", "reducedMotion", "onScreen", "release", "enqueue", "arrivalUnits", "holdArrival", "schedule"]) {
        expect(render.slice(start).match(new RegExp(`\\b${helper}\\(`))?.[0], helper).toBeUndefined();
      }
      render = render.slice(start);
    }
    const browser = /\b(window|document|localStorage|sessionStorage|matchMedia|IntersectionObserver|MutationObserver|innerHeight|scrollY|getBoundingClientRect|requestAnimationFrame|navigator)\b/;
    const writes = /classList|\.style\b|setAttribute|textContent|\.animate\(/;
    expect(render.match(browser)?.[0], f).toBeUndefined();
    expect(render.match(writes)?.[0], f).toBeUndefined();
  });

  it("the layout-wide effects render nothing, so they add no markup to hydrate", () => {
    expect(renderToStaticMarkup(createElement(Reveal))).toBe("");
    expect(renderToStaticMarkup(createElement(ScrollEffects))).toBe("");
  });

  it("a count shows its final text in the server HTML (the first client render is the same)", () => {
    const html = renderToStaticMarkup(createElement(CountUp, { value: 1234, final: "1,234" }));
    expect(html).toBe(
      '<span class="count-up"><span class="count-up-size" aria-hidden="true">1,234</span>' +
        '<span class="count-up-live" aria-hidden="true">1,234</span><span class="visually-hidden">1,234</span></span>',
    );
    expect(html).not.toMatch(/>0</);
    expect(html).not.toContain("motion-wait");
  });

  it("arrival hooks add nothing while rendering: no class, style or ghost before the data arrives", () => {
    function Probe() {
      const score = useScoreArrival<HTMLDivElement>(72);
      const section = useArrival<HTMLElement>(false);
      const ghost = useArrivalGhost(false);
      return createElement("section", { ref: section, className: "section" }, createElement("div", { ref: score, className: "score-layout" }), ghost && createElement(SkeletonGhost));
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<section class="section"><div class="score-layout"></div></section>');
  });
});

describe("data arrival on the report pages", () => {
  it("staggers rows in page order, facts a little shorter, capped for long tables", () => {
    expect(arrivalDelays(["block", "row", "row"])).toEqual([0, ARRIVAL_ROW_STAGGER_MS, 2 * ARRIVAL_ROW_STAGGER_MS]);
    expect(arrivalDelays(["fact", "fact", "fact"])).toEqual([0, ARRIVAL_FACT_STAGGER_MS, 2 * ARRIVAL_FACT_STAGGER_MS]);
    const long = arrivalDelays(new Array(60).fill("row"));
    expect(Math.max(...long)).toBe(ARRIVAL_STAGGER_MAX * ARRIVAL_ROW_STAGGER_MS);
    expect(Math.max(...long)).toBeLessThanOrEqual(600);
    for (let i = 1; i < long.length; i++) expect(long[i]).toBeGreaterThanOrEqual(long[i - 1]);
    // Every stagger step is a short one.
    for (const step of [ARRIVAL_ROW_STAGGER_MS, ARRIVAL_FACT_STAGGER_MS, ARRIVAL_SECTION_STAGGER_MS]) {
      expect(step).toBeGreaterThanOrEqual(50);
      expect(step).toBeLessThanOrEqual(80);
    }
  });

  it("badges and the holders headline come in after the rest of their section", () => {
    const d = arrivalDelays(["late", "block", "row", "row", "late"]);
    const lastOther = Math.max(d[1], d[2], d[3]);
    expect(d[0]).toBe(lastOther + ARRIVAL_LATE_GAP_MS);
    expect(d[4]).toBe(lastOther + ARRIVAL_LATE_GAP_MS + ARRIVAL_ROW_STAGGER_MS);
    expect(arrivalDelays(["late"])).toEqual([0]);
    expect(arrivalDelays([])).toEqual([]);
  });

  it("sections whose data arrives together follow each other, a short step apart", () => {
    expect([0, 1, 2].map(sectionDelayMs)).toEqual([0, ARRIVAL_SECTION_STAGGER_MS, 2 * ARRIVAL_SECTION_STAGGER_MS]);
    expect(sectionDelayMs(50)).toBe(sectionDelayMs(4));
    expect(sectionDelayMs(-1)).toBe(0);
    expect(staggerMs(2, 60)).toBe(120);
    expect(staggerMs(99, 60)).toBe(ARRIVAL_STAGGER_MAX * 60);
  });

  it("plays once per load: not again on a refresh, a tab jump or a revalidation", () => {
    let state = { start: false, done: false };
    const seen: boolean[] = [];
    for (const ready of [false, false, true, true, false, true]) {
      state = arrivalStep(state.done, ready);
      seen.push(state.start);
    }
    expect(seen).toEqual([false, false, true, false, false, false]);
    // A new address mounts a new report: a fresh start.
    expect(arrivalStep(false, true)).toEqual({ start: true, done: true });
  });

  it("reduced motion or no animation support: nothing plays, final content at once", () => {
    expect(arrivalPlan({ reducedMotion: true, supported: true, inView: true })).toBe("skip");
    expect(arrivalPlan({ reducedMotion: true, supported: true, inView: false })).toBe("skip");
    expect(arrivalPlan({ reducedMotion: false, supported: false, inView: true })).toBe("skip");
    expect(arrivalPlan({ reducedMotion: false, supported: true, inView: true })).toBe("now");
    expect(arrivalPlan({ reducedMotion: false, supported: true, inView: false })).toBe("on-enter");
    expect(arrivalPlan({ reducedMotion: false, supported: true, inView: true, whenInView: false })).toBe("skip");
    expect(arrivalPlan({ reducedMotion: false, supported: true, inView: false, whenInView: false })).toBe("on-enter");
    const c = css();
    expect(c).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.skeleton-ghost,\s*\.status-ghost \{\s*display: none;/);
    expect(read("app/motion/arrival.tsx")).toContain('"(prefers-reduced-motion: reduce)"');
  });

  it("moves only opacity and transform, small distances, 300-600ms", () => {
    for (const kf of [...Object.values(ARRIVAL_KEYFRAMES), POP_KEYFRAMES, BAR_KEYFRAMES]) {
      for (const frame of kf) for (const k of Object.keys(frame)) expect(["opacity", "transform"]).toContain(k);
    }
    for (const kf of Object.values(ARRIVAL_KEYFRAMES)) expect(String(kf[0].transform)).toMatch(/translate3d\(0, (6|10)px, 0\)/);
    const t = arrivalTiming(420, 70);
    expect(t).toMatchObject({ duration: 420, delay: 70, fill: "both" });
    expect(arrivalTiming(320, -5).delay).toBe(0);
    for (const ms of [GHOST_MS, 320, 420, 300, 600]) {
      expect(ms).toBeGreaterThanOrEqual(300);
      expect(ms).toBeLessThanOrEqual(600);
    }
    // The placeholder's CSS fade lasts as long as the hook keeps it.
    expect(css()).toMatch(/\.skeleton-ghost \{[^}]*animation: ghost-out 320ms ease-out both;/);
    expect(GHOST_MS).toBe(320);
  });

  it("ring dash math: empty at 0, full at 100, clamped", () => {
    expect(RING_LENGTH).toBeCloseTo(2 * Math.PI * RING_RADIUS);
    expect(ringOffset(0)).toBeCloseTo(RING_LENGTH);
    expect(ringOffset(100)).toBe(0);
    expect(ringOffset(50)).toBeCloseTo(RING_LENGTH / 2);
    expect(ringOffset(150)).toBe(0);
    expect(ringOffset(-3)).toBeCloseTo(RING_LENGTH);
    expect(ringOffset(Number.NaN)).toBeCloseTo(RING_LENGTH);
    const kf = ringKeyframes(69);
    expect(kf).toEqual([{ strokeDashoffset: String(RING_LENGTH) }, { strokeDashoffset: String(ringOffset(69)) }]);
    // The pills pop once the ring has filled (it fills as long as the number counts).
    expect(pillDelayMs(0)).toBe(COUNT_MS);
    expect(pillDelayMs(1)).toBe(COUNT_MS + ARRIVAL_ROW_STAGGER_MS);
  });

  it("factor points count with the count-up of the score, ending on the exact text", () => {
    expect(countKindOf("12")).toBe("int");
    expect(countKindOf("12.5")).toBe("fixed1");
    expect(countKindOf("7.25")).toBe("fixed2");
    for (const [value, text] of [[12, "12"], [12.5, "12.5"], [7.25, "7.25"]] as const) {
      const kind = countKindOf(text);
      expect(canCount(value, text)).toBe(true);
      expect(countFrameText(value, text, 1, kind)).toBe(text);
      expect(countFrameText(value, text, 0, kind)).toBe(formatCountFrame(0, kind));
    }
    // Zero points: nothing to count, shown as is.
    expect(canCount(0, "0")).toBe(false);
  });

  it("rows, facts and tables are covered; the section heading and the measured anchors never move", () => {
    for (const sel of [".facts > div", ".factor", ".launch", ".token-table tr", ".limits li", ".score-bar"]) expect(ARRIVAL_ROW_SELECTOR).toContain(sel);
    expect(ARRIVAL_SKIP_SELECTOR).toContain(".section-head");
    const src = read("app/motion/arrival.tsx");
    for (const banned of ["classList.add", "classList.remove", "classList.toggle", ".style.", "setAttribute", "removeAttribute"]) {
      expect(src.includes(banned), banned).toBe(false);
    }
  });
});

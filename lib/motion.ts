// Pure logic for the scroll animations (app/motion/*). No DOM. Every effect animates only transform and opacity,
// starts only after JavaScript has run (content is fully visible without it) and is off under reduced motion.

// ---- Reveal on scroll ----------------------------------------------------------------------------------------

/**
 * What fades in and slides up as it enters the window: cards, page blocks and footer columns. Not the report
 * sections: their content comes in when its data arrives (data arrival, below), also when that is off screen.
 */
export const REVEAL_SELECTOR = [
  ".stat-card",
  ".chart-card",
  ".launches",
  ".page-section",
  ".footer-brand",
  ".footer-col",
].join(", ");

/** Slide distance and duration of the reveal (REVEAL_KEYFRAMES, revealTiming). */
export const REVEAL_DISTANCE_PX = 16;
export const REVEAL_MS = 480;
/** Delay between items revealed together, and the most items that get a growing delay. */
export const REVEAL_STAGGER_MS = 70;
export const REVEAL_STAGGER_MAX = 4;

/**
 * True when an element may be hidden to reveal it later: only below the fold. Anything already in (or above) the
 * window when the page loads is left as it is, so nothing on screen ever disappears.
 */
export function startsHidden(rectTop: number, viewportHeight: number): boolean {
  return rectTop > viewportHeight;
}

/** The delay for the i-th element of one batch of reveals (a row of cards comes in one after another). */
export function revealDelayMs(index: number): number {
  return Math.min(Math.max(0, index), REVEAL_STAGGER_MAX) * REVEAL_STAGGER_MS;
}

/**
 * The reveal as Web Animations keyframes: from slightly lower and transparent to the element's own place. Played
 * with element.animate(), never through a class or an inline style, so the element's attributes stay exactly as
 * the server rendered them (React compares attributes when it hydrates streamed content, and a class added before
 * that would be reported as a hydration mismatch).
 */
export const REVEAL_KEYFRAMES: Keyframe[] = [
  { opacity: 0, transform: `translate3d(0, ${REVEAL_DISTANCE_PX}px, 0)` },
  { opacity: 1, transform: "translate3d(0, 0, 0)" },
];

/** The timing for one reveal. fill "both" holds the hidden first frame while the animation waits (paused). */
export function revealTiming(delayMs = 0): KeyframeAnimationOptions {
  return { duration: REVEAL_MS, delay: Math.max(0, delayMs), easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" };
}

/**
 * Tracks which elements have been handled, so each is animated once: a section whose content refreshes, or that
 * leaves and enters the window again, is not animated again.
 */
export function createOnce<T extends object>() {
  const seen = new WeakSet<T>();
  return (item: T): boolean => {
    if (seen.has(item)) return false;
    seen.add(item);
    return true;
  };
}

// ---- Counting numbers ----------------------------------------------------------------------------------------

export const COUNT_MS = 900;

/** Fast start, gentle stop. t in [0, 1]. */
export function easeOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - (1 - c) ** 3;
}

/** How intermediate values are written; the last frame always shows the exact final text instead. */
export type CountKind = "int" | "fixed1" | "fixed2";

const DECIMALS: Record<CountKind, number> = { int: 0, fixed1: 1, fixed2: 2 };

/** The value shown at time t (0..1) of a count from 0 to `target`: eased, rounded to the kind's decimals. */
export function countValueAt(target: number, t: number, kind: CountKind): number {
  const f = 10 ** DECIMALS[kind];
  return Math.round(target * easeOutCubic(t) * f) / f;
}

/** An intermediate frame, in the same style as the final value ("12,345", "0.4", "1,234.50"). */
export function formatCountFrame(value: number, kind: CountKind): string {
  const d = DECIMALS[kind];
  return value.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** The text of one frame: the exact final text at the end (t >= 1), otherwise the eased intermediate value. */
export function countFrameText(target: number, final: string, t: number, kind: CountKind): string {
  return t >= 1 ? final : formatCountFrame(countValueAt(target, t, kind), kind);
}

/** Can this value count up at all? Not for text that is not a plain number of that kind ("<0.01", "—"). */
export function canCount(target: number | null | undefined, final: string): target is number {
  return typeof target === "number" && Number.isFinite(target) && target > 0 && /^[\d,]+(\.\d+)?\+?$/.test(final);
}

/**
 * When a number counts up. Reduced motion: never (the final value shows at once). A value the server already
 * rendered on screen (hydrated in view): never, so it does not jump back to 0. Otherwise as soon as it is in
 * the window: at once when it is mounted there, or when it scrolls in.
 */
export type CountPlan = "final" | "now" | "on-enter";
export function countPlan(o: { reducedMotion: boolean; hydrated: boolean; inViewAtMount: boolean; canCount: boolean }): CountPlan {
  if (o.reducedMotion || !o.canCount) return "final";
  if (!o.inViewAtMount) return "on-enter";
  return o.hydrated ? "final" : "now";
}

// ---- Shrinking header ----------------------------------------------------------------------------------------

/** The header compacts past COMPACT_AT px of scroll and returns below EXPAND_AT (a gap, so it never flickers). */
export const HEADER_COMPACT_AT = 48;
export const HEADER_EXPAND_AT = 16;

/** The header height that stays visible when compact (what offsets must keep clear), in whole pixels. */
export function pinnedHeight(chromeHeight: number, shift: number): number {
  return Math.max(0, Math.round(chromeHeight - shift));
}

export function nextCompact(scrollY: number, compact: boolean): boolean {
  if (compact) return scrollY > HEADER_EXPAND_AT;
  return scrollY > HEADER_COMPACT_AT;
}

// ---- Chessboard drift with scroll ----------------------------------------------------------------------------

/**
 * The board is fixed to the window (globals.css .bg-layer). Over the first BOARD_RANGE_PX of scroll it rises up
 * to BOARD_MAX_RISE_PX (a parallax at a fifth of the content's speed, lifting the horizon toward the header) and
 * fades a little. The stage is BOARD_MAX_RISE_PX taller than the window (--board-rise), so rising never opens
 * a gap at the bottom.
 */
export const BOARD_RANGE_PX = 1000;
export const BOARD_MAX_RISE_PX = 200;
export const BOARD_MIN_OPACITY = 0.75;
/** Below this width the board does not follow the scroll (small phones: saves work while scrolling). */
export const BOARD_MIN_WIDTH = 700;

/** Scroll progress through a range, clamped to [0, 1]. */
export function scrollProgress(scrollY: number, range: number): number {
  if (!(range > 0) || !Number.isFinite(scrollY)) return 0;
  return Math.min(1, Math.max(0, scrollY / range));
}

/** The board's vertical shift (px, rounded to 0.5; negative = up) and opacity for a scroll position. */
export function boardState(scrollY: number): { shift: number; opacity: number } {
  const p = scrollProgress(scrollY, BOARD_RANGE_PX);
  const rise = Math.round(p * BOARD_MAX_RISE_PX * 2) / 2;
  return { shift: rise === 0 ? 0 : -rise, opacity: Math.round((1 - p * (1 - BOARD_MIN_OPACITY)) * 1000) / 1000 };
}

// ---- Data arrival (report pages) -----------------------------------------------------------------------------
//
// After a check the page scrolls to the report heading, so the sections are already on screen when their data
// comes in, and the scroll reveal (which never touches what is on screen) would leave them static. These play
// once per report load, when a section's data first arrives (app/motion/arrival.tsx): its content fades and
// slides up a little, rows one after another, badges last. Only opacity and transform (and the ring's
// stroke-dashoffset) change, through element.animate(): no class, style or attribute is written.

/** Durations: a block of content, a row, a pill or badge "pop", a bar growing. */
export const ARRIVAL_MS = 420;
export const ARRIVAL_ROW_MS = 320;
export const ARRIVAL_POP_MS = 300;
export const ARRIVAL_BAR_MS = 600;
/** The loading placeholder fades out over the content (globals.css .skeleton-ghost uses the same 320ms). */
export const GHOST_MS = 320;
/** Slide distances: blocks a little, rows less. */
export const ARRIVAL_DISTANCE_PX = 10;
export const ARRIVAL_ROW_DISTANCE_PX = 6;
/** Staggers: sections whose data arrives together, rows, facts rows (very short). */
export const ARRIVAL_SECTION_STAGGER_MS = 70;
export const ARRIVAL_ROW_STAGGER_MS = 60;
export const ARRIVAL_FACT_STAGGER_MS = 50;
/** Only the first items get a growing delay; the rest come in with the last one (long tables stay quick). */
export const ARRIVAL_STAGGER_MAX = 10;
export const ARRIVAL_SECTION_STAGGER_MAX = 4;
/** Badges and the holders headline follow their section's cascade by this much. */
export const ARRIVAL_LATE_GAP_MS = 120;

export const ARRIVAL_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** A slight overshoot for pills and badges. */
export const ARRIVAL_POP_EASE = "cubic-bezier(0.34, 1.4, 0.64, 1)";

/** Rows that come in one by one: facts, factors, launches, table rows (holders, activity), list items, score bars. */
export const ARRIVAL_ROW_SELECTOR = ".facts > div, .factor, .launch, .token-table tr, .limits li, .score-bar";
export const ARRIVAL_FACT_SELECTOR = ".facts > div";
/** Content that comes in after its section: the holders headline and its context line. */
export const ARRIVAL_LATE_SELECTOR = ".token-headline, .token-headline-context";
/** Never animated as content: the section heading (it stays put), the card label, the fading placeholder. */
export const ARRIVAL_SKIP_SELECTOR = ".section-head, .label, .skeleton-ghost";

export type ArrivalKind = "block" | "row" | "fact" | "late";

export const ARRIVAL_KEYFRAMES: Record<ArrivalKind, Keyframe[]> = {
  block: [
    { opacity: 0, transform: `translate3d(0, ${ARRIVAL_DISTANCE_PX}px, 0)` },
    { opacity: 1, transform: "translate3d(0, 0, 0)" },
  ],
  row: [
    { opacity: 0, transform: `translate3d(0, ${ARRIVAL_ROW_DISTANCE_PX}px, 0)` },
    { opacity: 1, transform: "translate3d(0, 0, 0)" },
  ],
  fact: [
    { opacity: 0, transform: `translate3d(0, ${ARRIVAL_ROW_DISTANCE_PX}px, 0)` },
    { opacity: 1, transform: "translate3d(0, 0, 0)" },
  ],
  late: [
    { opacity: 0, transform: `translate3d(0, ${ARRIVAL_ROW_DISTANCE_PX}px, 0)` },
    { opacity: 1, transform: "translate3d(0, 0, 0)" },
  ],
};
export const POP_KEYFRAMES: Keyframe[] = [
  { opacity: 0, transform: "scale(0.88)" },
  { opacity: 1, transform: "scale(1)" },
];
export const BAR_KEYFRAMES: Keyframe[] = [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }];
export const FADE_KEYFRAMES: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];

export function arrivalDuration(kind: ArrivalKind): number {
  return kind === "row" || kind === "fact" ? ARRIVAL_ROW_MS : ARRIVAL_MS;
}

/** Timing for one arrival animation. fill "both" holds the first frame while it waits for its delay. */
export function arrivalTiming(durationMs: number, delayMs: number, easing = ARRIVAL_EASE): KeyframeAnimationOptions {
  return { duration: durationMs, delay: Math.max(0, Math.round(delayMs)), easing, fill: "both" };
}

/** The delay for the i-th of several sections whose data arrived in the same frame (page order). */
export function sectionDelayMs(index: number): number {
  return Math.min(Math.max(0, index), ARRIVAL_SECTION_STAGGER_MAX) * ARRIVAL_SECTION_STAGGER_MS;
}

/** The delay of the i-th item of a simple stagger (bars, pills), capped like the rows. */
export function staggerMs(index: number, step: number): number {
  return Math.min(Math.max(0, index), ARRIVAL_STAGGER_MAX) * step;
}

/**
 * Start delays (ms, relative to the section) for its content in page order: each block or row starts one step
 * after the previous one (facts rows a shorter step), up to ARRIVAL_STAGGER_MAX steps; "late" items (badges,
 * the holders headline) start after the last of the others, a step apart.
 */
export function arrivalDelays(kinds: ArrivalKind[]): number[] {
  const out: number[] = new Array(kinds.length).fill(0);
  let t = 0;
  let last = 0;
  let steps = 0;
  kinds.forEach((k, i) => {
    if (k === "late") return;
    out[i] = t;
    last = t;
    if (steps < ARRIVAL_STAGGER_MAX) {
      t += k === "fact" ? ARRIVAL_FACT_STAGGER_MS : ARRIVAL_ROW_STAGGER_MS;
      steps++;
    }
  });
  const anyBefore = kinds.some((k) => k !== "late");
  let late = anyBefore ? last + ARRIVAL_LATE_GAP_MS : 0;
  kinds.forEach((k, i) => {
    if (k !== "late") return;
    out[i] = late;
    late += ARRIVAL_ROW_STAGGER_MS;
  });
  return out;
}

/**
 * Once per report load: the first time a section has data. A refresh keeps the old data on screen (no new
 * arrival), and so do tab jumps and cache revalidation; a new address is a new page, which mounts afresh.
 */
export function arrivalStep(done: boolean, ready: boolean): { start: boolean; done: boolean } {
  if (done || !ready) return { start: false, done };
  return { start: true, done: true };
}

/**
 * What to do when the data arrives. Reduced motion or no animation support: nothing (final content at once).
 * On screen: play now. Off screen: hold it hidden and play when it scrolls in. `whenInView: false` is for a
 * section whose content was partly on screen before its data was complete (the wallet limitations): on screen
 * it is left alone rather than faded out and in again.
 */
export type ArrivalPlan = "skip" | "now" | "on-enter";
export function arrivalPlan(o: { reducedMotion: boolean; supported: boolean; inView: boolean; whenInView?: boolean }): ArrivalPlan {
  if (o.reducedMotion || !o.supported) return "skip";
  if (o.inView) return o.whenInView === false ? "skip" : "now";
  return "on-enter";
}

// ---- Score ring ----

export const RING_RADIUS = 86;
export const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The ring's stroke-dashoffset for a score out of 100 (clamped): the full length is empty, 0 is a full ring. */
export function ringOffset(score: number, length = RING_LENGTH): number {
  const s = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  return length * (1 - s / 100);
}

/** The ring fills from empty to the score over the same time as its number counts (COUNT_MS). */
export function ringKeyframes(score: number, length = RING_LENGTH): Keyframe[] {
  return [{ strokeDashoffset: String(length) }, { strokeDashoffset: String(ringOffset(score, length)) }];
}

/** When the band, confidence and flag pills pop in: after the ring has filled, a step apart. */
export function pillDelayMs(index: number): number {
  return COUNT_MS + staggerMs(index, ARRIVAL_ROW_STAGGER_MS);
}

/** The count style that matches a number's text ("12" int, "12.5" fixed1, "7.25" fixed2), for CountUp. */
export function countKindOf(final: string): CountKind {
  const d = final.includes(".") ? final.split(".")[1].length : 0;
  return d >= 2 ? "fixed2" : d === 1 ? "fixed1" : "int";
}

"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ARRIVAL_BAR_MS,
  ARRIVAL_FACT_SELECTOR,
  ARRIVAL_KEYFRAMES,
  ARRIVAL_LATE_SELECTOR,
  ARRIVAL_POP_EASE,
  ARRIVAL_POP_MS,
  ARRIVAL_ROW_SELECTOR,
  ARRIVAL_ROW_STAGGER_MS,
  ARRIVAL_SKIP_SELECTOR,
  arrivalDelays,
  arrivalDuration,
  arrivalPlan,
  arrivalStep,
  arrivalTiming,
  BAR_KEYFRAMES,
  COUNT_MS,
  FADE_KEYFRAMES,
  GHOST_MS,
  POP_KEYFRAMES,
  ringKeyframes,
  sectionDelayMs,
  staggerMs,
  type ArrivalKind,
} from "@/lib/motion";

// Data arrival on the report pages (lib/motion.ts "Data arrival"). After a check the page scrolls to the report
// heading, so the sections are on screen when their data comes in. When a section first gets its data, its
// content fades and slides up a little, rows one after another, badges last; sections whose data arrives in the
// same frame follow each other in page order. The loading placeholder fades out over the new content
// (SkeletonGhost). Once per report load: a refresh keeps the old content mounted, so nothing plays again.
//
// Hydration and layout: everything runs in effects after the content exists, and only through element.animate()
// (opacity, transform, the ring's stroke-dashoffset). No class, style or attribute is ever written, the layout
// is never changed, and the section itself (which the tab bar and the scroll to a section measure) never moves:
// only its content does. Without animation support, or under reduced motion, the final content shows at once.

const canAnimate = () => typeof Element.prototype.animate === "function" && typeof IntersectionObserver !== "undefined";
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const onScreen = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.top < window.innerHeight && r.bottom > 0;
};

/** Plays held (paused) animations with an extra delay, and drops each once finished. */
function release(anims: Animation[], extraDelay: number) {
  for (const a of anims) {
    const own = Number(a.effect?.getTiming().delay ?? 0);
    a.effect?.updateTiming({ delay: own + extraDelay });
    a.play();
    // Drop the finished animation, so the element's own styles (hover etc.) apply again.
    a.finished.then(() => a.cancel()).catch(() => {});
  }
}

// Sections whose data arrives in the same frame start one after another, in page order.
type Queued = { el: Element; run: (delay: number) => void; live: boolean };
const queue: Queued[] = [];
let queueFrame = 0;
function enqueue(item: Queued) {
  queue.push(item);
  if (!queueFrame) {
    queueFrame = requestAnimationFrame(() => {
      queueFrame = 0;
      const items = queue.splice(0).filter((q) => q.live && q.el.isConnected);
      items.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      items.forEach((q, i) => q.run(sectionDelayMs(i)));
    });
  }
}

/** The content of a section or card, in page order, as the units that come in one after another. */
function arrivalUnits(container: Element): { el: Element; kind: ArrivalKind }[] {
  const units: { el: Element; kind: ArrivalKind }[] = [];
  for (const child of Array.from(container.children)) {
    if (child.matches(ARRIVAL_SKIP_SELECTOR)) continue;
    if (child.matches(ARRIVAL_LATE_SELECTOR)) {
      units.push({ el: child, kind: "late" });
      continue;
    }
    const rows = child.matches(ARRIVAL_ROW_SELECTOR)
      ? [child]
      : Array.from(child.querySelectorAll(ARRIVAL_ROW_SELECTOR)).filter((r) => {
          // Only top-level rows (a list inside a facts row comes in with its row).
          const outer = r.parentElement?.closest(ARRIVAL_ROW_SELECTOR);
          return !outer || !child.contains(outer);
        });
    if (rows.length === 0) units.push({ el: child, kind: "block" });
    else for (const r of rows) units.push({ el: r, kind: r.matches(ARRIVAL_FACT_SELECTOR) ? "fact" : "row" });
  }
  // The section's own badges ("Complete", "Partial result") come in last.
  container.querySelectorAll(":scope > .section-head .badge").forEach((b) => units.push({ el: b, kind: "late" }));
  return units;
}

/** Creates the arrival animations of a container, paused at their first (hidden) frame. */
function holdArrival(container: Element): Animation[] {
  const units = arrivalUnits(container);
  const delays = arrivalDelays(units.map((u) => u.kind));
  const anims: Animation[] = [];
  units.forEach(({ el, kind }, i) => {
    const badge = kind === "late" && el.classList.contains("badge");
    const a = badge
      ? el.animate(POP_KEYFRAMES, arrivalTiming(ARRIVAL_POP_MS, delays[i], ARRIVAL_POP_EASE))
      : el.animate(ARRIVAL_KEYFRAMES[kind], arrivalTiming(arrivalDuration(kind), delays[i]));
    anims.push(a);
    // A bar in a row (the activity bar, a factor bar) grows from 0 as its row comes in.
    el.querySelectorAll(".bar > span").forEach((bar) => {
      bar.getAnimations().forEach((css) => css.cancel());
      anims.push(bar.animate(BAR_KEYFRAMES, arrivalTiming(ARRIVAL_BAR_MS, delays[i] + 80)));
    });
  });
  anims.forEach((a) => a.pause());
  return anims;
}

/**
 * Plays held animations now (in the shared page-order queue) or once the element scrolls in. Returns a stop
 * function that ends everything at its final state.
 */
function schedule(el: Element, anims: Animation[], plan: "now" | "on-enter", threshold = 0.05): () => void {
  const item: Queued = { el, run: (delay) => release(anims, delay), live: true };
  let io: IntersectionObserver | null = null;
  if (plan === "now") enqueue(item);
  else {
    io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        // Scrolled past in one jump (never on screen): show the final content.
        const passed = !e.isIntersecting && e.boundingClientRect.bottom <= 0;
        if (!e.isIntersecting && !passed) return;
        io?.disconnect();
        io = null;
        if (passed) anims.forEach((a) => a.cancel());
        else enqueue(item);
      },
      { threshold },
    );
    io.observe(el);
  }
  return () => {
    item.live = false;
    io?.disconnect();
    anims.forEach((a) => a.cancel());
  };
}

/**
 * For a report section or card: plays its content's arrival the first time `ready` (its data) is true. Attach
 * the returned ref to the section element. `whenInView: false` skips it when the section is already on screen.
 */
export function useArrival<T extends HTMLElement>(ready: boolean, options?: { whenInView?: boolean }) {
  const ref = useRef<T>(null);
  const done = useRef(false);
  const whenInView = options?.whenInView;
  // A layout effect: the content is held hidden before the browser first paints it (no flash).
  useLayoutEffect(() => {
    const step = arrivalStep(done.current, ready);
    if (!step.start) return;
    done.current = step.done;
    const el = ref.current;
    if (!el) return;
    const plan = arrivalPlan({ reducedMotion: reducedMotion(), supported: canAnimate(), inView: onScreen(el), whenInView });
    if (plan === "skip") return;
    return schedule(el, holdArrival(el), plan);
  }, [ready, whenInView]);
  return ref;
}

/**
 * The score card's arrival: the ring fills from empty while the number counts (COUNT_MS), the factor bars grow
 * one after another, then the band, confidence and flag pills pop in and the reason fades in. Replaces the CSS
 * fills (which would start at once) so everything keeps one timeline; waits until the card is on screen.
 */
export function useScoreArrival<T extends HTMLElement>(score: number) {
  const ref = useRef<T>(null);
  const scoreAtMount = useRef(score);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Started by the ring itself, like its number's count (CountUp: 60% visible), so the two stay together.
    const ringWrap = el.querySelector(".ring-wrap") ?? el;
    const plan = arrivalPlan({ reducedMotion: reducedMotion(), supported: canAnimate(), inView: onScreen(ringWrap) });
    if (plan === "skip") return;
    const anims: Animation[] = [];
    el.querySelectorAll(".ring-fill, .bar > span").forEach((n) => n.getAnimations().forEach((css) => css.cancel()));
    anims.push(el.animate(FADE_KEYFRAMES, arrivalTiming(GHOST_MS, 0)));
    const ring = el.querySelector(".ring-fill");
    if (ring) anims.push(ring.animate(ringKeyframes(scoreAtMount.current), arrivalTiming(COUNT_MS, 0)));
    el.querySelectorAll(".score-bar .bar > span").forEach((bar, i) => {
      anims.push(bar.animate(BAR_KEYFRAMES, arrivalTiming(ARRIVAL_BAR_MS, staggerMs(i, ARRIVAL_ROW_STAGGER_MS))));
    });
    const pills = Array.from(el.querySelectorAll(".score-pills .pill"));
    pills.forEach((p, i) => {
      anims.push(p.animate(POP_KEYFRAMES, arrivalTiming(ARRIVAL_POP_MS, COUNT_MS + staggerMs(i, ARRIVAL_ROW_STAGGER_MS), ARRIVAL_POP_EASE)));
    });
    const reason = el.querySelector(".score-reason");
    if (reason) {
      anims.push(reason.animate(ARRIVAL_KEYFRAMES.late, arrivalTiming(ARRIVAL_POP_MS, COUNT_MS + staggerMs(pills.length, ARRIVAL_ROW_STAGGER_MS))));
    }
    anims.forEach((a) => a.pause());
    return schedule(ringWrap, anims, plan, 0.6);
  }, []);
  return ref;
}

/**
 * True for a moment after `ready` first turns true: while the fading copy of the loading placeholder
 * (SkeletonGhost) is shown over the new content. Set while rendering (React's "adjust state on a prop change"
 * pattern), cleared by a timer; under reduced motion the copy is hidden by CSS.
 */
export function useArrivalGhost(ready: boolean): boolean {
  const [seen, setSeen] = useState(ready);
  const [ghost, setGhost] = useState(false);
  if (ready && !seen) {
    setSeen(true);
    setGhost(true);
  }
  useEffect(() => {
    if (!ghost) return;
    const t = window.setTimeout(() => setGhost(false), GHOST_MS + 40);
    return () => window.clearTimeout(t);
  }, [ghost]);
  return ghost;
}

/**
 * A fading copy of the loading placeholder, laid over the start of the new content (absolutely positioned under
 * the heading it is placed in, so the layout does not change): the placeholder cross-fades into the content.
 */
export function SkeletonGhost({ lines = 3 }: { lines?: number }) {
  return (
    // A span (display: grid in CSS), so it may also sit inside a card's label.
    <span className="skeleton skeleton-ghost" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} />
      ))}
    </span>
  );
}

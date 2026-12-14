"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canCount, COUNT_MS, countFrameText, countPlan, formatCountFrame, type CountKind } from "@/lib/motion";

// A number that counts up from 0 to its value once, when it enters the window (lib/motion.ts countPlan).
// `final` is the exact text the page shows today (from the usual formatters); the last frame is always that
// text. The final text also sizes the box (hidden, so the width never jumps) and is what screen readers read:
// the moving digits are aria-hidden. Without JavaScript, or under reduced motion, only the final text shows.

const noSubscribe = () => () => {};

export default function CountUp({ value, final, kind = "int" }: { value: number | null | undefined; final: string; kind?: CountKind }) {
  // false while hydrating server HTML (already on screen), true when mounted fresh in the browser.
  const clientRender = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [hydrated] = useState(!clientRender);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const latest = useRef({ value, final });

  useEffect(() => {
    latest.current = { value, final };
  }, [value, final]);

  // Once per element (empty dependencies): a value that refreshes later is shown as is, without counting again.
  useEffect(() => {
    const wrap = wrapRef.current;
    const live = liveRef.current;
    if (!wrap || !live) return;
    const { value: target, final: text } = latest.current;
    const rect = wrap.getBoundingClientRect();
    const plan = countPlan({
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      hydrated,
      inViewAtMount: rect.top < window.innerHeight && rect.bottom > 0,
      canCount: canCount(target, text),
    });
    if (plan === "final" || !canCount(target, text)) return;

    let raf = 0;
    let io: IntersectionObserver | null = null;
    const start = () => {
      const t0 = performance.now();
      const tick = (now: number) => {
        const t = (now - t0) / COUNT_MS;
        const cur = latest.current;
        // If the value changed meanwhile, finish on the new exact text.
        live.textContent = t >= 1 || cur.final !== text ? cur.final : countFrameText(target, text, t, kind);
        if (t < 1 && cur.final === text) raf = requestAnimationFrame(tick);
      };
      live.textContent = formatCountFrame(0, kind);
      raf = requestAnimationFrame(tick);
    };
    if (plan === "now") start();
    else {
      // Below the fold: show 0 there (not visible yet) and count when it scrolls in.
      live.textContent = formatCountFrame(0, kind);
      io = new IntersectionObserver(
        (entries) => {
          const e = entries[entries.length - 1];
          // Scrolled past in one jump (it never was on screen): just show the final value.
          const passed = !e.isIntersecting && e.boundingClientRect.bottom <= 0;
          if (!e.isIntersecting && !passed) return;
          io?.disconnect();
          io = null;
          if (passed) live.textContent = latest.current.final;
          else start();
        },
        { threshold: 0.6 },
      );
      io.observe(wrap);
    }
    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      live.textContent = latest.current.final;
    };
  }, [hydrated, kind]);

  return (
    <span className="count-up" ref={wrapRef}>
      <span className="count-up-size" aria-hidden="true">
        {final}
      </span>
      <span className="count-up-live" aria-hidden="true" ref={liveRef}>
        {final}
      </span>
      <span className="visually-hidden">{final}</span>
    </span>
  );
}


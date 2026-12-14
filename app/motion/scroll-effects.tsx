"use client";

import { useEffect } from "react";
import { BOARD_MIN_WIDTH, boardState, nextCompact, pinnedHeight } from "@/lib/motion";

// Scroll-linked effects, mounted once in the layout: one passive scroll listener, at most one update per frame.
//
// - Shrinking header: once JavaScript runs, the status bar and the phone header (.top-chrome) stay at the top
//   (html.chrome-pinned) and turn compact past a small scroll distance (lib/motion.ts nextCompact). Compact is
//   a transform of the bar (it slides partly out of view) plus a background: the layout never changes, so the
//   page does not jump. The offsets that keep content clear of it (--chrome-pin: sticky tabs, scroll margins)
//   are set in globals.css.
// - Chessboard: the window-fixed board rises slowly and fades slightly with scroll (lib/motion.ts boardState),
//   via two custom properties on .bg-stage only. Off under reduced motion and on screens under BOARD_MIN_WIDTH.

export default function ScrollEffects() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("chrome-pinned");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let compact = false;
    let shift = -1;
    let frame = 0;
    let pin = "";

    // The visible compact height, measured (the CSS value is the usual one; a header that wraps is taller).
    const measure = () => {
      const chrome = document.querySelector<HTMLElement>(".top-chrome");
      if (!chrome) return;
      const slide = parseFloat(getComputedStyle(chrome).getPropertyValue("--chrome-shift")) || 0;
      const next = `${pinnedHeight(chrome.offsetHeight, slide)}px`;
      if (next !== pin) {
        pin = next;
        root.style.setProperty("--chrome-pin", pin);
      }
    };

    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const next = nextCompact(y, compact);
      if (next !== compact) {
        compact = next;
        document.querySelector(".top-chrome")?.classList.toggle("compact", compact);
      }
      const stage = document.querySelector<HTMLElement>(".bg-stage");
      if (!stage) return;
      const on = !reduce.matches && window.innerWidth >= BOARD_MIN_WIDTH;
      const b = on ? boardState(y) : { shift: 0, opacity: 1 };
      if (b.shift === shift) return;
      shift = b.shift;
      if (!on || b.shift === 0) {
        stage.style.removeProperty("--board-shift");
        stage.style.removeProperty("--board-opacity");
      } else {
        stage.style.setProperty("--board-shift", `${b.shift}px`);
        stage.style.setProperty("--board-opacity", String(b.opacity));
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onResize = () => {
      measure();
      onScroll();
    };

    measure();
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    reduce.addEventListener("change", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      reduce.removeEventListener("change", onScroll);
      cancelAnimationFrame(frame);
      root.classList.remove("chrome-pinned");
      root.style.removeProperty("--chrome-pin");
    };
  }, []);
  return null;
}

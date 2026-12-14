"use client";

import { useEffect } from "react";
import { createOnce, REVEAL_KEYFRAMES, REVEAL_SELECTOR, revealDelayMs, revealTiming, startsHidden } from "@/lib/motion";

// Reveal on scroll, for the whole site (mounted once in the layout). After JavaScript runs, cards and sections
// that are still below the fold (lib/motion.ts REVEAL_SELECTOR) are held faded out and a little lower; each
// fades and slides into place once, when it enters the window. Anything already on screen is never touched, and
// without JavaScript or under reduced motion nothing is hidden at all. New content (another page, a report
// section that streams in later) is picked up as it is added; refreshed content is not animated again.
//
// Hydration: streamed content (each Suspense boundary) is in the DOM before React hydrates it, and React then
// compares its attributes with what it renders. So this never changes a class, a style or any other attribute:
// the hidden state is a paused Web Animation (element.animate), which lives outside the DOM attributes and is
// invisible to that comparison. The server HTML and the first client render therefore always match.
//
// Only opacity and transform change, and only on the revealed elements themselves: the anchors that the report
// auto-scroll and the #launches links measure are never moved.

export default function Reveal() {
  useEffect(() => {
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      typeof IntersectionObserver === "undefined" ||
      typeof Element.prototype.animate !== "function"
    ) {
      return;
    }
    const once = createOnce<Element>();
    const held = new Map<Element, Animation>();

    const io = new IntersectionObserver(
      (entries) => {
        const entering = entries.filter((e) => e.isIntersecting).map((e) => e.target);
        entering.forEach((el, i) => {
          io.unobserve(el);
          const anim = held.get(el);
          held.delete(el);
          if (!anim) return;
          // Still paused at the hidden first frame; give it its place in the row and let it run.
          anim.effect?.updateTiming({ delay: revealDelayMs(i) });
          anim.play();
          // Drop the finished animation, so the element's own styles (hover etc.) apply again.
          anim.finished.then(() => anim.cancel()).catch(() => {});
        });
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.01 },
    );

    const pending: ParentNode[] = [];
    let frame = 0;
    const scan = () => {
      frame = 0;
      const vh = window.innerHeight;
      const found: Element[] = [];
      for (const root of pending.splice(0)) {
        if (root instanceof Element && root.matches(REVEAL_SELECTOR)) found.push(root);
        root.querySelectorAll(REVEAL_SELECTOR).forEach((el) => found.push(el));
      }
      // All reads first, then all writes: one layout pass per frame.
      const hide = found.filter((el) => el.isConnected && once(el) && startsHidden(el.getBoundingClientRect().top, vh));
      for (const el of hide) {
        const anim = el.animate(REVEAL_KEYFRAMES, revealTiming());
        anim.pause();
        held.set(el, anim);
        io.observe(el);
      }
    };
    const queue = (root: ParentNode) => {
      pending.push(root);
      if (!frame) frame = requestAnimationFrame(scan);
    };

    queue(document);
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === Node.ELEMENT_NODE) queue(n as Element);
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      mo.disconnect();
      io.disconnect();
      cancelAnimationFrame(frame);
      held.forEach((anim) => anim.cancel());
      held.clear();
    };
  }, []);
  return null;
}

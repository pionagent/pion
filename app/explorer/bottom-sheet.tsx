"use client";

import { useEffect, useRef, type ReactNode } from "react";

// A sheet that slides up from behind the mobile bottom bar (app/explorer/bottom-bar.tsx), with a dimmed
// backdrop over the page. It is always in the page and hidden with CSS (visibility, so nothing inside can be
// reached while closed), which lets it slide out as well as in.
//
// While open: the page does not scroll, the first row has focus, Tab stays inside the sheet (plus the bar item
// that opened it, so the keyboard can close it again), Escape and a tap on the backdrop close it and send
// focus back to that item, and growing the window to 1024px or wider closes it.

const DESKTOP_QUERY = "(min-width: 1024px)";
const FOCUSABLE = "a[href], button:not([disabled])";

type SheetProps = {
  id: string;
  title: string;
  /** False: the title is for screen readers only (the sheet's own section labels say what it holds). */
  showTitle: boolean;
  open: boolean;
  /** Close the sheet; returnFocus sends focus back to the bar item that opened it. */
  onClose: (returnFocus: boolean) => void;
  /** The bar item that opened the sheet: part of the focus loop while the sheet is open. */
  trigger: () => HTMLElement | null;
  children: ReactNode;
};

export default function BottomSheet({ id, title, showTitle, open, onClose, trigger, children }: SheetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = `${id}-title`;

  useEffect(() => {
    if (!open) return;
    const sheet = ref.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheet?.querySelector<HTMLElement>(FOCUSABLE)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose(true);
        return;
      }
      if (e.key !== "Tab" || !sheet) return;
      // Light focus trap: Tab cycles through the bar item and the sheet's rows, and nothing else.
      const items = [trigger(), ...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el): el is HTMLElement => Boolean(el));
      if (items.length === 0) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = i < 0 ? (e.shiftKey ? items.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    };
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const onResize = () => {
      if (desktop.matches) onClose(false);
    };

    document.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onResize);
    };
  }, [open, onClose, trigger]);

  return (
    <>
      <div className={open ? "sheet-backdrop open" : "sheet-backdrop"} aria-hidden="true" onClick={() => onClose(true)} />
      <div
        ref={ref}
        id={id}
        className={open ? "sheet open" : "sheet"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-hidden={open ? undefined : true}
        inert={!open}
      >
        <span className="sheet-handle" aria-hidden="true" />
        <h2 id={titleId} className={showTitle ? "sheet-title" : "visually-hidden"}>
          {title}
        </h2>
        {children}
      </div>
    </>
  );
}

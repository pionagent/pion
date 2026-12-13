"use client";

import { useSyncExternalStore } from "react";
import { LAYOUT } from "@/lib/ui/strings";

// Day/night switch. The theme lives on <html data-theme="day"> (night is the default, with no attribute) and is
// remembered in localStorage. THEME_INIT_SCRIPT in the layout applies the saved choice before the first paint,
// so there is no flash; this button only reads that state and changes it.

export const THEME_STORAGE_KEY = "pion-theme";

/** Runs in <head> before the page paints. Any storage error simply leaves the default night theme. */
export const THEME_INIT_SCRIPT = `(function(){try{if(localStorage.getItem("${THEME_STORAGE_KEY}")==="day")document.documentElement.setAttribute("data-theme","day")}catch(e){}})();`;

type Theme = "day" | "night";
const EVENT = "pion-theme-change";

function current(): Theme {
  return document.documentElement.getAttribute("data-theme") === "day" ? "day" : "night";
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

function apply(theme: Theme): void {
  if (theme === "day") document.documentElement.setAttribute("data-theme", "day");
  else document.documentElement.removeAttribute("data-theme");
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private mode or storage disabled: the choice lasts for this page only.
  }
  window.dispatchEvent(new Event(EVENT));
}

export default function ThemeToggle() {
  // The server always renders the night theme; the client then reads the real one.
  const theme = useSyncExternalStore(subscribe, current, () => "night" as Theme);
  const toDay = theme === "night";
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => apply(toDay ? "day" : "night")}
      aria-label={toDay ? LAYOUT.theme.toDayLabel : LAYOUT.theme.toNightLabel}
    >
      <span className="theme-icon" aria-hidden="true">
        {toDay ? "☀" : "☾"}
      </span>
      {toDay ? LAYOUT.theme.toDay : LAYOUT.theme.toNight}
    </button>
  );
}

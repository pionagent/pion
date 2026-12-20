"use client";

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { LAYOUT } from "@/lib/ui/strings";
import { useT } from "./lang-provider";

// Day/night switch. The theme lives on <html data-theme="day"> (night is the default, with no attribute) and is
// remembered in localStorage. THEME_INIT_SCRIPT (lib/theme.ts) in the layout applies the saved choice before the first paint,
// so there is no flash; this button only reads that state and changes it.

export type Theme = "day" | "night";
const EVENT = "pion-theme-change";

function current(): Theme {
  return document.documentElement.getAttribute("data-theme") === "day" ? "day" : "night";
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

export function applyTheme(theme: Theme): void {
  if (theme === "day") document.documentElement.setAttribute("data-theme", "day");
  else document.documentElement.removeAttribute("data-theme");
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private mode or storage disabled: the choice lasts for this page only.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The current theme. The server always renders the night theme; the client then reads the real one. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => "night" as Theme);
}

export default function ThemeToggle() {
  const theme = useTheme();
  const toDay = theme === "night";
  const t = useT();
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => applyTheme(toDay ? "day" : "night")}
      aria-label={t(toDay ? LAYOUT.theme.toDayLabel : LAYOUT.theme.toNightLabel)}
    >
      <span className="theme-icon" aria-hidden="true">
        {toDay ? "☀" : "☾"}
      </span>
      {t(toDay ? LAYOUT.theme.toDay : LAYOUT.theme.toNight)}
    </button>
  );
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LANG_COOKIE, LANG_NAMES, LANGS, type Lang } from "@/lib/i18n/config";
import { LAYOUT } from "@/lib/ui/strings";
import { useLang, useT } from "./lang-provider";
import { Icon } from "./explorer/icons";
import { applyTheme, useTheme } from "./theme-toggle";

// The settings menu behind the gear icon: the day/night theme (the same switch as the toggle on the page) and
// the language. A language choice is kept in a cookie for a year; proxy.ts reads it on every page request, so
// the page reloads once to show the chosen language.

function chooseLang(lang: Lang) {
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
  window.location.reload();
}
// `place` only changes where the panel opens: beside the desktop rail, or below the phone header button.
export default function SettingsMenu({ place, buttonClassName, tip }: { place: "rail" | "header"; buttonClassName: string; tip?: boolean }) {
  const [open, setOpen] = useState(false);
  const theme = useTheme();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const s = LAYOUT.settings;
  const t = useT();
  const lang = useLang();
  return (
    <div className={`settings settings-${place}`} ref={root}>
      <button
        type="button"
        className={buttonClassName}
        aria-label={t(s.open)}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="gear" />
        {tip && (
          <span className="rail-tip" aria-hidden="true">
            {t(s.open)}
          </span>
        )}
      </button>
      <div id={panelId} className="settings-panel" role="dialog" aria-label={t(s.title)} hidden={!open}>
        <p className="settings-title">
          <Icon name="gear" size={18} />
          {t(s.title)}
        </p>
        <p className="settings-label">{t(s.theme)}</p>
        <div className="settings-seg" role="radiogroup" aria-label={t(s.theme)}>
          {(["night", "day"] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={theme === v} className={theme === v ? "on" : ""} onClick={() => applyTheme(v)}>
              <Icon name={v === "night" ? "moon" : "sun"} size={16} />
              {t(v === "night" ? s.night : s.day)}
            </button>
          ))}
        </div>
        <p className="settings-label settings-label-gap">{t(s.language)}</p>
        <ul className="settings-langs" role="radiogroup" aria-label={t(s.language)}>
          {LANGS.map((l) => (
            <li key={l}>
              <button type="button" role="radio" aria-checked={lang === l} lang={l} className={lang === l ? "on" : ""} onClick={() => lang !== l && chooseLang(l)}>
                <span>{LANG_NAMES[l]}</span>
                {lang === l && <Icon name="check" size={16} />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

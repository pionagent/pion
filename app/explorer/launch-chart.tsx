"use client";

import { useState, useSyncExternalStore } from "react";

// The launches-per-hour bars on the home page. Each bar is a button: tapping it shows how many launches that
// clock hour had and its time range. Times are the visitor's local time, so the labels appear only once the
// page runs in the browser (the server does not know the visitor's time zone).

const HOUR_MS = 3_600_000;
const LABEL_EVERY = 3;

const noop = () => () => {};
function useInBrowser(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

function hhmm(ms: number, locale: string): string {
  return new Date(ms).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export default function LaunchBars({
  counts,
  firstStartMs,
  locale,
  launchesWord,
  hint,
  nowWord,
}: {
  counts: number[];
  firstStartMs: number;
  locale: string;
  /** The translated word shown under the number, such as "launches". */
  launchesWord: string;
  /** The translated hint, such as "Tap a bar". */
  hint: string;
  /** The translated word for the current moment, such as "now". */
  nowWord: string;
}) {
  const inBrowser = useInBrowser();
  const n = counts.length;
  // The current hour is shown until another bar is tapped; tapping the shown bar again goes back to it.
  const [sel, setSel] = useState<number>(n - 1);
  const max = Math.max(1, ...counts);
  const range = (i: number) => {
    const start = firstStartMs + i * HOUR_MS;
    return `${hhmm(start, locale)}–${i === n - 1 ? nowWord : hhmm(start + HOUR_MS, locale)}`;
  };
  const left = (i: number) => `${(((i + 0.5) / n) * 100).toFixed(2)}%`;

  return (
    <div className="hbars-wrap">
      <p className="hbars-hint muted">{hint}</p>
      <div className="hbars-tip-row" aria-live="polite">
        {n > 0 && (
          <div className="hbars-tip" style={{ left: `clamp(70px, ${left(sel)}, calc(100% - 70px))` }}>
            <strong>{counts[sel].toLocaleString(locale)}</strong> {launchesWord}
            {inBrowser && <span className="hbars-tip-time">{range(sel)}</span>}
          </div>
        )}
      </div>
      <div className="hbars">
        {counts.map((v, i) => {
          const h = v === 0 ? 2 : Math.max(5, (v / max) * 100);
          const cls = ["hbar-btn", i === n - 1 ? "now" : "", sel === i ? "on" : ""].filter(Boolean).join(" ");
          return (
            <button
              key={i}
              type="button"
              className={cls}
              aria-pressed={sel === i}
              aria-label={`${v.toLocaleString(locale)} ${launchesWord}${inBrowser ? `, ${range(i)}` : ""}`}
              onClick={() => setSel(sel === i ? n - 1 : i)}
            >
              <span className="hbar-fill" style={{ height: `${h.toFixed(1)}%` }} />
            </button>
          );
        })}
      </div>
      <div className="hbars-axis muted" aria-hidden="true">
        {inBrowser &&
          counts.map((_, i) =>
            (n - 1 - i) % LABEL_EVERY === 0 ? (
              <span key={i} style={{ left: left(i) }}>
                {hhmm(firstStartMs + i * HOUR_MS, locale).slice(0, 2)}
              </span>
            ) : null,
          )}
      </div>
    </div>
  );
}

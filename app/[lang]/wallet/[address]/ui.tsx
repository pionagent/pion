"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { shortenAddress } from "@/lib/ui/format";
import { NAME_TAG, STATE } from "@/lib/ui/strings";
import { SkeletonGhost, useArrival, useArrivalGhost } from "@/app/motion/arrival";
import { Icon, type IconName } from "@/app/explorer/icons";
import { useT } from "@/app/lang-provider";

export type Load<T> =
  | { state: "loading"; previous: T | null }
  | { state: "error"; message: string; status: number | null }
  | { state: "ok"; data: T; ms: number };

type Fetched = { ok: true; body: unknown; ms: number } | { ok: false; message: string; status: number | null };

/**
 * One request per URL and reload at a time. React runs effects twice in development (Strict Mode); without this,
 * every route (and any cold computation behind it) would be requested twice.
 */
const inflight = new Map<string, Promise<Fetched>>();

/** Message for an answer without Pion's JSON body, such as the host's own 504 page at its time limit. */
function statusMessage(status: number): string {
  if (status === 504) return STATE.timeLimit;
  if (status === 401) return STATE.signedOut;
  return `The server answered with status ${status}.`; // translated where shown (ErrorBox)
}

function fetchOnce(key: string, url: string): Promise<Fetched> {
  const hit = inflight.get(key);
  if (hit) return hit;
  const started = performance.now();
  const p: Promise<Fetched> = fetch(url, { cache: "no-store", headers: { accept: "application/json" } })
    .then(async (res) => {
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      const b = body as { ok?: boolean; error?: string } | null;
      if (!res.ok || !b || b.ok === false) {
        return { ok: false as const, message: b?.error ?? statusMessage(res.status), status: res.status };
      }
      return { ok: true as const, body, ms: Math.round(performance.now() - started) };
    })
    .catch(() => ({ ok: false as const, message: STATE.networkError, status: null }))
    .finally(() => {
      // Keep the settled promise briefly so a Strict Mode re-run still shares it, then allow fresh requests.
      setTimeout(() => inflight.delete(key), 1000);
    });
  inflight.set(key, p);
  return p;
}

let reloadCounter = 0;

/**
 * Fetches one of Pion's own API routes (never anything else) and tracks loading, error and data. reload()
 * calls the same route again, keeping the previous data on screen while it loads. url null means "not yet".
 */
export function useApi<T>(url: string | null): [Load<T>, () => void] {
  const [load, setLoad] = useState<Load<T>>({ state: "loading", previous: null });
  // 0 for the first load (shared between Strict Mode runs); each reload gets a new number, so it really refetches.
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetchOnce(`${url}#${nonce}`, url).then((r) => {
      if (cancelled) return;
      setLoad(r.ok ? { state: "ok", data: r.body as T, ms: r.ms } : { state: "error", message: r.message, status: r.status });
    });
    return () => {
      cancelled = true;
    };
  }, [url, nonce]);

  const reload = useCallback(() => {
    setLoad((prev) => ({ state: "loading", previous: prev.state === "ok" ? prev.data : prev.state === "loading" ? prev.previous : null }));
    setNonce(++reloadCounter);
  }, []);

  return [load, reload];
}

/** The data to show: fresh data, or the previous data while a reload is running. */
export function dataOf<T>(load: Load<T>): T | null {
  return load.state === "ok" ? load.data : load.state === "loading" ? load.previous : null;
}

export function Skeleton({ lines = 3, label }: { lines?: number; label: string }) {
  return (
    <div className="skeleton" role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

/** True for the API's per-visitor limit answer (HTTP 429, lib/rate-limit.ts). */
export const isRateLimited = (status: number | null | undefined) => status === 429;

/** A neutral note with a retry button, for the per-visitor request limit: not an error. */
export function BusyNote({ onRetry }: { onRetry?: () => void }) {
  const t = useT();
  return (
    <div className="busy-note" role="status">
      <p>{t(STATE.rateLimited)}</p>
      {onRetry && (
        <button type="button" className="btn btn-quiet" onClick={onRetry}>
          {t(STATE.retry)}
        </button>
      )}
    </div>
  );
}

export function ErrorBox({ message, status, onRetry }: { message: string; status?: number | null; onRetry: () => void }) {
  const t = useT();
  if (isRateLimited(status)) return <BusyNote onRetry={onRetry} />;
  return (
    <div className="error-box" role="alert">
      <p>
        <strong>{t(STATE.errorPrefix)}</strong> {t(message)}
      </p>
      <button type="button" className="btn btn-quiet" onClick={onRetry}>
        {t(STATE.retry)}
      </button>
    </div>
  );
}

export function PartialBadge({ partial }: { partial: boolean }) {
  const t = useT();
  return partial ? <span className="badge badge-partial">⚠ {t(STATE.partial)}</span> : <span className="badge badge-complete">✓ {t(STATE.complete)}</span>;
}

/**
 * A report section with its own loading and error state, so one failing route does not break the page.
 * `partial` shows a badge and a "Check again to continue" button that calls the same route again.
 * When its data first arrives, the placeholder fades out and the content comes in (app/motion/arrival.tsx).
 */
/** Icon for each report section, by section id (wallet and token reports). */
const SECTION_ICONS: Record<string, IconName> = {
  summary: "list",
  facts: "wallet",
  breakdown: "bars",
  funding: "coin",
  launches: "rocket",
  behavior: "pulse",
  limits: "alert",
  "token-facts": "list",
  "token-activity": "swap",
  "token-holders": "users",
  "token-limits": "alert",
};

export function sectionIcon(id: string): IconName {
  return SECTION_ICONS[id] ?? "list";
}

/** A section title with its small icon. */
export function SectionTitle({ id, title }: { id: string; title: string }) {
  return (
    <h2 id={`${id}-title`}>
      <span className="section-icon" aria-hidden="true">
        <Icon name={sectionIcon(id)} size={18} />
      </span>
      {title}
    </h2>
  );
}

export function Section<T>({
  id,
  title,
  load,
  reload,
  partial,
  meta,
  children,
}: {
  id: string;
  title: string;
  load: Load<T>;
  reload: () => void;
  partial?: (data: T) => boolean;
  meta?: (data: T) => ReactNode;
  children: (data: T) => ReactNode;
}) {
  const data = dataOf(load);
  const isPartial = data !== null && partial ? partial(data) : null;
  const refreshing = load.state === "loading" && data !== null;
  const ref = useArrival<HTMLElement>(data !== null);
  const ghost = useArrivalGhost(data !== null);
  const t = useT();
  return (
    <section ref={ref} className="section" id={id} aria-labelledby={`${id}-title`} aria-busy={load.state === "loading"}>
      <div className="section-head">
        <SectionTitle id={id} title={title} />
        <div className="actions">
          {isPartial !== null && <PartialBadge partial={isPartial} />}
          {isPartial && (
            <button type="button" className="btn btn-quiet" onClick={reload} disabled={refreshing}>
              {t(refreshing ? STATE.loading : STATE.checkAgain)}
            </button>
          )}
        </div>
        {ghost && <SkeletonGhost />}
      </div>
      {load.state === "error" ? (
        <ErrorBox message={load.message} status={load.status} onRetry={reload} />
      ) : data === null ? (
        <Skeleton label={`${title}: ${t(STATE.loading)}`} />
      ) : (
        <>
          {children(data)}
          {load.state === "ok" && meta && <p className="muted small" style={{ marginTop: 12 }}>{meta(data)}</p>}
        </>
      )}
    </section>
  );
}

/** A shortened address or hash with a copy button for the full value. No explorer link: none is verified yet. */
export function CopyValue({ value, label, full = false }: { value: string; label?: string; full?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const t = useT();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1500);
  }
  return (
    <span className="addr">
      <code title={value}>{full ? value : shortenAddress(value)}</code>
      <button type="button" className="btn btn-quiet btn-tiny" onClick={copy} aria-label={`${t("Copy full {what}", { what: label ?? t("address") })} ${value}`}>
        {t(state === "copied" ? STATE.copied : state === "failed" ? STATE.copyFailed : STATE.copy)}
      </button>
      <span className="visually-hidden" aria-live="polite">
        {state === "copied" ? t(STATE.copied) : state === "failed" ? t(STATE.copyFailed) : ""}
      </span>
    </span>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A small name tag after an address: Pion's own name, or a contract name published on the explorer. */
export function NameTag({ names, address }: { names?: Record<string, { name: string; source: "pion" | "explorer" }>; address: string }) {
  const n = names?.[address] ?? Object.entries(names ?? {}).find(([k]) => k.toLowerCase() === address.toLowerCase())?.[1];
  const t = useT();
  if (!n) return null;
  return (
    <span className={`badge name-tag name-tag-${n.source}`} title={t(n.source === "pion" ? NAME_TAG.pion : NAME_TAG.explorer)}>
      {n.name}
    </span>
  );
}

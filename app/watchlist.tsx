"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "./lang-provider";
import { useStatus } from "./holder-store";
import { tAgo, type T } from "@/lib/i18n/translate";
import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";
import type { Tier } from "@/lib/holder/config";

// The watchlist of a connected PION holder (lib/holder/watchlist.ts): the list in the wallet panel and the
// Follow button on a wallet report. Both read one copy of the list, fetched from /api/holder/watchlist once per
// connected wallet and replaced by the answer of every change.

type Item = { address: string; addedSec: number; lastLaunchSec: number | null };
type List = { items: Item[]; count: number; limit: number; chat: boolean; nowSec: number };

let list: List | null = null;
let listOwner: string | null = null;
let loadingFor: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function setList(owner: string, l: List) {
  list = l;
  listOwner = owner.toLowerCase();
  emit();
}

function loadList(owner: string) {
  const key = owner.toLowerCase();
  if ((listOwner === key && list) || loadingFor === key) return;
  loadingFor = key;
  fetch("/api/holder/watchlist", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ ok?: boolean } & List>) : null))
    .then((b) => {
      if (b?.ok) setList(owner, b);
    })
    .catch(() => undefined)
    .finally(() => {
      loadingFor = null;
    });
}

function useList(owner: string | null): List | null {
  useEffect(() => {
    if (owner) loadList(owner);
  }, [owner]);
  return useSyncExternalStore(
    subscribe,
    () => (owner && listOwner === owner.toLowerCase() ? list : null),
    () => null,
  );
}

/** Follows or stops following a wallet. Returns null when done, otherwise a short error code. */
async function change(owner: string, method: "POST" | "DELETE", address: string): Promise<string | null> {
  try {
    const r = await fetch("/api/holder/watchlist", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) });
    if (r.status === 429) return "rate-limited";
    const b = (await r.json().catch(() => ({}))) as { ok?: boolean; kind?: string } & List;
    if (!b.ok) return b.kind ?? "other";
    setList(owner, b);
    return null;
  } catch {
    return "other";
  }
}

function changeError(t: T, kind: string, limit: number): string {
  if (kind === "limit") return t("Your watchlist is full ({n} wallets). Remove one first.", { n: limit });
  if (kind === "bad-address") return t("That is not a valid wallet address.");
  if (kind === "below-threshold") return t("The watchlist is for Holder and Pro.");
  if (kind === "rate-limited") return t("Too many tries. Please wait a minute and try again.");
  return t("Something went wrong. Please try again.");
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function lastLaunch(t: T, item: Item, nowSec: number): string {
  if (!item.lastLaunchSec) return t("No launch seen since you followed it");
  const s = Math.max(0, nowSec - item.lastLaunchSec);
  const ago = s < 3600 ? tAgo(t, `${Math.max(1, Math.floor(s / 60))} min ago`) : s < 86_400 ? tAgo(t, `${Math.floor(s / 3600)} h ago`) : tAgo(t, `${Math.floor(s / 86_400)} d ago`);
  return t("Last launch {ago}", { ago });
}

/** The watchlist part of the wallet panel. */
export function WatchlistSection({ holder, limits }: { holder: { address: string; tier: Tier }; limits: Record<Tier, number> }) {
  const t = useT();
  const free = holder.tier === "free";
  const l = useList(free ? null : holder.address);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (free) {
    return (
      <dl className="wallet-rows">
        <div>
          <dt>{t("Watchlist")}</dt>
          <dd>{t("Holder and Pro")}</dd>
        </div>
      </dl>
    );
  }

  const limit = l?.limit ?? limits[holder.tier];
  async function act(method: "POST" | "DELETE", address: string) {
    setBusy(true);
    setError(null);
    const err = await change(holder.address, method, address);
    setBusy(false);
    if (err) setError(changeError(t, err, limit));
    else if (method === "POST") setInput("");
  }
  function add(ev: React.FormEvent) {
    ev.preventDefault();
    const v = input.trim();
    if (!isValidAddressInput(v)) return setError(changeError(t, "bad-address", limit));
    void act("POST", normalizeAddress(v));
  }

  return (
    <div className="watch">
      <h4 className="watch-head">
        <span>{t("Watchlist")}</span>
        <span className="watch-count">
          {l ? l.count : "…"} / {limit}
        </span>
      </h4>
      {l && l.items.length === 0 && <p className="watch-empty">{t("Follow a wallet from its report, or paste an address here.")}</p>}
      {l && l.items.length > 0 && (
        <ul className="watch-list">
          {l.items.map((i) => (
            <li key={i.address}>
              <Link href={`/wallet/${i.address}`} className="watch-addr">
                {short(i.address)}
                <small>{lastLaunch(t, i, l.nowSec)}</small>
              </Link>
              <button type="button" className="watch-x" aria-label={t("Stop following {a}", { a: short(i.address) })} onClick={() => act("DELETE", i.address)} disabled={busy}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="watch-add" onSubmit={add}>
        <input value={input} onChange={(ev) => setInput(ev.target.value)} placeholder={t("Paste a wallet address")} aria-label={t("Wallet address to follow")} spellCheck={false} autoComplete="off" />
        <button type="submit" disabled={busy || !input.trim()}>
          {t("Add")}
        </button>
      </form>
      {error && (
        <p className="watch-error" role="alert">
          {error}
        </p>
      )}
      <div className="watch-alerts">
        <span>{t("Alerts in Telegram")}</span>
        <span className={l?.chat ? "watch-on" : "watch-off"}>{l?.chat ? t("On") : t("Open the Pion bot to turn on")}</span>
      </div>
    </div>
  );
}

/** "Follow wallet" on a wallet report. Rendered only when the watchlist is on (see the wallet page). */
export function FollowButton({ address }: { address: string }) {
  const t = useT();
  const s = useStatus();
  const e = s?.enabled ? s : null;
  const h = e?.holder ?? null;
  const owner = h && h.tier !== "free" && e?.watch ? h.address : null;
  const l = useList(owner);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!e || !e.watch) return null;
  if (!owner) {
    return (
      <span className="follow">
        <Link href="/pion" className="follow-btn follow-off" title={t("The watchlist is for Holder and Pro.")}>
          ☆ {t("Follow wallet")} · {t("for PION holders")}
        </Link>
      </span>
    );
  }
  const following = l?.items.some((i) => i.address.toLowerCase() === address.toLowerCase()) ?? false;
  async function toggle() {
    if (!owner || !l) return;
    setBusy(true);
    setError(null);
    const err = await change(owner, following ? "DELETE" : "POST", address);
    setBusy(false);
    if (err) setError(changeError(t, err, l.limit));
  }
  return (
    <span className="follow">
      <button type="button" className={`follow-btn${following ? " follow-on" : ""}`} onClick={toggle} disabled={busy || !l} aria-pressed={following}>
        {following ? `★ ${t("Following")} · ${l?.count ?? 0} / ${l?.limit ?? 0}` : `☆ ${t("Follow wallet")}`}
      </button>
      {error && (
        <span className="follow-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

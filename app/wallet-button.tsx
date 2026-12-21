"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useLang, useT } from "./lang-provider";
import { Icon } from "./explorer/icons";
import { NUMBER_LOCALE, tAgo, type T } from "@/lib/i18n/translate";
import type { HolderStatus } from "@/lib/holder/service";

// The Connect wallet button (PION holders): in the status bar on wide screens, as a round icon in the phone header.
// Rendered only when the server has the feature on (lib/holder/config.ts). Pion never asks for a transaction:
// the wallet signs a plain text message (personal_sign), the server checks it and reads the PION balance.
// Both copies of the button share one status, fetched once per page load.

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
type Enabled = Extract<HolderStatus, { enabled: true }>;

let status: HolderStatus | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function setStatus(s: HolderStatus) {
  status = s;
  emit();
}
function load() {
  loading ??= fetch("/api/holder", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<HolderStatus>) : null))
    .then((s) => {
      if (s) setStatus(s);
    })
    .catch(() => undefined);
}
function useStatus(): HolderStatus | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      load();
      return () => listeners.delete(l);
    },
    () => status,
    () => null,
  );
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

type Step = { kind: "idle" } | { kind: "busy" } | { kind: "error"; text: string };

function errorText(t: T, kind: string): string {
  switch (kind) {
    case "no-wallet":
      return t("No wallet found in this browser. Open Pion in your wallet app's browser, or install a wallet extension.");
    case "rejected":
      return t("The signature was cancelled in your wallet.");
    case "expired":
      return t("The code expired. Please try again.");
    case "bad-signature":
      return t("The signature did not match this wallet. Please try again.");
    case "chain":
      return t("The PION balance could not be read right now. Please try again in a minute.");
    case "rate-limited":
      return t("Too many tries. Please wait a minute and try again.");
    default:
      return t("Something went wrong. Please try again.");
  }
}

async function connect(): Promise<string | null> {
  const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  if (!eth) return "no-wallet";
  let accounts: string[];
  try {
    accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  } catch {
    return "rejected";
  }
  const address = accounts?.[0];
  if (!address) return "rejected";
  const post = (path: string, body: unknown) =>
    fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const ch = await post("/api/holder/challenge", { address }).catch(() => null);
  if (!ch) return "other";
  if (ch.status === 429) return "rate-limited";
  const chBody = (await ch.json().catch(() => ({}))) as { ok?: boolean; message?: string };
  if (!chBody.ok || !chBody.message) return "other";
  const hex = `0x${Array.from(new TextEncoder().encode(chBody.message), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  let signature: string;
  try {
    signature = (await eth.request({ method: "personal_sign", params: [hex, address] })) as string;
  } catch {
    return "rejected";
  }
  const v = await post("/api/holder/verify", { address, signature }).catch(() => null);
  if (!v) return "other";
  if (v.status === 429) return "rate-limited";
  const vBody = (await v.json().catch(() => ({}))) as { ok?: boolean; kind?: string } & Partial<Enabled>;
  if (!vBody.ok) return vBody.kind ?? "other";
  setStatus({ enabled: true, holderMin: vBody.holderMin!, proMin: vBody.proMin!, reports: vBody.reports!, bot: Boolean(vBody.bot), holder: vBody.holder ?? null });
  return null;
}

function useOutside(open: boolean, close: () => void, ...roots: RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!roots.some((r) => r.current?.contains(e.target as Node))) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

export default function WalletButton({ place }: { place: "bar" | "header" }) {
  const s = useStatus();
  const t = useT();
  const lang = useLang();
  const [dialog, setDialog] = useState(false);
  const [panel, setPanel] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [botBusy, setBotBusy] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const pnl = useRef<HTMLDivElement>(null);
  const dlg = useRef<HTMLDivElement>(null);
  // The panel and the dialog are drawn at the end of <body> (a portal), so the status bar's clipping and the
  // header's layer never hide them. On wide screens the panel sits under the button; on phones CSS makes it a sheet.
  const [pos, setPos] = useState<CSSProperties>({});
  const openPanel = (open: boolean) => {
    const r = root.current?.getBoundingClientRect();
    if (open && r) setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    setPanel(open);
  };
  useOutside(panel, () => setPanel(false), root, pnl);
  useOutside(dialog && step.kind !== "busy", () => setDialog(false), dlg);

  // Before the status arrives the button shows "Connect wallet" (the server renders it only when the feature is on).
  if (s && !s.enabled) return null;
  const e = s?.enabled ? s : null;
  const n = (v: number) => v.toLocaleString(NUMBER_LOCALE[lang]);
  const h = e?.holder ?? null;
  const tierName = (tier: string) => (tier === "pro" ? t("Pro") : tier === "holder" ? t("Holder") : t("Free"));

  async function start() {
    setStep({ kind: "busy" });
    const err = await connect();
    if (err) setStep({ kind: "error", text: errorText(t, err) });
    else {
      setStep({ kind: "idle" });
      setDialog(false);
      openPanel(true);
    }
  }

  async function openBot() {
    // The tab is opened right away (inside the click), then sent to the one-time link: browsers block a
    // window opened after a network wait.
    const tab = window.open("", "_blank");
    setBotBusy(true);
    try {
      const r = await fetch("/api/holder/telegram", { method: "POST" });
      const body = (await r.json().catch(() => ({}))) as { ok?: boolean; url?: string };
      if (body.ok && body.url && /^https:\/\/t\.me\//.test(body.url)) {
        if (tab) tab.location.href = body.url;
        else window.location.href = body.url;
      } else tab?.close();
    } catch {
      tab?.close();
    } finally {
      setBotBusy(false);
    }
  }

  async function disconnect() {
    await fetch("/api/holder", { method: "DELETE" }).catch(() => undefined);
    setPanel(false);
    if (e) setStatus({ ...e, holder: null });
  }

  const minutes = h ? Math.max(0, Math.floor(h.checkedAgoSec / 60)) : 0;
  const checked = minutes < 1 ? tAgo(t, "just now") : minutes < 60 ? tAgo(t, `${minutes} min ago`) : tAgo(t, `${Math.floor(minutes / 60)} h ago`);

  return (
    <div className={`wallet wallet-${place}`} ref={root}>
      {h ? (
        <button type="button" className={`wallet-chip tier-${h.tier}`} aria-expanded={panel} aria-controls={panelId} onClick={() => openPanel(!panel)}>
          <span className="wallet-tier">{tierName(h.tier)}</span>
          <span className="wallet-addr">{short(h.address)}</span>
        </button>
      ) : (
        <button type="button" className="wallet-connect" onClick={() => (setStep({ kind: "idle" }), setDialog(true))} aria-label={t("Connect wallet")}>
          <Icon name="wallet" size={place === "header" ? 18 : 14} />
          <span className="wallet-label">{t("Connect wallet")}</span>
        </button>
      )}

      {h && e && typeof document !== "undefined" && createPortal(
        <div id={panelId} ref={pnl} className="wallet-panel" style={pos} role="dialog" aria-label={t("Your PION tier")} hidden={!panel}>
          <p className="wallet-panel-title">
            {t("Tier")} <b>{tierName(h.tier)}</b> · {n(h.balance)} PION
          </p>
          <dl className="wallet-rows">
            <div>
              <dt>{t("Reports per 10 min")}</dt>
              <dd>{e.reports[h.tier]}</dd>
            </div>
            <div>
              <dt>{t("Wallet")}</dt>
              <dd>{short(h.address)}</dd>
            </div>
            <div>
              <dt>{t("Balance checked")}</dt>
              <dd>{checked}</dd>
            </div>
            {e.bot && (
              <div>
                <dt>{t("Telegram bot")}</dt>
                <dd>{h.tier === "free" ? t("Holder and Pro") : t("Included")}</dd>
              </div>
            )}
          </dl>
          {e.bot && h.tier !== "free" && (
            <button type="button" className="wallet-bot" onClick={openBot} disabled={botBusy}>
              ✈ {t("Open the Pion bot")}
            </button>
          )}
          {h.tier !== "pro" && (
            <p className="wallet-next">
              {h.tier === "free" ? t("Holder from {n} PION", { n: n(e.holderMin) }) : t("Pro from {n} PION", { n: n(e.proMin) })}
            </p>
          )}
          <Link href="/pion" className="wallet-about" onClick={() => setPanel(false)}>
            {t("About the PION token")}
          </Link>
          <button type="button" className="wallet-link" onClick={disconnect}>
            {t("Disconnect")}
          </button>
        </div>,
        document.body,
      )}

      {dialog && createPortal(
        <div className="wallet-overlay">
          <div className="wallet-dialog" role="dialog" aria-modal="true" aria-label={t("Prove you hold PION")} ref={dlg}>
            <h3>{t("Prove you hold PION")}</h3>
            <p>{t("Your wallet will ask you to sign a short message. Signing is free and sends nothing.")}</p>
            <ul>
              <li>{t("No gas, no transaction, no approval.")}</li>
              <li>{t("Pion only reads your PION balance.")}</li>
              <li>{t("Stays connected for 7 days in this browser.")}</li>
            </ul>
            {e && (
              <p className="wallet-tiers">
                {t("Holder from {n} PION", { n: n(e.holderMin) })} · {t("Pro from {n} PION", { n: n(e.proMin) })}
              </p>
            )}
            <p className="wallet-more">
              <Link href="/pion" onClick={() => setDialog(false)}>
                {t("About the PION token")}
              </Link>
            </p>
            {step.kind === "error" && (
              <p className="wallet-error" role="alert">
                {step.text}
              </p>
            )}
            <div className="wallet-actions">
              <button type="button" className="wallet-sign" onClick={start} disabled={step.kind === "busy"}>
                {step.kind === "busy" ? t("Check your wallet…") : t("Sign message")}
              </button>
              <button type="button" className="wallet-cancel" onClick={() => setDialog(false)} disabled={step.kind === "busy"}>
                {t("Cancel")}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

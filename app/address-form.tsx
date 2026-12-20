"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";
import { reportPath } from "@/lib/tools/token-check-parse";
import { HOME, STATE } from "@/lib/ui/strings";
import { useT } from "./lang-provider";
import { Icon } from "./explorer/icons";

/** True when a key press happens while the user is typing somewhere (then "/" is just a character). */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

// Address input with validation, styled as an explorer search bar: a search icon inside on the left, the
// button inside on the right (stacked below on phones) and a "/" hint; pressing "/" anywhere outside another
// field focuses the input. A report link with an invalid address redirects here with ?invalid=1, and the
// message explains why.
export default function AddressForm() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const fromUrl = params.get("invalid") === "1";
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(fromUrl ? HOME.invalidFromUrl : null);
  const [resolving, setResolving] = useState(false);
  const inputId = useId();
  const messageId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Wallet or token: one cheap lookup on the server (see lib/tools/address-kind.ts); on any failure, the wallet
  // report, as before.
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (resolving) return;
    if (!isValidAddressInput(value)) {
      setError(HOME.invalidInput);
      return;
    }
    setError(null);
    const address = normalizeAddress(value);
    setResolving(true);
    let kind: string | null = null;
    try {
      const res = await fetch(`/api/address-kind/${address}`, { cache: "no-store", headers: { accept: "application/json" } });
      // Per-visitor limit reached: say so here; opening a report now would hit the same limit.
      if (res.status === 429) {
        setResolving(false);
        setError(STATE.rateLimited);
        return;
      }
      const body = (await res.json()) as { ok?: boolean; kind?: string };
      kind = body.ok ? (body.kind ?? null) : null;
    } catch {
      kind = null;
    }
    setResolving(false);
    router.push(reportPath(kind, address));
  }

  return (
    <form className="address-form" onSubmit={onSubmit} noValidate>
      <label htmlFor={inputId}>{t(HOME.inputLabel)}</label>
      <div className="input-row search-bar">
        <Icon name="search" size={20} className="search-icon" />
        <input
          ref={inputRef}
          id={inputId}
          name="address"
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t(HOME.inputPlaceholder)}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? messageId : undefined}
          aria-keyshortcuts="/"
        />
        <kbd className="key-hint" aria-hidden="true" title={t("Press / to search")}>
          /
        </kbd>
        <button type="submit" className="btn">
          {t(resolving ? HOME.resolving : HOME.submit)}
        </button>
      </div>
      <p id={messageId} className="form-message" role="alert" aria-live="polite">
        {error ? t(error) : ""}
      </p>
    </form>
  );
}

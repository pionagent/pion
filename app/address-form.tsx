"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";
import { HOME } from "@/lib/ui/strings";

// Address input with validation. A report link with an invalid address redirects here with ?invalid=1, and the
// message explains why.
export default function AddressForm() {
  const router = useRouter();
  const params = useSearchParams();
  const fromUrl = params.get("invalid") === "1";
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(fromUrl ? HOME.invalidFromUrl : null);
  const inputId = useId();
  const messageId = useId();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!isValidAddressInput(value)) {
      setError(HOME.invalidInput);
      return;
    }
    setError(null);
    router.push(`/wallet/${normalizeAddress(value)}`);
  }

  return (
    <form className="address-form" onSubmit={onSubmit} noValidate>
      <label htmlFor={inputId}>{HOME.inputLabel}</label>
      <div className="input-row">
        <input
          id={inputId}
          name="address"
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={HOME.inputPlaceholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? messageId : undefined}
        />
        <button type="submit" className="btn">
          {HOME.submit}
        </button>
      </div>
      <p id={messageId} className="form-message" role="alert" aria-live="polite">
        {error ?? ""}
      </p>
    </form>
  );
}

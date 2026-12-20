"use client";

import { Suspense, type ReactNode } from "react";
import { HERO } from "@/lib/ui/strings";
import AddressForm from "./address-form";
import { useT } from "./lang-provider";

type HeroText = { label: string; titleLead: string; titleAccent: string; body: string };

// The hero at the top of the home page and the report pages: label, headline, one line of context and the
// search box (wallet or token). The form reads ?invalid=1 from the URL, which is only known at request time,
// hence Suspense. The token pages pass their own wording.
export default function Hero({ children, text = HERO, card = false }: { children?: ReactNode; text?: HeroText; card?: boolean }) {
  const t = useT();
  return (
    <section className={card ? "hero hero-card panel" : "hero"} aria-labelledby="hero-title">
      <p className="eyebrow">{t(text.label)}</p>
      <h1 id="hero-title">
        <span>{t(text.titleLead)}</span> <span className="accent">{t(text.titleAccent)}</span>
      </h1>
      {!card && <p className="hero-body">{t(text.body)}</p>}
      <Suspense fallback={<div className="address-form" aria-hidden="true" style={{ minHeight: 84 }} />}>
        <AddressForm />
      </Suspense>
      {children}
    </section>
  );
}

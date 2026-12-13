import { Suspense, type ReactNode } from "react";
import { HERO } from "@/lib/ui/strings";
import AddressForm from "./address-form";

// The hero at the top of the home page and the report page: label, headline, one line of context and the
// wallet input. The form reads ?invalid=1 from the URL, which is only known at request time, hence Suspense.
export default function Hero({ children }: { children?: ReactNode }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <p className="eyebrow">{HERO.label}</p>
      <h1 id="hero-title">
        <span>{HERO.titleLead}</span> <span className="accent">{HERO.titleAccent}</span>
      </h1>
      <p className="hero-body">{HERO.body}</p>
      <Suspense fallback={<div className="address-form" aria-hidden="true" style={{ minHeight: 84 }} />}>
        <AddressForm />
      </Suspense>
      {children}
    </section>
  );
}

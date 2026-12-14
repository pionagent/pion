import { Suspense, type ReactNode } from "react";
import { HERO } from "@/lib/ui/strings";
import AddressForm from "./address-form";

type HeroText = { label: string; titleLead: string; titleAccent: string; body: string };

// The hero at the top of the home page and the report pages: label, headline, one line of context and the
// search box (wallet or token). The form reads ?invalid=1 from the URL, which is only known at request time,
// hence Suspense. The token pages pass their own wording.
export default function Hero({ children, text = HERO }: { children?: ReactNode; text?: HeroText }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <p className="eyebrow">{text.label}</p>
      <h1 id="hero-title">
        <span>{text.titleLead}</span> <span className="accent">{text.titleAccent}</span>
      </h1>
      <p className="hero-body">{text.body}</p>
      <Suspense fallback={<div className="address-form" aria-hidden="true" style={{ minHeight: 84 }} />}>
        <AddressForm />
      </Suspense>
      {children}
    </section>
  );
}

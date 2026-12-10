import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { HOME, NEUTRAL_NOTE, SITE } from "@/lib/ui/strings";
import AddressForm from "./address-form";
import StatusLine from "./status-line";

export default function Home() {
  return (
    <main className="page">
      <section className="hero">
        <Image src="/pion-logo.svg" alt="Pion logo" width={72} height={104} priority unoptimized />
        <h1>{SITE.name}</h1>
        <p>{SITE.description}</p>
      </section>

      {/* The form reads ?invalid=1 from the URL, which is only known at request time. */}
      <Suspense fallback={<div className="address-form" aria-hidden="true" style={{ minHeight: 120 }} />}>
        <AddressForm />
      </Suspense>

      <div className="examples">
        <p>{HOME.examplesTitle}</p>
        <ul>
          {HOME.examples.map((e) => (
            <li key={e.address}>
              <Link href={`/wallet/${e.address}`}>{e.address}</Link>
              <span> · {e.note}</span>
            </li>
          ))}
        </ul>
        <p className="neutral-note" style={{ marginTop: 20 }}>
          {NEUTRAL_NOTE}
        </p>
        <p style={{ marginTop: 12 }}>
          <Link href="/method">{HOME.methodLink}</Link>
        </p>
        <StatusLine />
      </div>
    </main>
  );
}

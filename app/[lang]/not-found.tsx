"use client";

import Link from "next/link";
import { NOT_FOUND } from "@/lib/ui/strings";
import { useT } from "@/app/lang-provider";

// A client component so it can read the page language (not-found pages get no route params).
export default function NotFound() {
  const t = useT();
  return (
    <main className="page">
      <section className="panel not-found">
        <h1>{t(NOT_FOUND.title)}</h1>
        <p>{t(NOT_FOUND.body)}</p>
        <Link href="/" className="btn">
          {t(NOT_FOUND.back)}
        </Link>
      </section>
    </main>
  );
}

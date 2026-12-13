import type { ReactNode } from "react";

// Shared layout for the plain text pages (About, Disclaimer, Forward test): a small monospace label, the title,
// a short intro, then sections in the standard panel style. Server components only; no data fetching.

export function StaticPage({ label, title, intro, children }: { label: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <main className="page">
      <header className="page-head">
        <p className="eyebrow">{label}</p>
        <h1>{title}</h1>
        <p className="page-intro">{intro}</p>
      </header>
      <div className="page-sections">{children}</div>
    </main>
  );
}

export function PageSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel page-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

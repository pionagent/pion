import type { ReactNode } from "react";

// Shared layout for the plain text pages (About, Docs, FAQ, Privacy, Terms, Disclaimer, Forward test): a small
// monospace label, the title (H1), a short intro and an optional line under it (such as "Last updated"), then
// sections in the standard panel style. With `aside` (a table of contents), the sections get a sticky column on
// the left on wide screens. Server components only; no data fetching.

export function StaticPage({
  label,
  title,
  intro,
  meta,
  aside,
  children,
}: {
  label: string;
  title: string;
  intro: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const sections = <div className="page-sections">{children}</div>;
  return (
    <main className="page">
      <header className="page-head">
        <p className="eyebrow">{label}</p>
        <h1>{title}</h1>
        <p className="page-intro">{intro}</p>
        {meta}
      </header>
      {aside ? (
        <div className="toc-layout">
          {aside}
          {sections}
        </div>
      ) : (
        sections
      )}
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

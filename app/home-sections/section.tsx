import type { ReactNode } from "react";

// One full-width home page section: a small monospace label, an H2 (the home page keeps a single H1 in the
// hero) and the content. `id` is the anchor the section bar, the menu and the footer link to (/#id).
export function HomeSection({ id, label, title, intro, children }: { id: string; label: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="panel home-section" aria-labelledby={`${id}-title`}>
      <p className="eyebrow">{label}</p>
      <h2 id={`${id}-title`}>{title}</h2>
      {intro && <p className="home-section-intro">{intro}</p>}
      {children}
    </section>
  );
}

/** A titled block inside a section (H3), with its own anchor when `id` is given. */
export function SubSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <div className="sub-section" id={id}>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/** "Last updated: ..." line for Privacy, Terms and the Litepaper. */
export function LastUpdated({ date }: { date: string }) {
  return <p className="last-updated">Last updated: {date}</p>;
}

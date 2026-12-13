import type { ReactNode } from "react";

// Building blocks for the About, Docs, FAQ, Privacy and Terms pages, which use the shared StaticPage layout
// (app/static-page.tsx): the page title is the H1, and each titled block below is a standard panel with an H2.

/** A titled panel (H2), with its own anchor when `id` is given. */
export function SubSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section className="panel page-section sub-section" id={id}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/**
 * A titled panel that opens and closes (native <details>, so it works without JavaScript and with the keyboard).
 * Used by the Docs page so it stays short on a phone.
 */
export function CollapsibleSection({ id, title, open, children }: { id: string; title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="panel page-section sub-section collapsible" id={id} open={open}>
      <summary>
        <h2>{title}</h2>
      </summary>
      <div className="collapsible-body">{children}</div>
    </details>
  );
}

/** "Last updated: ..." line for Privacy, Terms and the Litepaper. */
export function LastUpdated({ date }: { date: string }) {
  return <p className="last-updated">Last updated: {date}</p>;
}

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
export function LastUpdated({ date, label = "Last updated" }: { date: string; label?: string }) {
  return (
    <p className="last-updated">
      {label}: {date}
    </p>
  );
}

/** Under the title of a translated legal page: the English version is the one that applies. */
export function TranslationNote({ children }: { children: ReactNode }) {
  return <p className="last-updated translation-note">{children}</p>;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "16 December 2026" in another language ("2026年12月16日", "16 de diciembre de 2026"); unchanged if it does not parse. */
export function localDate(english: string, locale: string): string {
  const m = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(english.trim());
  const month = m ? MONTHS.indexOf(m[2]) : -1;
  if (!m || month < 0) return english;
  const d = new Date(Date.UTC(Number(m[3]), month, Number(m[1])));
  return d.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

import type { Metadata } from "next";
import { langOf } from "./config";
import { makeT } from "./translate";

/**
 * generateMetadata for a page under app/[lang]: the English title and description, translated into the page's
 * language. `pageMetadata` keeps the English text readable for tests.
 */
export function localizedMetadata(english: { title: string; description: string }) {
  return async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
    const t = makeT(langOf((await params).lang));
    return { title: t(english.title), description: t(english.description) };
  };
}

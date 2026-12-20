// The languages Pion can show. English is the source text (lib/ui/strings.ts and the pages themselves); the
// other languages are phrase tables keyed by that English text (lib/i18n/zh.json, lib/i18n/es.json).
//
// How a language is chosen: the settings menu stores it in the LANG_COOKIE cookie, and proxy.ts rewrites every
// page request to /<lang>/<path> (app/[lang]/...), so the address in the browser never changes and every
// language is still a prerendered page. No cookie means English.

export const LANGS = ["en", "zh", "es"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "en";
export const LANG_COOKIE = "pion-lang";

/** Names shown in the settings menu, each in its own language. */
export const LANG_NAMES: Record<Lang, string> = { en: "English", zh: "简体中文", es: "Español" };

/** The value for <html lang>. */
export const HTML_LANG: Record<Lang, string> = { en: "en", zh: "zh-Hans", es: "es" };

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

/** The language of a [lang] route segment (anything unknown is English). */
export function langOf(v: string): Lang {
  return isLang(v) ? v : DEFAULT_LANG;
}

/** The language a cookie value asks for; anything unknown is English. */
export function langFromCookie(v: string | undefined | null): Lang {
  return isLang(v) ? v : DEFAULT_LANG;
}

/**
 * The internal path a page request is rewritten to, or null when it must not be rewritten: API routes, Next.js
 * files and anything with a file extension (images, robots.txt) are served as they are.
 */
export function langRewritePath(pathname: string, lang: Lang): string | null {
  if (pathname.startsWith("/api/") || pathname === "/api" || pathname.startsWith("/_next/")) return null;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (last.includes(".")) return null;
  return pathname === "/" ? `/${lang}` : `/${lang}${pathname}`;
}

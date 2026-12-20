import { type Lang } from "./config";
import ES_API from "./es.api.json";
import ES from "./es.json";
import ZH_API from "./zh.api.json";
import ZH from "./zh.json";

// Translation by phrase: the English text is the key. A phrase with no translation is shown in English, so a
// missing entry never breaks a page. Placeholders like {n} are filled in after translating.
//
// Two tables per language: <lang>.json holds the pages' own text (filled in with vars by the caller), and
// <lang>.api.json holds the sentences the API sends already filled in (reasons, limitations, explanations).
// Only the API table's {placeholder} phrases are matched against filled-in text, so a short page template such
// as "{a} of {b}" never swallows an API sentence it was not written for.

export type Phrases = Readonly<Record<string, string>>;
export type Vars = Readonly<Record<string, string | number>>;
export type T = (english: string, vars?: Vars) => string;

const TABLES: Record<Lang, Phrases | null> = { en: null, zh: { ...ZH_API, ...ZH }, es: { ...ES_API, ...ES } };
const API_TABLES: Record<Lang, Phrases> = { en: {}, zh: ZH_API, es: ES_API };

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : whole));
}

/** Phrases with {placeholders}, as regular expressions, for text that arrives already filled in (from the API). */
type Pattern = { re: RegExp; names: string[]; text: string };
const NUMBER_NAME = /^(n|pct)\d?$/;
const PATTERNS = new Map<Lang, Pattern[]>();

function patternsOf(lang: Lang): Pattern[] {
  let list = PATTERNS.get(lang);
  if (list) return list;
  list = [];
  for (const [key, text] of Object.entries(API_TABLES[lang])) {
    if (!/\{\w+\}/.test(key)) continue;
    const names: string[] = [];
    const src = key
      .split(/(\{\w+\})/)
      .map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        names.push(m[1]);
        // Number placeholders ({n}, {n2}, {pct}...) only match a number, so they cannot swallow words.
        return NUMBER_NAME.test(m[1]) ? "([-+<>~]?[\\d.,]+%?)" : "(.+?)";
      })
      .join("");
    list.push({ re: new RegExp(`^${src}$`, "s"), names, text });
  }
  // Longer keys first, so the most specific phrase wins.
  list.sort((a, b) => b.re.source.length - a.re.source.length);
  PATTERNS.set(lang, list);
  return list;
}

/** One phrase: an exact entry, or text that came filled in from a phrase with {placeholders}; else null. */
function phrase(lang: Lang, table: Phrases, english: string, depth: number): string | null {
  if (Object.prototype.hasOwnProperty.call(table, english)) return table[english];
  if (depth > 4) return null;
  for (const p of patternsOf(lang)) {
    const m = p.re.exec(english);
    if (!m) continue;
    const found: Record<string, string> = {};
    p.names.forEach((n, i) => (found[n] = phrase(lang, table, m[i + 1], depth + 1) ?? listOf(lang, table, m[i + 1], depth + 1) ?? m[i + 1]));
    return fill(p.text, found);
  }
  return null;
}

/** A filled-in list ("a; b" or "a, b"): each item translated on its own, or null when no item is known. */
function listOf(lang: Lang, table: Phrases, text: string, depth: number): string | null {
  for (const sep of ["; ", ", "]) {
    if (!text.includes(sep)) continue;
    const items = text.split(sep).map((x) => phrase(lang, table, x, depth));
    if (items.every((x) => x === null)) continue;
    const joiner = lang === "zh" ? (sep === "; " ? "；" : "、") : sep;
    return items.map((x, i) => x ?? text.split(sep)[i]).join(joiner);
  }
  return null;
}

/**
 * Splits text into sentences: after ". ", "? ", "! " or ": " when a capital letter or a digit follows. Each part
 * keeps its punctuation; the spaces between parts are kept apart so they can be joined back.
 */
function sentences(text: string): string[] {
  return text.split(/(?<=[.?!:;)])(\s+)(?=[A-Z0-9"(])/);
}

/** Space between translated sentences: none in Chinese (its full stop already separates them). */
const SENTENCE_GAP: Record<Lang, string | null> = { en: null, zh: "", es: null };

export function translate(lang: Lang, english: string, vars?: Vars): string {
  const table = TABLES[lang];
  if (!table) return fill(english, vars);
  if (vars) return fill(Object.prototype.hasOwnProperty.call(table, english) ? table[english] : english, vars);
  const whole = phrase(lang, table, english, 0);
  if (whole !== null) return whole;
  // Text built from several sentences (API reasons and limitations): translate each sentence on its own.
  const parts = sentences(english);
  if (parts.length === 1) return english;
  const gap = SENTENCE_GAP[lang];
  return parts.map((part, i) => (i % 2 === 1 ? (gap ?? part) : sentence(lang, table, part))).join("");
}

const FULL_STOP: Record<Lang, string> = { en: ".", zh: "。", es: "." };

/** One sentence: as a phrase, or as a phrase without its full stop (labels are kept without one). */
function sentence(lang: Lang, table: Phrases, part: string): string {
  const hit = phrase(lang, table, part, 0);
  if (hit !== null) return hit;
  if (part.endsWith(".")) {
    const bare = phrase(lang, table, part.slice(0, -1), 0);
    if (bare !== null) return /[.。!?！？]$/.test(bare) ? bare : bare + FULL_STOP[lang];
  }
  return part;
}

/** A translate function bound to one language. */
export function makeT(lang: Lang): T {
  return (english, vars) => translate(lang, english, vars);
}

/** Locale for numbers and dates. */
export const NUMBER_LOCALE: Record<Lang, string> = { en: "en-US", zh: "zh-CN", es: "es-ES" };

/** Translates relativeTime()'s English ("just now", "12 min ago", "3 h ago", "2 d ago"). */
export function tAgo(t: T, english: string): string {
  const m = /^(\d+) (min|h|d) ago$/.exec(english);
  return m ? t(`{n} ${m[2]} ago`, { n: m[1] }) : t(english);
}

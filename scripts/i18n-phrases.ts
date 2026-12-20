// Lists every English phrase the pages pass to the translator, so a test can check that each language has all
// of them. Run: npx tsx scripts/i18n-phrases.ts (prints JSON). The test uses collectPhrases() directly.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** Plain string values anywhere inside a value (functions and non-strings are skipped). */
function strings(v: unknown, out: Set<string>) {
  if (typeof v === "string") out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
}

/** Literal first arguments of t("..."), from the source files under app/ and lib/. */
export function literalPhrases(): Set<string> {
  const out = new Set<string>();
  for (const f of [...walk("app"), ...walk("lib")]) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) out.add(JSON.parse(`"${m[1]}"`));
    for (const m of src.matchAll(/pageMetadata = \{ title: "((?:[^"\\]|\\.)*)", description: "((?:[^"\\]|\\.)*)" \}/g)) {
      out.add(JSON.parse(`"${m[1]}"`));
      out.add(JSON.parse(`"${m[2]}"`));
    }
    for (const m of src.matchAll(/\bt\(\s*[^"(),]+\?\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
      out.add(JSON.parse(`"${m[1]}"`));
      out.add(JSON.parse(`"${m[2]}"`));
    }
  }
  return out;
}

export async function collectPhrases(): Promise<string[]> {
  const out = literalPhrases();
  const strs = await import("../lib/ui/strings");
  const site = await import("../lib/site");
  const rail = await import("../lib/rail");
  const skip = new Set(["SITE.name"]);
  for (const [k, v] of Object.entries(strs)) if (!skip.has(k)) strings(v, out);
  strings(site.NAV, out);
  strings(site.LINK_GROUPS.map((g) => g.title), out);
  strings(site.SOCIAL_LABELS, out);
  strings([rail.RAIL_HOME.label, ...rail.RAIL_GROUPS.map((g) => [g.title, g.sub?.title])], out);
  strings(rail.BAR_ITEMS.map((i) => i.label), out);
  strings(Object.values(rail.BAR_SHEETS).map((s) => s.title), out);
  // Relative times (lib/i18n/translate.ts tAgo).
  for (const u of ["min", "h", "d"]) out.add(`{n} ${u} ago`);
  out.add("just now");
  // Wallet bands shown on the home page's recent checks.
  for (const b of ["established", "neutral", "caution", "weak signals", "insufficient history", "insufficient data", "not a wallet"]) out.add(b);
  return [...out].filter((s) => /[A-Za-z]/.test(s) && !/^0x[0-9a-f]{40}$/i.test(s) && !/^(https?:|\/|#)/.test(s) && s !== "Pion").sort();
}

if (process.argv[1]?.endsWith("i18n-phrases.ts")) {
  collectPhrases().then((p) => console.log(JSON.stringify(p, null, 1)));
}

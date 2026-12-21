import { holderConfig } from "./config";

// The official PION token, for the PION token page and for the warning on token reports. Before launch
// (PION_TOKEN_ADDRESS unset) there is no official token and nothing is shown.
//
//   PION_PONS_URL  optional: the token's page on Pons, shown as "View on Pons" on the PION token page.

export type OfficialToken = { address: string; ponsUrl: string | null; holderMin: number; proMin: number };

export function officialToken(env: Record<string, string | undefined> = process.env): OfficialToken | null {
  const c = holderConfig(env);
  if (!c) return null;
  const pons = (env.PION_PONS_URL ?? "").trim();
  return { address: c.token, ponsUrl: /^https:\/\/[^\s"'<>]+$/.test(pons) ? pons : null, holderMin: c.holderMin, proMin: c.proMin };
}

/**
 * True when a token's name or symbol looks like PION: "PION", "$pion", "Pion Agent", "PionAI", "PION token".
 * Words that only start with the letters, such as "Pioneer", do not count.
 */
export function looksLikePion(name: string | null | undefined, symbol: string | null | undefined): boolean {
  return [name, symbol].some((v) => {
    const s = (v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return s.startsWith("pion") && !s.startsWith("pionee") && !s.startsWith("pions") && !s.startsWith("pionic");
  });
}

/** What a token report should say: the official token, a look-alike, or nothing. */
export function pionMatch(address: string, name: string | null | undefined, symbol: string | null | undefined, official: string | null): "official" | "fake" | null {
  if (!official) return null;
  if (address.toLowerCase() === official.toLowerCase()) return "official";
  return looksLikePion(name, symbol) ? "fake" : null;
}

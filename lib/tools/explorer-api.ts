// The Robinhood Chain explorer (Blockscout) and its API.
//
// Pages: robinhoodchain.blockscout.com (listed for chain 4663 in ethereum-lists/chains; EIP-3091 paths).
// API: Blockscout's hosted API, https://api.blockscout.com/4663/api, Etherscan-style (module=...&action=...).
// It needs a free key from dev.blockscout.com (BLOCKSCOUT_API_KEY; free tier: 5 requests per second and
// 100,000 credits per day, checked in Blockscout's docs on 2026-12-16). It costs no Alchemy CU. Without the
// key, every feature that uses it says "unknown" or is left out; nothing else breaks.
//
// The key is a secret: it is sent only to api.blockscout.com and never appears in a page, a log or an error.

export const EXPLORER_URL = "https://robinhoodchain.blockscout.com";
const API_BASE = "https://api.blockscout.com/4663/api";

/** The explorer API key, or null when it is not set. */
export function explorerApiKey(env: Record<string, string | undefined> = process.env): string | null {
  const k = (env.BLOCKSCOUT_API_KEY ?? "").trim();
  return k.length > 0 ? k : null;
}

/** The API URL for Etherscan-style parameters, or null when no key is set. */
export function explorerApiUrl(params: Record<string, string>, env: Record<string, string | undefined> = process.env): string | null {
  const key = explorerApiKey(env);
  if (!key) return null;
  const q = new URLSearchParams({ ...params, apikey: key });
  return `${API_BASE}?${q.toString()}`;
}

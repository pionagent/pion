import { getAddress, type Address } from "viem";

// Whether a contract's source code is published (verified) on the Elysium explorer, Kinetiq's Blockscout at
// elysium.kinetiq.xyz (listed for chain 99901 in ethereum-lists/chains and in Chainstack's Elysium docs).
// It uses the explorer's Etherscan-style API (module=contract&action=getsourcecode), which needs no key and
// costs no Alchemy CU. Checked on 2026-12-16: verified contracts return SourceCode and CompilerVersion; other
// addresses return the same shape with both empty. Most Montra tokens are not published, so "not published"
// is a plain fact here, not a warning.
//
// The token report never waits long for it: one call, a 4 second limit, and any failure becomes "unknown".
// Results stay in memory: a published contract for a day, a not-published one for an hour (it may be
// published later), unknown not at all.

export const EXPLORER_URL = "https://elysium.kinetiq.xyz";
const API_URL = `${EXPLORER_URL}/api`;
const TIMEOUT_MS = 4000;
const PUBLISHED_TTL_MS = 24 * 60 * 60_000;
const NOT_PUBLISHED_TTL_MS = 60 * 60_000;
const MAX_ENTRIES = 1000;

export type SourceCode =
  | { status: "published"; contractName: string | null; compiler: string | null; explorerUrl: string }
  | { status: "not-published"; explorerUrl: string }
  | { status: "unknown"; explorerUrl: string };

/** The explorer page of an address (EIP-3091 path). */
export const explorerAddressUrl = (address: string) => `${EXPLORER_URL}/address/${getAddress(address)}`;

/** Reads the explorer's answer. Anything unexpected is "unknown", never "not published". */
export function parseSourceCode(address: Address, body: unknown): SourceCode {
  const explorerUrl = explorerAddressUrl(address);
  const b = body as { status?: unknown; result?: unknown };
  if (typeof b !== "object" || b === null || b.status !== "1" || !Array.isArray(b.result) || b.result.length === 0) return { status: "unknown", explorerUrl };
  const r = b.result[0] as { SourceCode?: unknown; CompilerVersion?: unknown; ContractName?: unknown };
  if (typeof r !== "object" || r === null || typeof r.SourceCode !== "string") return { status: "unknown", explorerUrl };
  if (r.SourceCode.trim() === "") return { status: "not-published", explorerUrl };
  const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
  return { status: "published", contractName: text(r.ContractName), compiler: text(r.CompilerVersion), explorerUrl };
}

type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

const cache = new Map<string, { value: SourceCode; until: number }>();

export function clearSourceCodeCache() {
  cache.clear();
}

/** Never throws: a slow or failing explorer gives "unknown". */
export async function getSourceCode(address: Address, opts: { fetchImpl?: FetchLike; now?: number } = {}): Promise<SourceCode> {
  const key = address.toLowerCase();
  const now = opts.now ?? Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.value;
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  let value: SourceCode;
  try {
    const url = `${API_URL}?module=contract&action=getsourcecode&address=${getAddress(address)}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
    value = res.ok ? parseSourceCode(address, await res.json()) : { status: "unknown", explorerUrl: explorerAddressUrl(address) };
  } catch {
    value = { status: "unknown", explorerUrl: explorerAddressUrl(address) };
  }
  if (value.status !== "unknown") {
    cache.delete(key);
    cache.set(key, { value, until: now + (value.status === "published" ? PUBLISHED_TTL_MS : NOT_PUBLISHED_TTL_MS) });
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  }
  return value;
}

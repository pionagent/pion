import { getAddress, type Address } from "viem";
import { EXPLORER_URL, explorerApiUrl } from "@/lib/tools/explorer-api";

// Whether a contract's source code is published (verified) on the Robinhood Chain explorer (Blockscout),
// through its Etherscan-style API (module=contract&action=getsourcecode; see explorer-api.ts). No Alchemy
// CU. Verified contracts return SourceCode and CompilerVersion; other addresses return the same shape with
// both empty. Most launchpad tokens are not published, so "not published" is a plain fact here, not a
// warning.
//
// Tokens that are EIP-1167 clones of one base contract are recognised too: the base contract's status is
// read, its runtime code coming from the explorer's eth_getCode (module=proxy).
//
// The token report never waits long for it: the calls run in parallel, each with a 4 second limit, and any
// failure (or a missing API key) becomes "unknown" (or no clone line).
// Results stay in memory: a published contract for a day, a not-published one for an hour (it may be
// published later), unknown not at all.

export { EXPLORER_URL };
const TIMEOUT_MS = 4000;
const PUBLISHED_TTL_MS = 24 * 60 * 60_000;
const NOT_PUBLISHED_TTL_MS = 60 * 60_000;
const MAX_ENTRIES = 1000;

/**
 * A minimal proxy (EIP-1167 clone): the token's own code only forwards every call to one base contract, so the
 * base contract's code is what runs. Pons V2 tokens are full contracts, not clones (checked on 2026-12-16:
 * 3,248 bytes of code, the same in the tokens checked), so for them this stays empty.
 */
export type CloneOf = { base: Address; baseStatus: "published" | "not-published" | "unknown"; launchpadBase: boolean; baseExplorerUrl: string };

/** A launchpad's shared clone base contract, when it uses one (none on Pons V2). */
export const LAUNCHPAD_TOKEN_BASE: Address | null = null;

export type SourceCode =
  | { status: "published"; contractName: string | null; compiler: string | null; explorerUrl: string; cloneOf?: CloneOf | null }
  | { status: "not-published"; explorerUrl: string; cloneOf?: CloneOf | null }
  | { status: "unknown"; explorerUrl: string; cloneOf?: CloneOf | null };

const CLONE_RE = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/i;

/** The base contract of an EIP-1167 clone, from its runtime code; null for any other code. */
export function cloneBase(code: unknown): Address | null {
  if (typeof code !== "string") return null;
  const m = CLONE_RE.exec(code.trim());
  return m ? getAddress(`0x${m[1]}`) : null;
}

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

async function getJson(fetchImpl: FetchLike, url: string | null): Promise<unknown> {
  if (!url) throw new Error("no explorer API key");
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("explorer answered with an error");
  return res.json();
}

/** The contract's own publication status (no clone check). Never throws. */
async function ownStatus(fetchImpl: FetchLike, address: Address): Promise<SourceCode> {
  try {
    return parseSourceCode(address, await getJson(fetchImpl, explorerApiUrl({ module: "contract", action: "getsourcecode", address: getAddress(address) })));
  } catch {
    return { status: "unknown", explorerUrl: explorerAddressUrl(address) };
  }
}

/** The clone's base contract and its status, or null when the code is not a clone or cannot be read. */
async function cloneInfo(fetchImpl: FetchLike, address: Address, now: number): Promise<CloneOf | null> {
  let base: Address | null;
  try {
    const body = (await getJson(fetchImpl, explorerApiUrl({ module: "proxy", action: "eth_getCode", address: getAddress(address), tag: "latest" }))) as { result?: unknown };
    base = cloneBase(body?.result);
  } catch {
    return null;
  }
  if (!base) return null;
  const baseKey = `base:${base.toLowerCase()}`;
  const hit = cache.get(baseKey);
  const status = hit && hit.until > now ? hit.value : await ownStatus(fetchImpl, base);
  if (!(hit && hit.until > now)) remember(baseKey, status, now);
  return { base, baseStatus: status.status, launchpadBase: LAUNCHPAD_TOKEN_BASE !== null && base === LAUNCHPAD_TOKEN_BASE, baseExplorerUrl: explorerAddressUrl(base) };
}

function remember(key: string, value: SourceCode, now: number) {
  if (value.status === "unknown") return;
  cache.delete(key);
  cache.set(key, { value, until: now + (value.status === "published" ? PUBLISHED_TTL_MS : NOT_PUBLISHED_TTL_MS) });
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
}

export function clearSourceCodeCache() {
  cache.clear();
}

/** Never throws: a slow or failing explorer gives "unknown". Both questions are asked in parallel. */
export async function getSourceCode(address: Address, opts: { fetchImpl?: FetchLike; now?: number; skipClone?: boolean } = {}): Promise<SourceCode> {
  const key = `${opts.skipClone ? "own:" : ""}${address.toLowerCase()}`;
  const now = opts.now ?? Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.value;
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  const [own, cloneOf] = await Promise.all([ownStatus(fetchImpl, address), opts.skipClone ? null : cloneInfo(fetchImpl, address, now)]);
  const value: SourceCode = { ...own, cloneOf };
  remember(key, value, now);
  return value;
}

import path from "node:path";
import { getAddress, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient } from "@/lib/chain";
import { codeSizeCallData, EIP7702_CODE_SIZE, parseCodeSizes } from "@/lib/tools/early-buyers-parse";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";
import { LAUNCHPADS, type Launchpad } from "@/lib/tools/launchpads";
import { safeRpcReason } from "@/lib/tools/rpc-errors";

// How a wallet's token launches are found (full history, RPC only). Every Montra launch sends HYPE to the
// launcher (a launch with 0 HYPE reverts), so each launch leaves one HYPE transfer into the launcher in the
// provider's transfer index: "external" when a wallet called it directly, "internal" when a contract or an
// EIP-7702 wallet called it during a transaction.
//
// Path 1, "from this address" (1 call per 1,000 rows): transfers from the wallet into the launcher, both
//   external (a direct launch) and internal (the wallet is a contract or EIP-7702 wallet that called it).
// Path 2, "signed by this address": launches where the wallet signed the transaction but another address
//   called the launcher. Two cached lists are matched by transaction hash:
//   - every internal transfer into the launcher on the chain (about 2,300 on 2026-12-11; 3 calls the first
//     time, then only new blocks), and
//   - every transaction the wallet signed (1 call per 1,000, then only new blocks). With zero-value
//     transactions included, the provider's list has one row per signed transaction (rows = nonce).
//   A matching hash proves the wallet signed that launch transaction. One batched code-size read tells an
//   EIP-7702 wallet (23 bytes of delegation code) from a contract.

export type DiscoveryPath =
  | "direct"
  | "own-7702-code"
  | "called-by-this-address"
  | "signed-via-7702-wallet"
  | "signed-via-contract";

export type CreatorDefinition = "signer and caller" | "signer" | "caller";

export const PATH_INFO: Record<DiscoveryPath, { creatorDefinition: CreatorDefinition; description: string }> = {
  direct: { creatorDefinition: "signer and caller", description: "the wallet sent the launch transaction to the launcher" },
  "own-7702-code": { creatorDefinition: "signer and caller", description: "the wallet signed, and its own EIP-7702 code called the launcher" },
  "called-by-this-address": {
    creatorDefinition: "caller",
    description: "this address (a contract or EIP-7702 wallet) called the launcher in a transaction signed by another wallet",
  },
  "signed-via-7702-wallet": {
    creatorDefinition: "signer",
    description: "the wallet signed the transaction and another address with EIP-7702 delegation code called the launcher",
  },
  "signed-via-contract": { creatorDefinition: "signer", description: "the wallet signed the transaction and a contract called the launcher" },
};

/** A launch transaction found for a wallet, before its receipt is read. */
export type FoundLaunchTx = {
  pad: Launchpad;
  hash: string;
  timestamp: string | null;
  /** Which query found it: transfers from this address, or transactions this address signed. */
  via: "from-this-address" | "signed-by-this-address";
  /** "external" or "internal" for the from-this-address path. */
  transferKind: "external" | "internal";
  /** Address that sent HYPE to the launcher. */
  caller: Address;
  /** Code size of the caller when the launch was found (signed-by path only). */
  callerCodeSize: number | null;
};

/** Final path once the signer is known (from the receipt). Pure. */
export function classifyPath(f: Pick<FoundLaunchTx, "via" | "transferKind" | "callerCodeSize">, signer: Address, wallet: Address): DiscoveryPath {
  if (f.via === "from-this-address") {
    if (f.transferKind === "external") return "direct";
    return signer === wallet ? "own-7702-code" : "called-by-this-address";
  }
  return f.callerCodeSize === EIP7702_CODE_SIZE ? "signed-via-7702-wallet" : "signed-via-contract";
}

/** Merges both paths by transaction hash; the from-this-address entry wins (it is the more direct fact). Pure. */
export function mergeFound(fromThisAddress: readonly FoundLaunchTx[], signedByThisAddress: readonly FoundLaunchTx[]): FoundLaunchTx[] {
  const byHash = new Map<string, FoundLaunchTx>();
  for (const f of [...fromThisAddress, ...signedByThisAddress]) {
    const h = f.hash.toLowerCase();
    if (!byHash.has(h)) byHash.set(h, { ...f, hash: h });
  }
  return [...byHash.values()];
}

// ---- Caches -----------------------------------------------------------------------------------------------

/** Every internal HYPE transfer into one launcher: [txHash, caller, block, timestamp]. History; never changes. */
type LauncherIndex = { checkedThroughBlock: number; calls: [string, string, number, string | null][] };
/** Per wallet: how far its signed transactions were matched, and the launches found that way. */
type SignedScan = {
  launchpads: string[];
  scannedThroughBlock: number;
  transactionsScanned: number;
  matches: { pad: string; txHash: string; caller: string; block: number; timestamp: string | null; callerCodeSize: number | null }[];
};

const isChecksummed = (k: string) => {
  try {
    return getAddress(k) === k;
  } catch {
    return false;
  }
};
const isHash = (v: unknown) => typeof v === "string" && /^0x[0-9a-f]{64}$/.test(v);

const indexStore = new JsonChainStore<LauncherIndex>({
  filePath: path.join(cacheDir(), "launcher-internal-calls.json"),
  chainId: ELYSIUM_CHAIN_ID,
  label: "Launcher internal-call index",
  isKey: isChecksummed,
  isValue: (v: unknown): v is LauncherIndex => {
    const x = v as LauncherIndex;
    return (
      typeof x === "object" && x !== null && typeof x.checkedThroughBlock === "number" && Array.isArray(x.calls) &&
      x.calls.every((c) => Array.isArray(c) && isHash(c[0]) && isChecksummed(c[1]) && typeof c[2] === "number")
    );
  },
});

const signedStore = new JsonChainStore<SignedScan>({
  filePath: path.join(cacheDir(), "wallet-signed-launches.json"),
  chainId: ELYSIUM_CHAIN_ID,
  label: "Signed-launch scan cache",
  isKey: isChecksummed,
  isValue: (v: unknown): v is SignedScan => {
    const x = v as SignedScan;
    return (
      typeof x === "object" && x !== null && Array.isArray(x.launchpads) && typeof x.scannedThroughBlock === "number" &&
      typeof x.transactionsScanned === "number" && Array.isArray(x.matches) &&
      x.matches.every((m) => isHash(m.txHash) && isChecksummed(m.caller) && typeof m.block === "number")
    );
  },
});

/** The newest blocks are re-read on the next refresh, in case the provider indexes them late. */
const INDEX_LAG_BLOCKS = 100;
/** The chain-wide index is refreshed at most this often per server process. */
const INDEX_REFRESH_MS = 60_000;
const MAX_INDEX_PAGES = 10;
/** Signed transactions read per request (1,000 per page); the rest continues on the next request. */
const MAX_SIGNED_PAGES = 5;
const DIRECT_PAGES = 5;

const lastRefresh = new Map<Address, number>();

type Ctx = { calls: number };
/** One row of the provider transfer index (alchemy_getAssetTransfers). */
export type TransferRow = { hash: string; from: string; to: string | null; blockNum: string; category?: string; metadata?: { blockTimestamp?: string } };
type Row = TransferRow;

/** Reads up to maxPages pages (1,000 rows each) of the provider transfer index. Also used by recent-launches.ts. */
export async function transfers(ctx: Ctx, params: Record<string, unknown>, maxPages: number): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    ctx.calls++;
    const res = (await getPublicClient().request({
      // Provider-specific method (Alchemy); not in viem's standard method types.
      method: "alchemy_getAssetTransfers" as "eth_chainId",
      params: [{ fromBlock: "0x0", toBlock: "latest", maxCount: "0x3e8", withMetadata: true, ...params, ...(pageKey ? { pageKey } : {}) }] as unknown as undefined,
    })) as unknown as { transfers?: Row[]; pageKey?: string };
    rows.push(...(res.transfers ?? []));
    pageKey = res.pageKey;
    if (!pageKey) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

const ts = (r: Row) => r.metadata?.blockTimestamp?.replace(".000Z", "Z") ?? null;
const hex = (n: number) => `0x${n.toString(16)}`;

/** Path 1: transfers from the wallet into each launcher (external and internal). */
export async function findFromThisAddress(ctx: Ctx, wallet: Address): Promise<{ found: FoundLaunchTx[]; truncated: boolean }> {
  const found: FoundLaunchTx[] = [];
  let truncated = false;
  for (const pad of LAUNCHPADS) {
    const res = await transfers(ctx, { fromAddress: wallet, toAddress: pad.launcher, category: ["external", "internal"] }, DIRECT_PAGES);
    truncated ||= res.truncated;
    for (const r of res.rows) {
      found.push({
        pad,
        hash: r.hash.toLowerCase(),
        timestamp: ts(r),
        via: "from-this-address",
        transferKind: r.category === "internal" ? "internal" : "external",
        caller: wallet,
        callerCodeSize: null,
      });
    }
  }
  return { found: mergeFound(found, []), truncated };
}

/** Brings the chain-wide internal-call index of a launcher up to date (only new blocks are read). */
async function refreshIndex(ctx: Ctx, pad: Launchpad): Promise<{ index: LauncherIndex; complete: boolean }> {
  const cur = indexStore.get(pad.launcher) ?? { checkedThroughBlock: -1, calls: [] };
  const last = lastRefresh.get(pad.launcher);
  if (last !== undefined && Date.now() - last < INDEX_REFRESH_MS) return { index: cur, complete: true };

  ctx.calls++;
  const head = Number(await getPublicClient().getBlockNumber());
  const res = await transfers(
    ctx,
    { toAddress: pad.launcher, category: ["internal"], order: "asc", fromBlock: hex(cur.checkedThroughBlock + 1), toBlock: hex(head) },
    MAX_INDEX_PAGES,
  );
  const known = new Set(cur.calls.map((c) => c[0]));
  const calls = [...cur.calls];
  let lastRow = cur.checkedThroughBlock;
  for (const r of res.rows) {
    const h = r.hash.toLowerCase();
    lastRow = Math.max(lastRow, Number(BigInt(r.blockNum)));
    if (known.has(h)) continue;
    known.add(h);
    calls.push([h, getAddress(r.from), Number(BigInt(r.blockNum)), ts(r)]);
  }
  const index: LauncherIndex = {
    // A truncated read continues from its last full block; a complete one keeps a short overlap.
    checkedThroughBlock: res.truncated ? lastRow - 1 : Math.max(cur.checkedThroughBlock, head - INDEX_LAG_BLOCKS),
    calls,
  };
  indexStore.set(pad.launcher, index);
  await indexStore.flush();
  if (!res.truncated) lastRefresh.set(pad.launcher, Date.now());
  return { index, complete: !res.truncated };
}

async function codeSizes(ctx: Ctx, addresses: Address[]): Promise<Map<Address, number>> {
  const out = new Map<Address, number>();
  for (let i = 0; i < addresses.length; i += 200) {
    const chunk = addresses.slice(i, i + 200);
    ctx.calls++;
    try {
      const result = (await getPublicClient().request({ method: "eth_call", params: [{ data: codeSizeCallData(chunk) }, "latest"] })) as string;
      parseCodeSizes(result, chunk.length)?.forEach((s, j) => out.set(chunk[j], s));
    } catch {
      // Unknown code size: the launch is reported as signed-via-contract.
    }
  }
  return out;
}

export type SignedPathCoverage = {
  complete: boolean;
  transactionsScanned: number;
  scannedThroughBlock: number;
  launcherIndexRows: number;
  launcherIndexCheckedThroughBlock: number;
  error: string | null;
};

/** Path 2: launch transactions the wallet signed where another address called the launcher. Never throws. */
export async function findSignedByThisAddress(ctx: Ctx, wallet: Address): Promise<{ found: FoundLaunchTx[]; coverage: SignedPathCoverage }> {
  const padIds = LAUNCHPADS.map((p) => p.id).sort();
  const prev = signedStore.get(wallet);
  const usable = prev && prev.launchpads.join() === padIds.join() ? prev : null;
  const coverage: SignedPathCoverage = {
    complete: false,
    transactionsScanned: usable?.transactionsScanned ?? 0,
    scannedThroughBlock: usable?.scannedThroughBlock ?? -1,
    launcherIndexRows: 0,
    launcherIndexCheckedThroughBlock: -1,
    error: null,
  };
  const toFound = (m: SignedScan["matches"][number]): FoundLaunchTx => ({
    pad: LAUNCHPADS.find((p) => p.id === m.pad) as Launchpad,
    hash: m.txHash,
    timestamp: m.timestamp,
    via: "signed-by-this-address",
    transferKind: "internal",
    caller: getAddress(m.caller),
    callerCodeSize: m.callerCodeSize,
  });

  try {
    // Chain-wide index first, so every launch the wallet could have signed so far is in it.
    const byHash = new Map<string, { pad: Launchpad; caller: Address; block: number; timestamp: string | null }>();
    let target = Number.MAX_SAFE_INTEGER;
    let indexComplete = true;
    for (const pad of LAUNCHPADS) {
      const { index, complete } = await refreshIndex(ctx, pad);
      indexComplete &&= complete;
      target = Math.min(target, index.checkedThroughBlock);
      coverage.launcherIndexRows += index.calls.length;
      for (const [h, caller, block, time] of index.calls) byHash.set(h, { pad, caller: getAddress(caller), block, timestamp: time });
    }
    coverage.launcherIndexCheckedThroughBlock = target;

    const start = (usable?.scannedThroughBlock ?? -1) + 1;
    const matches = [...(usable?.matches ?? [])];
    let scannedThrough = usable?.scannedThroughBlock ?? -1;
    let scanned = usable?.transactionsScanned ?? 0;
    let scanComplete = true;
    const anyNewIndexRows = [...byHash.values()].some((v) => v.block >= start && v.block <= target);

    if (start <= target && anyNewIndexRows) {
      const res = await transfers(
        ctx,
        { fromAddress: wallet, category: ["external"], excludeZeroValue: false, order: "asc", fromBlock: hex(start), toBlock: hex(target) },
        MAX_SIGNED_PAGES,
      );
      scanned += res.rows.length;
      const known = new Set(matches.map((m) => m.txHash));
      const fresh: SignedScan["matches"] = [];
      for (const r of res.rows) {
        const h = r.hash.toLowerCase();
        const hit = byHash.get(h);
        if (!hit || known.has(h) || hit.caller === wallet) continue; // caller === wallet: found by path 1
        known.add(h);
        fresh.push({ pad: hit.pad.id, txHash: h, caller: hit.caller, block: hit.block, timestamp: ts(r) ?? hit.timestamp, callerCodeSize: null });
      }
      if (fresh.length) {
        const sizes = await codeSizes(ctx, [...new Set(fresh.map((m) => getAddress(m.caller)))]);
        for (const m of fresh) m.callerCodeSize = sizes.get(getAddress(m.caller)) ?? null;
        matches.push(...fresh);
      }
      if (res.truncated) {
        scanComplete = false;
        const lastRow = res.rows.reduce((mx, r) => Math.max(mx, Number(BigInt(r.blockNum))), start);
        scannedThrough = lastRow - 1; // the last block may continue on the next page
      } else {
        scannedThrough = target;
      }
    } else if (start <= target) {
      scannedThrough = target; // no launch through a contract happened in these blocks: nothing to match
    }

    signedStore.set(wallet, { launchpads: padIds, scannedThroughBlock: scannedThrough, transactionsScanned: scanned, matches });
    await signedStore.flush();
    coverage.complete = scanComplete && indexComplete;
    coverage.transactionsScanned = scanned;
    coverage.scannedThroughBlock = scannedThrough;
    return { found: matches.map(toFound), coverage };
  } catch (err) {
    coverage.error = `Launches signed through a contract could not be checked (${safeRpcReason(err)}).`;
    return { found: (usable?.matches ?? []).map(toFound), coverage };
  }
}

/**
 * Every launch on the chain that reached a launcher through an internal call (the cached index, brought up
 * to date). Used by the base-rate survey script. Throws on RPC failure.
 */
export async function launcherInternalCalls(ctx: Ctx): Promise<{ pad: Launchpad; txHash: string; caller: Address; block: number; timestamp: string | null }[]> {
  const out: { pad: Launchpad; txHash: string; caller: Address; block: number; timestamp: string | null }[] = [];
  for (const pad of LAUNCHPADS) {
    const { index } = await refreshIndex(ctx, pad);
    for (const [txHash, caller, block, timestamp] of index.calls) out.push({ pad, txHash, caller: getAddress(caller), block, timestamp });
  }
  return out;
}

export const SIGNED_SCAN_PAGE_LIMIT = MAX_SIGNED_PAGES * 1000;
export const DIRECT_PAGE_LIMIT = DIRECT_PAGES * 1000;
export const INDEX_LAG = INDEX_LAG_BLOCKS;

import type { ParsedRow } from "@/lib/tools/early-buyers-parse";

// Pure logic for the token check (no I/O). Tested in token-check-parse.test.ts.
//
// The token's transfers, applied in order from its launch, give every address's balance (received minus sent)
// and the activity over time. The state is stored and continued later from the next block, so a refresh of a
// token that was checked before only reads its new transfers.
//
// Wording rule: facts only. Holder shares and transfer counts describe the token; they are not an assessment.

export const ZERO = "0x0000000000000000000000000000000000000000";
/** A common burn address. Tokens sent there are shown as such and left out of the concentration figures. */
export const DEAD = "0x000000000000000000000000000000000000dead";
/** Hourly activity is kept for this long after the launch; after that, by day only. */
export const HOURLY_WINDOW_HOURS = 72;
/** Holders listed on the page. */
export const TOP_HOLDERS = 20;
/** Holders in the concentration headline and in the balance cross-check. */
export const TOP_N = 10;

export type ClosedBucket = { key: string; transfers: number; addresses: number };
export type OpenBucket = { key: string; transfers: number; addrs: string[] };

/** Everything needed to continue the replay later. Amounts are raw units as decimal strings. */
export type ReplayState = {
  /** Last block whose transfers are all applied; the next read starts at cursorBlock + 1. */
  cursorBlock: number;
  transfersApplied: number;
  /** Time of the last applied transfer, if known. */
  lastTransferAt: string | null;
  /** Balance per lowercase address (received minus sent). Zero balances are removed. */
  balances: Record<string, string>;
  /** Activity by UTC hour (only within HOURLY_WINDOW_HOURS of the launch) and by UTC day. */
  hours: ClosedBucket[];
  days: ClosedBucket[];
  openHour: OpenBucket | null;
  openDay: OpenBucket | null;
};

export function emptyReplay(launchBlock: number): ReplayState {
  return { cursorBlock: launchBlock - 1, transfersApplied: 0, lastTransferAt: null, balances: {}, hours: [], days: [], openHour: null, openDay: null };
}

const hourKey = (iso: string) => `${iso.slice(0, 13)}:00Z`;
const dayKey = (iso: string) => iso.slice(0, 10);

function addTo(bucket: OpenBucket | null, key: string, addrs: string[], closed: ClosedBucket[]): OpenBucket {
  let b = bucket;
  if (b && b.key !== key) {
    closed.push({ key: b.key, transfers: b.transfers, addresses: b.addrs.length });
    b = null;
  }
  const next = b ? { ...b, addrs: [...b.addrs] } : { key, transfers: 0, addrs: [] };
  next.transfers += 1;
  const seen = new Set(next.addrs);
  for (const a of addrs) if (!seen.has(a)) {
    seen.add(a);
    next.addrs.push(a);
  }
  return next;
}

/**
 * Applies transfers (sorted by block and log index) and returns a new state. `complete` says the rows reach the
 * chain head: then the last block is final. Without it, the last block is held back (a page may have cut it
 * off) and applied on the next call. Rows at or before cursorBlock are ignored.
 */
export function applyReplay(prev: ReplayState, rows: readonly ParsedRow[], opts: { complete: boolean; launchedAt: string }): ReplayState {
  const fresh = rows.filter((r) => r.block > prev.cursorBlock);
  const lastBlock = fresh.length ? fresh[fresh.length - 1].block : null;
  const usable = opts.complete || lastBlock === null ? fresh : fresh.filter((r) => r.block < lastBlock);

  const balances = new Map<string, bigint>(Object.entries(prev.balances).map(([k, v]) => [k, BigInt(v)]));
  const hours = [...prev.hours];
  const days = [...prev.days];
  let openHour = prev.openHour;
  let openDay = prev.openDay;
  let lastTransferAt = prev.lastTransferAt;
  const launchMs = Date.parse(opts.launchedAt);

  for (const r of usable) {
    const from = r.from.toLowerCase();
    const to = r.to.toLowerCase();
    // Mints come from the zero address: they add to the receiver only. Burns to the zero address are kept, so
    // the burned amount can be shown.
    if (from !== ZERO) balances.set(from, (balances.get(from) ?? BigInt(0)) - r.amountRaw);
    balances.set(to, (balances.get(to) ?? BigInt(0)) + r.amountRaw);

    if (r.time) {
      lastTransferAt = r.time;
      const addrs = [from, to].filter((a) => a !== ZERO);
      if (Number.isFinite(launchMs) && Date.parse(r.time) - launchMs < HOURLY_WINDOW_HOURS * 3_600_000) {
        openHour = addTo(openHour, hourKey(r.time), addrs, hours);
      } else if (openHour) {
        hours.push({ key: openHour.key, transfers: openHour.transfers, addresses: openHour.addrs.length });
        openHour = null;
      }
      openDay = addTo(openDay, dayKey(r.time), addrs, days);
    }
  }

  const out: Record<string, string> = {};
  for (const [k, v] of balances) if (v !== BigInt(0)) out[k] = v.toString();
  const applied = usable.length;
  return {
    cursorBlock: applied ? usable[applied - 1].block : opts.complete && lastBlock !== null ? lastBlock : prev.cursorBlock,
    transfersApplied: prev.transfersApplied + applied,
    lastTransferAt,
    balances: out,
    hours,
    days,
    openHour,
    openDay,
  };
}

/** Closed buckets plus the open one, oldest first. */
export function activitySeries(state: ReplayState): { hours: ClosedBucket[]; days: ClosedBucket[] } {
  const close = (b: OpenBucket | null) => (b ? [{ key: b.key, transfers: b.transfers, addresses: b.addrs.length }] : []);
  return { hours: [...state.hours, ...close(state.openHour)], days: [...state.days, ...close(state.openDay)] };
}

/** Labels for contracts and special addresses that hold tokens but are not ordinary holders. */
export type LabelMap = Record<string, string>;

export const POOL_LABEL = "Uniswap v4 pool (PoolManager)";
/** The token's own Pons bonding curve: before graduation it is the token's market (the "pool"). */
export const CURVE_LABEL = "Pons bonding curve";

/**
 * Below this share of the total supply outside the pool and the labelled addresses (in percent), the top-10
 * concentration headline is not shown: a ratio of a very small amount reads as more than it is.
 */
export const OUTSIDE_POOL_MIN_PCT_OF_SUPPLY = 1;

export function holderLabels(opts: {
  poolManager: string;
  launcher: string;
  routers: readonly string[];
  /** The token's bonding curve, when known. */
  curve?: string;
  /** Other launchpad contracts (factory, locker, ...) with their labels. */
  others?: readonly { address: string; label: string }[];
}): LabelMap {
  const labels: LabelMap = {
    [opts.poolManager.toLowerCase()]: POOL_LABEL,
    [opts.launcher.toLowerCase()]: "Pons router",
    [ZERO]: "Zero address (burned)",
    [DEAD]: "Burn address",
  };
  for (const r of opts.routers) labels[r.toLowerCase()] = "Uniswap router";
  for (const o of opts.others ?? []) labels[o.address.toLowerCase()] = o.label;
  if (opts.curve) labels[opts.curve.toLowerCase()] = CURVE_LABEL;
  return labels;
}

export type Holder = { address: string; balanceRaw: bigint; pctOfSupply: number | null; label: string | null };

export type HolderSummary = {
  /** Largest balances, labelled addresses included (they are marked), largest first. */
  top: Holder[];
  /** Addresses with a non-zero balance, labelled addresses and the zero address left out. */
  holderCount: number;
  /** Supply minus what labelled addresses hold. */
  outsidePoolRaw: bigint;
  /** Share of the supply outside labelled addresses held by the TOP_N largest ordinary holders. */
  topNPctOutsidePool: number | null;
  /** The same TOP_N holders' share of the total supply. */
  topNPctOfSupply: number | null;
  /** Share of the total supply the pool holds. */
  poolPctOfSupply: number | null;
  /** Share of the total supply held outside the pool and the labelled addresses. */
  outsidePoolPctOfSupply: number | null;
  /** The TOP_N largest balances (labelled included): the addresses the cross-check reads. */
  checkAddresses: string[];
};

/** Percentage with two decimals; null when the whole is zero. */
export function pct(part: bigint, whole: bigint): number | null {
  if (whole <= BigInt(0)) return null;
  return Number((part * BigInt(1_000_000)) / whole) / 10_000;
}

export function summarizeHolders(state: ReplayState, supplyRaw: bigint, labels: LabelMap): HolderSummary {
  const all = Object.entries(state.balances)
    .map(([address, v]) => ({ address, balanceRaw: BigInt(v) }))
    .filter((h) => h.balanceRaw > BigInt(0))
    .sort((a, b) => (b.balanceRaw > a.balanceRaw ? 1 : b.balanceRaw < a.balanceRaw ? -1 : a.address.localeCompare(b.address)));
  const isLabelled = (a: string) => labels[a] !== undefined;
  const ordinary = all.filter((h) => !isLabelled(h.address));
  // The zero address is left out here: tokens sent to it are no longer part of totalSupply().
  const labelledRaw = all.filter((h) => isLabelled(h.address) && h.address !== ZERO).reduce((s, h) => s + h.balanceRaw, BigInt(0));
  const outsidePoolRaw = supplyRaw > labelledRaw ? supplyRaw - labelledRaw : BigInt(0);
  const topN = ordinary.slice(0, TOP_N).reduce((s, h) => s + h.balanceRaw, BigInt(0));
  return {
    top: all.slice(0, TOP_HOLDERS).map((h) => ({ ...h, pctOfSupply: pct(h.balanceRaw, supplyRaw), label: labels[h.address] ?? null })),
    holderCount: ordinary.length,
    outsidePoolRaw,
    topNPctOutsidePool: outsidePoolRaw > BigInt(0) ? pct(topN, outsidePoolRaw) : null,
    topNPctOfSupply: pct(topN, supplyRaw),
    poolPctOfSupply: pct(all.filter((h) => labels[h.address] === POOL_LABEL || labels[h.address] === CURVE_LABEL).reduce((s, h) => s + h.balanceRaw, BigInt(0)), supplyRaw),
    outsidePoolPctOfSupply: pct(outsidePoolRaw, supplyRaw),
    checkAddresses: all.filter((h) => h.address !== ZERO).slice(0, TOP_N).map((h) => h.address),
  };
}

/** Sum of every balance except the zero address: what the token's totalSupply() should report. */
export function replayedSupply(state: ReplayState): bigint {
  return Object.entries(state.balances).reduce((s, [a, v]) => (a === ZERO ? s : s + BigInt(v)), BigInt(0));
}

export type CrossCheck =
  | { status: "agrees"; checked: number }
  | { status: "differs"; checked: number; mismatches: string[] }
  | { status: "not-checked"; reason: string };

/** Compares replayed balances (and supply) with the ones read from the token contract at the same block. */
export function crossCheck(state: ReplayState, read: { balances: Record<string, bigint | null>; totalSupply: bigint | null }): CrossCheck {
  const mismatches: string[] = [];
  let checked = 0;
  for (const [address, onChain] of Object.entries(read.balances)) {
    if (onChain === null) continue;
    checked++;
    if (BigInt(state.balances[address] ?? "0") !== onChain) mismatches.push(address);
  }
  if (read.totalSupply !== null) {
    checked++;
    if (replayedSupply(state) !== read.totalSupply) mismatches.push("totalSupply");
  }
  if (checked === 0) return { status: "not-checked", reason: "The balances could not be read from the token contract." };
  return mismatches.length ? { status: "differs", checked, mismatches } : { status: "agrees", checked };
}

/** Partial when the replay did not reach the chain head or the cross-check found a difference. */
export function isPartial(readToHead: boolean, check: CrossCheck): boolean {
  return !readToHead || check.status === "differs";
}

/** The limitation line for a replay that stopped before the chain head. */
export function partialLine(throughBlock: number, throughTime: string | null, maxTransfers: number): string {
  const when = throughTime ? ` (${throughTime.slice(0, 16).replace("T", " ")} UTC)` : "";
  return `Figures run up to block ${throughBlock}${when}. This token has more transfers than one check reads (${maxTransfers.toLocaleString("en-US")}); check again to continue. The holder concentration is shown once every transfer is read.`;
}

// ---- Wallet or token -----------------------------------------------------------------------------------------

/** An EIP-7702 account carries a delegation designator (0xef0100 + address) as its code: still a wallet. */
export function isDelegatedWallet(code: string): boolean {
  return /^0xef0100[0-9a-fA-F]{40}$/.test(code);
}

/** What an address is, from its code: no code or a 7702 delegation is a wallet; other code may be a token. */
export function kindFromCode(code: string | null | undefined): "wallet" | "contract" {
  if (!code || code === "0x" || isDelegatedWallet(code)) return "wallet";
  return "contract";
}

/** Where the search box sends an address: a contract to the token page, anything else to the wallet report. */
export function reportPath(kind: string | null | undefined, address: string): string {
  return kind === "contract" ? `/token/${address}` : `/wallet/${address}`;
}

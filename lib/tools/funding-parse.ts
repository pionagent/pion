import { getAddress, type Address } from "viem";

// Pure helpers for funding-source lookups (no RPC). Tested in funding-parse.test.ts.
//
// Robinhood Chain is an Arbitrum-style chain. Funds that arrive from the parent chain show up with a sender that is
// the parent-chain address plus a fixed offset ("L1 address aliasing"). We only report that relationship when
// the transaction type proves the transfer came from the parent chain; we never guess who an address belongs to.

/** Arbitrum address-alias offset: aliased = parentChainAddress + offset (mod 2^160). */
const ALIAS_OFFSET = BigInt("0x1111000000000000000000000000000000001111");
const ADDRESS_SPACE = BigInt(1) << BigInt(160);

/** Transaction types delivered from the parent chain (Arbitrum Nitro): deposit, retry, submit-retryable. */
export const PARENT_CHAIN_TX_TYPES: Record<number, string> = {
  100: "parent-chain deposit",
  104: "parent-chain retryable (execution)",
  105: "parent-chain retryable (submission)",
};

/** Below this, the first incoming transfer is reported as small and the first larger one is shown too. */
export const SMALL_FUNDING_WEI = BigInt(10) ** BigInt(15); // 0.001 ETH
/** A funder that sent ETH to at least this many addresses is flagged as high fan-out (fact, not a label). */
export const HIGH_FAN_OUT = 100;

export function undoL1Alias(aliased: string): Address {
  const n = (BigInt(aliased) - ALIAS_OFFSET + ADDRESS_SPACE) % ADDRESS_SPACE;
  return getAddress(`0x${n.toString(16).padStart(40, "0")}`);
}

/** Row shape returned by alchemy_getAssetTransfers (only the fields we use). */
export type RawTransfer = {
  hash: string;
  from: string;
  to: string | null;
  blockNum: string;
  category?: string;
  rawContract?: { value: string | null; address: string | null };
  metadata?: { blockTimestamp?: string };
};

export type FundingTransfer = {
  from: Address;
  amountWei: string;
  txHash: string;
  block: number;
  time: string | null;
  /** "external" = a plain transaction sent ETH; "internal" = a contract sent ETH during a transaction. */
  kind: "external" | "internal";
};

/** Parses one native-ETH transfer row. Returns null for rows that are not usable funding (no value, token rows). */
export function parseTransfer(t: RawTransfer): FundingTransfer | null {
  if (t.category !== "external" && t.category !== "internal") return null;
  if (t.rawContract?.address) return null; // a token, not native ETH
  const raw = t.rawContract?.value;
  if (!raw || !/^0x[0-9a-fA-F]+$/.test(raw)) return null;
  const wei = BigInt(raw);
  if (wei === BigInt(0)) return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(t.from) || !/^0x[0-9a-fA-F]{64}$/.test(t.hash)) return null;
  return {
    from: getAddress(t.from),
    amountWei: wei.toString(),
    txHash: t.hash.toLowerCase(),
    block: Number(BigInt(t.blockNum)),
    time: t.metadata?.blockTimestamp ?? null,
    kind: t.category,
  };
}

/**
 * Picks the first incoming native transfer (rows are in ascending block order) and, when that one is small,
 * the first one of at least SMALL_FUNDING_WEI. Self-transfers are ignored.
 */
export function pickFunding(
  rows: RawTransfer[],
  recipient: Address,
): { first: FundingTransfer | null; firstLarger: FundingTransfer | null } {
  const parsed = rows
    .map(parseTransfer)
    .filter((t): t is FundingTransfer => t !== null && t.from !== recipient)
    .sort((a, b) => a.block - b.block); // stable: keeps the provider's order within a block
  const first = parsed[0] ?? null;
  if (!first || BigInt(first.amountWei) >= SMALL_FUNDING_WEI) return { first, firstLarger: null };
  return { first, firstLarger: parsed.find((t) => BigInt(t.amountWei) >= SMALL_FUNDING_WEI) ?? null };
}

export type FunderType = "eoa" | "contract";

/** EIP-7702 delegated accounts (code 0xef0100…) are still externally owned accounts. */
export function funderTypeFromCode(code: string | undefined): { type: FunderType; eip7702Delegated: boolean } {
  if (!code || code === "0x") return { type: "eoa", eip7702Delegated: false };
  if (code.toLowerCase().startsWith("0xef0100") && code.length === 2 + 46) return { type: "eoa", eip7702Delegated: true };
  return { type: "contract", eip7702Delegated: false };
}

export type ParentChainOrigin = {
  txType: number;
  description: string;
  /** The parent-chain address whose alias sent the funds (computed, not verified on the parent chain). */
  parentChainSender: Address;
  /** True when the parent-chain sender is the funded wallet's own address. */
  sameAddressAsRecipient: boolean;
};

/**
 * Parent-chain origin, only when the transaction type proves it and the funder is the transaction sender
 * (the aliased parent-chain address). Otherwise null.
 */
export function parentChainOrigin(
  txType: number,
  txFrom: Address,
  funder: Address,
  recipient: Address,
): ParentChainOrigin | null {
  const description = PARENT_CHAIN_TX_TYPES[txType];
  if (!description || txFrom !== funder) return null;
  const parentChainSender = undoL1Alias(funder);
  return { txType, description, parentChainSender, sameAddressAsRecipient: parentChainSender === recipient };
}

export function fmtNative(wei: string): string {
  const v = BigInt(wei);
  const unit = BigInt(10) ** BigInt(18);
  const whole = v / unit;
  const frac = (v % unit).toString().padStart(18, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/**
 * Groups wallets by the address that funded them. A wallet can be keyed by more than one address
 * (first funder, first larger funder, parent-chain sender). Only groups with 2+ wallets are returned.
 */
export function groupBySharedFunder(
  keys: { wallet: Address; funders: { address: Address; via: string }[] }[],
): { funder: Address; wallets: { wallet: Address; via: string }[] }[] {
  const byFunder = new Map<Address, Map<Address, string>>();
  for (const { wallet, funders } of keys) {
    for (const f of funders) {
      if (f.address === wallet) continue; // self-deposit from the parent chain is not a shared funder
      const m = byFunder.get(f.address) ?? new Map<Address, string>();
      if (!m.has(wallet)) m.set(wallet, f.via);
      byFunder.set(f.address, m);
    }
  }
  return [...byFunder.entries()]
    .filter(([, m]) => m.size >= 2)
    .map(([funder, m]) => ({ funder, wallets: [...m.entries()].map(([wallet, via]) => ({ wallet, via })) }))
    .sort((a, b) => b.wallets.length - a.wallets.length || a.funder.localeCompare(b.funder));
}

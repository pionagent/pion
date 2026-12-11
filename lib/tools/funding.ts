import path from "node:path";
import { plural } from "@/lib/plural";
import { getAddress, type Address } from "viem";
import { ELYSIUM_CHAIN_ID, getPublicClient, isRpcConfigured } from "@/lib/chain";
import {
  fmtHype,
  funderTypeFromCode,
  groupBySharedFunder,
  HIGH_FAN_OUT,
  parentChainOrigin,
  parseTransfer,
  pickFunding,
  SMALL_FUNDING_WEI,
  type FunderType,
  type FundingTransfer,
  type ParentChainOrigin,
  type RawTransfer,
} from "@/lib/tools/funding-parse";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";
import { safeRpcReason } from "@/lib/tools/rpc-errors";
import { parseAddress } from "@/lib/tools/wallet-history";

// Who first funded a wallet, and whether several wallets share a funder. Read-only; RPC only.
//
// Source: our RPC provider's full-history transfer index (alchemy_getAssetTransfers), native HYPE only
// (plain transactions and contract-internal transfers, merged in block order). Token transfers are not
// funding: on Elysium a creator's first token "receipt" is usually its own launch buy from the pool.
//
// Calls per wallet, cold: first incoming transfers (1), the funding transaction (1, +1 when a larger later
// transfer is also reported), the funder's own first funding (1), the funder's code (1), the funder's
// fan-out (1). Cached: code and fan-out only (2), because they can change; everything else is history.
//
// Wording: facts only. An unknown or unlabelled funder is not a risk by itself, and a shared funder that
// sends HYPE to many addresses (bridges, exchanges, routers, faucets) says little about common ownership.

/** Incoming transfers read to find the first one, and a larger one when the first is small. */
const FIRST_INCOMING_ROWS = 10;
/** Outgoing transfers read to estimate the funder's fan-out (one page). */
const FAN_OUT_ROWS = 1000;
/** Wallets accepted by the shared-funder check, and the most that may be looked up without cache. */
export const MAX_COMPARE_WALLETS = 25;
const MAX_UNCACHED_IN_COMPARE = 10;

export class FundingDataError extends Error {
  /** HTTP status for the API: 400 bad request, 502 RPC failure, 503 not configured. */
  readonly status: 400 | 502 | 503;
  constructor(message: string, status: 400 | 502 | 503 = 502) {
    super(message);
    this.status = status;
    this.name = "FundingDataError";
  }
}

type TxFacts = { txType: number; txFrom: Address };

/** Cached per wallet: only facts about past blocks, which never change. */
export type FundingFacts = {
  first: FundingTransfer & TxFacts;
  firstLarger: (FundingTransfer & TxFacts) | null;
  /** The first funder's own first incoming HYPE, at or before the block where it funded this wallet. */
  funderFirstFunding: FundingTransfer | null;
};

const isChecksummed = (k: string) => {
  try {
    return getAddress(k) === k;
  } catch {
    return false;
  }
};

function isTransfer(v: unknown, withTx: boolean): boolean {
  if (typeof v !== "object" || v === null) return false;
  const t = v as Record<string, unknown>;
  const ok =
    typeof t.from === "string" && isChecksummed(t.from) &&
    typeof t.amountWei === "string" && /^\d+$/.test(t.amountWei) &&
    typeof t.txHash === "string" && /^0x[0-9a-f]{64}$/.test(t.txHash) &&
    typeof t.block === "number" &&
    (t.time === null || typeof t.time === "string") &&
    (t.kind === "external" || t.kind === "internal");
  if (!ok || !withTx) return ok;
  return typeof t.txType === "number" && typeof t.txFrom === "string" && isChecksummed(t.txFrom);
}

export function isFundingFacts(v: unknown): v is FundingFacts {
  if (typeof v !== "object" || v === null) return false;
  const f = v as Record<string, unknown>;
  return (
    isTransfer(f.first, true) &&
    (f.firstLarger === null || isTransfer(f.firstLarger, true)) &&
    (f.funderFirstFunding === null || isTransfer(f.funderFirstFunding, false))
  );
}

const store = new JsonChainStore<FundingFacts>({
  filePath: path.join(cacheDir(), "wallet-funding.json"),
  chainId: ELYSIUM_CHAIN_ID,
  label: "Wallet funding cache",
  isKey: isChecksummed,
  isValue: isFundingFacts,
});

// Lighter facts for bulk link checks (early buyers): only the first funders, one call per wallet.
export type FirstFunders = { first: FundingTransfer; firstLarger: FundingTransfer | null };
const firstFundersStore = new JsonChainStore<FirstFunders>({
  filePath: path.join(cacheDir(), "wallet-first-funders.json"),
  chainId: ELYSIUM_CHAIN_ID,
  label: "Wallet first-funder cache",
  isKey: isChecksummed,
  isValue: (v: unknown): v is FirstFunders => {
    if (typeof v !== "object" || v === null) return false;
    const f = v as Record<string, unknown>;
    return isTransfer(f.first, false) && (f.firstLarger === null || isTransfer(f.firstLarger, false));
  },
});

export type Ctx = { calls: number };

async function getTransfers(ctx: Ctx, params: Record<string, unknown>): Promise<{ transfers: RawTransfer[]; more: boolean }> {
  ctx.calls++;
  const res = (await getPublicClient().request({
    // Provider-specific method (Alchemy); not in viem's standard method types.
    method: "alchemy_getAssetTransfers" as "eth_chainId",
    params: [
      {
        fromBlock: "0x0",
        toBlock: "latest",
        category: ["external", "internal"],
        excludeZeroValue: true,
        withMetadata: true,
        ...params,
      },
    ] as unknown as undefined,
  })) as unknown as { transfers: RawTransfer[]; pageKey?: string };
  return { transfers: res.transfers ?? [], more: Boolean(res.pageKey) };
}

async function txFacts(ctx: Ctx, hash: string): Promise<TxFacts> {
  ctx.calls++;
  const tx = (await getPublicClient().request({
    method: "eth_getTransactionByHash",
    params: [hash as `0x${string}`],
  })) as { type?: string; from?: string } | null;
  if (!tx?.from) throw new FundingDataError("The funding transaction could not be read from the RPC.");
  return { txType: Number(tx.type ?? 0), txFrom: getAddress(tx.from) };
}

/** Facts about past blocks: from cache, or read and cached. Null when the wallet never received HYPE. */
async function loadFacts(ctx: Ctx, address: Address): Promise<{ facts: FundingFacts | null; cached: boolean }> {
  const hit = store.get(address);
  if (hit) return { facts: hit, cached: true };

  const { transfers } = await getTransfers(ctx, { toAddress: address, order: "asc", maxCount: `0x${FIRST_INCOMING_ROWS.toString(16)}` });
  const { first, firstLarger } = pickFunding(transfers, address);
  if (!first) return { facts: null, cached: false }; // never cached: a first transfer may still arrive

  const [firstTx, largerTx, hop] = await Promise.all([
    txFacts(ctx, first.txHash),
    firstLarger ? txFacts(ctx, firstLarger.txHash) : Promise.resolve(null),
    // Bounded at the funding block, so the answer can never change later.
    getTransfers(ctx, { toAddress: first.from, toBlock: `0x${first.block.toString(16)}`, order: "asc", maxCount: "0x1" }),
  ]);
  const facts: FundingFacts = {
    first: { ...first, ...firstTx },
    firstLarger: firstLarger && largerTx ? { ...firstLarger, ...largerTx } : null,
    funderFirstFunding: hop.transfers.map(parseTransfer).find((t) => t !== null) ?? null,
  };
  store.set(address, facts);
  await store.flush();
  return { facts, cached: false };
}

/** True when a wallet's first funders are already on disk (no RPC call needed). */
export function hasCachedFirstFunders(address: Address): boolean {
  return Boolean(store.get(address) || firstFundersStore.get(address));
}

/**
 * The first funder of a wallet and, when that transfer is small, the first funder of at least 0.001 HYPE.
 * Uses either funding cache; otherwise one call, cached. Null when the wallet never received HYPE (not
 * cached: a first transfer may still arrive). RPC errors are thrown; callers decide how to report them.
 */
export async function getFirstFunders(ctx: Ctx, address: Address): Promise<FirstFunders | null> {
  const full = store.get(address);
  if (full) return { first: strip(full.first), firstLarger: full.firstLarger ? strip(full.firstLarger) : null };
  const light = firstFundersStore.get(address);
  if (light) return light;
  const { transfers } = await getTransfers(ctx, { toAddress: address, order: "asc", maxCount: `0x${FIRST_INCOMING_ROWS.toString(16)}` });
  const { first, firstLarger } = pickFunding(transfers, address);
  if (!first) return null;
  const facts: FirstFunders = { first: strip(first), firstLarger: firstLarger ? strip(firstLarger) : null };
  firstFundersStore.set(address, facts);
  return facts;
}

const strip = (t: FundingTransfer): FundingTransfer => ({ from: t.from, amountWei: t.amountWei, txHash: t.txHash, block: t.block, time: t.time, kind: t.kind });

/** Saves first-funder lookups made with getFirstFunders. Never throws. */
export function flushFirstFunders(): Promise<void> {
  return firstFundersStore.flush();
}

/** Fan-out only (one call): distinct addresses the funder sent HYPE to, from its first outgoing transfers. */
export async function getFunderFanOut(ctx: Ctx, funder: Address): Promise<FunderLiveFacts["fanOut"]> {
  const out = await getTransfers(ctx, { fromAddress: funder, order: "asc", maxCount: `0x${FAN_OUT_ROWS.toString(16)}`, withMetadata: false });
  const recipients = new Set(out.transfers.map((t) => t.to?.toLowerCase()).filter(Boolean));
  return { distinctRecipients: recipients.size, transfersScanned: out.transfers.length, isLowerBound: out.more, high: recipients.size >= HIGH_FAN_OUT };
}

/**
 * A wallet's outgoing native HYPE transfers up to and including a block (one call, first 1,000 rows):
 * recipient (lowercase) -> block of the first transfer.
 */
export async function getHypeRecipientsUntil(
  ctx: Ctx,
  from: Address,
  toBlock: number,
): Promise<{ firstBlockByRecipient: Map<string, number>; isLowerBound: boolean }> {
  const out = await getTransfers(ctx, {
    fromAddress: from,
    toBlock: `0x${toBlock.toString(16)}`,
    order: "asc",
    maxCount: `0x${FAN_OUT_ROWS.toString(16)}`,
  });
  const firstBlockByRecipient = new Map<string, number>();
  for (const t of out.transfers) {
    const parsed = parseTransfer(t);
    const to = t.to?.toLowerCase();
    if (!parsed || !to || firstBlockByRecipient.has(to)) continue;
    firstBlockByRecipient.set(to, parsed.block);
  }
  return { firstBlockByRecipient, isLowerBound: out.more };
}

export type FunderLiveFacts = {
  type: FunderType;
  eip7702Delegated: boolean;
  /** Distinct addresses the funder has sent HYPE to, from one page of its outgoing transfers. */
  fanOut: { distinctRecipients: number; transfersScanned: number; isLowerBound: boolean; high: boolean };
};

/** Facts that can change (code, later transfers): always read live, never cached. */
async function funderLiveFacts(ctx: Ctx, funder: Address): Promise<FunderLiveFacts> {
  const [code, fanOut] = await Promise.all([
    (ctx.calls++, getPublicClient().getCode({ address: funder })),
    getFunderFanOut(ctx, funder),
  ]);
  return { ...funderTypeFromCode(code), fanOut };
}

type TransferOut = {
  funder: Address;
  amountHype: string;
  amountWei: string;
  txHash: string;
  block: number;
  time: string | null;
  transferKind: "external" | "internal";
  txType: number;
  /** Wallet that signed the funding transaction (differs from the funder when a contract sent the HYPE). */
  txFrom: Address;
  parentChain: ParentChainOrigin | null;
};

function transferOut(t: FundingTransfer & TxFacts, recipient: Address): TransferOut {
  return {
    funder: t.from,
    amountHype: fmtHype(t.amountWei),
    amountWei: t.amountWei,
    txHash: t.txHash,
    block: t.block,
    time: t.time,
    transferKind: t.kind,
    txType: t.txType,
    txFrom: t.txFrom,
    parentChain: parentChainOrigin(t.txType, t.txFrom, t.from, recipient),
  };
}

export type FundingResult = {
  address: Address;
  chainId: number;
  status: "found" | "no-incoming-transfer";
  /** The first incoming HYPE transfer. */
  funding: (TransferOut & { funderType: FunderType; funderEip7702Delegated: boolean; funderFanOut: FunderLiveFacts["fanOut"] }) | null;
  /** Shown only when the first transfer is below 0.001 HYPE: the first transfer of at least that size. */
  firstLargerFunding: TransferOut | null;
  /** One hop back: the first funder's own first incoming HYPE (one level only). */
  funderFirstFunding: { from: Address; amountHype: string; txHash: string; block: number; time: string | null; transferKind: "external" | "internal" } | null;
  source: "rpc-full-history";
  cached: boolean;
  rpcCalls: number;
  limitations: string[];
  fetchedAt: string;
};

export function buildLimitations(facts: FundingFacts | null, live: FunderLiveFacts | null, recipient: Address): string[] {
  const l: string[] = [
    "Only native HYPE is considered; token transfers and zero-value transactions are not treated as funding.",
    "Funder addresses are not labelled: no exchange, bridge or owner names are assigned. An unknown funder is not a risk by itself.",
  ];
  if (!facts) {
    l.push("No incoming HYPE transfer was found. The wallet may have no balance history, or it may only have received tokens.");
    return l;
  }
  const origin = parentChainOrigin(facts.first.txType, facts.first.txFrom, facts.first.from, recipient);
  if (origin) {
    l.push(
      `The funds came from the parent chain (${origin.description}). The funder address is the Elysium alias of parent-chain address ${origin.parentChainSender}` +
        (origin.sameAddressAsRecipient ? ", which is this wallet's own address." : ".") +
        " That address was not checked on the parent chain.",
    );
  }
  if (facts.first.kind === "internal" && facts.first.txFrom !== facts.first.from) {
    l.push(`The first HYPE was sent by a contract during a transaction signed by ${facts.first.txFrom}; that signer is shown as the transaction's signer, not as the funder.`);
  }
  if (BigInt(facts.first.amountWei) < SMALL_FUNDING_WEI) {
    l.push(
      facts.firstLarger
        ? "The first transfer is below 0.001 HYPE; the first transfer of at least 0.001 HYPE is shown separately as firstLargerFunding."
        : `The first transfer is below 0.001 HYPE, and none of the first ${FIRST_INCOMING_ROWS} incoming transfers is larger.`,
    );
  }
  if (!facts.funderFirstFunding) {
    l.push("No incoming HYPE transfer to the funder was found before it funded this wallet (for example funds that arrived from the parent chain).");
  } else if (facts.funderFirstFunding.from === "0x0000000000000000000000000000000000000000") {
    l.push("The funder's first HYPE came from the zero address, i.e. newly minted HYPE with no sending wallet on Elysium.");
  }
  if (live?.fanOut.high) {
    l.push(
      `The funder has sent HYPE to ${live.fanOut.isLowerBound ? "at least " : ""}${live.fanOut.distinctRecipients} different addresses. ` +
        "Sharing such a funder with other wallets says little about common ownership.",
    );
  } else if (live?.fanOut.isLowerBound) {
    l.push(`Fan-out counts only the funder's first ${FAN_OUT_ROWS} outgoing transfers.`);
  }
  if (live?.eip7702Delegated) l.push("The funder is an EIP-7702 delegated account (an EOA with delegated code).");
  l.push("Funder type and fan-out are checked on Elysium only, at the time of the request.");
  return l;
}

export async function findFundingSource(input: string): Promise<FundingResult> {
  const address = parseAddress(input);
  if (!isRpcConfigured) throw new FundingDataError("ELYSIUM_RPC_URL is not set.", 503);
  const ctx: Ctx = { calls: 0 };

  let facts: FundingFacts | null;
  let cached: boolean;
  let live: FunderLiveFacts | null = null;
  try {
    ({ facts, cached } = await loadFacts(ctx, address));
    if (facts) live = await funderLiveFacts(ctx, facts.first.from);
  } catch (err) {
    if (err instanceof FundingDataError) throw err;
    throw new FundingDataError(`Could not read the wallet's funding from the RPC: ${safeRpcReason(err)}`);
  }

  const hop = facts?.funderFirstFunding ?? null;
  return {
    address,
    chainId: ELYSIUM_CHAIN_ID,
    status: facts ? "found" : "no-incoming-transfer",
    funding:
      facts && live
        ? { ...transferOut(facts.first, address), funderType: live.type, funderEip7702Delegated: live.eip7702Delegated, funderFanOut: live.fanOut }
        : null,
    firstLargerFunding: facts?.firstLarger ? transferOut(facts.firstLarger, address) : null,
    funderFirstFunding: hop
      ? { from: hop.from, amountHype: fmtHype(hop.amountWei), txHash: hop.txHash, block: hop.block, time: hop.time, transferKind: hop.kind }
      : null,
    source: "rpc-full-history",
    cached,
    rpcCalls: ctx.calls,
    limitations: buildLimitations(facts, live, address),
    fetchedAt: new Date().toISOString(),
  };
}

export type SharedFunderResult = {
  chainId: number;
  walletsChecked: Address[];
  /** Wallets not looked up: over the uncached budget for one request. Call again; cached ones are cheap. */
  walletsNotChecked: Address[];
  walletsWithoutFunding: Address[];
  sharedFunders: {
    funder: Address;
    funderType: FunderType;
    funderFanOut: FunderLiveFacts["fanOut"];
    /** Set when the shared address is the Elysium alias of a parent-chain address. */
    parentChainSender: Address | null;
    wallets: { wallet: Address; via: string }[];
  }[];
  rpcCalls: number;
  limitations: string[];
  fetchedAt: string;
};

/**
 * Which of the given wallets share a funder. Uses cached funding facts where possible; at most
 * MAX_UNCACHED_IN_COMPARE wallets are looked up fresh per request. Funder code and fan-out are read once
 * per shared funder only.
 */
export async function findSharedFunders(inputs: string[]): Promise<SharedFunderResult> {
  const wallets = [...new Set(inputs.map(parseAddress))];
  if (wallets.length > MAX_COMPARE_WALLETS) {
    throw new FundingDataError(`At most ${MAX_COMPARE_WALLETS} wallets can be compared in one request.`, 400);
  }
  if (!isRpcConfigured) throw new FundingDataError("ELYSIUM_RPC_URL is not set.", 503);
  const ctx: Ctx = { calls: 0 };

  const checked: Address[] = [];
  const notChecked: Address[] = [];
  const withoutFunding: Address[] = [];
  const keys: { wallet: Address; funders: { address: Address; via: string }[] }[] = [];
  const origins = new Map<Address, Address>();
  let uncached = 0;
  try {
    for (const wallet of wallets) {
      if (!store.get(wallet) && uncached >= MAX_UNCACHED_IN_COMPARE) {
        notChecked.push(wallet);
        continue;
      }
      const { facts, cached } = await loadFacts(ctx, wallet);
      if (!cached) uncached++;
      checked.push(wallet);
      if (!facts) {
        withoutFunding.push(wallet);
        continue;
      }
      const funders: { address: Address; via: string }[] = [];
      for (const [t, via] of [[facts.first, "first funding"], [facts.firstLarger, "first funding of at least 0.001 HYPE"]] as const) {
        if (!t) continue;
        funders.push({ address: t.from, via });
        const origin = parentChainOrigin(t.txType, t.txFrom, t.from, wallet);
        if (origin) origins.set(t.from, origin.parentChainSender);
      }
      keys.push({ wallet, funders });
    }

    const groups = groupBySharedFunder(keys);
    const sharedFunders: SharedFunderResult["sharedFunders"] = [];
    for (const g of groups) {
      const live = await funderLiveFacts(ctx, g.funder);
      sharedFunders.push({
        funder: g.funder,
        funderType: live.type,
        funderFanOut: live.fanOut,
        parentChainSender: origins.get(g.funder) ?? null,
        wallets: g.wallets,
      });
    }

    const limitations = [
      "A shared funder is a fact about where HYPE came from, not proof that the wallets have the same owner.",
      "Only the first funding transfer (and, when it is small, the first transfer of at least 0.001 HYPE) is compared.",
      "A parent-chain deposit from a wallet's own address is not counted as a shared funder.",
    ];
    if (sharedFunders.some((s) => s.funderFanOut.high)) {
      limitations.push(`Funders that sent HYPE to ${HIGH_FAN_OUT} or more addresses are marked high fan-out; sharing them says little about common ownership.`);
    }
    if (notChecked.length) {
      limitations.push(`${plural(notChecked.length, "wallet")} ${notChecked.length === 1 ? "was" : "were"} not looked up to keep RPC calls low (at most ${MAX_UNCACHED_IN_COMPARE} uncached per request); call again.`);
    }
    return {
      chainId: ELYSIUM_CHAIN_ID,
      walletsChecked: checked,
      walletsNotChecked: notChecked,
      walletsWithoutFunding: withoutFunding,
      sharedFunders,
      rpcCalls: ctx.calls,
      limitations,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof FundingDataError) throw err;
    throw new FundingDataError(`Could not compare wallet funding from the RPC: ${safeRpcReason(err)}`);
  }
}

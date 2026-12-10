import { getAddress, type Address } from "viem";
import { undoL1Alias, type FundingTransfer } from "@/lib/tools/funding-parse";

// Pure helpers for early-buyer facts (no I/O). Tested in early-buyers-parse.test.ts.
//
// Wording rule: facts only. A shared funder, a same-block buy or a buy signed by the creator is reported as
// what it is; nothing here says that wallets have the same owner or acted together.

/** Row shape returned by alchemy_getAssetTransfers for an ERC-20 (only the fields we use). */
export type TokenRow = {
  hash: string;
  from: string;
  to: string | null;
  blockNum: string;
  uniqueId?: string;
  rawContract?: { value: string | null; address: string | null };
  metadata?: { blockTimestamp?: string };
};

export type ParsedRow = {
  txHash: string;
  block: number;
  /** Position in the block (log index) when the provider gives it; used only for ordering. */
  logIndex: number;
  time: string | null;
  from: Address;
  to: Address;
  amountRaw: bigint;
};

const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** Parses token rows and sorts them by block and log index. Rows without a recipient or value are dropped. */
export function parseTokenRows(rows: readonly TokenRow[]): ParsedRow[] {
  const out: ParsedRow[] = [];
  rows.forEach((r, i) => {
    const raw = r.rawContract?.value;
    if (!r.to || !ADDR.test(r.to) || !ADDR.test(r.from) || !raw || !/^0x[0-9a-fA-F]+$/.test(raw)) return;
    const li = /:log:(0x[0-9a-fA-F]+|\d+)$/.exec(r.uniqueId ?? "")?.[1];
    out.push({
      txHash: r.hash.toLowerCase(),
      block: Number(BigInt(r.blockNum)),
      logIndex: li !== undefined ? Number(li) : i,
      time: r.metadata?.blockTimestamp?.replace(".000Z", "Z") ?? null,
      from: getAddress(r.from),
      to: getAddress(r.to),
      amountRaw: BigInt(raw),
    });
  });
  return out.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
}

export type Buy = {
  txHash: string;
  block: number;
  time: string | null;
  /** Address the pool sent the tokens to. */
  recipient: Address;
  amountRaw: bigint;
  /** Where the recipient forwarded the tokens within the same transaction (followed up to 5 hops), if anywhere. */
  deliveredTo: Address | null;
};

/**
 * Buys: tokens sent by the pool (PoolManager) to anyone except launch contracts. `rows` must be sorted.
 * Forwarding inside the same transaction (router or aggregator hops) is followed from the token rows we
 * already have, at no extra cost.
 */
export function extractBuys(rows: readonly ParsedRow[], poolManager: Address, excluded: readonly Address[]): Buy[] {
  const skip = new Set([poolManager, "0x0000000000000000000000000000000000000000", ...excluded].map((a) => a.toLowerCase()));
  const byTx = new Map<string, ParsedRow[]>();
  for (const r of rows) byTx.set(r.txHash, [...(byTx.get(r.txHash) ?? []), r]);

  const buys: Buy[] = [];
  for (const r of rows) {
    if (r.from !== poolManager || skip.has(r.to.toLowerCase())) continue;
    let at = r.to;
    let after = r.logIndex;
    for (let hop = 0; hop < 5; hop++) {
      const next = (byTx.get(r.txHash) ?? []).find((x) => x.from === at && x.logIndex > after && x.to !== at);
      if (!next || next.to === poolManager) break;
      at = next.to;
      after = next.logIndex;
    }
    buys.push({ txHash: r.txHash, block: r.block, time: r.time, recipient: r.to, amountRaw: r.amountRaw, deliveredTo: at !== r.to ? at : null });
  }
  return buys;
}

// ---- Code sizes in one call ------------------------------------------------------------------------------
//
// A "deployless" eth_call: the call carries creation code with the addresses appended. The code copies them
// to memory, replaces each with EXTCODESIZE(address), and returns the list. Nothing is deployed or sent; it is
// one read instead of one eth_getCode per address.

const CODE_SIZE_MAX = 200;

/** Creation code for the code-size read. At most 200 addresses. */
export function codeSizeCallData(addresses: readonly Address[]): `0x${string}` {
  if (addresses.length === 0 || addresses.length > CODE_SIZE_MAX) throw new Error("codeSizeCallData: 1 to 200 addresses");
  const len = (addresses.length * 32).toString(16).padStart(4, "0");
  // PUSH2 len, PUSH1 <prefix length>, PUSH1 0, CODECOPY       copy the appended addresses to memory[0..len]
  // PUSH1 0                                                   i = 0
  // loop (pc 10): JUMPDEST, PUSH2 len, DUP2, LT, ISZERO, PUSH1 end, JUMPI
  //   DUP1, MLOAD, EXTCODESIZE, DUP2, MSTORE                 memory[i] = extcodesize(memory[i])
  //   PUSH1 32, ADD, PUSH1 loop, JUMP                         i += 32
  // end (pc 31): JUMPDEST, POP, PUSH2 len, PUSH1 0, RETURN    return memory[0..len]
  const prefix = `61${len}6027600039` + `6000` + `5b61${len}811015601f5780513b8152602001600a56` + `5b5061${len}6000f3`;
  // Prefix length is 39 bytes (0x27); the loop starts at byte 10 (0x0a); end at byte 31 (0x1f).
  return `0x${prefix}${addresses.map((a) => a.slice(2).toLowerCase().padStart(64, "0")).join("")}`;
}

/** Parses the code-size read result. Returns null when the result does not have one word per address. */
export function parseCodeSizes(result: string, count: number): number[] | null {
  const hex = result.startsWith("0x") ? result.slice(2) : result;
  if (hex.length !== count * 64) return null;
  return Array.from({ length: count }, (_, i) => Number(BigInt(`0x${hex.slice(i * 64, i * 64 + 64)}`)));
}

/** Size of an EIP-7702 delegation designator (0xef0100 + 20-byte address): an EOA with delegated code. */
export const EIP7702_CODE_SIZE = 23;

export type RecipientType = "signer" | "eoa" | "eip7702-eoa" | "contract" | "unknown";
export type TxSigner = { from: Address; to: Address | null };

/**
 * Who bought: the recipient when it is a wallet (it holds the tokens), or the transaction signer when the
 * recipient is a contract (router, aggregator, smart wallet). `codeSize` undefined = not checked.
 */
export function classifyBuy(
  recipient: Address,
  tx: TxSigner,
  codeSize: number | undefined,
  knownContracts: ReadonlyMap<string, string>,
): { wallet: Address; recipientType: RecipientType; recipientLabel: string | null } {
  const label = knownContracts.get(recipient.toLowerCase()) ?? null;
  if (recipient === tx.from) return { wallet: recipient, recipientType: "signer", recipientLabel: null };
  if (label) return { wallet: tx.from, recipientType: "contract", recipientLabel: label };
  if (codeSize === undefined) return { wallet: recipient, recipientType: "unknown", recipientLabel: null };
  if (codeSize === 0) return { wallet: recipient, recipientType: "eoa", recipientLabel: null };
  if (codeSize === EIP7702_CODE_SIZE) return { wallet: recipient, recipientType: "eip7702-eoa", recipientLabel: null };
  return { wallet: tx.from, recipientType: "contract", recipientLabel: null };
}

/** True when the buyer can only be named after reading the transaction signer (and maybe the code size). */
export const needsCodeSize = (recipient: Address, tx: TxSigner, knownContracts: ReadonlyMap<string, string>) =>
  recipient !== tx.from && !knownContracts.has(recipient.toLowerCase());

// ---- Link analysis --------------------------------------------------------------------------------------

export type BuyerDraft = {
  wallet: Address;
  isCreator: boolean;
  recipient: Address;
  recipientType: RecipientType;
  recipientLabel: string | null;
  signer: Address;
  deliveredTo: Address | null;
  txHash: string;
  block: number;
  time: string | null;
  amountRaw: bigint;
};

/** Funders of one wallet as used for link checks: "not-checked" when the lookup was skipped (budget). */
export type WalletFunders = { first: FundingTransfer; firstLarger: FundingTransfer | null } | null | "not-checked";
export type FanOut = { distinctRecipients: number; isLowerBound: boolean; high: boolean };

/** Funder addresses of a wallet (first, and first of at least 0.001 HYPE), minus a parent-chain self-deposit. */
export function funderAddresses(wallet: Address, f: WalletFunders): Address[] {
  if (!f || f === "not-checked") return [];
  const out = new Set<Address>();
  for (const t of [f.first, f.firstLarger]) {
    if (!t || t.from === wallet) continue;
    if (undoL1Alias(t.from) === wallet) continue; // the wallet's own address bridged from the parent chain
    out.add(t.from);
  }
  return [...out];
}

/**
 * Funders whose fan-out decides whether they count as a link: funders shared by 2+ early buyers (creator
 * excluded), or shared by an early buyer and the creator. The creator itself is never in this list (direct
 * funding by the creator is reported separately).
 */
export function sharedFunderCandidates(buyers: readonly BuyerDraft[], creator: Address, funders: ReadonlyMap<Address, WalletFunders>): Address[] {
  const creatorFunders = new Set(funderAddresses(creator, funders.get(creator) ?? "not-checked"));
  const count = new Map<Address, number>();
  for (const b of buyers) {
    if (b.isCreator) continue;
    for (const f of funderAddresses(b.wallet, funders.get(b.wallet) ?? "not-checked")) {
      if (f === creator) continue;
      count.set(f, (count.get(f) ?? 0) + 1);
    }
  }
  return [...count.entries()].filter(([f, n]) => n >= 2 || creatorFunders.has(f)).map(([f]) => f).sort();
}

export const NOT_A_LINK = "shared high-volume funder (not a link)";

export type SharedFunder = {
  funder: Address;
  classification: "link" | typeof NOT_A_LINK | "fan-out not checked (not counted)";
  fanOut: FanOut | null;
  sharedWithCreator: boolean;
  funderIsEarlyBuyer: boolean;
  wallets: Address[];
};

export type BuyerLinks = {
  fundedByCreator: boolean;
  sharesFunderWithCreator: boolean;
  sharesFunderWithOtherBuyers: boolean;
  /** First funded by another early buyer (direct HYPE transfer, not a shared funder). */
  fundedByOtherEarlyBuyer: Address | null;
  /** First-funded at least one other early buyer. */
  fundedOtherEarlyBuyers: number;
  signedByCreator: boolean;
  inLaunchTx: boolean;
  inLaunchBlock: boolean;
  inNextBlock: boolean;
};

export type LinkAnalysis = {
  perBuyer: Map<Address, BuyerLinks>;
  sharedFunders: SharedFunder[];
  counts: {
    earlyBuyers: number;
    creatorIsEarlyBuyer: boolean;
    otherBuyers: number;
    boughtInLaunchTransaction: number;
    boughtInTransactionSignedByCreator: number;
    boughtInLaunchBlock: number;
    boughtInNextBlock: number;
    fundedByCreator: number;
    sharingCreatorFunder: number;
    inBuyerFunderGroups: number;
    fundedByOtherEarlyBuyer: number;
    linkedToOtherBuyers: number;
    linkedToCreator: number;
    sharedHighVolumeFunders: number;
    fundingNotChecked: number;
  };
  sharesOfSupplyPct: {
    allEarlyBuyers: number | null;
    creator: number | null;
    linkedToCreator: number | null;
    linkedToOtherBuyers: number | null;
    launchOrNextBlockBuyers: number | null;
  };
  observations: string[];
};

const pct = (a: bigint, b: bigint): number | null => (b === BigInt(0) ? null : Number((a * BigInt(1_000_000)) / b) / 10_000);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function analyzeLinks(input: {
  creator: Address;
  launchTxHash: string;
  launchBlock: number;
  supplyRaw: bigint;
  buyers: readonly BuyerDraft[];
  funders: ReadonlyMap<Address, WalletFunders>;
  /** The creator's outgoing HYPE (recipient lowercase -> first block), or null when not checked. */
  creatorRecipients: ReadonlyMap<string, number> | null;
  fanOut: ReadonlyMap<Address, FanOut | "not-checked">;
}): LinkAnalysis {
  const { creator, buyers, funders, creatorRecipients } = input;
  const others = buyers.filter((b) => !b.isCreator);
  const buyerWallets = new Set(buyers.map((b) => b.wallet));
  const creatorFunders = new Set(funderAddresses(creator, funders.get(creator) ?? "not-checked"));

  // Shared funders and their classification.
  const sharedFunders: SharedFunder[] = [];
  for (const funder of sharedFunderCandidates(buyers, creator, funders)) {
    const wallets = others.filter((b) => funderAddresses(b.wallet, funders.get(b.wallet) ?? "not-checked").includes(funder)).map((b) => b.wallet);
    const fo = input.fanOut.get(funder) ?? "not-checked";
    sharedFunders.push({
      funder,
      classification: fo === "not-checked" ? "fan-out not checked (not counted)" : fo.high ? NOT_A_LINK : "link",
      fanOut: fo === "not-checked" ? null : fo,
      sharedWithCreator: creatorFunders.has(funder),
      funderIsEarlyBuyer: buyerWallets.has(funder),
      wallets,
    });
  }
  const linkFunders = sharedFunders.filter((s) => s.classification === "link");

  // Direct funding between early buyers (creator excluded: that is "funded by the creator").
  const fundedBy = new Map<Address, Address>();
  for (const b of others) {
    const f = funderAddresses(b.wallet, funders.get(b.wallet) ?? "not-checked").find((x) => x !== creator && x !== b.wallet && buyerWallets.has(x));
    if (f) fundedBy.set(b.wallet, f);
  }
  const fundedCount = new Map<Address, number>();
  for (const f of fundedBy.values()) fundedCount.set(f, (fundedCount.get(f) ?? 0) + 1);

  const perBuyer = new Map<Address, BuyerLinks>();
  for (const b of buyers) {
    const own = funderAddresses(b.wallet, funders.get(b.wallet) ?? "not-checked");
    const sentByCreator = creatorRecipients?.get(b.wallet.toLowerCase());
    perBuyer.set(b.wallet, {
      fundedByCreator: !b.isCreator && (own.includes(creator) || (sentByCreator !== undefined && sentByCreator <= b.block)),
      sharesFunderWithCreator: !b.isCreator && linkFunders.some((s) => s.sharedWithCreator && s.wallets.includes(b.wallet)),
      sharesFunderWithOtherBuyers: !b.isCreator && linkFunders.some((s) => s.wallets.length >= 2 && s.wallets.includes(b.wallet)),
      fundedByOtherEarlyBuyer: fundedBy.get(b.wallet) ?? null,
      fundedOtherEarlyBuyers: b.isCreator ? 0 : (fundedCount.get(b.wallet) ?? 0),
      signedByCreator: !b.isCreator && b.signer === creator,
      inLaunchTx: !b.isCreator && b.txHash === input.launchTxHash,
      inLaunchBlock: !b.isCreator && b.block === input.launchBlock,
      inNextBlock: !b.isCreator && b.block === input.launchBlock + 1,
    });
  }

  const L = (b: BuyerDraft) => perBuyer.get(b.wallet) as BuyerLinks;
  const linkedToCreator = others.filter((b) => L(b).fundedByCreator || L(b).sharesFunderWithCreator || L(b).signedByCreator);
  const inGroups = others.filter((b) => L(b).sharesFunderWithOtherBuyers);
  const linkedToOthers = others.filter((b) => L(b).sharesFunderWithOtherBuyers || L(b).fundedByOtherEarlyBuyer || L(b).fundedOtherEarlyBuyers > 0);
  const early = others.filter((b) => L(b).inLaunchBlock || L(b).inNextBlock);
  const sum = (bs: readonly BuyerDraft[]) => bs.reduce((s, b) => s + b.amountRaw, BigInt(0));
  const creatorBuyer = buyers.find((b) => b.isCreator) ?? null;

  const counts: LinkAnalysis["counts"] = {
    earlyBuyers: buyers.length,
    creatorIsEarlyBuyer: Boolean(creatorBuyer),
    otherBuyers: others.length,
    boughtInLaunchTransaction: others.filter((b) => L(b).inLaunchTx).length,
    boughtInTransactionSignedByCreator: others.filter((b) => L(b).signedByCreator).length,
    boughtInLaunchBlock: others.filter((b) => L(b).inLaunchBlock).length,
    boughtInNextBlock: others.filter((b) => L(b).inNextBlock).length,
    fundedByCreator: others.filter((b) => L(b).fundedByCreator).length,
    sharingCreatorFunder: others.filter((b) => L(b).sharesFunderWithCreator).length,
    inBuyerFunderGroups: inGroups.length,
    fundedByOtherEarlyBuyer: fundedBy.size,
    linkedToOtherBuyers: linkedToOthers.length,
    linkedToCreator: linkedToCreator.length,
    sharedHighVolumeFunders: sharedFunders.filter((s) => s.classification === NOT_A_LINK).length,
    fundingNotChecked: buyers.filter((b) => (funders.get(b.wallet) ?? "not-checked") === "not-checked").length,
  };
  const sharesOfSupplyPct: LinkAnalysis["sharesOfSupplyPct"] = {
    allEarlyBuyers: pct(sum(buyers), input.supplyRaw),
    creator: creatorBuyer ? pct(creatorBuyer.amountRaw, input.supplyRaw) : 0,
    linkedToCreator: pct(sum(linkedToCreator), input.supplyRaw),
    linkedToOtherBuyers: pct(sum(linkedToOthers), input.supplyRaw),
    launchOrNextBlockBuyers: pct(sum(early), input.supplyRaw),
  };

  // Observations: plain facts, no conclusions.
  const o: string[] = [];
  const n = others.length;
  if (creatorBuyer) o.push(`The creator is among the early buyers and received ${sharesOfSupplyPct.creator}% of supply in its first buy.`);
  else o.push("The creator is not among the early buyers.");
  if (counts.boughtInLaunchTransaction) {
    o.push(`${counts.boughtInLaunchTransaction} of ${n} other early buyers received tokens in the launch transaction itself.`);
  }
  if (counts.boughtInTransactionSignedByCreator) {
    o.push(`${counts.boughtInTransactionSignedByCreator} of ${n} other early buyers received tokens in transactions signed by the creator.`);
  }
  if (n === 0) {
    o.push("No wallet other than the creator bought in the early window.");
    return { perBuyer, sharedFunders, counts, sharesOfSupplyPct, observations: o };
  }
  o.push(`${counts.boughtInLaunchBlock} of ${n} other early buyers bought in the launch block and ${counts.boughtInNextBlock} in the next block (${sharesOfSupplyPct.launchOrNextBlockBuyers ?? 0}% of supply).`);
  if (creatorRecipients !== null || counts.fundingNotChecked < buyers.length) {
    o.push(counts.fundedByCreator ? `${counts.fundedByCreator} of ${n} other early buyers received HYPE from the creator before buying.` : "No early buyer was found to have received HYPE from the creator before buying.");
  }
  for (const s of sharedFunders) {
    const who = s.sharedWithCreator ? `${plural(s.wallets.length, "early buyer", "early buyers")} and the creator` : `${s.wallets.length} early buyers`;
    const fan = s.fanOut ? `${s.fanOut.isLowerBound ? "at least " : ""}${s.fanOut.distinctRecipients} addresses` : null;
    const self = s.funderIsEarlyBuyer ? " The funder is itself an early buyer." : "";
    if (s.classification === "link") o.push(`${who} were first funded by the same address ${short(s.funder)}, which sent HYPE to ${fan}.${self}`);
    else if (s.classification === NOT_A_LINK) o.push(`${who} were first funded by ${short(s.funder)}, which sent HYPE to ${fan}: ${NOT_A_LINK}.`);
    else o.push(`${who} were first funded by ${short(s.funder)}; its fan-out was not checked, so it is not counted.`);
  }
  const byFunder = new Map<Address, Address[]>();
  for (const [w, f] of fundedBy) byFunder.set(f, [...(byFunder.get(f) ?? []), w]);
  for (const [f, ws] of byFunder) {
    o.push(`Early buyer ${short(f)} was the first funder of ${plural(ws.length, "other early buyer", "other early buyers")} (${ws.map(short).join(", ")}).`);
  }
  if (!sharedFunders.length && !fundedBy.size && counts.fundingNotChecked < buyers.length) {
    o.push("No two early buyers were found to share a first funder, and none was first funded by another early buyer.");
  }
  return { perBuyer, sharedFunders, counts, sharesOfSupplyPct, observations: o };
}

import { decodeAbiParameters, formatUnits, getAddress, type Address, type Hex } from "viem";
import { TOPICS, ZERO_ADDRESS, type Launchpad } from "@/lib/tools/launchpads";

// Pure helpers for launch data (Pons V2 on Robinhood Chain): no I/O, so they are unit-tested directly.

export type ReceiptLog = { address: string; topics: readonly string[]; data: string };
export type LaunchReceipt = {
  transactionHash: string;
  blockNumber: number;
  from: string;
  to: string | null;
  status: "success" | "reverted";
  logs: readonly ReceiptLog[];
};

/** Facts about one launch, read from its transaction receipt. They never change, so they are cached on disk. */
export type LaunchRecord = {
  kind: "launch";
  launchpad: Launchpad["id"];
  txHash: string;
  blockNumber: number;
  /** Wallet that sent the launch transaction. */
  txFrom: Address;
  token: Address;
  /** The token's bonding curve (one contract per token): it holds the unsold supply and the raised quote. */
  curve: Address;
  /** The `deployer` named in TokenLaunched (the signer when the wallet launched directly). */
  deployer: Address;
  /** The currency the curve is priced in; the zero address means native ETH. */
  quoteCurrency: Address;
  /** Quote the curve must raise before the token graduates to a Uniswap v4 pool (raw units). */
  graduationThresholdRaw: string;
  /** Tokens minted in the launch transaction (raw units). */
  mintedSupplyRaw: string;
  /** Tokens the creator bought on the curve in the launch transaction (the optional first buy; raw units). */
  creatorFirstBuyTokensRaw: string;
  /** Quote the creator paid for that first buy, fees included (raw units), or "0" when there was none. */
  creatorFirstBuyQuoteRaw: string;
  /**
   * Set when another address than the signer is the launch's deployer or caller (a contract or EIP-7702
   * wallet): that address, and the tokens it received in the launch transaction (raw units).
   */
  launcherCaller?: Address;
  callerReceivedRaw?: string;
  /** Quote taken in by all curve buys of the launch transaction (set together with launcherCaller). */
  launchSwapsQuoteRaw?: string;
};

export type NotALaunch = { kind: "not-launch"; txHash: string; reason: string };

const topicAddress = (topic: string): Address => getAddress(`0x${topic.slice(26)}`);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Reads a Pons launch from a transaction receipt: the factory's TokenLaunched event names the token, its
 * curve and the deployer; the curve's CurveBuy events in the same transaction are the first buys.
 * `creator` is the wallet whose tokens count as the first buy (the transaction signer). `caller`, when given
 * and different, is another address involved in the launch (the deployer, or a contract that called the
 * router); the tokens it received are recorded separately.
 * Returns NotALaunch (with a reason) for failed transactions or transactions without TokenLaunched.
 */
export function parseLaunchReceipt(receipt: LaunchReceipt, pad: Launchpad, creator: Address, caller?: Address): LaunchRecord | NotALaunch {
  const txHash = receipt.transactionHash;
  if (receipt.status !== "success") return { kind: "not-launch", txHash, reason: "transaction failed" };

  for (const log of receipt.logs) {
    if (!same(log.address, pad.factory) || log.topics[0] !== TOPICS.tokenLaunched || log.topics.length < 4) continue;
    const token = topicAddress(log.topics[1]);
    const curve = topicAddress(log.topics[2]);
    const deployer = topicAddress(log.topics[3]);
    const [pairToken, , graduationThreshold] = decodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }], log.data as Hex);

    let mintedSupply = BigInt(0);
    for (const l of receipt.logs) {
      if (!same(l.address, token) || l.topics[0] !== TOPICS.erc20Transfer || l.topics.length < 3) continue;
      if (same(topicAddress(l.topics[1]), ZERO_ADDRESS)) mintedSupply += BigInt(l.data);
    }

    // First buys: the curve's CurveBuy events (recipient, quoteIn, tokensOut) in this transaction.
    const otherAddress = caller !== undefined && !same(caller, creator) ? caller : !same(deployer, creator) ? deployer : undefined;
    let creatorTokens = BigInt(0);
    let creatorQuote = BigInt(0);
    let callerTokens = BigInt(0);
    let allQuote = BigInt(0);
    for (const l of receipt.logs) {
      if (!same(l.address, curve) || l.topics[0] !== TOPICS.curveBuy || l.topics.length < 3) continue;
      const [quoteIn, tokensOut] = decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], (l.data as string).slice(0, 2 + 128) as Hex);
      const recipient = topicAddress(l.topics[2]);
      allQuote += quoteIn;
      if (same(recipient, creator)) {
        creatorTokens += tokensOut;
        creatorQuote += quoteIn;
      } else if (otherAddress && same(recipient, otherAddress)) callerTokens += tokensOut;
    }

    return {
      kind: "launch",
      launchpad: pad.id,
      txHash,
      blockNumber: receipt.blockNumber,
      txFrom: getAddress(receipt.from),
      token,
      curve,
      deployer,
      quoteCurrency: getAddress(pairToken),
      graduationThresholdRaw: graduationThreshold.toString(),
      mintedSupplyRaw: mintedSupply.toString(),
      creatorFirstBuyTokensRaw: creatorTokens.toString(),
      creatorFirstBuyQuoteRaw: creatorQuote.toString(),
      ...(otherAddress ? { launcherCaller: getAddress(otherAddress), callerReceivedRaw: callerTokens.toString(), launchSwapsQuoteRaw: allQuote.toString() } : {}),
    };
  }
  return { kind: "not-launch", txHash, reason: `no TokenLaunched event from the ${pad.name} factory` };
}

/** Percentage a/b with 4 decimals, or null when b is 0. */
export function sharePct(a: bigint, b: bigint): number | null {
  if (b === BigInt(0)) return null;
  return Number((a * BigInt(1_000_000)) / b) / 10_000;
}

/**
 * Price of one token in the quote currency, from a Uniswap sqrtPriceX96.
 * sqrtPriceX96^2 / 2^192 = currency1 per currency0 in raw units.
 */
export function tokenPriceInQuote(
  sqrtPriceX96: bigint,
  tokenIsCurrency0: boolean,
  tokenDecimals: number,
  quoteDecimals: number,
): number {
  const sqrt = Number(sqrtPriceX96) / 2 ** 96;
  const oneInZeroRaw = sqrt * sqrt;
  if (oneInZeroRaw === 0) return 0;
  const quotePerTokenRaw = tokenIsCurrency0 ? oneInZeroRaw : 1 / oneInZeroRaw;
  return quotePerTokenRaw * 10 ** (tokenDecimals - quoteDecimals);
}

/** Percentage change between two prices, 2 decimals, or null when the start price is 0. */
export function changePct(start: number, now: number): number | null {
  if (!(start > 0) || !Number.isFinite(now)) return null;
  return Math.round(((now - start) / start) * 10_000) / 100;
}

export type TokenTransfer = { from: string; to: string; rawValue: bigint };

/** Balances rebuilt from every transfer of a token. */
export function rebuildBalances(transfers: readonly TokenTransfer[]): Map<string, bigint> {
  const balances = new Map<string, bigint>();
  const add = (who: string, delta: bigint) => {
    const k = who.toLowerCase();
    balances.set(k, (balances.get(k) ?? BigInt(0)) + delta);
  };
  for (const t of transfers) {
    add(t.from, -t.rawValue);
    add(t.to, t.rawValue);
  }
  return balances;
}

export type HolderConcentration = {
  holderCount: number;
  /** Share of supply held by the 10 largest holders, excluding the pool and launch contracts. */
  top10SharePct: number | null;
  /** Share of supply sitting in the pool (PoolManager). */
  poolSharePct: number | null;
  top: { address: string; sharePct: number | null }[];
};

export function holderConcentration(
  balances: Map<string, bigint>,
  supplyRaw: bigint,
  excluded: readonly string[],
  poolManager: string,
): HolderConcentration {
  const skip = new Set([ZERO_ADDRESS, ...excluded].map((a) => a.toLowerCase()));
  const holders = [...balances.entries()]
    .filter(([addr, bal]) => bal > BigInt(0) && !skip.has(addr))
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const top = holders.slice(0, 10);
  const topSum = top.reduce((s, [, b]) => s + b, BigInt(0));
  return {
    holderCount: holders.length,
    top10SharePct: sharePct(topSum, supplyRaw),
    poolSharePct: sharePct(balances.get(poolManager.toLowerCase()) ?? BigInt(0), supplyRaw),
    top: top.slice(0, 5).map(([address, b]) => ({ address: getAddress(address), sharePct: sharePct(b, supplyRaw) })),
  };
}

export type CreatorOutflow = {
  /** Tokens the creator sent to the pool or a router (sells). */
  soldRaw: bigint;
  /** Tokens the creator sent anywhere else (possibly to another wallet that sells). */
  movedOutRaw: bigint;
  sellCount: number;
  firstSellAt: string | null;
};

/** Splits a creator's outgoing transfers of one token into sells (to trading contracts) and other moves. */
export function summarizeCreatorOutflow(
  transfers: readonly (TokenTransfer & { timestamp: string | null })[],
  tradingContracts: readonly string[],
): CreatorOutflow {
  const trading = new Set(tradingContracts.map((a) => a.toLowerCase()));
  const out: CreatorOutflow = { soldRaw: BigInt(0), movedOutRaw: BigInt(0), sellCount: 0, firstSellAt: null };
  for (const t of transfers) {
    if (trading.has(t.to.toLowerCase())) {
      out.soldRaw += t.rawValue;
      out.sellCount++;
      if (t.timestamp && (!out.firstSellAt || t.timestamp < out.firstSellAt)) out.firstSellAt = t.timestamp;
    } else {
      out.movedOutRaw += t.rawValue;
    }
  }
  return out;
}

export const fmtUnits = (raw: bigint, decimals: number): string => formatUnits(raw, decimals);

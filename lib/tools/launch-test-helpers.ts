import { encodeAbiParameters, pad, type Address } from "viem";
import { TOPICS, ZERO_ADDRESS, LAUNCHPADS } from "@/lib/tools/launchpads";
import type { LaunchReceipt, ReceiptLog } from "@/lib/tools/launch-parse";

// Builds Pons V2 launch receipts for tests, with the same event layout as real launches on Robinhood Chain
// (checked against transaction 0xa2599e29…, saved in lib/tools/fixtures/pons-launch-receipt.json).

export const PONS_PAD = LAUNCHPADS[0];
/** Kept for older tests: the launchpad under test. */
export const PONS = PONS_PAD;
const topicOf = (a: string) => pad(a as Address, { size: 32 });

/** A made-up curve address per token, stable so tests can refer to it. */
export function curveOf(token: Address): Address {
  return `0x${"c0".repeat(2)}${token.slice(6).toLowerCase()}` as Address;
}

export function launchReceipt(opts: {
  txHash: string;
  creator: Address;
  token: Address;
  curve?: Address;
  /** The deployer named in TokenLaunched; the creator by default. */
  deployer?: Address;
  blockNumber?: number;
  /** The contract that emits TokenLaunched; the Pons factory by default. */
  factory?: Address;
  firstBuyTokens?: bigint;
  /** Quote paid for the first buy (ETH, raw units). */
  firstBuyNative?: bigint;
  /** Who receives the first buy; the creator by default. */
  firstBuyRecipient?: Address;
  status?: "success" | "reverted";
}): LaunchReceipt {
  const curve = opts.curve ?? curveOf(opts.token);
  const supply = BigInt(10) ** BigInt(27); // 1,000,000,000 tokens with 18 decimals
  const firstBuy = opts.firstBuyTokens ?? BigInt(0);
  const recipient = opts.firstBuyRecipient ?? opts.creator;
  const logs: ReceiptLog[] = [
    // The whole supply is minted to the token's own bonding curve.
    { address: opts.token, topics: [TOPICS.erc20Transfer, topicOf(ZERO_ADDRESS), topicOf(curve)], data: pad(`0x${supply.toString(16)}`) },
    {
      address: opts.factory ?? PONS_PAD.factory,
      topics: [TOPICS.tokenLaunched, topicOf(opts.token), topicOf(curve), topicOf(opts.deployer ?? opts.creator)],
      data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }], [ZERO_ADDRESS, BigInt(1), BigInt(42) * BigInt(10) ** BigInt(17)]),
    },
  ];
  if (firstBuy > BigInt(0)) {
    const quoteIn = opts.firstBuyNative ?? BigInt(0);
    logs.push(
      { address: opts.token, topics: [TOPICS.erc20Transfer, topicOf(curve), topicOf(recipient)], data: pad(`0x${firstBuy.toString(16)}`) },
      {
        address: curve,
        topics: [TOPICS.curveBuy, topicOf(PONS_PAD.launcher), topicOf(recipient)],
        data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [quoteIn, firstBuy, quoteIn / BigInt(100), BigInt(0)]),
      },
    );
  }
  return {
    transactionHash: opts.txHash,
    blockNumber: opts.blockNumber ?? 1000,
    from: opts.creator,
    to: PONS_PAD.launcher,
    status: opts.status ?? "success",
    logs,
  };
}

import { encodeAbiParameters, pad, type Address } from "viem";
import { TOPICS, UNISWAP_V4, ZERO_ADDRESS, LAUNCHPADS } from "@/lib/tools/launchpads";
import type { LaunchReceipt, ReceiptLog } from "@/lib/tools/launch-parse";

// Builds realistic Montra launch receipts for tests (same log layout as a real launch on 2026-12-10).

export const MONTRA = LAUNCHPADS[0];
const topicOf = (a: string) => pad(a as Address, { size: 32 });

export function launchReceipt(opts: {
  txHash: string;
  creator: Address;
  token: Address;
  poolId?: string;
  blockNumber?: number;
  hook?: Address;
  firstBuyTokens?: bigint;
  firstBuyHype?: bigint;
  status?: "success" | "reverted";
}): LaunchReceipt {
  const poolId = opts.poolId ?? `0x${"11".repeat(32)}`;
  const supply = BigInt(10) ** BigInt(27); // 1,000,000,000 tokens with 18 decimals
  const firstBuy = opts.firstBuyTokens ?? BigInt(0);
  const logs: ReceiptLog[] = [
    // Mint to the hook, then the hook moves the supply into the pool.
    { address: opts.token, topics: [TOPICS.erc20Transfer, topicOf(ZERO_ADDRESS), topicOf(MONTRA.hook)], data: pad(`0x${supply.toString(16)}`) },
    { address: opts.token, topics: [TOPICS.erc20Transfer, topicOf(MONTRA.hook), topicOf(UNISWAP_V4.poolManager)], data: pad(`0x${supply.toString(16)}`) },
    {
      address: UNISWAP_V4.poolManager,
      topics: [TOPICS.initialize, poolId, topicOf(ZERO_ADDRESS), topicOf(opts.token)],
      data: encodeAbiParameters(
        [{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }],
        [8388608, 200, opts.hook ?? MONTRA.hook, BigInt("385347186040862417447779051563590"), 169800],
      ),
    },
  ];
  if (firstBuy > BigInt(0)) {
    logs.push(
      {
        address: UNISWAP_V4.poolManager,
        topics: [TOPICS.swap, poolId, topicOf(MONTRA.launcher)],
        data: encodeAbiParameters(
          [{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }],
          [-(opts.firstBuyHype ?? BigInt(0)), firstBuy, BigInt(1), BigInt(1), 169799, 0],
        ),
      },
      { address: opts.token, topics: [TOPICS.erc20Transfer, topicOf(UNISWAP_V4.poolManager), topicOf(opts.creator)], data: pad(`0x${firstBuy.toString(16)}`) },
    );
  }
  return {
    transactionHash: opts.txHash,
    blockNumber: opts.blockNumber ?? 1000,
    from: opts.creator,
    to: MONTRA.launcher,
    status: opts.status ?? "success",
    logs,
  };
}

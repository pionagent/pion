import { erc20Abi, type Address } from "viem";
import { getPublicClient } from "@/lib/chain";

// Reads a PION balance in whole tokens: two eth_calls (decimals is cached for the life of the instance).

let decimals: { token: Address; value: number } | null = null;

export async function wholeBalance(token: Address, owner: Address): Promise<number> {
  const client = getPublicClient();
  if (!decimals || decimals.token !== token) {
    decimals = { token, value: await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }) };
  }
  const raw = await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
  return Number(raw / BigInt(10) ** BigInt(decimals.value));
}

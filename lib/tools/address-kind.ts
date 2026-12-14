import type { Address } from "viem";
import { getPublicClient, isRpcConfigured } from "@/lib/chain";
import { tokenBudget, type CuBudget } from "@/lib/tools/token-budget";
import { isKnownToken } from "@/lib/tools/token-check";
import { kindFromCode } from "@/lib/tools/token-check-parse";
import { parseAddress } from "@/lib/tools/wallet-history";

// Wallet or token, for the search box: one eth_getCode read (20 CU). No code, or an EIP-7702 delegation, is a
// wallet; any other code is a contract that may be a token, which the token page then checks (its first
// transfer must be a Montra launch, otherwise the page says so and links to the wallet report). A token that
// was checked before is known at no cost. When the lookup cannot run (no RPC, daily ceiling reached, RPC
// error), the answer is "unknown" and the search box opens the wallet report, as before.

export type AddressKind = "wallet" | "contract" | "unknown";

const TTL_MS = 10 * 60_000;
const memo = new Map<string, { kind: AddressKind; at: number }>();

export async function getAddressKind(input: string, opts: { budget?: CuBudget; now?: () => number } = {}): Promise<AddressKind> {
  const address: Address = parseAddress(input);
  if (isKnownToken(address)) return "contract";
  const now = (opts.now ?? Date.now)();
  const hit = memo.get(address);
  if (hit && now - hit.at < TTL_MS) return hit.kind;
  if (!isRpcConfigured) return "unknown";
  const budget = opts.budget ?? tokenBudget();
  if (!budget.canStart()) return "unknown";
  try {
    budget.spend("eth_getCode");
    const code = await getPublicClient().getCode({ address });
    const kind = kindFromCode(code);
    memo.set(address, { kind, at: now });
    if (memo.size > 2000) memo.delete(memo.keys().next().value as string);
    return kind;
  } catch {
    return "unknown";
  } finally {
    await budget.flush();
  }
}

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

type Opts = { budget?: CuBudget; now?: () => number };

export async function getAddressKind(input: string, opts: Opts = {}): Promise<AddressKind> {
  return (await getAddressKindDetail(input, opts)).kind;
}

/** The kind, and how many chain reads it took (0 when known or remembered): the rate limiter uses this. */
export async function getAddressKindDetail(input: string, opts: Opts = {}): Promise<{ kind: AddressKind; rpcCalls: number }> {
  const address: Address = parseAddress(input);
  if (isKnownToken(address)) return { kind: "contract", rpcCalls: 0 };
  const now = (opts.now ?? Date.now)();
  const hit = memo.get(address);
  if (hit && now - hit.at < TTL_MS) return { kind: hit.kind, rpcCalls: 0 };
  if (!isRpcConfigured) return { kind: "unknown", rpcCalls: 0 };
  const budget = opts.budget ?? tokenBudget();
  if (!budget.canStart()) return { kind: "unknown", rpcCalls: 0 };
  try {
    budget.spend("eth_getCode");
    const code = await getPublicClient().getCode({ address });
    const kind = kindFromCode(code);
    memo.set(address, { kind, at: now });
    if (memo.size > 2000) memo.delete(memo.keys().next().value as string);
    return { kind, rpcCalls: 1 };
  } catch {
    return { kind: "unknown", rpcCalls: 1 };
  } finally {
    await budget.flush();
  }
}

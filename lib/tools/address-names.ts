import { getAddress, isAddress, type Address } from "viem";
import { LAUNCHPADS, MULTICALL3, UNISWAP_V4, ZERO_ADDRESS } from "@/lib/tools/launchpads";
import { getSourceCode } from "@/lib/tools/source-code";

// Names for addresses shown on a report, like an explorer's public tags, from two sources only:
//  - "pion": Pion's own short list of contracts it already relies on (Uniswap, Pons), each checked against a public source
//    (see lib/tools/launchpads.ts and lib/tools/source-code.ts);
//  - "explorer": the contract name a deployer published with its source code on the Robinhood Chain explorer.
//    That name is chosen by whoever published the code, so the page says where it comes from.
// An address with no name is ordinary, not suspicious. No CU: the explorer lookup is free and cached.

export type NameSource = "pion" | "explorer";
export type AddressName = { name: string; source: NameSource };

const KNOWN: Record<string, string> = Object.fromEntries(
  [
    [UNISWAP_V4.poolManager, "Uniswap v4 PoolManager"],
    [UNISWAP_V4.stateView, "Uniswap v4 StateView"],
    ...UNISWAP_V4.universalRouters.map((r) => [r, "Uniswap UniversalRouter"] as const),
    [MULTICALL3, "Multicall3"],
    ...LAUNCHPADS.flatMap((l) => [
      [l.launcher, `${l.name} router`] as const,
      [l.factory, `${l.name} factory`] as const,
      [l.hook, `${l.name} hook`] as const,
      ...l.contracts.map((c) => [c.address, c.label] as const),
    ]),
    [ZERO_ADDRESS, "Zero address"],
    ["0x000000000000000000000000000000000000dEaD", "Burn address"],
  ].map(([a, n]) => [a.toLowerCase(), n]),
);

/** Pion's own name for an address, if it has one. */
export function knownName(address: string): AddressName | null {
  const n = KNOWN[address.toLowerCase()];
  return n ? { name: n, source: "pion" } : null;
}

/** At most this many explorer lookups per call, so one report never asks the explorer for many addresses. */
export const MAX_LOOKUPS = 5;

/**
 * Names for the given addresses (duplicates and invalid ones are ignored). Never throws: a slow or failing
 * explorer only means fewer names. Keys are checksummed addresses; addresses without a name are left out.
 */
export async function nameAddresses(
  addresses: (string | null | undefined)[],
  lookup: (a: Address) => Promise<{ status: string; contractName?: string | null }> = (a) => getSourceCode(a, { skipClone: true }),
): Promise<Record<string, AddressName>> {
  const unique = [...new Set(addresses.filter((a): a is string => typeof a === "string" && isAddress(a, { strict: false })).map((a) => getAddress(a)))];
  const out: Record<string, AddressName> = {};
  const ask: Address[] = [];
  for (const a of unique) {
    const k = knownName(a);
    if (k) out[a] = k;
    else if (ask.length < MAX_LOOKUPS) ask.push(a);
  }
  const found = await Promise.all(ask.map((a) => lookup(a).catch(() => null)));
  ask.forEach((a, i) => {
    const r = found[i];
    const name = r && r.status === "published" && typeof r.contractName === "string" ? r.contractName.trim().slice(0, 60) : "";
    if (name) out[a] = { name, source: "explorer" };
  });
  return out;
}

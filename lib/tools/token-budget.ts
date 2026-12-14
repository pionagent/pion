import path from "node:path";
import { ELYSIUM_CHAIN_ID } from "@/lib/chain";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";

// Daily compute-unit ceiling for token checks (the token page and the wallet-or-token lookup of the search box),
// metered with the same per-method costs as the forward test (lib/forward/rpc-meter.ts; app code may not import
// lib/forward, so the methods used here are copied, and a test keeps them equal). The count is kept per
// UTC day in the cache folder. When hosted, that folder is per server instance (see json-store.ts), so the
// ceiling applies per instance there.

export const DAILY_TOKEN_CU_CEILING = 150_000;

/** Alchemy compute units of the methods a token check uses (same values as lib/forward/rpc-meter.ts). */
export const TOKEN_CU_PER_METHOD: Record<string, number> = {
  alchemy_getAssetTransfers: 120,
  eth_getTransactionReceipt: 20,
  eth_call: 26,
  eth_getCode: 20,
};
export const cuOf = (method: string) => TOKEN_CU_PER_METHOD[method] ?? 26;
/** The most one token check can spend: 5 transfer pages, a receipt, one batched read and a code read. */
export const MAX_CU_PER_CHECK = 5 * cuOf("alchemy_getAssetTransfers") + cuOf("eth_getTransactionReceipt") + cuOf("eth_call") + cuOf("eth_getCode");

export class TokenChecksPausedError extends Error {
  constructor() {
    super("Token checks are paused for today. They start again at 00:00 UTC.");
    this.name = "TokenChecksPausedError";
  }
}

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type CuBudget = {
  /** CU used today. */
  used(): number;
  /** True when a whole check (MAX_CU_PER_CHECK) still fits under the ceiling today. */
  canStart(): boolean;
  /** Counts one request of `method`; throws TokenChecksPausedError when it would pass the ceiling. */
  spend(method: string, count?: number): void;
  flush(): Promise<void>;
};

type Store = { get(k: string): number | undefined; set(k: string, v: number): void; flush(): Promise<void> };

export function createCuBudget(opts: { store: Store; ceiling?: number; now?: () => number }): CuBudget {
  const ceiling = opts.ceiling ?? DAILY_TOKEN_CU_CEILING;
  const now = opts.now ?? Date.now;
  const used = () => opts.store.get(utcDay(now())) ?? 0;
  return {
    used,
    canStart: () => used() + MAX_CU_PER_CHECK <= ceiling,
    spend(method, count = 1) {
      const cost = cuOf(method) * count;
      const u = used();
      // A check that started under the ceiling may finish slightly above it; nothing starts once it is reached.
      if (u >= ceiling) throw new TokenChecksPausedError();
      opts.store.set(utcDay(now()), u + cost);
    },
    flush: () => opts.store.flush(),
  };
}

let shared: CuBudget | null = null;

/** The budget shared by every token check in this server process. */
export function tokenBudget(): CuBudget {
  shared ??= createCuBudget({
    store: new JsonChainStore<number>({
      filePath: path.join(cacheDir(), "token-check-usage.json"),
      chainId: ELYSIUM_CHAIN_ID,
      label: "Token check usage",
      isKey: (k) => /^\d{4}-\d{2}-\d{2}$/.test(k),
      isValue: (v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0,
    }),
  });
  return shared;
}

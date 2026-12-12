// Counts, throttles and limits RPC requests made through fetch (viem's HTTP transport uses it), the same way
// as the survey scripts: Alchemy compute units per method, a token bucket below the free plan's 300 CU/s,
// backoff on 429/5xx, and a clean stop on quota or access errors or when a CU ceiling is reached.
// Never prints the RPC URL.

// Alchemy compute units per method (alchemy.com/docs/reference/compute-unit-costs, read 2026-12-11).
export const CU_PER_METHOD: Record<string, number> = {
  alchemy_getAssetTransfers: 120,
  eth_getTransactionByHash: 20,
  eth_getTransactionReceipt: 20,
  eth_getBlockByNumber: 20,
  eth_call: 26,
  eth_blockNumber: 10,
  eth_getCode: 20,
  eth_getBalance: 20,
  eth_getTransactionCount: 20,
  eth_getLogs: 60,
};
export const cuOf = (method: string) => CU_PER_METHOD[method] ?? 26;

export class MeterStop extends Error {}

export type Meter = {
  calls: number;
  cu: number;
  retries: number;
  byMethod: Record<string, number>;
  /** Set once the meter refuses further requests; the reason is safe to print. */
  stopReason: string | null;
  /** Requests stop once this many CU have been used in this run. */
  cuCeiling: number;
  uninstall(): void;
};

export function installRpcMeter(opts: { cuPerSecond?: number; cuCeiling: number; maxAttempts?: number }): Meter {
  const cuPerSecond = opts.cuPerSecond ?? 250;
  const maxAttempts = opts.maxAttempts ?? 6;
  const realFetch = globalThis.fetch;
  let bucket = cuPerSecond;
  let bucketAt = Date.now();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Waits until the bucket holds the request's CU (at most one second's worth); the bucket may go negative. */
  async function take(cu: number) {
    const need = Math.min(cu, cuPerSecond);
    for (;;) {
      const now = Date.now();
      bucket = Math.min(cuPerSecond, bucket + ((now - bucketAt) / 1000) * cuPerSecond);
      bucketAt = now;
      if (bucket >= need) {
        bucket -= cu;
        return;
      }
      await sleep(Math.ceil(((need - bucket) / cuPerSecond) * 1000));
    }
  }

  const meter: Meter = {
    calls: 0,
    cu: 0,
    retries: 0,
    byMethod: {},
    stopReason: null,
    cuCeiling: opts.cuCeiling,
    uninstall: () => {
      globalThis.fetch = realFetch;
    },
  };
  const stop = (reason: string): never => {
    meter.stopReason ??= reason;
    throw new MeterStop(meter.stopReason);
  };

  globalThis.fetch = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let methods: string[] = ["unknown"];
    try {
      const body = JSON.parse(String(init?.body ?? "null"));
      methods = (Array.isArray(body) ? body : [body]).map((b: { method?: string }) => b?.method ?? "unknown");
    } catch {
      // not JSON-RPC
    }
    const cu = methods.reduce((s, m) => s + cuOf(m), 0);
    for (let attempt = 0; ; attempt++) {
      if (meter.stopReason) stop(meter.stopReason);
      if (meter.cu + cu > meter.cuCeiling) stop("the compute-unit budget for this run is used up");
      await take(cu);
      meter.calls++;
      meter.cu += cu;
      for (const m of methods) meter.byMethod[m] = (meter.byMethod[m] ?? 0) + 1;
      let res: Response;
      try {
        res = await realFetch(input, init);
      } catch (err) {
        if (attempt >= maxAttempts - 2) throw err;
        meter.retries++;
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (res.status === 401 || res.status === 402 || res.status === 403) stop(`the provider refused requests (HTTP ${res.status}); quota or access problem`);
      if (res.status === 429 || res.status >= 500) {
        const text = await res.clone().text().catch(() => "");
        if (/monthly|capacity|quota|exceeded your/i.test(text)) stop(`the provider's quota is reached (HTTP ${res.status})`);
        if (attempt >= maxAttempts - 1) stop(`HTTP ${res.status} after ${attempt + 1} attempts; stopping to protect the quota`);
        meter.retries++;
        await sleep(1000 * 2 ** attempt + Math.random() * 500);
        continue;
      }
      return res;
    }
  };
  return meter;
}

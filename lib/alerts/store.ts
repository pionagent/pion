// The alert channel's small memory: a Redis database reached over HTTPS (Upstash, created from the Vercel
// dashboard under Storage). Vercel functions keep no files between runs, so the cursor, the "already checked"
// markers, the run lock and the daily compute-unit count live here. Only these few keys are used; no chain data.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type AlertStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { nx?: boolean; exSeconds?: number }): Promise<boolean>;
  del(key: string): Promise<void>;
  incrBy(key: string, by: number, exSeconds: number): Promise<number>;
};

export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

/** One Redis command over Upstash's REST API. Never puts the URL or token in an error. */
export function createRestStore(url: string, token: string, fetchImpl: FetchLike = fetch): AlertStore {
  async function command(args: (string | number)[]): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(args.map(String)),
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new StoreError("The alert database could not be reached.");
    }
    let body: { result?: unknown; error?: string } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // handled below
    }
    if (!res.ok || body.error) throw new StoreError(`The alert database refused a command (HTTP ${res.status}).`);
    return body.result ?? null;
  }

  return {
    async get(key) {
      const r = await command(["GET", key]);
      return typeof r === "string" ? r : null;
    },
    async set(key, value, opts = {}) {
      const args: (string | number)[] = ["SET", key, value];
      if (opts.nx) args.push("NX");
      if (opts.exSeconds) args.push("EX", opts.exSeconds);
      return (await command(args)) === "OK";
    },
    async del(key) {
      await command(["DEL", key]);
    },
    async incrBy(key, by, exSeconds) {
      const r = await command(["INCRBY", key, Math.round(by)]);
      await command(["EXPIRE", key, exSeconds]);
      return Number(r);
    },
  };
}

/** In-memory store with the same behavior, for tests. */
export function createMemoryStore(): AlertStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async get(key) {
      return data.get(key) ?? null;
    },
    async set(key, value, opts = {}) {
      if (opts.nx && data.has(key)) return false;
      data.set(key, value);
      return true;
    },
    async del(key) {
      data.delete(key);
    },
    async incrBy(key, by) {
      const n = Number(data.get(key) ?? "0") + Math.round(by);
      data.set(key, String(n));
      return n;
    },
  };
}

// A Redis database reached over HTTPS (Upstash, connected to the Vercel project under Storage). Vercel fills in
// KV_REST_API_URL and KV_REST_API_TOKEN (older setups: UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN).
// Errors never contain the URL or the token.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type RedisConfig = { url: string; token: string };

export function redisConfig(env: Record<string, string | undefined> = process.env): RedisConfig | null {
  const url = (env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL ?? "").trim();
  const token = (env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN ?? "").trim();
  return /^https:\/\/\S+$/.test(url) && token ? { url, token } : null;
}

export class RedisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RedisError";
  }
}

export type Redis = { command(args: (string | number)[]): Promise<unknown> };

export function createRedis(config: RedisConfig, fetchImpl: FetchLike = fetch, timeoutMs = 3_000): Redis {
  return {
    async command(args) {
      let res: Response;
      try {
        res = await fetchImpl(config.url, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
          body: JSON.stringify(args.map(String)),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new RedisError("The database could not be reached.");
      }
      let body: { result?: unknown; error?: string } = {};
      try {
        body = (await res.json()) as typeof body;
      } catch {
        // handled below
      }
      if (!res.ok || body.error) throw new RedisError(`The database refused a command (HTTP ${res.status}).`);
      return body.result ?? null;
    },
  };
}

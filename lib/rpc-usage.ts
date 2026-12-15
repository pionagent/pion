import { AsyncLocalStorage } from "node:async_hooks";

// Which RPC methods one web request asked the chain for. lib/chain.ts reports every request body it sends here;
// lib/rate-limit.ts runs each chain-reading API route inside withRpcUsage() and turns the methods into compute
// units for the site's daily ceiling. Outside withRpcUsage() (the alert runs, the bot, the home page's shared
// caches) nothing is recorded. Only method names are kept, never parameters such as addresses.

const current = new AsyncLocalStorage<string[]>();

/** Called by lib/chain.ts for every JSON-RPC request body it sends. Never throws. */
export function noteRpcBody(body: unknown): void {
  const methods = current.getStore();
  if (!methods) return;
  try {
    const parsed: unknown = JSON.parse(typeof body === "string" ? body : String(body ?? "null"));
    for (const r of Array.isArray(parsed) ? parsed : [parsed]) {
      const m = (r as { method?: unknown } | null)?.method;
      methods.push(typeof m === "string" ? m : "unknown");
    }
  } catch {
    methods.push("unknown");
  }
}

/** Runs `fn` and returns its value with the RPC methods it used. */
export async function withRpcUsage<T>(fn: () => Promise<T>): Promise<{ value: T; methods: string[] }> {
  const methods: string[] = [];
  const value = await current.run(methods, fn);
  return { value, methods };
}

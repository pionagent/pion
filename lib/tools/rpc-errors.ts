/**
 * Short, secret-free reason for an RPC error: never forwards URLs, API keys or multi-line viem details.
 * Shared by every module that talks to the Robinhood Chain RPC.
 */
export function safeRpcReason(err: unknown): string {
  const e = err as { shortMessage?: unknown; message?: unknown; name?: unknown };
  const raw =
    typeof e?.shortMessage === "string"
      ? e.shortMessage
      : typeof e?.message === "string"
        ? e.message.split("\n")[0]
        : String(err);
  const clean = raw
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[redacted]")
    .slice(0, 200);
  const name = typeof e?.name === "string" ? e.name : "Error";
  return `${name}: ${clean}`;
}

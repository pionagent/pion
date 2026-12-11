import { safeRpcReason } from "@/lib/tools/rpc-errors";

// Error text that is safe to put in a Telegram reply or a log line: one short line, no URLs, no keys,
// no bot token. Builds on safeRpcReason (URLs and long key-like strings removed) and also removes any
// secret it is given, plus anything shaped like a Telegram bot token ("123456:ABC...").

const BOT_TOKEN_SHAPE = /\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g;
const BOT_PATH = /\/bot[^/\s]*/gi;

/** Removes the given secrets, bot-token shapes and "/bot<token>" path parts from any text. */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join("[redacted]");
  return out.replace(BOT_PATH, "/bot[redacted]").replace(BOT_TOKEN_SHAPE, "[redacted]");
}

/**
 * Short, secret-free reason for any error: never a URL, key, token or stack. `secrets` are removed even
 * when they appear in an unusual place (for example inside a hostname).
 */
export function safeErrorText(err: unknown, secrets: readonly string[] = []): string {
  // Redact first, so no secret survives into the shortened text, then shorten with the shared RPC helper.
  const e = err as { shortMessage?: unknown; message?: unknown; name?: unknown };
  const scrubbed = {
    name: typeof e?.name === "string" ? e.name : "Error",
    shortMessage: typeof e?.shortMessage === "string" ? redactSecrets(e.shortMessage, secrets) : undefined,
    message: typeof e?.message === "string" ? redactSecrets(e.message, secrets) : redactSecrets(String(err), secrets),
  };
  return redactSecrets(safeRpcReason(scrubbed), secrets);
}

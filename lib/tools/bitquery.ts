// Minimal read-only client for the Bitquery GraphQL API (streaming endpoint).
// The token is sent only as a bearer header and is scrubbed from every error message,
// so nothing this module throws or returns can leak it.

const BITQUERY_URL = "https://streaming.bitquery.io/graphql";
const DEFAULT_TIMEOUT_MS = 15_000;

export type BitqueryErrorKind =
  | "config" // BITQUERY_TOKEN is missing
  | "auth" // token rejected (expired, revoked, wrong scope)
  | "rate_limit" // plan limits or too many requests
  | "timeout" // no answer in time
  | "upstream" // network failure or a non-200 answer
  | "query"; // the API answered with GraphQL errors

export class BitqueryError extends Error {
  readonly kind: BitqueryErrorKind;
  readonly status?: number;

  constructor(kind: BitqueryErrorKind, message: string, status?: number) {
    super(message);
    this.name = "BitqueryError";
    this.kind = kind;
    this.status = status;
  }
}

function getToken(): string {
  return process.env.BITQUERY_TOKEN?.trim() ?? "";
}

/** True when BITQUERY_TOKEN is set in the environment. */
export function isBitqueryConfigured(): boolean {
  return getToken().length > 0;
}

/** Removes the token from any text before it leaves this module, and caps its length. */
function scrub(text: string, token: string): string {
  const clean = token ? text.split(token).join("[redacted]") : text;
  return clean.length > 300 ? `${clean.slice(0, 300)}…` : clean;
}

const RATE_LIMIT_PATTERN = /rate.?limit|too many requests|quota|points? (limit|exceeded)|limit exceeded/i;
const AUTH_PATTERN = /unauthori[sz]ed|forbidden|invalid token|token (is )?(expired|invalid)|authenticat/i;

type GraphQLResponse<T> = {
  data?: T | null;
  errors?: { message?: string }[];
};

/**
 * Sends one GraphQL query to Bitquery and returns its `data`.
 * Throws BitqueryError on any failure. Partial results (data plus errors) are treated as a failure,
 * because callers rely on every requested field being present.
 */
export async function bitqueryRequest<T>(
  query: string,
  variables: Record<string, unknown> = {},
  { timeoutMs = DEFAULT_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<T> {
  const token = getToken();
  if (!token) {
    throw new BitqueryError(
      "config",
      "BITQUERY_TOKEN is not set. Add it to .env.local and restart the dev server.",
    );
  }

  let res: Response;
  try {
    res = await fetch(BITQUERY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new BitqueryError("timeout", `Bitquery did not answer within ${timeoutMs / 1000}s.`);
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new BitqueryError("upstream", `Could not reach Bitquery: ${scrub(detail, token)}`);
  }

  if (res.status === 401 || res.status === 403) {
    throw new BitqueryError(
      "auth",
      "Bitquery rejected the access token (HTTP " +
        res.status +
        "). It may be expired or invalid: create a new one and update BITQUERY_TOKEN.",
      res.status,
    );
  }
  if (res.status === 429 || res.status === 402) {
    throw new BitqueryError(
      "rate_limit",
      "Bitquery rate limit or plan quota reached (HTTP " + res.status + "). Wait a moment and try again.",
      res.status,
    );
  }

  const bodyText = await res.text().catch(() => "");
  if (!res.ok) {
    throw new BitqueryError(
      "upstream",
      `Bitquery answered HTTP ${res.status}: ${scrub(bodyText, token) || res.statusText}`,
      res.status,
    );
  }

  let body: GraphQLResponse<T>;
  try {
    body = JSON.parse(bodyText) as GraphQLResponse<T>;
  } catch {
    throw new BitqueryError("upstream", "Bitquery returned a response that is not JSON.", res.status);
  }

  if (body.errors?.length) {
    const message = scrub(
      body.errors.map((e) => e.message ?? "unknown error").join("; "),
      token,
    );
    if (RATE_LIMIT_PATTERN.test(message)) {
      throw new BitqueryError("rate_limit", `Bitquery rate limit or plan quota reached: ${message}`);
    }
    if (AUTH_PATTERN.test(message)) {
      throw new BitqueryError("auth", `Bitquery rejected the access token: ${message}`);
    }
    throw new BitqueryError("query", `Bitquery query failed: ${message}`);
  }

  if (body.data == null) {
    throw new BitqueryError("upstream", "Bitquery returned no data.");
  }
  return body.data;
}

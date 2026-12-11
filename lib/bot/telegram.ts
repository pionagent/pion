import { redactSecrets, safeErrorText } from "@/lib/bot/safe-error";

// Minimal Telegram Bot API client over plain fetch (long polling only, no webhook).
// The bot token stays inside the closure created by createTelegramClient: the API URL is built only in
// call(), and no error, log line or return value ever contains that URL or the token.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type TelegramUser = { id: number; is_bot?: boolean; username?: string };
export type TelegramMessage = {
  message_id: number;
  from?: TelegramUser;
  chat: { id: number; type: string };
  text?: string;
};
export type TelegramUpdate = { update_id: number; message?: TelegramMessage };

export type TelegramErrorKind = "network" | "rate-limit" | "unauthorized" | "conflict" | "api" | "bad-response" | "aborted";

/** A Telegram failure. Its message is always secret-free. */
export class TelegramError extends Error {
  readonly kind: TelegramErrorKind;
  readonly method: string;
  readonly status: number;
  /** Seconds to wait before retrying, when Telegram answered 429. */
  readonly retryAfter: number | null;
  constructor(kind: TelegramErrorKind, method: string, status: number, message: string, retryAfter: number | null = null) {
    super(message);
    this.name = "TelegramError";
    this.kind = kind;
    this.method = method;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export type TelegramClient = {
  getMe(): Promise<TelegramUser>;
  getUpdates(params: { offset: number; timeout: number }, signal?: AbortSignal): Promise<TelegramUpdate[]>;
  sendMessage(chatId: number, text: string): Promise<TelegramMessage>;
  /** Returns false when Telegram says the message is unchanged (not an error). */
  editMessageText(chatId: number, messageId: number, text: string): Promise<boolean>;
};

export type TelegramClientOptions = {
  fetch?: FetchLike;
  apiBase?: string;
  /** Wait used between retries (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>;
  /** Retries for sendMessage / editMessageText on 429 and network errors. */
  maxRetries?: number;
};

const TOKEN_SHAPE = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
const MAX_RETRY_AFTER_S = 60;

export function isTelegramTokenShape(token: string | undefined): boolean {
  return typeof token === "string" && TOKEN_SHAPE.test(token.trim());
}

export function createTelegramClient(rawToken: string | undefined, opts: TelegramClientOptions = {}): TelegramClient {
  if (!isTelegramTokenShape(rawToken)) {
    throw new Error("TELEGRAM_BOT_TOKEN is missing or not in the expected format (digits, a colon, then letters).");
  }
  const token = (rawToken as string).trim();
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const apiBase = opts.apiBase ?? "https://api.telegram.org";
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = opts.maxRetries ?? 3;
  const clean = (text: string) => redactSecrets(text, [token]).slice(0, 200);

  async function call<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const url = `${apiBase}/bot${token}/${method}`;
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw new TelegramError("aborted", method, 0, "Request stopped.");
      throw new TelegramError("network", method, 0, `Could not reach Telegram (${safeErrorText(err, [token, url])}).`);
    }
    let body: { ok?: boolean; result?: unknown; description?: unknown; error_code?: unknown; parameters?: { retry_after?: unknown } };
    try {
      body = await res.json();
    } catch {
      throw new TelegramError("bad-response", method, res.status, `Telegram answered HTTP ${res.status} without a readable body.`);
    }
    if (body?.ok === true) return body.result as T;

    const status = typeof body?.error_code === "number" ? body.error_code : res.status;
    const description = clean(typeof body?.description === "string" ? body.description : `HTTP ${status}`);
    const retryAfter = typeof body?.parameters?.retry_after === "number" ? body.parameters.retry_after : null;
    const kind: TelegramErrorKind =
      status === 429 ? "rate-limit" : status === 401 || status === 404 ? "unauthorized" : status === 409 ? "conflict" : "api";
    throw new TelegramError(kind, method, status, `Telegram ${method} failed (${status}): ${description}`, retryAfter);
  }

  /** Retries 429 (after retry_after) and network errors (1 s, 2 s, 4 s); other errors are thrown at once. */
  async function withRetry<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (err) {
        if (!(err instanceof TelegramError) || attempt >= maxRetries) throw err;
        if (err.kind === "rate-limit") await sleep(Math.min(MAX_RETRY_AFTER_S, Math.max(1, err.retryAfter ?? 1)) * 1000);
        else if (err.kind === "network") await sleep(1000 * 2 ** attempt);
        else throw err;
      }
    }
  }

  return {
    getMe: () => call<TelegramUser>("getMe", {}),
    getUpdates: ({ offset, timeout }, signal) =>
      call<TelegramUpdate[]>("getUpdates", { offset, timeout, allowed_updates: ["message"] }, signal),
    sendMessage: (chatId, text) =>
      withRetry(() =>
        call<TelegramMessage>("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
      ),
    editMessageText: (chatId, messageId, text) =>
      withRetry(async () => {
        try {
          await call("editMessageText", { chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true } });
          return true;
        } catch (err) {
          if (err instanceof TelegramError && err.status === 400 && /not modified/i.test(err.message)) return false;
          throw err;
        }
      }),
  };
}

import { describe, expect, it } from "vitest";
import { createHandler } from "@/lib/bot/bot";
import type { CheckOutcome } from "@/lib/bot/check";
import { RateLimiter } from "@/lib/bot/input";
import { createWebhookAdmin, type BotSender, type FetchLike, type TelegramMessage, type TelegramUpdate } from "@/lib/bot/telegram";
import { BOT_TEXT, EXAMPLE_ADDRESS } from "@/lib/bot/texts";
import { createWebhookRoute } from "@/lib/bot/webhook";
import {
  classifyWebhookBody,
  createUpdateDeduper,
  isValidWebhookSecret,
  MAX_WEBHOOK_BODY_BYTES,
  MIN_WEBHOOK_SECRET_LENGTH,
  redactAddresses,
  TELEGRAM_SECRET_HEADER,
  TELEGRAM_WEBHOOK_PATH,
  WEBHOOK_CHECK_MAX_SECONDS,
  webhookCheckTimeoutMs,
  webhookSecretMatches,
  webhookUrlFrom,
} from "@/lib/bot/webhook-logic";
import { WEBHOOK_PATH } from "@/lib/auth/gate";

// No test talks to Telegram. Secrets and tokens here are built at run time from obviously fake parts, so no
// token-shaped or secret-like literal appears in the source (lib/secrets-scan.test.ts checks that).
const SECRET = "test".repeat(10); // 40 characters, valid shape, clearly fake
const FAKE_TOKEN = ["123456789", "FAKE-test-token_" + "x".repeat(20)].join(":");
const USER = 4242;
const STRANGER = 777;

function message(text: string, opts: { updateId?: number; from?: number } = {}): TelegramUpdate {
  return { update_id: opts.updateId ?? 1, message: { message_id: 10, text, from: { id: opts.from ?? USER, is_bot: false }, chat: { id: opts.from ?? USER, type: "private" } } };
}

/** A fake sender that records every reply (the BotSender interface, no Telegram client at all). */
function fakeSender() {
  const sent: { chatId: number; text: string; edit?: true }[] = [];
  let id = 500;
  const sender: BotSender = {
    sendMessage: async (chatId, text) => {
      sent.push({ chatId, text });
      return { message_id: ++id, chat: { id: chatId, type: "private" }, text } as TelegramMessage;
    },
    editMessageText: async (chatId, _messageId, text) => {
      sent.push({ chatId, text, edit: true });
      return true;
    },
  };
  return { sender, sent, texts: () => sent.map((s) => s.text) };
}

const timedOut = (address: string): CheckOutcome => ({
  address,
  wallet: { state: "timeout" },
  funding: { state: "timeout" },
  launches: { state: "timeout" },
  behavior: { state: "timeout" },
  outcome: null,
  timeoutSeconds: 45,
  totalMs: 45_000,
});

function bot(opts: { perMinute?: number; runCheck?: (a: string) => Promise<CheckOutcome> } = {}) {
  const s = fakeSender();
  const logs: string[] = [];
  const checked: string[] = [];
  const handle = createHandler({
    client: s.sender,
    allowed: new Set([USER]),
    limiter: new RateLimiter(opts.perMinute ?? 3),
    checksPerMinute: opts.perMinute ?? 3,
    runCheck: opts.runCheck ?? (async (a) => (checked.push(a), timedOut(a))),
    log: (l) => logs.push(l),
    secrets: [FAKE_TOKEN],
  });
  return { ...s, handle, logs, checked };
}

describe("handleUpdate with a fake sender (shared by polling and the webhook)", () => {
  it("answers /start and /help with the help text", async () => {
    const b = bot();
    await b.handle(message("/start"));
    await b.handle(message("/help@PionBot"));
    expect(b.texts()).toEqual([BOT_TEXT.help, BOT_TEXT.help]);
  });

  it("checks an address: a 'Checking' message, then the report edited into it", async () => {
    const b = bot();
    await b.handle(message(`/check ${EXAMPLE_ADDRESS}`));
    expect(b.checked).toEqual([EXAMPLE_ADDRESS]);
    expect(b.sent[0].text).toMatch(/^Checking 0x/);
    expect(b.sent[1].edit).toBe(true);
    expect(b.sent[1].text).toMatch(/^Pion report for /);
    // A bare address works too.
    await b.handle(message(EXAMPLE_ADDRESS.toUpperCase().replace("0X", "0x")));
    expect(b.checked).toHaveLength(2);
  });

  it("explains a missing or invalid address and unknown text, without checking", async () => {
    const b = bot();
    await b.handle(message("/check"));
    await b.handle(message("/check 0x123"));
    await b.handle(message("hello"));
    expect(b.texts()).toEqual([BOT_TEXT.checkMissingAddress, BOT_TEXT.invalidAddress, BOT_TEXT.unknown]);
    expect(b.checked).toEqual([]);
  });

  it("refuses users who are not on the allowlist", async () => {
    const b = bot();
    await b.handle(message(`/check ${EXAMPLE_ADDRESS}`, { from: STRANGER }));
    expect(b.texts()).toEqual([BOT_TEXT.private]);
    expect(b.checked).toEqual([]);
  });

  it("keeps the per-user limit", async () => {
    const b = bot({ perMinute: 1 });
    await b.handle(message(EXAMPLE_ADDRESS));
    await b.handle(message(EXAMPLE_ADDRESS));
    expect(b.checked).toHaveLength(1);
    expect(b.texts().at(-1)).toMatch(/^You can run 1 check per minute/);
  });

  it("a failing check gives a neutral message, never a stack trace or a secret", async () => {
    const b = bot({
      runCheck: async () => {
        const e = new Error(`boom at https://api.telegram.org/bot${FAKE_TOKEN}/x`);
        e.stack = "Error: boom\n    at secretFunction (/var/task/lib/x.ts:1:1)";
        throw e;
      },
    });
    await b.handle(message(EXAMPLE_ADDRESS));
    const last = b.texts().at(-1) ?? "";
    expect(last).toMatch(/^The check could not be completed/);
    expect(last).not.toContain(FAKE_TOKEN);
    expect(last).not.toMatch(/\n\s+at |\/var\/task|secretFunction/);
  });
});

describe("webhook secret", () => {
  it("accepts only a strong secret of Telegram's allowed characters", () => {
    expect(isValidWebhookSecret(SECRET)).toBe(true);
    expect(isValidWebhookSecret(undefined)).toBe(false);
    expect(isValidWebhookSecret("")).toBe(false);
    expect(isValidWebhookSecret("a".repeat(MIN_WEBHOOK_SECRET_LENGTH - 1))).toBe(false);
    expect(isValidWebhookSecret("a".repeat(257))).toBe(false);
    expect(isValidWebhookSecret("a".repeat(31) + " ")).toBe(false);
    expect(isValidWebhookSecret("a".repeat(31) + "=")).toBe(false);
  });

  it("matches only the right header; fails closed when the secret is missing or weak", () => {
    expect(webhookSecretMatches(SECRET, SECRET)).toBe(true);
    expect(webhookSecretMatches(SECRET + "x", SECRET)).toBe(false);
    expect(webhookSecretMatches(SECRET.slice(1), SECRET)).toBe(false);
    expect(webhookSecretMatches(null, SECRET)).toBe(false);
    expect(webhookSecretMatches("", SECRET)).toBe(false);
    // Missing or weak configured secret: nothing matches, not even an equal header.
    expect(webhookSecretMatches("", "")).toBe(false);
    expect(webhookSecretMatches(undefined, undefined)).toBe(false);
    expect(webhookSecretMatches("short", "short")).toBe(false);
  });

  it("compares in constant time (digests with timingSafeEqual), never with ===", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/bot/webhook-logic.ts", "utf8");
    expect(src).toContain("timingSafeEqual(digest(header), digest(configured))");
    expect(src).not.toMatch(/header\s*===\s*configured|configured\s*===\s*header/);
  });
});

describe("dedupe by update_id", () => {
  it("answers each update once within the window, again after it, and stays bounded", () => {
    const d = createUpdateDeduper({ ttlMs: 1000, max: 3 });
    expect(d.firstTime(1, 0)).toBe(true);
    expect(d.firstTime(1, 500)).toBe(false);
    expect(d.firstTime(2, 600)).toBe(true);
    expect(d.firstTime(1, 1001)).toBe(true);
    for (let i = 10; i < 20; i++) d.firstTime(i, 1100);
    expect(d.size()).toBeLessThanOrEqual(3);
  });
});

describe("unsupported updates are ignored safely", () => {
  it("handles only text messages from people", () => {
    expect(classifyWebhookBody(JSON.stringify(message("/help"))).kind).toBe("handle");
    const cases: [unknown, string][] = [
      ["not json", "not-json"],
      [{}, "no-update-id"],
      [{ update_id: "1" }, "no-update-id"],
      [{ update_id: 2, edited_message: message("x").message }, "unsupported"],
      [{ update_id: 3, channel_post: { text: "x" } }, "unsupported"],
      [{ update_id: 4, message: { message_id: 1, from: { id: USER }, chat: { id: USER, type: "private" }, photo: [] } }, "unsupported"],
      [{ update_id: 5, message: { ...message("hi").message, from: { id: 9, is_bot: true } } }, "unsupported"],
      [{ update_id: 6, message: { ...message("x".repeat(5000)).message } }, "unsupported"],
      [null, "no-update-id"],
    ];
    for (const [body, reason] of cases) {
      const raw = typeof body === "string" ? body : JSON.stringify(body);
      expect(classifyWebhookBody(raw), raw.slice(0, 40)).toEqual({ kind: "ignore", reason });
    }
  });

  it("keeps only the fields the bot reads", () => {
    const raw = JSON.stringify({ update_id: 9, message: { ...message("/help").message, from: { id: USER, first_name: "Ada", username: "ada" } } });
    const c = classifyWebhookBody(raw);
    expect(c.kind === "handle" && c.update.message?.from).toEqual({ id: USER, is_bot: false });
  });
});

describe("webhook route", () => {
  function setup(opts: { secret?: string; configured?: boolean } = {}) {
    const b = bot();
    const queued: (() => Promise<void>)[] = [];
    const logs: string[] = [];
    const route = createWebhookRoute({
      secret: () => ("secret" in opts ? opts.secret : SECRET),
      bot: () => (opts.configured === false ? null : b.handle),
      schedule: (w) => queued.push(w),
      log: (l) => logs.push(l),
    });
    const post = (body: unknown, header: string | null = SECRET, extra: Record<string, string> = {}) =>
      route(
        new Request(`https://pion.example${TELEGRAM_WEBHOOK_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(header === null ? {} : { [TELEGRAM_SECRET_HEADER]: header }), ...extra },
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
      );
    const run = async () => {
      for (const w of queued.splice(0)) await w();
    };
    return { b, post, run, queued, logs };
  }

  it("fails closed without a configured secret: 403, nothing scheduled", async () => {
    for (const secret of [undefined, "", "too-short"]) {
      const t = setup({ secret });
      const res = await t.post(message("/help"), secret ?? "anything");
      expect(res.status, String(secret)).toBe(403);
      expect(t.queued).toHaveLength(0);
    }
  });

  it("rejects a missing or wrong header with 401 and does nothing", async () => {
    const t = setup();
    expect((await t.post(message("/help"), null)).status).toBe(401);
    expect((await t.post(message("/help"), SECRET + "x")).status).toBe(401);
    expect((await t.post(message("/help"), SECRET.toUpperCase())).status).toBe(401);
    expect(t.queued).toHaveLength(0);
    expect(t.logs).toEqual([]);
  });

  it("with the right header: answers 200 at once and replies after the response", async () => {
    const t = setup();
    const res = await t.post(message("/help"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(t.b.sent).toHaveLength(0); // nothing sent before the response
    await t.run();
    expect(t.b.texts()).toEqual([BOT_TEXT.help]);
  });

  it("answers a retried update_id once", async () => {
    const t = setup();
    const u = message(`/check ${EXAMPLE_ADDRESS}`, { updateId: 77 });
    expect((await t.post(u)).status).toBe(200);
    expect((await t.post(u)).status).toBe(200);
    expect(t.queued).toHaveLength(1);
    await t.run();
    expect(t.b.checked).toHaveLength(1);
  });

  it("answers 200 and drops unsupported, malformed or oversized bodies", async () => {
    const t = setup();
    for (const body of ["{", { update_id: 5, edited_message: {} }, { update_id: 6, message: { message_id: 1, chat: { id: 1, type: "private" } } }]) {
      expect((await t.post(body)).status).toBe(200);
    }
    expect((await t.post("x".repeat(MAX_WEBHOOK_BODY_BYTES + 1))).status).toBe(200);
    expect((await t.post(message("/help"), SECRET, { "content-length": String(MAX_WEBHOOK_BODY_BYTES + 1) })).status).toBe(200);
    expect(t.queued).toHaveLength(0);
  });

  it("without a usable bot token: 503, and the update is not marked as seen", async () => {
    const t = setup({ configured: false });
    expect((await t.post(message("/help", { updateId: 9 }))).status).toBe(503);
    expect(t.queued).toHaveLength(0);
    expect(t.logs.join(" ")).not.toContain(SECRET);
  });

  it("responses never echo the secret, the body or a token", async () => {
    const t = setup();
    for (const header of [SECRET, "wrong-" + SECRET, null]) {
      const res = await t.post(message(`/check ${EXAMPLE_ADDRESS}`, { updateId: Math.floor(Math.random() * 1e9) }), header);
      const text = await res.text();
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(EXAMPLE_ADDRESS);
    }
  });
});

describe("webhook settings and limits", () => {
  it("builds the webhook URL from the site address; https only", () => {
    expect(webhookUrlFrom("https://pion.example")).toEqual({ ok: true, url: `https://pion.example${TELEGRAM_WEBHOOK_PATH}` });
    expect(webhookUrlFrom("https://pion.example/")).toEqual({ ok: true, url: `https://pion.example${TELEGRAM_WEBHOOK_PATH}` });
    expect(webhookUrlFrom(`https://pion.example${TELEGRAM_WEBHOOK_PATH}/`)).toEqual({ ok: true, url: `https://pion.example${TELEGRAM_WEBHOOK_PATH}` });
    for (const bad of [undefined, "", "pion.example", "http://pion.example", "https://u:p@pion.example", "https://pion.example/?a=1", "https://pion.example/#x", "https://pion.example/api/other"]) {
      expect(webhookUrlFrom(bad).ok, String(bad)).toBe(false);
    }
  });

  it("the gate and the route use the same path", () => {
    expect(WEBHOOK_PATH).toBe(TELEGRAM_WEBHOOK_PATH);
  });

  it("a webhook check fits in the 60-second route limit", () => {
    expect(webhookCheckTimeoutMs(60)).toBe(WEBHOOK_CHECK_MAX_SECONDS * 1000);
    expect(webhookCheckTimeoutMs(20)).toBe(20_000);
    expect(WEBHOOK_CHECK_MAX_SECONDS).toBeLessThan(60);
  });

  it("log lines lose wallet and token addresses", () => {
    expect(redactAddresses(`Check failed: reverted for ${EXAMPLE_ADDRESS}`)).toBe("Check failed: reverted for 0x…");
  });

  it("setWebhook sends the secret, messages only; nothing secret comes back", async () => {
    const calls: { method: string; params: Record<string, unknown> }[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      const method = url.split("/").pop() as string;
      calls.push({ method, params: JSON.parse(String(init.body)) });
      if (method === "getWebhookInfo") return Response.json({ ok: true, result: { url: "https://pion.example/api/telegram/webhook", pending_update_count: 2 } });
      return Response.json({ ok: true, result: true });
    };
    const admin = createWebhookAdmin(FAKE_TOKEN, { fetch: fetchFn });
    await admin.setWebhook("https://pion.example/api/telegram/webhook", SECRET);
    expect(calls[0]).toEqual({ method: "setWebhook", params: { url: "https://pion.example/api/telegram/webhook", secret_token: SECRET, allowed_updates: ["message"] } });
    expect(await admin.getWebhookInfo()).toEqual({ url: "https://pion.example/api/telegram/webhook", pending_update_count: 2 });
    await admin.deleteWebhook(false);
    expect(calls[2]).toEqual({ method: "deleteWebhook", params: { drop_pending_updates: false } });
  });
});

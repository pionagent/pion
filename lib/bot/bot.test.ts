import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createHandler, pollLoop } from "@/lib/bot/bot";
import { runCheck, type CheckDeps, type CheckOutcome } from "@/lib/bot/check";
import { isAllowed, parseAllowedIds, parseMessage, RateLimiter, readBotSettings, splitMessage } from "@/lib/bot/input";
import { formatReport } from "@/lib/bot/report";
import { redactSecrets, safeErrorText } from "@/lib/bot/safe-error";
import { createTelegramClient, TelegramError, type FetchLike, type TelegramUpdate } from "@/lib/bot/telegram";
import { BOT_TEXT, EXAMPLE_ADDRESS } from "@/lib/bot/texts";
import { NEUTRAL_NOTE } from "@/lib/ui/strings";
import { formatTokenReport, TOKEN_REPORT_TEXT } from "@/lib/bot/token-report";
import type { TokenCheck } from "@/lib/tools/token-check";
import { tokenCheckWithin } from "@/lib/bot/webhook-bot";
import { createHolderAccess, makeLinkCode, MemoryLinkStore, readLinkCode, type HolderAccess } from "@/lib/holder/telegram";
import { MemoryWatchStore, type WatchStore } from "@/lib/holder/watchlist";

// No test talks to the real Telegram API: a fake fetch answers like the Bot API does.
// The token below is a made-up value in the Telegram token shape, joined at run time so no token-shaped
// literal appears in the source (lib/secrets-scan.test.ts).
const TOKEN = ["123456789", "FAKE-test-token_abcdefghijklmnopqrstu"].join(":");
const FORBIDDEN = /scam|rug|fraud|risky|high risk/i;
const ADDR = EXAMPLE_ADDRESS;
const USER = 4242;
const OTHER = 777;

type Sent = { method: string; params: Record<string, unknown>; url: string };

/** Fake Bot API. `answer` may return a body, a Response, or throw (network error). */
function fakeTelegram(answer?: (method: string, params: Record<string, unknown>, n: number) => unknown) {
  const calls: Sent[] = [];
  let messageId = 100;
  const fetchFn: FetchLike = async (url, init) => {
    const method = url.split("/").pop() as string;
    const params = JSON.parse(String(init.body ?? "{}"));
    calls.push({ method, params, url });
    const custom = answer?.(method, params, calls.filter((c) => c.method === method).length);
    if (custom instanceof Response) return custom;
    if (custom !== undefined) return new Response(JSON.stringify(custom), { status: 200 });
    if (method === "sendMessage") return Response.json({ ok: true, result: { message_id: ++messageId, chat: { id: params.chat_id, type: "private" }, text: params.text } });
    if (method === "editMessageText") return Response.json({ ok: true, result: true });
    if (method === "getMe") return Response.json({ ok: true, result: { id: 1, is_bot: true, username: "PionTestBot" } });
    return Response.json({ ok: true, result: [] });
  };
  const client = createTelegramClient(TOKEN, { fetch: fetchFn, sleep: async () => {} });
  const texts = () => calls.filter((c) => c.method === "sendMessage" || c.method === "editMessageText").map((c) => String(c.params.text));
  return { client, calls, texts };
}

const message = (text: string, from = USER, updateId = 1): TelegramUpdate => ({
  update_id: updateId,
  message: { message_id: 10, from: { id: from }, chat: { id: from, type: "private" }, text },
});

// ---------------------------------------------------------------------------------------------
// Check result fixtures (only the fields the report reads).
// ---------------------------------------------------------------------------------------------
const history = {
  address: ADDR,
  ageDays: 31.42,
  transactionCount: 214,
  activeDays: 12,
  activeDaysMin: 12,
  activeDaysMax: 12,
  daysSinceFirstSent: 32,
  isContract: false,
  contractsCreatedCount: 81,
  contractsCreatedComplete: true,
  dataWindowStart: "2026-12-07T00:00:00.000Z",
  dataWindowEnd: "2026-12-11T19:12:00.000Z",
  limitations: [],
};
const score = {
  totalScore: 70,
  band: "neutral",
  confidence: "medium",
  bandReason: null,
  flags: [{ id: "serial-deployer", label: "serial deployer", reason: "81 contracts created in the last 4.8 days." }],
  limitations: ["Age and activity say nothing about how the wallet's earlier token launches went."],
  missingSignals: ["token outcomes"],
};
const funding = {
  status: "found",
  funding: {
    funder: "0xbC4000000000000000000000000000000000Ab68",
    amountNative: "0.014969290294836671",
    time: "2026-11-10T09:01:00.000Z",
    funderType: "eoa",
    funderFanOut: { distinctRecipients: 1, transfersScanned: 1, isLowerBound: false, high: false },
    parentChain: { description: "parent-chain deposit", parentChainSender: ADDR, sameAddressAsRecipient: true },
  },
  limitations: ["Only native ETH is considered."],
};
const launches = (complete: boolean) => ({
  coverage: { completeForCheckedLaunchpads: complete, launchTransactionsFound: 148, launchesDetailed: complete ? 148 : 120, launchesPending: complete ? 0 : 28 },
  limitations: ["Only Pons is checked."],
});
const behavior = (status: "complete" | "partial", repeats = false) => ({
  status,
  assessment: { label: repeats ? "some unusual patterns" : "no unusual patterns observed", points: repeats ? 1 : 0, confidence: "medium", bandReason: "", confidenceReason: "" },
  rules: [
    {
      id: "earlyBuyerSupply",
      label: "Supply bought by all early buyers",
      repeats,
      launchesWithPattern: repeats ? 4 : 0,
      launchesChecked: 10,
      baseRate: { launchesWithPatternPct: 5, detail: "", source: "" },
    },
  ],
  routine: { note: "This wallet has 148 launches in total on the checked launchpads. The result describes the wallet's routine over its most recent launches, not any one token.", description: "", serialLauncher: true },
  coverage: { launchTransactionsFound: 148, launchesSelected: 10, launchesMeasured: 10 },
  limitations: ["Thresholds come from one small survey."],
});

const ok = <T,>(value: T) => ({ state: "ok" as const, value, ms: 5 });

function outcome(parts: Partial<CheckOutcome> = {}): CheckOutcome {
  return {
    address: ADDR,
    wallet: ok({ history, score }),
    funding: ok(funding),
    launches: ok(launches(true)),
    behavior: ok(behavior("complete")),
    timeoutSeconds: 60,
    totalMs: 1234,
    ...parts,
  } as unknown as CheckOutcome;
}

function handlerWith(opts: { allowed?: number[]; perMinute?: number; check?: () => Promise<CheckOutcome>; holders?: HolderAccess; watch?: WatchStore } = {}) {
  const tg = fakeTelegram();
  const logs: string[] = [];
  const runCheckFn = vi.fn(opts.check ?? (async () => outcome()));
  const handle = createHandler({
    client: tg.client,
    allowed: new Set(opts.allowed ?? [USER]),
    limiter: new RateLimiter(opts.perMinute ?? 3),
    checksPerMinute: opts.perMinute ?? 3,
    runCheck: runCheckFn,
    log: (l) => logs.push(l),
    secrets: [TOKEN],
    holders: opts.holders,
    watch: opts.watch,
  });
  return { ...tg, handle, logs, runCheckFn };
}

// ---------------------------------------------------------------------------------------------
describe("command parsing and address detection", () => {
  it("reads /start, /help and the bot-name form", () => {
    expect(parseMessage("/start")).toEqual({ kind: "help" });
    expect(parseMessage("/help")).toEqual({ kind: "help" });
    expect(parseMessage("/HELP@PionTestBot")).toEqual({ kind: "help" });
  });
  it("reads /check with an address, normalizing case and spaces", () => {
    expect(parseMessage(`/check ${ADDR}`)).toEqual({ kind: "check", address: ADDR });
    expect(parseMessage(`/check@PionTestBot   ${ADDR.toUpperCase().replace("0X", "0x")}  `)).toEqual({ kind: "check", address: ADDR });
  });
  it("treats a message that is just an address as a check", () => {
    expect(parseMessage(`  ${ADDR}\n`)).toEqual({ kind: "check", address: ADDR });
  });
  it("says what is wrong with missing or invalid addresses", () => {
    expect(parseMessage("/check")).toEqual({ kind: "check-missing-address" });
    expect(parseMessage("/check 0x123")).toEqual({ kind: "invalid-address" });
    expect(parseMessage(`/check ${ADDR}00`)).toEqual({ kind: "invalid-address" });
    expect(parseMessage("0xnothex")).toEqual({ kind: "invalid-address" });
  });
  it("does not treat other text or an address inside a sentence as a check", () => {
    expect(parseMessage("hello")).toEqual({ kind: "unknown" });
    expect(parseMessage(`please check ${ADDR}`)).toEqual({ kind: "unknown" });
    expect(parseMessage("/unknowncommand")).toEqual({ kind: "unknown" });
    expect(parseMessage(undefined)).toEqual({ kind: "unknown" });
  });
});

describe("allowlist", () => {
  it("parses numeric IDs and skips anything else without echoing it", () => {
    const r = parseAllowedIds(" 123, 456 ,abc,, -5, 7.5 ");
    expect([...r.ids]).toEqual([123, 456]);
    expect(r.skipped).toBe(3);
  });
  it("an empty or missing value allows nobody", () => {
    expect(parseAllowedIds("").ids.size).toBe(0);
    expect(parseAllowedIds(undefined).ids.size).toBe(0);
    expect(isAllowed(new Set(), USER)).toBe(false);
    expect(isAllowed(new Set([USER]), undefined)).toBe(false);
  });
  it("refuses users who are not on the list with one polite line and runs no check", async () => {
    const t = handlerWith({ allowed: [USER] });
    await t.handle(message(ADDR, OTHER));
    expect(t.texts()).toEqual([BOT_TEXT.private]);
    expect(t.runCheckFn).not.toHaveBeenCalled();
  });
  it("with an empty list, refuses everyone", async () => {
    const t = handlerWith({ allowed: [] });
    await t.handle(message(ADDR, USER));
    await t.handle(message("/help", USER));
    expect(t.texts()).toEqual([BOT_TEXT.private, BOT_TEXT.private]);
    expect(t.runCheckFn).not.toHaveBeenCalled();
  });
  it("never puts user IDs or message text in replies or logs", async () => {
    const t = handlerWith({ allowed: [USER] });
    await t.handle(message(ADDR, OTHER));
    await t.handle(message(ADDR, USER));
    for (const line of [...t.logs, ...t.texts()]) {
      expect(line).not.toContain(String(OTHER));
      expect(line).not.toContain(String(USER));
    }
    expect(t.logs.join(" ")).not.toContain(ADDR);
  });
});

describe("rate limiting", () => {
  it("allows N checks per minute per user, then says when to try again", () => {
    const l = new RateLimiter(2);
    expect(l.take(1, 0).ok).toBe(true);
    expect(l.take(1, 1000).ok).toBe(true);
    expect(l.take(1, 2000)).toEqual({ ok: false, retryInSeconds: 58 });
    expect(l.take(2, 2000).ok).toBe(true); // other users are separate
    expect(l.take(1, 60_001).ok).toBe(true); // the first check left the window
  });
  it("the handler replies with the limit instead of running a check", async () => {
    const t = handlerWith({ perMinute: 1 });
    await t.handle(message(ADDR));
    await t.handle(message(ADDR));
    expect(t.runCheckFn).toHaveBeenCalledTimes(1);
    expect(t.texts().at(-1)).toMatch(/^You can run 1 check per minute\. Please try again in about \d+ seconds?\.$/);
  });
  it("reads the configurable limits with safe defaults", () => {
    expect(readBotSettings({})).toEqual({ checksPerMinute: 3, checkTimeoutSeconds: 60 });
    expect(readBotSettings({ TELEGRAM_CHECKS_PER_MINUTE: "5", TELEGRAM_CHECK_TIMEOUT_SECONDS: "90" })).toEqual({ checksPerMinute: 5, checkTimeoutSeconds: 90 });
    expect(readBotSettings({ TELEGRAM_CHECKS_PER_MINUTE: "0", TELEGRAM_CHECK_TIMEOUT_SECONDS: "lots" })).toEqual({ checksPerMinute: 3, checkTimeoutSeconds: 60 });
  });
});

describe("message splitting", () => {
  it("keeps short text in one part", () => {
    expect(splitMessage("hello\n\nworld")).toEqual(["hello\n\nworld"]);
  });
  it("splits long text at paragraph breaks, every part within the limit, nothing lost", () => {
    const paras = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ` + "word ".repeat(40));
    const text = paras.join("\n\n");
    const parts = splitMessage(text, 1000);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1000);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " ").trim());
    expect(parts[1].startsWith("Paragraph")).toBe(true);
  });
  it("cuts a single overlong word", () => {
    const parts = splitMessage("x".repeat(2500), 1000);
    expect(parts.map((p) => p.length)).toEqual([1000, 1000, 500]);
  });
});

describe("error sanitizing", () => {
  it("removes the token, URLs and key-like strings from any error text", () => {
    const err = new Error(`request to https://api.telegram.org/bot${TOKEN}/getUpdates failed, reason: ECONNRESET`);
    const text = safeErrorText(err, [TOKEN]);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("FAKE-test-token");
    expect(text).not.toContain("api.telegram.org");
    expect(text).toContain("ECONNRESET");
    expect(redactSecrets(`token ${TOKEN} here`)).not.toContain(TOKEN); // token shape, even when not passed in
  });
  it("Telegram network errors never contain the API URL or token", async () => {
    const fetchFn: FetchLike = async (url) => {
      throw new TypeError(`fetch failed for ${url}`);
    };
    const client = createTelegramClient(TOKEN, { fetch: fetchFn, sleep: async () => {} });
    const err = await client.getMe().catch((e) => e);
    expect(err).toBeInstanceOf(TelegramError);
    expect(err.kind).toBe("network");
    expect(`${err.message} ${err.stack}`).not.toContain(TOKEN);
    expect(err.message).not.toContain("api.telegram.org/bot");
  });
  it("Telegram API errors (401) are reported without the token, even if Telegram echoes it", async () => {
    const tg = fakeTelegram((method) =>
      method === "getMe" ? new Response(JSON.stringify({ ok: false, error_code: 401, description: `Unauthorized: bot${TOKEN}` }), { status: 401 }) : undefined,
    );
    const err = await tg.client.getMe().catch((e) => e);
    expect(err.kind).toBe("unauthorized");
    expect(err.message).toContain("401");
    expect(err.message).not.toContain(TOKEN);
  });
  it("refuses to build a client without a token in the expected shape", () => {
    expect(() => createTelegramClient("")).toThrow(/TELEGRAM_BOT_TOKEN/);
    expect(() => createTelegramClient("not-a-token")).toThrow(/TELEGRAM_BOT_TOKEN/);
  });
  it("a failing lookup becomes a safe reason in the reply, and the handler keeps going", async () => {
    const deps: CheckDeps = {
      getWalletHistory: async () => {
        throw new Error(`HTTP request failed. URL: https://rpc.example/v2/${"k".repeat(32)} Details: boom`);
      },
      scoreWallet: () => score as never,
      findFundingSource: async () => funding as never,
      findLaunchesByCreator: async () => launches(true) as never,
      getCreatorBehavior: async () => behavior("complete") as never,
    };
    const o = await runCheck(ADDR, deps, { timeoutMs: 1000 });
    expect(o.wallet.state).toBe("error");
    const text = formatReport(o);
    expect(text).toContain("Could not load: wallet score and facts");
    expect(text).not.toContain("rpc.example");
    expect(text).not.toContain("k".repeat(32));
  });
  it("no log line from the polling loop contains the token, even on network errors", async () => {
    const logs: string[] = [];
    const controller = new AbortController();
    let n = 0;
    const fetchFn: FetchLike = async (url) => {
      n++;
      if (n <= 2) throw new TypeError(`connect ECONNREFUSED ${url}`);
      controller.abort();
      return Response.json({ ok: true, result: [] });
    };
    const client = createTelegramClient(TOKEN, { fetch: fetchFn, sleep: async () => {} });
    await pollLoop({ client, handle: async () => {}, log: (l) => logs.push(l), signal: controller.signal, secrets: [TOKEN], sleep: async () => {} });
    expect(logs.join("\n")).toMatch(/Polling failed .*retrying in 1 s/);
    expect(logs.join("\n")).toMatch(/retrying in 2 s/);
    for (const l of logs) {
      expect(l).not.toContain(TOKEN);
      expect(l).not.toContain("/bot");
    }
  });
});

describe("Telegram client retries", () => {
  it("waits retry_after on 429 and then sends", async () => {
    const waits: number[] = [];
    let first = true;
    const fetchFn: FetchLike = async () => {
      if (first) {
        first = false;
        return new Response(JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests: retry after 7", parameters: { retry_after: 7 } }), { status: 429 });
      }
      return Response.json({ ok: true, result: { message_id: 5, chat: { id: 1, type: "private" } } });
    };
    const client = createTelegramClient(TOKEN, { fetch: fetchFn, sleep: async (ms) => void waits.push(ms) });
    const m = await client.sendMessage(1, "hi");
    expect(m.message_id).toBe(5);
    expect(waits).toEqual([7000]);
  });
  it("the polling loop stops on a rejected token instead of retrying forever", async () => {
    const tg = fakeTelegram((method) =>
      method === "getUpdates" ? new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }), { status: 401 }) : undefined,
    );
    const logs: string[] = [];
    const r = await pollLoop({ client: tg.client, handle: async () => {}, log: (l) => logs.push(l), signal: new AbortController().signal, sleep: async () => {} });
    expect(r).toBe("fatal");
    expect(logs.join(" ")).toMatch(/rejected the bot token/);
  });
  it("handles updates, survives a failing handler, and confirms the offset when stopping", async () => {
    const controller = new AbortController();
    const tg = fakeTelegram((method, params, n) => {
      if (method !== "getUpdates") return undefined;
      if (n === 1) return { ok: true, result: [message("/help", USER, 41), message("/help", USER, 42)] };
      if (params.timeout !== 0) controller.abort();
      return { ok: true, result: [] };
    });
    const seen: number[] = [];
    const logs: string[] = [];
    const r = await pollLoop({
      client: tg.client,
      handle: async (u) => {
        seen.push(u.update_id);
        if (u.update_id === 41) throw new Error("one bad update");
      },
      log: (l) => logs.push(l),
      signal: controller.signal,
      sleep: async () => {},
    });
    expect(r).toBe("stopped");
    expect(seen).toEqual([41, 42]);
    expect(logs.join(" ")).toMatch(/Handler error: Error: one bad update/);
    const confirm = tg.calls.filter((c) => c.method === "getUpdates").at(-1);
    expect(confirm?.params).toMatchObject({ offset: 43, timeout: 0 });
  });
});

describe("check flow and replies", () => {
  it("replies Checking... at once, then edits that message with the report", async () => {
    const t = handlerWith();
    await t.handle(message(`/check ${ADDR}`));
    const [checking, edit] = t.calls.filter((c) => c.method !== "getUpdates");
    expect(checking.method).toBe("sendMessage");
    expect(checking.params.text).toBe("Checking 0x6546...e7d7... This can take up to a minute.");
    expect(edit.method).toBe("editMessageText");
    expect(edit.params.message_id).toBe(101);
    const report = String(edit.params.text);
    expect(report).toContain("Wallet score: 70/100, neutral (confidence: medium)");
    expect(report).toContain("Launch behavior: no unusual patterns observed (confidence: medium)");
    expect(report).toContain("Age: 31.4 days");
    expect(report).toContain("Transactions sent: 214 in total");
    expect(report).toContain("Active days: 12 of 32 calendar days");
    expect(report).toContain("First funder: 0xbC40...Ab68 (wallet, came from the parent chain), 0.01497 ETH on 10 Nov 2026, 09:01 UTC");
    expect(report).toContain("Pons launches: 148 found in total; 10 most recent launches checked, 10 measured");
    expect(report).toContain('Flag "serial deployer": 81 contracts and launches created in the last 4.8 days.');
    expect(report).not.toContain("Partial result");
    expect(report.endsWith(NEUTRAL_NOTE)).toBe(true);
    expect(report.length).toBeLessThan(4096);
  });
  it("a partial result says which parts and asks to send the address again", async () => {
    const t = handlerWith({
      check: async () => outcome({ launches: ok(launches(false)) as never, behavior: { state: "timeout" } }),
    });
    await t.handle(message(ADDR));
    const report = t.texts().at(-1) as string;
    expect(report).toContain("Launch behavior: not finished in time");
    expect(report).toContain(
      "⚠ Partial result: launch behavior did not finish within 60 seconds; not all launches are read yet. Send the address again to continue.",
    );
    expect(report).toContain("Pons launches: 148 found in total; launch behavior not finished in time");
    expect(report).toContain(NEUTRAL_NOTE);
  });
  it("runCheck turns a slow part into a timeout and keeps the finished ones", async () => {
    vi.useFakeTimers();
    try {
      const deps: CheckDeps = {
        getWalletHistory: async () => history as never,
        scoreWallet: () => score as never,
        findFundingSource: async () => funding as never,
        findLaunchesByCreator: () => new Promise(() => {}), // never settles
        getCreatorBehavior: async () => behavior("partial") as never,
      };
      const pending = runCheck(ADDR, deps, { timeoutMs: 60_000 });
      await vi.advanceTimersByTimeAsync(60_000);
      const o = await pending;
      expect(o.launches.state).toBe("timeout");
      expect(o.wallet.state).toBe("ok");
      expect(formatReport(o)).toMatch(/launches did not finish within 60 seconds; launch behavior is not complete yet\. Send the address again to continue\./);
    } finally {
      vi.useRealTimers();
    }
  });
  it("runCheck refuses an invalid address before any lookup", async () => {
    const getWalletHistory = vi.fn();
    await expect(runCheck("0x123", { getWalletHistory } as never, { timeoutMs: 1000 })).rejects.toThrow();
    expect(getWalletHistory).not.toHaveBeenCalled();
  });
  it("shows repeating patterns in plain words, with the base rate", () => {
    const text = formatReport(outcome({ behavior: ok(behavior("complete", true)) as never }));
    expect(text).toContain("- Supply bought by all early buyers: seen in 4 of 10 checked launches; ordinary launches show this in about 5%.");
  });
  it("answers help, missing and invalid addresses without running a check", async () => {
    const t = handlerWith();
    await t.handle(message("/start"));
    await t.handle(message("/check"));
    await t.handle(message("/check 0x123"));
    await t.handle(message("what is this"));
    expect(t.texts()).toEqual([BOT_TEXT.help, BOT_TEXT.checkMissingAddress, BOT_TEXT.invalidAddress, BOT_TEXT.unknown]);
    expect(t.runCheckFn).not.toHaveBeenCalled();
  });
  it("sends the report as a new message when the edit fails, and splits long reports", async () => {
    const long = outcome();
    (long.wallet as { value: { score: { bandReason: string } } }).value.score = { ...score, bandReason: "word ".repeat(1200) } as never;
    const tg = fakeTelegram((method) =>
      method === "editMessageText" ? new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message to edit not found" }), { status: 400 }) : undefined,
    );
    const logs: string[] = [];
    const handle = createHandler({ client: tg.client, allowed: new Set([USER]), limiter: new RateLimiter(3), checksPerMinute: 3, runCheck: async () => long, log: (l) => logs.push(l), secrets: [TOKEN] });
    await handle(message(ADDR));
    const sends = tg.calls.filter((c) => c.method === "sendMessage").map((c) => String(c.params.text));
    expect(sends.length).toBeGreaterThanOrEqual(3); // Checking..., then the report in 2+ parts
    for (const s of sends) expect(s.length).toBeLessThanOrEqual(4096);
    expect(sends.at(-1)?.endsWith(NEUTRAL_NOTE)).toBe(true);
    expect(logs.join(" ")).toMatch(/Could not edit the "Checking\.\.\." message/);
  });
  it("one user cannot start a second check while the first is running", async () => {
    let release: () => void = () => {};
    const t = handlerWith({ check: () => new Promise((r) => (release = () => r(outcome()))) });
    const first = t.handle(message(ADDR));
    await vi.waitFor(() => expect(t.runCheckFn).toHaveBeenCalledTimes(1));
    await t.handle(message(ADDR));
    expect(t.texts()).toContain(BOT_TEXT.busy);
    release();
    await first;
  });
});

describe("cached outcome line", () => {
  const withTokens = { ...launches(true), launches: [{ token: "0xA" }, { token: "0xB" }, { token: "0xC" }] };
  const depsWith = (cachedOutcome: CheckDeps["cachedOutcome"]): CheckDeps => ({
    getWalletHistory: async () => history as never,
    scoreWallet: () => score as never,
    findFundingSource: async () => funding as never,
    findLaunchesByCreator: async () => withTokens as never,
    getCreatorBehavior: async () => behavior("complete") as never,
    cachedOutcome,
  });
  const cache: Record<string, ReturnType<NonNullable<CheckDeps["cachedOutcome"]>>> = {
    "0xA": { peakMultiple: 1.2, nowMultiple: 1.1, stillHeldPctOfPeak: 60, launchedAt: "2026-11-01T00:00:00Z" },
    "0xB": { peakMultiple: 7.3, nowMultiple: 1, stillHeldPctOfPeak: 0, launchedAt: "2026-11-30T20:07:00Z" },
  };

  it("adds one line from the cache only, for the most recent launch that has one", async () => {
    const lookups: string[] = [];
    const o = await runCheck(ADDR, depsWith((t) => (lookups.push(t), cache[t] ?? null)), { timeoutMs: 1000 });
    expect(lookups).toEqual(["0xA", "0xB", "0xC"]);
    const line = formatReport(o).split("\n").filter((l) => l.startsWith("After launch"));
    expect(line).toEqual(["After launch (cached for 2 of 3 launches, most recent): highest price ×7.30, now ×1.00, 0% of the most bought supply still held"]);
  });

  it("adds no line when nothing is cached, when the cache is not given, or when it fails", async () => {
    for (const deps of [depsWith(() => null), depsWith(undefined), depsWith(() => { throw new Error("bad file"); })]) {
      const text = formatReport(await runCheck(ADDR, deps, { timeoutMs: 1000 }));
      expect(text).not.toContain("After launch");
      expect(text).toContain("Pons launches: 148 found in total");
    }
  });

  it("stays neutral", async () => {
    const o = await runCheck(ADDR, depsWith((t) => cache[t] ?? null), { timeoutMs: 1000 });
    expect(formatReport(o)).not.toMatch(FORBIDDEN);
  });
});

describe("wording", () => {
  const templates = [
    ...Object.values(BOT_TEXT).filter((v): v is string => typeof v === "string"),
    BOT_TEXT.rateLimited(3, 20),
    BOT_TEXT.checking("0x6546...e7d7"),
    BOT_TEXT.failed("Error: something"),
  ];
  it("no bot message template contains a forbidden word", () => {
    expect(templates.length).toBeGreaterThan(8);
    for (const t of templates) expect(t, t).not.toMatch(FORBIDDEN);
  });
  it("no bot source file contains a forbidden word", () => {
    const dir = path.join(process.cwd(), "lib", "bot");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => path.join(dir, f));
    files.push(path.join(process.cwd(), "scripts", "bot.mts"));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) expect(readFileSync(f, "utf8").match(FORBIDDEN)?.[0], path.basename(f)).toBeUndefined();
  });
  it("reports built from every kind of result stay neutral", () => {
    const variants = [
      outcome(),
      outcome({ behavior: ok(behavior("complete", true)) as never }),
      outcome({ launches: ok(launches(false)) as never, behavior: { state: "timeout" } }),
      outcome({ wallet: { state: "error", reason: "Error: boom", ms: 1 }, funding: { state: "timeout" } }),
    ];
    for (const o of variants) {
      const text = formatReport(o);
      expect(text).not.toMatch(FORBIDDEN);
      expect(text).toContain(NEUTRAL_NOTE);
      expect(text.length).toBeLessThan(4096);
    }
  });
});

describe("PION holders in the bot", () => {
  const SECRET = "t".repeat(40);
  const WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;

  it("reads its own start codes only, and only before they expire", async () => {
    const code = await makeLinkCode(SECRET, WALLET, 1_800_000_000_000);
    expect(code).toMatch(/^[A-Za-z0-9_-]{48}$/);
    expect(await readLinkCode(SECRET, code, 1_800_000_000_000)).toEqual({ ok: true, address: WALLET });
    expect(await readLinkCode("u".repeat(40), code, 1_800_000_000_000)).toEqual({ ok: false, reason: "bad-code" });
    expect(await readLinkCode(SECRET, code, 1_800_000_000_000 + 11 * 60_000)).toEqual({ ok: false, reason: "expired" });
    expect(parseMessage(`/start ${code}`)).toEqual({ kind: "link", code });
    expect(parseMessage("/unlink")).toEqual({ kind: "unlink" });
  });

  it("lets a linked holder in, refuses others politely, and stops after the balance drops", async () => {
    let now = Date.now();
    let balance = 1_250_000;
    const holders = createHolderAccess({ config: { holderMin: 1_000_000, proMin: 5_000_000, secret: SECRET }, store: new MemoryLinkStore(), balance: async () => balance, now: () => now });
    const t = handlerWith({ allowed: [], holders });
    await t.handle(message(ADDR, OTHER));
    expect(t.texts()[0]).toBe(BOT_TEXT.holdersOnly("1,000,000"));
    await t.handle(message(`/start ${await makeLinkCode(SECRET, WALLET, now)}`, OTHER));
    expect(t.texts()[1]).toContain("Linked to 0x7099...79C8 · Holder");
    await t.handle(message(ADDR, OTHER));
    expect(t.runCheckFn).toHaveBeenCalledTimes(1);

    balance = 10;
    now += 2 * 3_600_000;
    await t.handle(message(ADDR, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.belowThreshold("1,000,000"));
    expect(t.runCheckFn).toHaveBeenCalledTimes(1);

    await t.handle(message("/unlink", OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.unlinked);
    expect(t.logs.join("\n")).not.toContain(String(OTHER));
  });

  it("keeps the private answer when the token is not launched", async () => {
    const t = handlerWith({ allowed: [] });
    await t.handle(message("/start abcdefghijklmnopqrstuvwxyz", OTHER));
    expect(t.texts()).toEqual([BOT_TEXT.private]);
  });

  it("holder texts stay neutral", () => {
    for (const x of [BOT_TEXT.holdersOnly("1,000,000"), BOT_TEXT.belowThreshold("1,000,000"), BOT_TEXT.linked("0x1...2", "Holder"), BOT_TEXT.linkedBelow("0x1...2", "1")]) expect(x).not.toMatch(FORBIDDEN);
  });
});

describe("watchlist in the bot", () => {
  const SECRET = "t".repeat(40);
  const WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
  const A = "0x1111111111111111111111111111111111111111";
  const B = "0x2222222222222222222222222222222222222222";

  function setup(balance = 1_250_000) {
    const now = 1_800_000_000_000;
    const holders = createHolderAccess({ config: { holderMin: 1_000_000, proMin: 5_000_000, secret: SECRET }, store: new MemoryLinkStore(), balance: async () => balance, now: () => now });
    const watch = new MemoryWatchStore();
    const t = handlerWith({ allowed: [], holders, watch });
    return { t, watch, now, holders };
  }

  it("parses the commands", () => {
    expect(parseMessage(`/watch ${A}`)).toEqual({ kind: "watch", address: A });
    expect(parseMessage(`/unwatch ${A}`)).toEqual({ kind: "unwatch", address: A });
    expect(parseMessage("/watchlist")).toEqual({ kind: "watchlist" });
    expect(parseMessage("/watch")).toEqual({ kind: "watch-missing-address", command: "watch" });
    expect(parseMessage("/watch 0x12")).toEqual({ kind: "invalid-address" });
  });

  it("asks an unlinked user to link first, and lets a linked holder follow, list and unfollow", async () => {
    const { t, watch, now } = setup();
    await t.handle(message(`/watch ${A}`, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.watchHoldersOnly("1,000,000"));
    await t.handle(message(`/start ${await makeLinkCode(SECRET, WALLET, now)}`, OTHER));
    expect(await watch.chatOf(WALLET)).toBe(OTHER);

    await t.handle(message(`/watch ${A}`, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.watched("0x1111...1111", 1, 10));
    await t.handle(message(`/watch ${A}`, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.alreadyWatched("0x1111...1111", 1, 10));
    await t.handle(message(`/watch ${B}`, OTHER));
    await watch.noteLaunch(B as `0x${string}`, Math.floor(Date.now() / 1000) - 2 * 86_400);
    await t.handle(message("/watchlist", OTHER));
    const list = t.texts().at(-1)!;
    expect(list).toContain("(2 / 10)");
    expect(list).toContain("no launch seen since you followed it");
    expect(list).toContain("last launch 2 days ago");

    await t.handle(message(`/unwatch ${A}`, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.unwatched("0x1111...1111", 1, 10));
    expect(await watch.watchers(B as `0x${string}`)).toEqual([WALLET]);
    expect(t.runCheckFn).not.toHaveBeenCalled();

    await t.handle(message("/unlink", OTHER));
    expect(await watch.chatOf(WALLET)).toBeNull();
  });

  it("stops at the tier's limit and points a Holder to Pro", async () => {
    const { t, watch, now } = setup();
    await t.handle(message(`/start ${await makeLinkCode(SECRET, WALLET, now)}`, OTHER));
    for (let i = 0; i < 10; i++) await watch.add(WALLET, `0x${String(i).padStart(40, "a")}` as `0x${string}`, 1);
    await t.handle(message(`/watch ${A}`, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.watchLimit(10, BOT_TEXT.watchProHint("5,000,000", 50)));
  });

  it("refuses a linked wallet below the threshold", async () => {
    const { t, now } = setup(5);
    await t.handle(message(`/start ${await makeLinkCode(SECRET, WALLET, now)}`, OTHER));
    await t.handle(message(`/watch ${A}`, OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.belowThreshold("1,000,000"));
  });

  it("shows the watch commands in /help only when the watchlist is on", async () => {
    const { t } = setup();
    const plain = handlerWith();
    await plain.handle(message("/help"));
    expect(plain.texts()[0]).toBe(BOT_TEXT.help);
    await t.handle(message("/help", OTHER));
    expect(t.texts().at(-1)).toBe(BOT_TEXT.holdersOnly("1,000,000"));
  });

  it("watchlist texts stay neutral", () => {
    for (const x of [BOT_TEXT.helpWatch, BOT_TEXT.watchHoldersOnly("1"), BOT_TEXT.watched("a", 1, 10), BOT_TEXT.watchLimit(10, BOT_TEXT.watchProHint("5", 50)), BOT_TEXT.watchlist(["x"], 1, 10)]) expect(x).not.toMatch(FORBIDDEN);
  });
});

describe("token reports in the bot", () => {
  const TOKEN_ADDR = "0x2222222222222222222222222222222222222222";
  const CREATOR = "0x4b1e000000000000000000000000000000077a00";
  const token = (over: Partial<TokenCheck> = {}): TokenCheck =>
    ({
      token: TOKEN_ADDR, chainId: 4663, name: "Pion Agent", symbol: "PION", decimals: 18, totalSupply: "1000000000",
      launch: { launchpad: "Pons", txHash: "0x" + "1".repeat(64), block: 5, launchedAt: "2026-12-21T00:28:00Z", creator: CREATOR, launcherCaller: null, minted: "1000000000" },
      activity: { transfers: 1284, lastTransferAt: "2026-12-21T05:00:00Z", hours: [], days: [] },
      holders: { count: 312, top: [], topNPctOutsidePool: 18.4, topNPctOfSupply: 9, poolPctOfSupply: 50, outsidePoolPctOfSupply: 50, headline: { kind: "concentration", text: "The top 10 holders outside the pool hold 18.4%.", emphasis: "18.4%", context: null }, topN: 10, outsidePool: "0", burned: "0" },
      check: { status: "agrees", checked: 10, block: 9 },
      sourceCode: { status: "published", contractName: null, compiler: null, explorerUrl: "https://x" },
      names: {}, status: "complete",
      coverage: { transfersApplied: 1284, readToChainHead: true, throughBlock: 9, throughTime: null, pagesThisRequest: 1 },
      limitations: [], cached: false, rpcCalls: 1, cuUsed: 1, fetchedAt: "2026-12-21T05:00:00Z",
      ...over,
    }) as TokenCheck;

  it("lists the facts with the creator check, the neutral note and the website link", () => {
    const text = formatTokenReport(token());
    expect(text).toContain("Pion token report for Pion Agent (PION)");
    expect(text).toContain(`/check ${CREATOR}`);
    expect(text).toContain("Holders: 312");
    expect(text).toContain("Source code: published on the Robinhood Chain explorer");
    expect(text).toContain(`https://www.pionagent.xyz/token/${TOKEN_ADDR}`);
    expect(text).toContain(TOKEN_REPORT_TEXT.note);
    expect(text).not.toContain("official PION");
    expect(text).not.toMatch(FORBIDDEN);
    expect(text.length).toBeLessThan(4096);
  });

  it("warns about a look-alike PION once the token is launched, and marks the real one", () => {
    const official = "0x9a3f2b71c0d84e5f6a7b8c9d0e1f2a3b4c5dc41e";
    expect(formatTokenReport(token(), official)).toContain("Not the official PION");
    expect(formatTokenReport(token({ token: official as never }), official)).toContain("This is the official PION token");
    expect(formatTokenReport(token({ name: "Doge", symbol: "DOGE" }), official)).not.toContain("PION");
    expect(formatTokenReport(token({ status: "partial" }))).toContain(TOKEN_REPORT_TEXT.partial);
  });

  it("sends the token report for a Pons token and the wallet report for everything else", async () => {
    const tg = fakeTelegram();
    const runCheckFn = vi.fn(async () => outcome());
    const check = vi.fn(async (a: string) => {
      if (a === TOKEN_ADDR) return token();
      throw Object.assign(new Error("This address is not a token launched on Pons."), { kind: "not-pons" });
    });
    const handle = createHandler({
      client: tg.client, allowed: new Set([USER]), limiter: new RateLimiter(9), checksPerMinute: 9, runCheck: runCheckFn, log: () => {}, secrets: [TOKEN],
      token: { kind: async (a) => (a === ADDR ? "wallet" : "contract"), check, official: null },
    });
    await handle(message(TOKEN_ADDR));
    expect(tg.texts().at(-1)).toContain("Pion token report for");
    expect(runCheckFn).not.toHaveBeenCalled();
    await handle(message("0x3333333333333333333333333333333333333333"));
    expect(runCheckFn).toHaveBeenCalledTimes(1);
    await handle(message(ADDR));
    expect(check).toHaveBeenCalledTimes(2);
    expect(runCheckFn).toHaveBeenCalledTimes(2);
  });

  it("continues a partial token read while there is time", async () => {
    let n = 0;
    const read = async () => token({ status: ++n < 3 ? "partial" : "complete" });
    expect((await tokenCheckWithin(TOKEN_ADDR, 60_000, read)).status).toBe("complete");
    expect(n).toBe(3);
  });
});

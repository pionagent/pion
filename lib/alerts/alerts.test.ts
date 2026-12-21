import { describe, expect, it } from "vitest";
import {
  ALERT_MIN_AGE_MS,
  cronAuthMatches,
  formatAlert,
  formatWatchAlert,
  isValidCronSecret,
  KEYS,
  launchTxsFromRows,
  MAX_ATTEMPTS,
  MAX_BACKLOG_MS,
  MAX_LAUNCHES_PER_RUN,
  readAlertSettings,
  redact,
  selectDue,
  shouldAlert,
  type AlertFacts,
} from "@/lib/alerts/logic";
import { INDEX_LAG_MARGIN_MS, runAlerts, type Assessment, type LaunchFound, type RunDeps } from "@/lib/alerts/run";
import { createMemoryStore, createRestStore } from "@/lib/alerts/store";

const SECRET = "a".repeat(40);
const NOW = Date.parse("2026-12-15T12:00:00Z");
const FORBIDDEN = /\b(scam|rug|fraud|risky)/i;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

describe("alert run secret", () => {
  it("accepts only Bearer with the exact usable secret", () => {
    expect(cronAuthMatches(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(cronAuthMatches(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(cronAuthMatches(SECRET, SECRET)).toBe(false);
    expect(cronAuthMatches(`bearer ${SECRET}`, SECRET)).toBe(false);
    expect(cronAuthMatches(null, SECRET)).toBe(false);
    expect(cronAuthMatches("Bearer short", "short")).toBe(false);
    expect(cronAuthMatches(`Bearer ${SECRET}`, undefined)).toBe(false);
  });
  it("requires 32 to 256 safe characters", () => {
    expect(isValidCronSecret("a".repeat(31))).toBe(false);
    expect(isValidCronSecret("a".repeat(32))).toBe(true);
    expect(isValidCronSecret("a".repeat(31) + "!")).toBe(false);
    expect(isValidCronSecret("a".repeat(257))).toBe(false);
  });
});

describe("alert settings", () => {
  const good = {
    TELEGRAM_BOT_TOKEN: `123456789:${"A".repeat(35)}`,
    ALERTS_CHAT_ID: "@pionalerts",
    KV_REST_API_URL: "https://example-123.upstash.io/",
    KV_REST_API_TOKEN: "t".repeat(40),
  };
  it("reads Vercel's or Upstash's names and the default budget", () => {
    const r = readAlertSettings(good);
    expect(r.ok && r.settings.storeUrl).toBe("https://example-123.upstash.io");
    expect(r.ok && r.settings.dailyCuBudget).toBe(400_000);
    const u = readAlertSettings({ ...good, KV_REST_API_URL: undefined, KV_REST_API_TOKEN: undefined, UPSTASH_REDIS_REST_URL: "https://x.upstash.io", UPSTASH_REDIS_REST_TOKEN: "u".repeat(30) });
    expect(u.ok).toBe(true);
  });
  it("names what is missing without echoing values", () => {
    const r = readAlertSettings({ ALERTS_DAILY_CU_BUDGET: "lots" });
    expect(r).toEqual({ ok: false, problems: ["TELEGRAM_BOT_TOKEN", "ALERTS_CHAT_ID", "KV_REST_API_URL", "KV_REST_API_TOKEN", "ALERTS_DAILY_CU_BUDGET"] });
    expect(readAlertSettings({ ...good, ALERTS_CHAT_ID: "pionalerts" }).ok).toBe(false);
    expect(readAlertSettings({ ...good, ALERTS_CHAT_ID: "-1001234567890" }).ok).toBe(true);
    expect(readAlertSettings({ ...good, KV_REST_API_URL: "http://x.upstash.io" }).ok).toBe(false);
  });
});

describe("which launches are due", () => {
  const at = (minutesAgo: number) => NOW - minutesAgo * 60_000;
  it("keeps launches from the cursor to one hour ago, oldest first, without repeats", () => {
    const rows = [
      { txHash: hash(3), timeMs: at(30) }, // too young
      { txHash: hash(2), timeMs: at(70) },
      { txHash: hash(1).toUpperCase().replace("0X", "0x"), timeMs: at(80) },
      { txHash: hash(1), timeMs: at(80) },
      { txHash: hash(0), timeMs: at(200) }, // before the cursor
    ];
    const s = selectDue(rows, at(90), NOW);
    expect(s.due.map((d) => d.txHash)).toEqual([hash(1), hash(2)]);
    expect(s.cutoffMs).toBe(NOW - ALERT_MIN_AGE_MS);
    expect(s.skippedBacklog).toBe(false);
  });
  it("includes launches at exactly the cursor time (same block as the last one checked)", () => {
    expect(selectDue([{ txHash: hash(1), timeMs: at(90) }], at(90), NOW).due).toHaveLength(1);
  });
  it("starts at most 3 hours before the cutoff (first run, or a cursor far behind)", () => {
    const first = selectDue([], null, NOW);
    expect(first.startMs).toBe(NOW - ALERT_MIN_AGE_MS - MAX_BACKLOG_MS);
    expect(first.skippedBacklog).toBe(false);
    const behind = selectDue([], at(60 * 24), NOW);
    expect(behind.startMs).toBe(NOW - ALERT_MIN_AGE_MS - MAX_BACKLOG_MS);
    expect(behind.skippedBacklog).toBe(true);
  });
  it("turns index rows into launch transactions", () => {
    expect(launchTxsFromRows([{ hash: "0xAB", metadata: { blockTimestamp: "2026-12-15T10:00:00.000Z" } }, { hash: "0xcd" }, {}])).toEqual([
      { txHash: "0xab", timeMs: Date.parse("2026-12-15T10:00:00Z") },
    ]);
  });
});

const FACTS: AlertFacts = {
  token: addr(1),
  name: "Moon <b>Cat</b> & co",
  symbol: "MCAT",
  creator: addr(2),
  launchedAtMs: Date.parse("2026-12-15T10:05:00Z"),
  label: "some unusual patterns",
  confidence: "medium",
  status: "complete",
  launchesConfirmed: 7,
  launchesMeasured: 5,
  rules: [
    { label: "Supply bought by early buyers linked to the creator", launchesWithPattern: 3, launchesChecked: 5 },
    { label: "Creator's first buy (in the launch transaction)", launchesWithPattern: 0, launchesChecked: 5 },
  ],
  thisLaunch: ["Supply bought by early buyers linked to the creator"],
};

describe("what gets posted", () => {
  it("posts every label except the quiet ones", () => {
    expect(shouldAlert("no unusual patterns observed")).toBe(false);
    expect(shouldAlert("insufficient data")).toBe(false);
    for (const l of ["some unusual patterns", "several unusual patterns", "unusual patterns in the only launch checked", "unusual patterns in the 2 launches checked"]) {
      expect(shouldAlert(l), l).toBe(true);
    }
  });
  it("formats a neutral, escaped message with only the patterns seen", () => {
    const text = formatAlert(FACTS);
    expect(text).toContain("New Pons launch: Moon &lt;b&gt;Cat&lt;/b&gt; &amp; co (MCAT)");
    expect(text).toContain(`<code>${addr(1)}</code>`);
    expect(text).toContain("Launched: 2026-12-15 10:05 UTC");
    expect(text).toContain("Creator's launch behavior: some unusual patterns");
    expect(text).toContain("• Supply bought by early buyers linked to the creator: 3 of 5 launches");
    expect(text).not.toContain("Creator's first buy");
    expect(text).toContain("not financial advice");
    expect(text).not.toMatch(FORBIDDEN);
    expect(text).not.toContain("Partial result");
    expect(text.length).toBeLessThan(4096);
  });
  it("handles a token without a name, a partial result and very long names", () => {
    expect(formatAlert({ ...FACTS, name: null, symbol: null })).toContain("Unnamed token");
    expect(formatAlert({ ...FACTS, status: "partial" })).toContain("Partial result");
    expect(formatAlert({ ...FACTS, name: "x".repeat(5000), symbol: "y".repeat(5000) }).length).toBeLessThan(4096);
  });
  it("keeps addresses and URLs out of log lines", () => {
    expect(redact(`failed for ${addr(5)} at https://rpc.example/key`)).toBe("failed for 0x… at [url]");
  });
});

// ---- runAlerts -----------------------------------------------------------------------------------------------

type Launch = { txHash: string; timeMs: number; found: LaunchFound; label?: string; fail?: number };

function harness(launches: Launch[], opts: { budget?: number; cuPerCheck?: number; clockStepMs?: number } = {}) {
  const store = createMemoryStore();
  const sent: string[] = [];
  const logs: string[] = [];
  const failsLeft = new Map(launches.map((l) => [l.txHash, l.fail ?? 0]));
  let cu = 0;
  let clock = NOW;
  const deps: RunDeps = {
    store,
    dailyCuBudget: opts.budget ?? 1_000_000,
    now: () => (clock += opts.clockStepMs ?? 0),
    log: (l) => logs.push(l),
    cuUsed: () => cu,
    discover: async () => launches.map((l) => ({ txHash: l.txHash, timeMs: l.timeMs })),
    launch: async (h) => {
      const l = launches.find((x) => x.txHash === h)!;
      const left = failsLeft.get(h)!;
      if (left > 0) {
        failsLeft.set(h, left - 1);
        throw new Error("RPC timeout");
      }
      return l.found;
    },
    assess: async (_creator, h): Promise<Assessment> => {
      cu += opts.cuPerCheck ?? 500;
      const l = launches.find((x) => x.txHash === h)!;
      return { ...FACTS, label: l.label ?? "no unusual patterns observed" };
    },
    tokenMeta: async () => ({ name: "Tok", symbol: "TOK" }),
    send: async (html) => void sent.push(html),
  };
  return { deps, store, sent, logs, setClock: (ms: number) => (clock = ms) };
}

const launch = (n: number, minutesAgo: number, label?: string, extra: Partial<Launch> = {}): Launch => ({
  txHash: hash(n),
  timeMs: NOW - minutesAgo * 60_000,
  found: { kind: "launch", token: addr(n), creator: addr(100 + n) },
  label,
  ...extra,
});

describe("one alert run", () => {
  it("posts only unusual launches, marks every launch checked and moves the cursor", async () => {
    const h = harness([launch(1, 100, "some unusual patterns"), launch(2, 90), launch(3, 80, "unusual patterns in the only launch checked"), launch(4, 20)]);
    const r = await runAlerts(h.deps);
    expect(r).toMatchObject({ status: "done", due: 3, checked: 3, alerted: 2 });
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0]).toContain(addr(1));
    expect(h.store.data.get(KEYS.seen(hash(2)))).toBe("1");
    expect(h.store.data.has(KEYS.seen(hash(4)))).toBe(false);
    expect(h.store.data.get(KEYS.cursor)).toBe(new Date(NOW - ALERT_MIN_AGE_MS - INDEX_LAG_MARGIN_MS).toISOString());
    expect(h.store.data.has(KEYS.lock)).toBe(false);
    expect(h.store.data.get(KEYS.cu("2026-12-15"))).toBe("1500");
  });

  it("never posts the same launch twice across runs", async () => {
    const h = harness([launch(1, 65, "some unusual patterns")]);
    await runAlerts(h.deps);
    await runAlerts(h.deps);
    h.setClock(NOW + 5 * 60_000);
    await runAlerts(h.deps);
    expect(h.sent).toHaveLength(1);
  });

  it("does nothing while another run holds the lock", async () => {
    const h = harness([launch(1, 90, "some unusual patterns")]);
    await h.store.set(KEYS.lock, "1");
    expect(await runAlerts(h.deps)).toEqual({ status: "busy" });
    expect(h.sent).toHaveLength(0);
  });

  it("skips transactions that are not launches", async () => {
    const h = harness([launch(1, 90, "some unusual patterns", { found: { kind: "not-launch" } })]);
    expect(await runAlerts(h.deps)).toMatchObject({ checked: 1, notLaunches: 1, alerted: 0 });
  });

  it("retries a failed launch on the next run, then skips it after the last attempt", async () => {
    const h = harness([launch(1, 100, "some unusual patterns", { fail: 99 }), launch(2, 90, "some unusual patterns")]);
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      expect(await runAlerts(h.deps)).toMatchObject({ status: "stopped-early", failed: 1, checked: 0 });
    }
    expect(h.sent).toHaveLength(0);
    expect(await runAlerts(h.deps)).toMatchObject({ skippedAfterFailures: 1, checked: 1, alerted: 1 });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toContain(addr(2));
  });

  it("a launch that fails once is checked and posted on the next run", async () => {
    const h = harness([launch(1, 100, "some unusual patterns", { fail: 1 })]);
    await runAlerts(h.deps);
    expect(h.sent).toHaveLength(0);
    await runAlerts(h.deps);
    expect(h.sent).toHaveLength(1);
  });

  it("stops at the per-run limit and continues where it stopped", async () => {
    const many = Array.from({ length: MAX_LAUNCHES_PER_RUN + 5 }, (_, i) => launch(i + 1, 170 - i, "some unusual patterns"));
    const h = harness(many);
    expect(await runAlerts(h.deps)).toMatchObject({ status: "stopped-early", checked: MAX_LAUNCHES_PER_RUN, stopReason: "per-run limit" });
    expect(await runAlerts(h.deps)).toMatchObject({ status: "done", checked: 5 });
    expect(h.sent).toHaveLength(MAX_LAUNCHES_PER_RUN + 5);
    expect(new Set(h.sent).size).toBe(h.sent.length);
  });

  it("stops at the run's time limit", async () => {
    const h = harness([launch(1, 100), launch(2, 90)], { clockStepMs: 30_000 });
    expect(await runAlerts(h.deps)).toMatchObject({ status: "stopped-early", stopReason: "time limit" });
  });

  it("respects the daily compute-unit ceiling", async () => {
    const h = harness([launch(1, 100), launch(2, 90), launch(3, 80)], { budget: 1000, cuPerCheck: 600 });
    expect(await runAlerts(h.deps)).toMatchObject({ status: "stopped-early", checked: 2, stopReason: "daily compute-unit ceiling" });
    expect(await runAlerts(h.deps)).toMatchObject({ status: "paused" });
  });

  it("a failed post is retried, not lost", async () => {
    const h = harness([launch(1, 100, "some unusual patterns")]);
    const realSend = h.deps.send;
    let first = true;
    h.deps.send = async (html) => {
      if (first) {
        first = false;
        throw new Error("Telegram refused the message (HTTP 429).");
      }
      await realSend(html);
    };
    await runAlerts(h.deps);
    expect(h.sent).toHaveLength(0);
    await runAlerts(h.deps);
    expect(h.sent).toHaveLength(1);
  });
});

describe("REST store", () => {
  it("sends Redis commands with the token and never leaks it in errors", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const store = createRestStore("https://db.upstash.io", "secret-token", async (url, init) => {
      calls.push({ url, init });
      const cmd = JSON.parse(String(init.body)) as string[];
      if (cmd[0] === "GET") return Response.json({ result: "v" });
      if (cmd[0] === "SET") return Response.json({ result: cmd.includes("NX") ? null : "OK" });
      return Response.json({ result: 3 });
    });
    expect(await store.get("k")).toBe("v");
    expect(await store.set("k", "v", { exSeconds: 60 })).toBe(true);
    expect(await store.set("k", "v", { nx: true })).toBe(false);
    expect(await store.incrBy("k", 2.4, 100)).toBe(3);
    expect(JSON.parse(String(calls[1].init.body))).toEqual(["SET", "k", "v", "EX", "60"]);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer secret-token");

    const failing = createRestStore("https://db.upstash.io", "secret-token", async () => Response.json({ error: "WRONGPASS" }, { status: 401 }));
    await expect(failing.get("k")).rejects.toThrow("HTTP 401");
    await expect(failing.get("k")).rejects.not.toThrow(/secret-token|upstash/);
  });
});

describe("alert run cost limits", () => {
  it("skips first-time creators with a free explorer count and measures only a few recent launches", async () => {
    const { readFileSync } = await import("node:fs");
    const logic = await import("@/lib/alerts/logic");
    expect(logic.ALERT_MIN_CREATOR_LAUNCHES).toBe(2);
    expect(logic.ALERT_RECENT_LAUNCHES).toBe(3);
    const live = readFileSync("lib/alerts/live.ts", "utf8");
    expect(live).toMatch(/findViaExplorerTxlist\(getAddress\(creator\)\)/);
    expect(live).toMatch(/pre\.found\.length < ALERT_MIN_CREATOR_LAUNCHES/);
    expect(live).toMatch(/getCreatorBehavior\(creator, opts\)/);
  });
});

// ---- Watchlists ----------------------------------------------------------------------------------------------

describe("watchlist messages in the alert run", () => {
  function withWatch(launches: Launch[], followers: Record<string, string[]>, opts: { failNotify?: boolean; refuse?: string[] } = {}) {
    const h = harness(launches);
    const dms: { owner: string; html: string }[] = [];
    const noted: string[] = [];
    h.deps.watch = {
      watchers: async (creator) => followers[creator.toLowerCase()] ?? [],
      noteLaunch: async (creator) => void noted.push(creator),
      notify: async (owner, html) => {
        if (opts.failNotify) throw new Error("Telegram could not be reached.");
        if (opts.refuse?.includes(owner)) return false;
        dms.push({ owner, html });
        return true;
      },
    };
    return { ...h, dms, noted };
  }

  it("messages every follower of the creator, quiet launches included, without posting quiet ones to the channel", async () => {
    const h = withWatch([launch(1, 90), launch(2, 80)], { [addr(101)]: ["0xowner1", "0xowner2"] }, { refuse: ["0xowner2"] });
    const r = await runAlerts(h.deps);
    expect(r).toMatchObject({ status: "done", checked: 2, alerted: 0, watchAlerts: 1 });
    expect(h.sent).toHaveLength(0);
    expect(h.dms).toHaveLength(1);
    expect(h.dms[0].html).toContain("A wallet you follow launched a token");
    expect(h.dms[0].html).toContain(addr(1));
    expect(h.noted).toEqual([addr(101)]);
  });

  it("never lets a failed message stop the run", async () => {
    const h = withWatch([launch(1, 90, "some unusual patterns")], { [addr(101)]: ["0xowner1"] }, { failNotify: true });
    const r = await runAlerts(h.deps);
    expect(r).toMatchObject({ status: "done", checked: 1, alerted: 1, watchAlerts: 0 });
    expect(h.logs.join("\n")).toContain("watchlist message could not be sent");
  });

  it("words the follower's message neutrally, also for a creator that was not assessed", () => {
    const assessed = formatWatchAlert({ ...FACTS, name: "Moon <Cat>", symbol: "MCAT", token: addr(1), creator: addr(2), launchedAtMs: NOW });
    expect(assessed).toContain("Moon &lt;Cat&gt; (MCAT)");
    expect(assessed).toContain(`https://www.pionagent.xyz/wallet/${addr(2)}`);
    const first = formatWatchAlert({ ...FACTS, launchesMeasured: 0, launchesConfirmed: 1, name: null, symbol: null, token: addr(1), creator: addr(2), launchedAtMs: NOW });
    expect(first).toContain("not assessed (1 launch on Pons found");
    for (const x of [assessed, first]) expect(x).not.toMatch(/scam|rug|fraud|risky|high risk/i);
  });
});

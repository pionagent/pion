import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addUsage,
  buildReport,
  capAllowsRecord,
  countRecorded,
  emptyForwardState,
  emptyUsage,
  FORBIDDEN_WORDS,
  forwardOutcome,
  intSetting,
  isDueForMeasure,
  localDay,
  MAX_MEASURE_ATTEMPTS,
  monthCu,
  PREREGISTRATION,
  preregistrationHash,
  recordWindow,
  selectCandidates,
  type Candidate,
  type ForwardOutcome,
  type ForwardRecord,
  type ForwardState,
  type OutcomeInput,
} from "@/lib/forward/forward";
import { installRpcMeter, MeterStop } from "@/lib/forward/rpc-meter";

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 12, 15, 0, 0); // local time: the daily cap is per local day
const at = (msBeforeNow: number, base = NOW) => new Date(base.getTime() - msBeforeNow).toISOString();
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const cand = (n: number, msBeforeNow: number, base = NOW): Candidate => ({ txHash: hash(n), block: 1_000_000 - Math.round(msBeforeNow / 1000), time: at(msBeforeNow, base), from: "0xabc", kind: "direct" });

// ---- Cursor ------------------------------------------------------------------------------------------------

describe("record window and cursor", () => {
  it("on the first run looks back one day before the cutoff (now minus one hour)", () => {
    const w = recordWindow(emptyForwardState(), NOW);
    expect(w.cutoffMs).toBe(NOW.getTime() - HOUR);
    expect(w.startMs).toBe(NOW.getTime() - HOUR - DAY);
  });

  it("queues launches in the window, leaves launches younger than one hour for later, and moves the cursor to the cutoff", () => {
    const found = [cand(1, 30 * 60 * 1000), cand(2, 2 * HOUR), cand(3, 10 * HOUR), cand(4, 30 * HOUR)];
    const r = selectCandidates(emptyForwardState(), found, { now: NOW, maxPerDay: 100, known: new Set() });
    expect(r.added.map((c) => c.txHash)).toEqual([hash(2), hash(3)]); // 1 is too young, 4 is before the window
    expect(r.state.cursorTime).toBe(at(HOUR));
    expect(r.state.pending.map((p) => p.attempts)).toEqual([0, 0]);

    // Two hours later the young launch is in the next window; the old ones are not seen again.
    const later = new Date(NOW.getTime() + 2 * HOUR);
    const next = selectCandidates({ ...r.state, pending: [] }, found, { now: later, maxPerDay: 100, known: new Set([hash(2), hash(3)]) });
    expect(next.added.map((c) => c.txHash)).toEqual([hash(1)]);
    expect(next.windowStart).toBe(r.state.cursorTime);
  });

  it("includes a launch exactly at the cutoff and excludes one exactly at the window start", () => {
    const state: ForwardState = { ...emptyForwardState(), cursorTime: at(5 * HOUR) };
    const r = selectCandidates(state, [cand(1, HOUR), cand(2, 5 * HOUR)], { now: NOW, maxPerDay: 100, known: new Set() });
    expect(r.added.map((c) => c.txHash)).toEqual([hash(1)]);
  });

  it("never moves the cursor backwards", () => {
    const future = at(-5 * HOUR);
    const r = selectCandidates({ ...emptyForwardState(), cursorTime: future }, [cand(1, 2 * HOUR)], { now: NOW, maxPerDay: 100, known: new Set() });
    expect(r.state.cursorTime).toBe(future);
    expect(r.added).toEqual([]);
  });
});

// ---- Daily cap -------------------------------------------------------------------------------------------

describe("daily cap", () => {
  const many = Array.from({ length: 150 }, (_, i) => cand(i + 1, HOUR + (i + 1) * 60 * 1000)); // newest: 1

  it("keeps the newest launches up to the cap and skips the rest of the window", () => {
    const r = selectCandidates(emptyForwardState(), many, { now: NOW, maxPerDay: 100, known: new Set() });
    expect(r.added).toHaveLength(100);
    expect(r.added[0].txHash).toBe(hash(1));
    expect(r.added[99].txHash).toBe(hash(100));
    expect(r.skippedByCap).toBe(50);
  });

  it("counts records already made today and pending launches against the cap", () => {
    let state = emptyForwardState();
    for (let i = 0; i < 30; i++) state = countRecorded(state, NOW);
    state = { ...state, pending: [{ ...cand(999, 2 * HOUR), attempts: 0 }] };
    const r = selectCandidates(state, many, { now: NOW, maxPerDay: 100, known: new Set() });
    expect(r.added).toHaveLength(69);
    expect(capAllowsRecord(state, NOW, 30)).toBe(false);
    expect(capAllowsRecord(state, NOW, 31)).toBe(true);
  });

  it("starts again on the next local day", () => {
    let state = emptyForwardState();
    for (let i = 0; i < 100; i++) state = countRecorded(state, NOW);
    expect(capAllowsRecord(state, NOW, 100)).toBe(false);
    const tomorrow = new Date(2026, 11, 13, 0, 5, 0);
    expect(localDay(tomorrow)).toBe("2026-12-13");
    expect(capAllowsRecord(state, tomorrow, 100)).toBe(true);
    expect(state.recordedPerDay).toEqual({ "2026-12-12": 100 });
  });
});

// ---- Idempotency -------------------------------------------------------------------------------------------

describe("idempotency", () => {
  it("never queues a launch twice: known, pending and duplicate rows are ignored", () => {
    const state: ForwardState = { ...emptyForwardState(), pending: [{ ...cand(2, 2 * HOUR), attempts: 1 }] };
    const found = [cand(1, 2 * HOUR), { ...cand(1, 2 * HOUR), txHash: hash(1).toUpperCase().replace("0X", "0x") }, cand(2, 2 * HOUR), cand(3, 3 * HOUR)];
    const r = selectCandidates(state, found, { now: NOW, maxPerDay: 100, known: new Set([hash(3)]) });
    expect(r.added.map((c) => c.txHash)).toEqual([hash(1)]);
    expect(r.state.pending.map((p) => p.txHash)).toEqual([hash(2), hash(1)]);
  });

  it("running the same selection again adds nothing", () => {
    const found = [cand(1, 2 * HOUR), cand(2, 3 * HOUR)];
    const first = selectCandidates(emptyForwardState(), found, { now: NOW, maxPerDay: 100, known: new Set() });
    const again = selectCandidates(first.state, found, { now: NOW, maxPerDay: 100, known: new Set() });
    expect(again.added).toEqual([]);
    expect(again.state.pending).toEqual(first.state.pending);
  });

  describe("record file", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "pion-forward-"));
      process.env.PION_CACHE_DIR = dir;
      vi.resetModules();
    });
    afterEach(() => {
      delete process.env.PION_CACHE_DIR;
      rmSync(dir, { recursive: true, force: true });
    });

    it("appends each launch once and never rewrites earlier records", async () => {
      const files = await import("@/lib/forward/files");
      expect(files.appendRecord(record(1, "no unusual patterns observed"))).toBe(true);
      const before = readFileSync(path.join(dir, "forward", "records.jsonl"), "utf8");
      expect(files.appendRecord({ ...record(1, "some unusual patterns") })).toBe(false);
      expect(files.appendRecord(record(2, "some unusual patterns"))).toBe(true);
      const after = readFileSync(path.join(dir, "forward", "records.jsonl"), "utf8");
      expect(after.startsWith(before)).toBe(true);
      expect(files.readRecords().map((r) => r.assessment.label)).toEqual(["no unusual patterns observed", "some unusual patterns"]);
    });

    it("survives a record line cut off by a crash", async () => {
      const files = await import("@/lib/forward/files");
      files.appendRecord(record(1, "no unusual patterns observed"));
      appendFileSync(path.join(dir, "forward", "records.jsonl"), '{"schema":1,"txHash":"0x');
      expect(files.readRecords()).toHaveLength(1);
      expect(files.appendRecord(record(2, "no unusual patterns observed"))).toBe(true);
      expect(files.readRecords().map((r) => r.txHash)).toEqual([hash(1), hash(2)]);
    });

    it("keeps state, outcomes and usage in separate files", async () => {
      const files = await import("@/lib/forward/files");
      expect(files.readState()).toEqual(emptyForwardState());
      files.writeState({ ...emptyForwardState(), cursorTime: at(HOUR) });
      files.writeOutcomes({ [hash(1)]: measured(-10, -5) });
      files.writeUsage(addUsage(emptyUsage(), NOW, "record", 100, 2, "ok"));
      expect(files.readState().cursorTime).toBe(at(HOUR));
      expect(Object.keys(files.readOutcomes())).toEqual([hash(1)]);
      expect(files.readUsage().months["2026-12"].cu).toBe(100);
      expect(files.readRecords()).toEqual([]);
    });
  });
});

// ---- Measuring -------------------------------------------------------------------------------------------

function record(n: number, label: string, patterns: string[] | null = []): ForwardRecord {
  return {
    schema: 1,
    txHash: hash(n),
    token: `0x${n.toString(16).padStart(40, "0")}`,
    creator: "0xabc",
    launcherCaller: null,
    discovery: "direct",
    launchedAt: at(8 * DAY + HOUR),
    recordedAt: at(8 * DAY),
    configVersion: "2026-12-11.3",
    assessment: { label, points: 0, confidence: "low", status: "complete", launchesSelected: 1, launchesMeasured: 1 },
    rules: [],
    thisLaunch: patterns === null ? null : { status: "measured", patterns: patterns.map((rule) => ({ rule, value: 30, closeToThreshold: false })) },
  };
}
function measured(fall: number, change: number): ForwardOutcome {
  return { status: "measured", measuredAt: NOW.toISOString(), attempts: 1, peak7dMultiple: 2, minutesToPeak7d: 3, price1hMultiple: 1.5, price7dMultiple: 1, fallFromPeak7dPct: fall, change1hTo7dPct: change, transfers: 10 };
}

describe("7-day eligibility", () => {
  const rec = (recordedMsAgo: number, launchedMsAgo = recordedMsAgo + HOUR) => ({ recordedAt: at(recordedMsAgo), launchedAt: at(launchedMsAgo) });

  it("is due once the record is at least 7 days old", () => {
    expect(isDueForMeasure(rec(7 * DAY - 60_000), undefined, NOW)).toBe(false);
    expect(isDueForMeasure(rec(7 * DAY), undefined, NOW)).toBe(true);
    expect(isDueForMeasure(rec(30 * DAY), undefined, NOW)).toBe(true);
  });

  it("also needs the launch itself to be 7 days old", () => {
    expect(isDueForMeasure({ recordedAt: at(8 * DAY), launchedAt: at(6 * DAY) }, undefined, NOW)).toBe(false);
  });

  it("is not due again once measured, or once 'not fully read' is final; retried otherwise", () => {
    const old = rec(8 * DAY);
    expect(isDueForMeasure(old, measured(-10, -10), NOW)).toBe(false);
    expect(isDueForMeasure(old, { status: "not fully read", measuredAt: "", attempts: 1, reason: "x", final: false }, NOW)).toBe(true);
    expect(isDueForMeasure(old, { status: "not fully read", measuredAt: "", attempts: 10, reason: "x", final: true }, NOW)).toBe(false);
  });
});

describe("pre-registered metrics from a token outcome", () => {
  const input = (over: Partial<OutcomeInput> = {}, h7: Partial<OutcomeInput["price"]["horizons"][number]> = {}): OutcomeInput => ({
    status: "complete",
    price: {
      check: { status: "agrees" },
      horizons: [
        { id: "1h", status: "sampled", multiple: 2, peakSoFarMultiple: 4, minutesToPeakSoFar: 3 },
        { id: "6h", status: "sampled", multiple: 1.5, peakSoFarMultiple: 4, minutesToPeakSoFar: 3 },
        { id: "24h", status: "sampled", multiple: 1.2, peakSoFarMultiple: 4, minutesToPeakSoFar: 3 },
        { id: "7d", status: "sampled", multiple: 1, peakSoFarMultiple: 5, minutesToPeakSoFar: 600, ...h7 },
      ],
    },
    coverage: { transfersApplied: 50, readToChainHead: true },
    ...over,
  });

  it("uses the 7-day peak, the day-7 price and the 1-hour price", () => {
    const o = forwardOutcome(input(), undefined, NOW);
    expect(o).toMatchObject({ status: "measured", peak7dMultiple: 5, minutesToPeak7d: 600, price1hMultiple: 2, price7dMultiple: 1, fallFromPeak7dPct: -80, change1hTo7dPct: -50, attempts: 1 });
  });

  it("marks incomplete reads, price mismatches and missing samples as not fully read, final after the last attempt", () => {
    const partialRead = forwardOutcome(input({ coverage: { transfersApplied: 5000, readToChainHead: false } }), undefined, NOW);
    expect(partialRead).toMatchObject({ status: "not fully read", final: false, attempts: 1 });
    expect(forwardOutcome(input({ price: { ...input().price, check: { status: "differs" } } }), undefined, NOW)).toMatchObject({ status: "not fully read" });
    expect(forwardOutcome(input({}, { status: "not reached yet", multiple: null }), undefined, NOW)).toMatchObject({ status: "not fully read" });
    expect(forwardOutcome(input({}, { peakSoFarMultiple: null }), undefined, NOW)).toMatchObject({ status: "not fully read" });
    const prev: ForwardOutcome = { status: "not fully read", measuredAt: "", attempts: MAX_MEASURE_ATTEMPTS - 1, reason: "x", final: false };
    expect(forwardOutcome(input({ coverage: { transfersApplied: 1, readToChainHead: false } }), prev, NOW)).toMatchObject({ final: true, attempts: MAX_MEASURE_ATTEMPTS });
  });
});

// ---- Usage and settings --------------------------------------------------------------------------------------

describe("usage and settings", () => {
  it("keeps a running CU total per local month", () => {
    let u = addUsage(emptyUsage(), NOW, "record", 1000, 10, "a");
    u = addUsage(u, NOW, "measure", 500, 5, "b");
    expect(monthCu(u, NOW)).toBe(1500);
    expect(monthCu(u, NOW, 200)).toBe(1700);
    expect(monthCu(u, new Date(2027, 0, 2))).toBe(0);
    expect(u.months["2026-12"]).toEqual({ cu: 1500, calls: 15, runs: 2 });
    expect(u.runs.map((r) => r.command)).toEqual(["record", "measure"]);
  });

  it("reads positive whole numbers from the environment, else the default", () => {
    expect(intSetting(undefined, 100, "X")).toEqual({ value: 100, note: null });
    expect(intSetting("250", 100, "X").value).toBe(250);
    expect(intSetting("6,000,000", 1, "X").value).toBe(6_000_000);
    expect(intSetting("-3", 100, "X")).toMatchObject({ value: 100 });
    expect(intSetting("abc", 100, "X").note).toContain("X");
  });
});

describe("RPC meter", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const body = (method: string) => ({ method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }) });

  it("counts CU per method and stops at the run's ceiling", async () => {
    globalThis.fetch = (async () => Response.json({ result: "0x1" })) as typeof fetch;
    const meter = installRpcMeter({ cuCeiling: 60, cuPerSecond: 10_000 });
    await fetch("http://rpc.invalid", body("eth_call"));
    await fetch("http://rpc.invalid", body("eth_call"));
    await expect(fetch("http://rpc.invalid", body("eth_call"))).rejects.toBeInstanceOf(MeterStop);
    expect(meter).toMatchObject({ calls: 2, cu: 52 });
    expect(meter.stopReason).toContain("budget");
    meter.uninstall();
  });

  it("stops on a quota answer without retrying, and never puts the URL in the reason", async () => {
    let n = 0;
    globalThis.fetch = (async () => (n++, new Response("Monthly capacity limit exceeded", { status: 429 }))) as typeof fetch;
    const meter = installRpcMeter({ cuCeiling: 1e9, cuPerSecond: 10_000 });
    await expect(fetch("https://rpc.invalid/v2/SECRETKEY123456789", body("eth_call"))).rejects.toBeInstanceOf(MeterStop);
    expect(n).toBe(1);
    expect(meter.stopReason).toContain("quota");
    expect(meter.stopReason).not.toContain("SECRETKEY");
    meter.uninstall();
  });
});

// ---- Report and pre-registration -------------------------------------------------------------------------------

describe("report", () => {
  it("pins the pre-registration text: it must never change", () => {
    expect(preregistrationHash()).toBe("14fd887f8846f888f1749573e74b945b925f224f1aa1cfab923a79f0ffed039b");
    expect(PREREGISTRATION).toContain("more than 50% and by more than 90%");
    expect(PREREGISTRATION).toContain("Change from 1 hour to day 7");
  });

  it("the committed docs/forward-test.md contains the pre-registration verbatim", () => {
    const doc = readFileSync(path.join(process.cwd(), "docs", "forward-test.md"), "utf8").replace(/\r\n/g, "\n");
    expect(doc).toContain(PREREGISTRATION);
    expect(doc).toContain(preregistrationHash());
  });

  it("says the sample is too small below 30 measured launches per group", () => {
    const records = [record(1, "no unusual patterns observed"), record(2, "some unusual patterns", ["earlyBuyerSupply"])];
    const text = buildReport(records, { [hash(1)]: measured(-95, -60) }, NOW);
    expect(text).toContain("The sample is too small to conclude anything");
    expect(text).toContain('"some unusual patterns" (0 measured)');
    expect(text).toContain("observational");
    expect(text).toContain("intent");
  });

  it("counts, medians, thresholds and not-fully-read launches per group", () => {
    const records = Array.from({ length: 32 }, (_, i) => record(i + 1, "no unusual patterns observed"));
    const outcomes: Record<string, ForwardOutcome> = {};
    for (let i = 0; i < 30; i++) outcomes[hash(i + 1)] = measured(i < 3 ? -95 : i < 10 ? -60 : -10, i < 1 ? -91 : -20);
    outcomes[hash(31)] = { status: "not fully read", measuredAt: "", attempts: 1, reason: "x", final: false };
    const text = buildReport(records, outcomes, NOW);
    const row = text.split("\n").find((l) => l.startsWith("| no unusual patterns observed"))!;
    expect(row).toBe("| no unusual patterns observed | 32 | 30 | 1 | 1 | ×2.00 | 3.0 | -10.0% | 10 (33%) | 3 (10%) | -20.0% | 1 (3%) | 1 (3%) |");
    expect(text).toContain("Every group has at least 30 measured launches.");
    expect(text).toContain("Not fully read: 1.");
  });

  it("uses neutral words only, with or without data", () => {
    const records = [record(1, "several unusual patterns", ["linkedToCreatorSupply"]), record(2, "no unusual patterns observed", null)];
    for (const text of [buildReport([], {}, NOW), buildReport(records, { [hash(1)]: measured(-99, -98) }, NOW)]) {
      expect(text.match(FORBIDDEN_WORDS)?.[0]).toBeUndefined();
    }
  });
});

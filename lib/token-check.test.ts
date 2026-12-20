import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { TokenReportSkeleton } from "@/app/[lang]/token/[address]/token-report";
import { CU_PER_METHOD } from "@/lib/forward/rpc-meter";
import { activeBarItem, activeRailItem, RAIL_GROUPS } from "@/lib/rail";
import { LINK_GROUPS, NAV } from "@/lib/site";
import type { ParsedRow } from "@/lib/tools/early-buyers-parse";
import { createCuBudget, DAILY_TOKEN_CU_CEILING, MAX_CU_PER_CHECK, TOKEN_CU_PER_METHOD, TokenChecksPausedError } from "@/lib/tools/token-budget";
import {
  activitySeries,
  applyReplay,
  crossCheck,
  DEAD,
  emptyReplay,
  holderLabels,
  OUTSIDE_POOL_MIN_PCT_OF_SUPPLY,
  isPartial,
  kindFromCode,
  partialLine,
  pct,
  replayedSupply,
  reportPath,
  summarizeHolders,
  ZERO,
} from "@/lib/tools/token-check-parse";
import { HOME, LAYOUT, TOKEN, TOKEN_HERO } from "@/lib/ui/strings";
import { holdersHeadline } from "@/lib/ui/token-headline";
import { formatShare } from "@/lib/ui/format";
import { shareOfSupplyText } from "@/app/[lang]/token/[address]/token-report";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const addr = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const POOL = addr(0x1000);
const LAUNCHER = addr(0x2000);
const ROUTER = addr(0x3000);
const [ALICE, BOB, CAROL] = [addr(0xa1), addr(0xb2), addr(0xc3)];
const LABELS = holderLabels({ poolManager: POOL, launcher: LAUNCHER, routers: [ROUTER] });
const LAUNCH = "2026-12-01T10:00:00Z";
const E18 = BigInt(10) ** BigInt(18);
const SUPPLY = BigInt(1_000_000_000) * E18;

let li = 0;
const row = (block: number, time: string, from: Address, to: Address, amount: bigint): ParsedRow => ({
  txHash: `0x${block.toString(16).padStart(64, "0")}`,
  block,
  logIndex: li++,
  time,
  from,
  to,
  amountRaw: amount,
});

/** A launch (mint to the pool), two buys, a sell back to the pool, a transfer and a burn. */
function history(): ParsedRow[] {
  li = 0;
  return [
    row(100, "2026-12-01T10:00:00Z", ZERO as Address, POOL, SUPPLY),
    row(100, "2026-12-01T10:00:00Z", POOL, ALICE, BigInt(300_000_000) * E18),
    row(101, "2026-12-01T10:20:00Z", POOL, BOB, BigInt(100_000_000) * E18),
    row(102, "2026-12-01T11:05:00Z", ALICE, POOL, BigInt(50_000_000) * E18),
    row(103, "2026-12-02T09:00:00Z", BOB, CAROL, BigInt(40_000_000) * E18),
    row(104, "2026-12-05T09:00:00Z", CAROL, DEAD as Address, BigInt(10_000_000) * E18),
  ];
}

describe("replay", () => {
  it("rebuilds every balance from the transfers", () => {
    const s = applyReplay(emptyReplay(100), history(), { complete: true, launchedAt: LAUNCH });
    expect(s.cursorBlock).toBe(104);
    expect(s.transfersApplied).toBe(6);
    expect(s.balances[ALICE.toLowerCase()]).toBe((BigInt(250_000_000) * E18).toString());
    expect(s.balances[BOB.toLowerCase()]).toBe((BigInt(60_000_000) * E18).toString());
    expect(s.balances[CAROL.toLowerCase()]).toBe((BigInt(30_000_000) * E18).toString());
    expect(s.balances[POOL.toLowerCase()]).toBe((BigInt(650_000_000) * E18).toString());
    expect(s.balances[DEAD]).toBe((BigInt(10_000_000) * E18).toString());
    expect(s.balances[ZERO]).toBeUndefined();
    expect(replayedSupply(s)).toBe(SUPPLY);
    expect(s.lastTransferAt).toBe("2026-12-05T09:00:00Z");
  });

  it("holds back the last block when the read stopped early, and continuing gives the same result", () => {
    const rows = history();
    const part = applyReplay(emptyReplay(100), rows.slice(0, 4), { complete: false, launchedAt: LAUNCH });
    expect(part.cursorBlock).toBe(101);
    expect(part.transfersApplied).toBe(3);
    const cont = applyReplay(part, rows, { complete: true, launchedAt: LAUNCH });
    const once = applyReplay(emptyReplay(100), rows, { complete: true, launchedAt: LAUNCH });
    expect(cont).toEqual(once);
  });

  it("counts transfers and distinct addresses by hour (first 72 hours) and by day", () => {
    const s = applyReplay(emptyReplay(100), history(), { complete: true, launchedAt: LAUNCH });
    const { hours, days } = activitySeries(s);
    expect(hours).toEqual([
      { key: "2026-12-01T10:00Z", transfers: 3, addresses: 3 },
      { key: "2026-12-01T11:00Z", transfers: 1, addresses: 2 },
      { key: "2026-12-02T09:00Z", transfers: 1, addresses: 2 },
    ]);
    // The burn on 5 December is more than 72 hours after the launch: daily only.
    expect(days).toEqual([
      { key: "2026-12-01", transfers: 4, addresses: 3 },
      { key: "2026-12-02", transfers: 1, addresses: 2 },
      { key: "2026-12-05", transfers: 1, addresses: 2 },
    ]);
  });
});

describe("holders and concentration", () => {
  const s = applyReplay(emptyReplay(100), history(), { complete: true, launchedAt: LAUNCH });

  it("labels the pool, launcher, routers, zero and burn addresses", () => {
    expect(LABELS[POOL.toLowerCase()]).toBe("Uniswap v4 pool (PoolManager)");
    expect(LABELS[LAUNCHER.toLowerCase()]).toBe("Pons router");
    expect(LABELS[ROUTER.toLowerCase()]).toBe("Uniswap router");
    expect(LABELS[ZERO]).toBe("Zero address (burned)");
    expect(LABELS[DEAD]).toBe("Burn address");
  });

  it("leaves labelled addresses out of the holder count and the top-10 share", () => {
    const h = summarizeHolders(s, SUPPLY, LABELS);
    expect(h.holderCount).toBe(3);
    expect(h.top.map((x) => x.label ?? x.address)).toEqual(["Uniswap v4 pool (PoolManager)", ALICE.toLowerCase(), BOB.toLowerCase(), CAROL.toLowerCase(), "Burn address"]);
    // Outside the pool and the burn address: 340M; Alice, Bob and Carol hold all of it.
    expect(h.outsidePoolRaw).toBe(BigInt(340_000_000) * E18);
    expect(h.topNPctOutsidePool).toBe(100);
    expect(h.top[1].pctOfSupply).toBe(25);
    expect(h.checkAddresses).toHaveLength(5);
  });

  it("tokens burned to the zero address are not subtracted twice from totalSupply()", () => {
    li = 0;
    const rows = [
      row(100, "2026-12-01T10:00:00Z", ZERO as Address, POOL, SUPPLY),
      row(101, "2026-12-01T10:10:00Z", POOL, ALICE, BigInt(10) * E18),
      row(102, "2026-12-01T10:20:00Z", ALICE, ZERO as Address, BigInt(4) * E18),
    ];
    const st = applyReplay(emptyReplay(100), rows, { complete: true, launchedAt: LAUNCH });
    const supplyNow = SUPPLY - BigInt(4) * E18; // what totalSupply() reports after the burn
    expect(replayedSupply(st)).toBe(supplyNow);
    const h = summarizeHolders(st, supplyNow, LABELS);
    expect(h.outsidePoolRaw).toBe(BigInt(6) * E18);
    expect(h.topNPctOutsidePool).toBe(100);
  });

  it("percentages are exact to two decimals and null without a whole", () => {
    expect(pct(BigInt(1), BigInt(3))).toBe(33.3333);
    expect(pct(BigInt(1), BigInt(0))).toBeNull();
  });
});

describe("cross-check and partial results", () => {
  const s = applyReplay(emptyReplay(100), history(), { complete: true, launchedAt: LAUNCH });
  const bal = (x: Address) => BigInt(s.balances[x.toLowerCase()]);

  it("agrees when the contract reports the same balances and supply", () => {
    const c = crossCheck(s, { balances: { [ALICE.toLowerCase()]: bal(ALICE), [BOB.toLowerCase()]: bal(BOB) }, totalSupply: SUPPLY });
    expect(c).toEqual({ status: "agrees", checked: 3 });
    expect(isPartial(true, c)).toBe(false);
  });

  it("differs on any mismatch, which makes the result partial", () => {
    const c = crossCheck(s, { balances: { [ALICE.toLowerCase()]: bal(ALICE) + BigInt(1) }, totalSupply: SUPPLY });
    expect(c).toEqual({ status: "differs", checked: 2, mismatches: [ALICE.toLowerCase()] });
    expect(isPartial(true, c)).toBe(true);
    expect(crossCheck(s, { balances: {}, totalSupply: SUPPLY - BigInt(1) }).status).toBe("differs");
  });

  it("is not checked when nothing could be read; a replay short of the chain head is partial", () => {
    const c = crossCheck(s, { balances: { [ALICE.toLowerCase()]: null }, totalSupply: null });
    expect(c.status).toBe("not-checked");
    expect(isPartial(true, c)).toBe(false);
    expect(isPartial(false, { status: "agrees", checked: 3 })).toBe(true);
  });

  it("says how far the figures run, in the wallet report's style", () => {
    const line = partialLine(123456, "2026-12-03T08:15:00Z", 5000);
    expect(line).toMatch(/^Figures run up to block 123456 \(2026-12-03 08:15 UTC\)\./);
    expect(line).toContain("check again to continue");
    expect(line).toContain("concentration is shown once every transfer is read");
  });
});

describe("wallet or token", () => {
  it("no code or an EIP-7702 delegation is a wallet; other code is a contract", () => {
    expect(kindFromCode(undefined)).toBe("wallet");
    expect(kindFromCode("0x")).toBe("wallet");
    expect(kindFromCode(`0xef0100${"ab".repeat(20)}`)).toBe("wallet");
    expect(kindFromCode("0x6080604052")).toBe("contract");
  });

  it("the search box sends contracts to the token page and everything else to the wallet report", () => {
    expect(reportPath("contract", "0xabc")).toBe("/token/0xabc");
    expect(reportPath("wallet", "0xabc")).toBe("/wallet/0xabc");
    expect(reportPath("unknown", "0xabc")).toBe("/wallet/0xabc");
    expect(reportPath(null, "0xabc")).toBe("/wallet/0xabc");
    const form = read("app/address-form.tsx");
    expect(form).toContain("/api/address-kind/");
    expect(form).toContain("router.push(reportPath(kind, address))");
  });
});

describe("daily CU ceiling", () => {
  const memStore = () => {
    const m = new Map<string, number>();
    return { get: (k: string) => m.get(k), set: (k: string, v: number) => void m.set(k, v), flush: async () => {}, m };
  };

  it("uses the same CU per method as the forward test", () => {
    for (const [method, cu] of Object.entries(TOKEN_CU_PER_METHOD)) expect(cu, method).toBe(CU_PER_METHOD[method]);
    expect(DAILY_TOKEN_CU_CEILING).toBe(150_000);
    expect(MAX_CU_PER_CHECK).toBe(5 * 120 + 20 + 26 + 20);
  });

  it("counts per UTC day and pauses once the ceiling is reached", () => {
    let now = Date.parse("2026-12-14T23:59:00Z");
    const store = memStore();
    const b = createCuBudget({ store, ceiling: 1000, now: () => now });
    expect(b.canStart()).toBe(true);
    b.spend("alchemy_getAssetTransfers", 3);
    expect(b.used()).toBe(360);
    expect(b.canStart()).toBe(false); // 360 + 666 > 1000
    b.spend("eth_call");
    store.set("2026-12-14", 1000);
    expect(() => b.spend("eth_call")).toThrow(TokenChecksPausedError);
    now = Date.parse("2026-12-15T00:01:00Z");
    expect(b.used()).toBe(0);
    expect(b.canStart()).toBe(true);
  });

  it("the paused message is neutral and says when checks resume", () => {
    expect(new TokenChecksPausedError().message).toBe("Token checks are paused for today. They start again at 00:00 UTC.");
  });
});

describe("pages, links and navigation", () => {
  it("Check a token is in the rail's Check group and the footer's Product column", () => {
    expect(NAV.checkToken).toEqual({ href: "/token", label: "Check a token" });
    expect(RAIL_GROUPS[0].links).toContain(NAV.checkToken);
    expect(LINK_GROUPS[0].links).toContain(NAV.checkToken);
    // The example token is not listed under "Example wallets".
    expect(RAIL_GROUPS[0].sub?.links.every((l) => l.href.startsWith("/wallet/"))).toBe(true);
  });

  it("token pages count as Check in the rail and the bottom bar", () => {
    for (const p of ["/token", "/token/0xabc"]) {
      expect(activeRailItem(p, ""), p).toBe("check");
      expect(activeBarItem(p, ""), p).toBe("check");
    }
  });

  it("the launch list and the wallet report link tokens to their token page", () => {
    expect(read("app/explorer/home-explorer.tsx")).toContain("href={`/token/${r.token}`}");
    expect(read("app/[lang]/wallet/[address]/report.tsx")).toContain("href={`/token/${x.token}`}");
    expect(read("app/[lang]/page.tsx")).toContain("href={`/${e.kind}/${e.address}`}");
    expect(HOME.examples.filter((e) => e.kind === "token")).toHaveLength(1);
  });

  it("the token page scrolls to the report, shows a loading state and reuses the tab bar", () => {
    const page = read("app/[lang]/token/[address]/page.tsx");
    expect(page).toMatch(/<ScrollToReport \/>\s*<Suspense fallback=\{<TokenReportSkeleton \/>\}>/);
    const html = renderToStaticMarkup(createElement(TokenReportSkeleton));
    expect(html).toContain(`<span class="report-status" role="status">${LAYOUT.checkingToken}</span>`);
    const report = read("app/[lang]/token/[address]/token-report.tsx");
    expect(report).toContain("<ReportTabs tabs={TABS} />");
    expect(report).toContain("load.status === 404");
    expect(read("lib/tools/token-check.ts")).toContain('"This address is not a token launched on Pons."');
  });

  it("Docs and FAQ describe the token report", () => {
    const docs = read("app/page-content/docs.tsx");
    expect(docs).toContain('{ id: "docs-token", title: "Checking a token" }');
    expect(docs).toContain("shows no price and is not an assessment");
    const faq = read("app/page-content/faq.tsx");
    expect(faq).toContain('title: "Tokens"');
    expect(faq).toContain("Does a token report show a price or a rating?");
  });
});

describe("wording", () => {
  it("new strings and files use no forbidden word and show no price", () => {
    const FORBIDDEN = /scam|rug|fraud|risky/i;
    const texts = [
      JSON.stringify(TOKEN_HERO),
      JSON.stringify(TOKEN, (_k, v) => (typeof v === "function" ? String(v) : v)),
      read("lib/tools/token-check.ts"),
      read("lib/tools/token-check-parse.ts"),
      read("lib/tools/address-kind.ts"),
      read("lib/tools/token-budget.ts"),
      read("app/[lang]/token/[address]/token-report.tsx"),
      read("app/[lang]/token/page.tsx"),
    ];
    for (const t of texts) expect(t.match(FORBIDDEN)?.[0]).toBeUndefined();
    // No price or USD figure on the token page.
    expect(read("app/[lang]/token/[address]/token-report.tsx")).not.toMatch(/formatPrice|USD|priceNow|getSlot0/);
  });
});

describe("holders headline", () => {
  const units = (s: string) => {
    const [i, f = ""] = s.split(".");
    return BigInt(i) * E18 + BigInt((f + "0".repeat(18)).slice(0, 18));
  };
  const fmt = (raw: bigint) => {
    const f = (raw % E18).toString().padStart(18, "0").replace(/0+$/, "");
    return f ? `${raw / E18}.${f}` : `${raw / E18}`;
  };
  const headlineFor = (rows: ParsedRow[], supply: bigint, complete = true) => {
    const st = applyReplay(emptyReplay(100), rows, { complete: true, launchedAt: LAUNCH });
    const h = summarizeHolders(st, supply, LABELS);
    return holdersHeadline({
      complete,
      topN: 10,
      topNPctOutsidePool: h.topNPctOutsidePool,
      topNPctOfSupply: h.topNPctOfSupply,
      poolPctOfSupply: h.poolPctOfSupply,
      outsidePoolPctOfSupply: h.outsidePoolPctOfSupply,
      outsidePool: fmt(h.outsidePoolRaw),
      holderCount: h.holderCount,
    });
  };

  it("the threshold is a named 1% of the total supply", () => {
    expect(OUTSIDE_POOL_MIN_PCT_OF_SUPPLY).toBe(1);
  });

  it("below the threshold: no top-10 share, a plain line about how much is outside the pool", () => {
    li = 0;
    const rows = [
      row(100, "2026-12-01T10:00:00Z", ZERO as Address, POOL, SUPPLY),
      row(101, "2026-12-01T10:10:00Z", POOL, ALICE, units("19599.43")),
    ];
    const hl = headlineFor(rows, SUPPLY);
    expect(hl).toEqual({
      kind: "in-pool",
      text: "Almost all of the supply (99.99%) is still in the pool. Outside the pool: 19,599.43 tokens (<0.01% of supply) across 1 address.",
    });
    expect(hl.text).not.toContain("Top 10");
  });

  it("below the threshold with nothing outside the pool", () => {
    li = 0;
    const hl = headlineFor([row(100, "2026-12-01T10:00:00Z", ZERO as Address, POOL, SUPPLY)], SUPPLY);
    expect(hl).toEqual({ kind: "in-pool", text: "All of the supply (100%) is still in the pool. Nothing is held outside the pool and the labelled addresses." });
  });

  it("exactly 100% in the pool says All; just below says Almost all; Almost all never sits next to 100%", () => {
    li = 0;
    const exact = headlineFor([row(100, "t", ZERO as Address, POOL, SUPPLY)], SUPPLY);
    expect(exact.text).toBe("All of the supply (100%) is still in the pool. Nothing is held outside the pool and the labelled addresses.");
    li = 0;
    const justBelow = headlineFor([row(100, "t", ZERO as Address, POOL, SUPPLY), row(101, "t", POOL, ALICE, BigInt(1))], SUPPLY);
    expect(justBelow.text).toBe("Almost all of the supply (99.99%) is still in the pool. Outside the pool: <0.000001 tokens (<0.01% of supply) across 1 address.");
    for (const amount of [BigInt(0), BigInt(1), E18, units("159938.5"), SUPPLY / BigInt(200)]) {
      li = 0;
      const rows = [row(100, "t", ZERO as Address, POOL, SUPPLY), ...(amount > BigInt(0) ? [row(101, "t", POOL, ALICE, amount)] : [])];
      const text = headlineFor(rows, SUPPLY).text;
      expect(text, String(amount)).not.toMatch(/Almost all[^.]*100%/);
      expect(text.startsWith("All of the supply (100%)"), String(amount)).toBe(amount === BigInt(0));
    }
  });

  it("just below and at the threshold", () => {
    li = 0;
    const below = headlineFor([row(100, "t", ZERO as Address, POOL, SUPPLY), row(101, "t", POOL, ALICE, SUPPLY / BigInt(100) - BigInt(1))], SUPPLY);
    expect(below.kind).toBe("in-pool");
    li = 0;
    const at = headlineFor([row(100, "t", ZERO as Address, POOL, SUPPLY), row(101, "t", POOL, ALICE, SUPPLY / BigInt(100))], SUPPLY);
    expect(at.kind).toBe("concentration");
  });

  it("above the threshold: the top-10 headline with the share of the total supply below it", () => {
    const hl = headlineFor(history(), SUPPLY);
    expect(hl).toEqual({
      kind: "concentration",
      text: "Top 10 holders hold 100% of the supply outside the pool.",
      emphasis: "100%",
      context: "That is 34% of the total supply.",
    });
  });

  it("no figure at all until every transfer is read", () => {
    expect(headlineFor(history(), SUPPLY, false)).toEqual({ kind: "pending", text: TOKEN.noHeadline });
  });

  it("a non-zero amount outside the pool never reads as 0% of supply", () => {
    li = 0;
    const hl = headlineFor([row(100, "t", ZERO as Address, POOL, SUPPLY), row(101, "t", POOL, ALICE, BigInt(1))], SUPPLY);
    expect(hl.text).toBe("Almost all of the supply (99.99%) is still in the pool. Outside the pool: <0.000001 tokens (<0.01% of supply) across 1 address.");
  });

  it("the note under the tab bar gets the same 24px room on the wallet and token reports", () => {
    expect(read("app/globals.css")).toMatch(/\.tabs \+ \.neutral-note \{\s*margin-top: 24px;/);
    expect(read("app/[lang]/token/[address]/token-report.tsx")).toMatch(/<ReportTabs tabs=\{TABS\} \/>\s*<p className="neutral-note">/);
    expect(read("app/[lang]/wallet/[address]/report.tsx")).toMatch(/<ReportTabs \/>\s*<p className="neutral-note">/);
  });

  it("shares: half down to 2 decimals, never 100% below the whole, <0.01% for tiny non-zero, 0% only for zero", () => {
    expect(formatShare(99.984)).toBe("99.98%");
    expect(formatShare(99.985)).toBe("99.98%"); // half down
    expect(formatShare(99.9851)).toBe("99.99%");
    expect(formatShare(99.9999)).toBe("99.99%"); // just under 100%: capped, never "100%"
    expect(formatShare(99.995)).toBe("99.99%");
    expect(formatShare(100)).toBe("100%");
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(0, { nonZero: true })).toBe("<0.01%"); // a tiny balance the API floored to 0
    expect(formatShare(0.0001)).toBe("<0.01%");
    expect(formatShare(0.005)).toBe("<0.01%");
    expect(formatShare(0.0051)).toBe("0.01%");
    expect(formatShare(34)).toBe("34%");
    expect(formatShare(12.5)).toBe("12.5%");
    expect(formatShare(null)).toBe("n/a");
  });

  it("999,840,061.5 of 1,000,000,000 in the pool: 99.98% in both the headline and the table", () => {
    li = 0;
    const rows = [row(100, "t", ZERO as Address, POOL, SUPPLY), row(101, "t", POOL, ALICE, units("159938.5"))];
    const st = applyReplay(emptyReplay(100), rows, { complete: true, launchedAt: LAUNCH });
    const h = summarizeHolders(st, SUPPLY, LABELS);
    const poolRow = h.top.find((x) => x.label === "Uniswap v4 pool (PoolManager)")!;
    const tableText = shareOfSupplyText({ balance: fmt(poolRow.balanceRaw), pctOfSupply: poolRow.pctOfSupply });
    expect(tableText).toBe("99.98%");
    const hl = headlineFor(rows, SUPPLY);
    expect(hl.text).toBe("Almost all of the supply (99.98%) is still in the pool. Outside the pool: 159,938.5 tokens (0.02% of supply) across 1 address.");
    expect(hl.text).toContain(`(${tableText})`);
  });

  it("headline and table agree for the same input, including just under 100% and a tiny holder", () => {
    li = 0;
    const rows = [row(100, "t", ZERO as Address, POOL, SUPPLY), row(101, "t", POOL, ALICE, BigInt(1))];
    const st = applyReplay(emptyReplay(100), rows, { complete: true, launchedAt: LAUNCH });
    const h = summarizeHolders(st, SUPPLY, LABELS);
    const text = (a: string) => {
      const x = h.top.find((t) => t.address === a.toLowerCase())!;
      return shareOfSupplyText({ balance: fmt(x.balanceRaw), pctOfSupply: x.pctOfSupply });
    };
    expect(text(POOL)).toBe("99.99%");
    expect(text(ALICE)).toBe("<0.01%");
    const hl = headlineFor(rows, SUPPLY);
    expect(hl.text).toContain(`(${text(POOL)}) is still in the pool`);
    expect(hl.text).toContain(`(${text(ALICE)} of supply)`);
    // A single holder with the whole supply: exactly 100% in both places.
    li = 0;
    const all = applyReplay(emptyReplay(100), [row(100, "t", ZERO as Address, ALICE, SUPPLY)], { complete: true, launchedAt: LAUNCH });
    const s2 = summarizeHolders(all, SUPPLY, LABELS);
    expect(shareOfSupplyText({ balance: fmt(s2.top[0].balanceRaw), pctOfSupply: s2.top[0].pctOfSupply })).toBe("100%");
    const hl2 = headlineFor([row(100, "t", ZERO as Address, ALICE, SUPPLY)], SUPPLY);
    expect(hl2).toMatchObject({ kind: "concentration", emphasis: "100%", context: "That is 100% of the total supply." });
  });

  it("the token page formats every share with the shared formatter", () => {
    const page = read("app/[lang]/token/[address]/token-report.tsx");
    expect(page).not.toContain("formatPct");
    expect(read("lib/ui/token-headline.ts")).not.toMatch(/formatPct|toFixed/);
  });

  it("the API returns this headline and the page shows it without building its own", () => {
    expect(read("lib/tools/token-check.ts")).toContain("const headline = holdersHeadline(");
    const page = read("app/[lang]/token/[address]/token-report.tsx");
    expect(page).toContain("const hl = h.headline;");
    expect(page).not.toContain("holders hold");
  });

  it("the new wording uses no forbidden word", () => {
    const FORBIDDEN = /scam|rug|fraud|risky/i;
    const samples = [
      TOKEN.topNHeadline(10, "62%"),
      TOKEN.topNOfTotal("12%"),
      TOKEN.inPoolAlmostAll("99.99%"),
      TOKEN.inPoolAll,
      TOKEN.inPoolWithLabelled("97%"),
      TOKEN.inPoolUnknown,
      TOKEN.outsideAmount("1", "1%", "1 address"),
      TOKEN.nothingOutside,
      read("lib/ui/token-headline.ts"),
    ];
    for (const t of samples) expect(t.match(FORBIDDEN)?.[0]).toBeUndefined();
  });
});

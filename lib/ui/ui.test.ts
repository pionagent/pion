import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatAgeDays,
  formatAmount,
  formatChangePct,
  formatCount,
  formatCountOf,
  formatDate,
  formatDateTime,
  formatMultiple,
  formatPct,
  formatPoints,
  formatPrice,
  formatShareOfSupply,
  formatWindowDays,
  isValidAddressInput,
  normalizeAddress,
  shortenAddress,
} from "@/lib/ui/format";
import * as STRINGS from "@/lib/ui/strings";

describe("launch numbers", () => {
  it("shows tiny but real buys as <0.01%, and a real zero as 0%", () => {
    expect(formatShareOfSupply(0, "702.59")).toBe("<0.01%");
    expect(formatShareOfSupply(0, "0")).toBe("0%");
    expect(formatShareOfSupply(1.4696, "14696260.23")).toBe("1.47%");
    expect(formatShareOfSupply(null, "1")).toBe("n/a");
  });
  it("formats prices as plain decimals", () => {
    expect(formatPrice(4.2271630426395516e-8, "HYPE")).toBe("0.00000004227 HYPE per token");
    expect(formatPrice(1234.5, "HYPE")).toBe("1,235 HYPE per token");
    expect(formatPrice(0, "HYPE")).toBe("0 HYPE per token");
    expect(formatPrice(null, "HYPE")).toBe("n/a");
  });
  it("formats window lengths like the score texts", () => {
    expect(formatWindowDays("2026-12-06T00:00:00Z", "2026-12-10T19:12:00Z")).toBe("4.8 days");
    expect(formatWindowDays("2026-12-06T00:00:00Z", "2026-12-07T00:00:00Z")).toBe("1 day");
    expect(formatWindowDays(null, "2026-12-07T00:00:00Z")).toBeNull();
  });
});

describe("formatMultiple", () => {
  it("shows a price multiple with two decimals, one above 10", () => {
    expect(formatMultiple(1)).toBe("×1.00");
    expect(formatMultiple(7.303)).toBe("×7.30");
    expect(formatMultiple(12.345)).toBe("×12.3");
    expect(formatMultiple(null)).toBe("n/a");
    expect(formatMultiple(Number.NaN)).toBe("n/a");
  });
});

describe("formatCountOf", () => {
  it("uses the singular for exactly one and the plural otherwise", () => {
    expect(formatCountOf(1, "holder")).toBe("1 holder");
    expect(formatCountOf(0, "holder")).toBe("0 holders");
    expect(formatCountOf(1234, "early buyer")).toBe("1,234 early buyers");
    expect(formatCountOf(null, "holder")).toBe("n/a holders");
  });
});

describe("address validation", () => {
  it("accepts 0x plus 40 hex characters in any case, with surrounding spaces", () => {
    expect(isValidAddressInput("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557")).toBe(true);
    expect(isValidAddressInput("0xAB2F7579A94275E6D6904C6DB83AECC1FA4E4557")).toBe(true);
    expect(isValidAddressInput("  0xAb2f7579a94275e6d6904c6db83aecc1fa4e4557 ")).toBe(true);
  });

  it("does not require a valid checksum", () => {
    // Mixed case with a wrong checksum is still accepted.
    expect(isValidAddressInput("0xAB2f7579a94275e6d6904c6db83aecc1fa4e4557")).toBe(true);
  });

  it("rejects wrong length, missing prefix and non-hex characters", () => {
    for (const bad of ["", "0x", "0x123", "ab2f7579a94275e6d6904c6db83aecc1fa4e4557", "0xab2f7579a94275e6d6904c6db83aecc1fa4e455", "0xab2f7579a94275e6d6904c6db83aecc1fa4e45577", "0xzz2f7579a94275e6d6904c6db83aecc1fa4e4557", "1xab2f7579a94275e6d6904c6db83aecc1fa4e4557", "0xab2f7579a94275e6d6904c6db83aecc1fa4e4557/evil"]) {
      expect(isValidAddressInput(bad), bad).toBe(false);
    }
  });

  it("normalizes to trimmed lowercase", () => {
    expect(normalizeAddress(" 0xAB2F7579A94275E6D6904C6DB83AECC1FA4E4557 ")).toBe("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557");
  });
});

describe("shortenAddress", () => {
  it("keeps 0x + 4 characters, then the last 4", () => {
    expect(shortenAddress("0xab2f7579a94275e6d6904c6db83aecc1fa4e4557")).toBe("0xab2f...4557");
    expect(shortenAddress(`0x${"a".repeat(64)}`)).toBe("0xaaaa...aaaa");
  });

  it("leaves short or non-hex values alone", () => {
    expect(shortenAddress("0x1234")).toBe("0x1234");
    expect(shortenAddress("Montra")).toBe("Montra");
  });
});

describe("percentages", () => {
  it("formats with sensible precision", () => {
    expect(formatPct(0)).toBe("0%");
    expect(formatPct(0.0002)).toBe("<0.01%");
    expect(formatPct(0.35)).toBe("0.35%");
    expect(formatPct(25.4665)).toBe("25.5%");
    expect(formatPct(6)).toBe("6%");
    expect(formatPct(2.5)).toBe("2.5%");
    expect(formatPct(99.9999)).toBe("100%");
    expect(formatPct(630.34)).toBe("630%");
    expect(formatPct(-14.54)).toBe("-14.5%");
  });

  it("shows n/a for missing values", () => {
    expect(formatPct(null)).toBe("n/a");
    expect(formatPct(undefined)).toBe("n/a");
    expect(formatPct(Number.NaN)).toBe("n/a");
  });

  it("signs changes", () => {
    expect(formatChangePct(17.02)).toBe("+17%");
    expect(formatChangePct(-1.62)).toBe("-1.62%");
    expect(formatChangePct(0)).toBe("0%");
    expect(formatChangePct(0.001)).toBe("<0.01%");
  });
});

describe("dates", () => {
  it("formats in UTC regardless of the machine's time zone", () => {
    expect(formatDateTime("2026-12-10T19:38:33Z")).toBe("10 Dec 2026, 19:38 UTC");
    expect(formatDateTime("2026-11-05T03:07:42.000Z")).toBe("5 Nov 2026, 03:07 UTC");
    expect(formatDate("2026-12-10T19:38:33Z")).toBe("10 Dec 2026");
  });

  it("handles missing or invalid dates", () => {
    expect(formatDateTime(null)).toBe("n/a");
    expect(formatDateTime("not a date")).toBe("n/a");
    expect(formatDate(undefined)).toBe("n/a");
  });

  it("formats ages", () => {
    expect(formatAgeDays(0.01)).toBe("under 1 hour");
    expect(formatAgeDays(0.2)).toBe("5 hours");
    expect(formatAgeDays(1)).toBe("1 day");
    expect(formatAgeDays(5.46)).toBe("5.5 days");
    expect(formatAgeDays(30.46)).toBe("30.5 days");
    expect(formatAgeDays(120.4)).toBe("120 days");
    expect(formatAgeDays(null)).toBe("n/a");
  });
});

describe("numbers", () => {
  it("formats amounts from decimal strings", () => {
    expect(formatAmount("0.014969290294836671", "HYPE")).toBe("0.01497 HYPE");
    expect(formatAmount("0.102671992024543996")).toBe("0.1027");
    expect(formatAmount("1234.5678")).toBe("1,234.57");
    expect(formatAmount("0")).toBe("0");
    expect(formatAmount("0.0000000001", "HYPE")).toBe("<0.000001 HYPE");
    expect(formatAmount(null)).toBe("n/a");
    expect(formatAmount("abc")).toBe("n/a");
  });

  it("formats counts and points", () => {
    expect(formatCount(60361)).toBe("60,361");
    expect(formatCount(null)).toBe("n/a");
    expect(formatPoints(38.4)).toBe("38.4");
    expect(formatPoints(4)).toBe("4");
    expect(formatPoints(0.5)).toBe("0.5");
  });
});

describe("wording", () => {
  const FORBIDDEN = /scam|rug|fraud|risky/i;

  function strings(v: unknown, out: string[] = []): string[] {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        strings(x, out);
      }
    }
    return out;
  }

  it("no forbidden word appears in any UI string constant", () => {
    const all = strings(STRINGS);
    expect(all.length).toBeGreaterThan(100);
    for (const s of all) expect(s, s).not.toMatch(FORBIDDEN);
  });

  it("the page carries the neutral note", () => {
    expect(STRINGS.NEUTRAL_NOTE).toBe("Unusual means rare compared with ordinary launches. It is not a judgment of intent and not financial advice.");
  });

  it("no forbidden word appears in server text that the API sends to the page", () => {
    const files: string[] = [];
    for (const dir of ["lib/scoring", "lib/tools", "lib/api", "lib/auth"]) {
      for (const name of readdirSync(path.join(process.cwd(), dir))) {
        if (name.endsWith(".ts") && !name.endsWith(".test.ts")) files.push(path.join(process.cwd(), dir, name));
      }
    }
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      expect(readFileSync(f, "utf8").match(FORBIDDEN)?.[0], path.basename(f)).toBeUndefined();
    }
  });

  it("no forbidden word appears in the page source files", () => {
    const root = path.join(process.cwd(), "app");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = path.join(d, name);
        if (statSync(p).isDirectory()) {
          if (name !== "api") walk(p);
        } else if (/\.(tsx|ts|css)$/.test(name)) files.push(p);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text.match(FORBIDDEN)?.[0], path.relative(root, f)).toBeUndefined();
    }
  });
});

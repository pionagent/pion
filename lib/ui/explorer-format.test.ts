import { describe, expect, it } from "vitest";
import {
  averageBlockTime,
  describeHourly,
  formatBlockNumber,
  formatGwei,
  formatSeconds,
  HOUR_MS,
  hourlyBuckets,
  peakHour,
  relativeTime,
  shortAddress,
} from "@/lib/ui/explorer-format";

describe("explorer formatting", () => {
  it("formats block numbers with thousands separators", () => {
    expect(formatBlockNumber(23998199)).toBe("23,998,199");
    expect(formatBlockNumber(0)).toBe("0");
    expect(formatBlockNumber(BigInt("12345678901234567890"))).toBe("12,345,678,901,234,567,890");
  });

  it("converts wei to gwei with two decimals", () => {
    expect(formatGwei(BigInt("1000000000"))).toBe("1.00");
    expect(formatGwei(BigInt("100000000"))).toBe("0.10");
    expect(formatGwei(BigInt("1234567890"))).toBe("1.23");
    expect(formatGwei(BigInt("1235000000"))).toBe("1.24");
    expect(formatGwei(BigInt("2500000000000"))).toBe("2,500.00");
    expect(formatGwei(BigInt("0"))).toBe("0.00");
    expect(formatGwei(BigInt("1000"))).toBe("<0.01");
  });

  it("averages block time from two timestamps and formats it with one decimal", () => {
    expect(averageBlockTime(1_000_050, 1_000_000, 50)).toBe(1);
    expect(averageBlockTime(1_000_012, 1_000_000, 50)).toBeCloseTo(0.24);
    expect(averageBlockTime(1, 2, 50)).toBeNull();
    expect(averageBlockTime(2, 1, 0)).toBeNull();
    expect(formatSeconds(0.24)).toBe("0.2");
    expect(formatSeconds(2)).toBe("2.0");
  });

  it("writes relative times", () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    expect(relativeTime(now - 20_000, now)).toBe("just now");
    expect(relativeTime(now + 5_000, now)).toBe("just now");
    expect(relativeTime(now - 12 * 60_000, now)).toBe("12 min ago");
    expect(relativeTime(now - 3 * HOUR_MS - 1, now)).toBe("3 h ago");
    expect(relativeTime(now - 50 * HOUR_MS, now)).toBe("2 d ago");
  });

  it("shortens addresses and leaves anything else alone", () => {
    expect(shortAddress("0x1234567890abcdef1234567890abcdef1234abcd")).toBe("0x1234…abcd");
    expect(shortAddress("not an address")).toBe("not an address");
  });

  it("buckets times per hour, oldest first, inside the window only", () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    const times = [now - 10_000, now - 30 * 60_000, now - 90 * 60_000, now - 23.5 * HOUR_MS, now - 24 * HOUR_MS, now + 1_000];
    const b = hourlyBuckets(times, now);
    expect(b).toHaveLength(24);
    expect(b[23]).toBe(2);
    expect(b[22]).toBe(1);
    expect(b[0]).toBe(1);
    expect(b.reduce((a, x) => a + x, 0)).toBe(4);
  });

  it("describes the chart in words", () => {
    const b = new Array(24).fill(0);
    expect(describeHourly(b)).toBe("No launches found in the last 24 hours.");
    expect(peakHour(b)).toBeNull();
    b[20] = 5;
    b[23] = 1;
    expect(describeHourly(b)).toBe("6 launches in the last 24 hours. Busiest hour: 3 to 4 hours ago, with 5.");
    b[23] = 5;
    expect(describeHourly(b)).toContain("Busiest hour: the last hour");
  });
});

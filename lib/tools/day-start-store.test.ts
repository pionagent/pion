import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DayStartStore } from "@/lib/tools/day-start-store";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pion-daystart-"));
  file = path.join(dir, "nested", "day-start-blocks.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("DayStartStore", () => {
  it("starts empty without a warning when the file is missing", () => {
    const warn = vi.fn();
    const store = new DayStartStore(file, 99901, warn);
    expect(store.size).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("saves entries (creating the folder) and loads them in a new instance", async () => {
    const a = new DayStartStore(file, 99901, vi.fn());
    a.set(20385, 12203);
    a.set(20386, 13001);
    await a.flush();

    const b = new DayStartStore(file, 99901, vi.fn());
    expect(b.size).toBe(2);
    expect(b.get(20385)).toBe(12203);
    expect(b.get(20386)).toBe(13001);
    // No temp files left behind.
    expect(readdirSync(path.dirname(file))).toEqual(["day-start-blocks.json"]);
  });

  it("keys data by chain ID so chains never mix, and keeps other chains when saving", async () => {
    const elysium = new DayStartStore(file, 99901, vi.fn());
    elysium.set(20385, 111);
    await elysium.flush();
    const other = new DayStartStore(file, 1, vi.fn());
    expect(other.get(20385)).toBeUndefined();
    other.set(20385, 999);
    await other.flush();

    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect(saved.chains["99901"]["20385"]).toBe(111);
    expect(saved.chains["1"]["20385"]).toBe(999);
    expect(new DayStartStore(file, 99901, vi.fn()).get(20385)).toBe(111);
  });

  it("merges with entries another process wrote meanwhile", async () => {
    const a = new DayStartStore(file, 99901, vi.fn());
    const b = new DayStartStore(file, 99901, vi.fn());
    a.set(1, 10);
    await a.flush();
    b.set(2, 20);
    await b.flush();
    const c = new DayStartStore(file, 99901, vi.fn());
    expect([c.get(1), c.get(2)]).toEqual([10, 20]);
  });

  it.each([
    ["not JSON", "{ this is not json"],
    ["wrong version", JSON.stringify({ version: 2, chains: {} })],
    ["bad values", JSON.stringify({ version: 1, chains: { "99901": { "20385": "12203" } } })],
  ])("recovers from a corrupted file (%s): empty cache, one warning, then a valid rewrite", async (_name, text) => {
    writeFileSync(path.join(dir, "bad.json"), text);
    const badFile = path.join(dir, "bad.json");
    const warn = vi.fn();
    const store = new DayStartStore(badFile, 99901, warn);
    expect(store.size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/corrupted/);

    store.set(20385, 12203);
    await store.flush();
    const reloaded = new DayStartStore(badFile, 99901, warn);
    expect(reloaded.get(20385)).toBe(12203);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("does not write when nothing changed", async () => {
    const store = new DayStartStore(file, 99901, vi.fn());
    await store.flush();
    expect(() => readFileSync(file)).toThrow();
  });

  it("never throws when saving fails, warns, and keeps the entries", async () => {
    // A path whose parent is a file cannot be created as a folder.
    const blocker = path.join(dir, "blocker");
    writeFileSync(blocker, "x");
    const warn = vi.fn();
    const store = new DayStartStore(path.join(blocker, "day-start-blocks.json"), 99901, warn);
    store.set(1, 2);
    await expect(store.flush()).resolves.toBeUndefined();
    expect(warn.mock.calls.at(-1)?.[0]).toMatch(/Could not save/);
    expect(store.get(1)).toBe(2);
  });
});

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cacheDir } from "@/lib/tools/json-store";
import {
  emptyForwardState,
  emptyUsage,
  type ForwardOutcome,
  type ForwardRecord,
  type ForwardState,
  type Usage,
} from "@/lib/forward/forward";

// Forward-test files under .cache/forward/ (git-ignored):
//   records.jsonl  one frozen record per line; append-only, never rewritten
//   outcomes.json  measured outcomes by launch transaction hash (separate from the records)
//   state.json     cursor, pending launches, records per local day
//   usage.json     compute units per month and a log of runs

export const forwardDir = () => path.join(cacheDir(), "forward");
const file = (name: string) => path.join(forwardDir(), name);

function readJson<T>(name: string, fallback: () => T): T {
  const p = file(name);
  if (!existsSync(p)) return fallback();
  const text = readFileSync(p, "utf8");
  // An empty file counts as missing.
  return text.trim() === "" ? fallback() : (JSON.parse(text) as T);
}

/** Write to a temporary file, then rename: a crash never leaves a half-written file. */
function writeJson(name: string, data: unknown): void {
  mkdirSync(forwardDir(), { recursive: true });
  const p = file(name);
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 1));
  renameSync(tmp, p);
}

export const readState = (): ForwardState => ({ ...emptyForwardState(), ...readJson<Partial<ForwardState>>("state.json", () => ({})) });
export const writeState = (s: ForwardState) => writeJson("state.json", s);
export const readOutcomes = (): Record<string, ForwardOutcome> => readJson("outcomes.json", () => ({}));
export const writeOutcomes = (o: Record<string, ForwardOutcome>) => writeJson("outcomes.json", o);
export const readUsage = (): Usage => ({ ...emptyUsage(), ...readJson<Partial<Usage>>("usage.json", () => ({})) });
export const writeUsage = (u: Usage) => writeJson("usage.json", u);

/** All frozen records. A damaged last line (for example after a crash mid-write) is skipped, not fatal. */
export function readRecords(): ForwardRecord[] {
  const p = file("records.jsonl");
  if (!existsSync(p)) return [];
  const out: ForwardRecord[] = [];
  for (const line of readFileSync(p, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as ForwardRecord);
    } catch {
      // ignore an incomplete line
    }
  }
  return out;
}

/** Appends a record unless one for the same launch exists. Returns false when it was already there. */
export function appendRecord(record: ForwardRecord): boolean {
  const known = new Set(readRecords().map((r) => r.txHash.toLowerCase()));
  if (known.has(record.txHash.toLowerCase())) return false;
  mkdirSync(forwardDir(), { recursive: true });
  const p = file("records.jsonl");
  // Start on a new line if a previous write was cut off.
  const needsNewline = existsSync(p) && !readFileSync(p, "utf8").endsWith("\n") && readFileSync(p, "utf8").length > 0;
  appendFileSync(p, `${needsNewline ? "\n" : ""}${JSON.stringify(record)}\n`);
  return true;
}

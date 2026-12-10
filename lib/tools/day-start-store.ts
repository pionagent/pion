import { promises as fsp, readFileSync } from "node:fs";
import path from "node:path";

// Disk-backed cache of "first block of each UTC day", per chain.
// Day-start blocks never change once found, so entries never expire.
//
// File format (.cache/day-start-blocks.json):
//   { "version": 1, "chains": { "99901": { "20385": 12203, ... } } }
// Keys under a chain are UTC day numbers (days since 1970-01-01); values are block numbers.
//
// Safety: the file is read once at construction; a missing or corrupted file means an empty cache
// and one short warning. Writes merge with what is on disk (so other chains and other processes'
// entries survive), go to a temp file, and are then renamed over the real file in one step.

type FileShape = { version: 1; chains: Record<string, Record<string, number>> };

const FILE_VERSION = 1;

export const DEFAULT_DAY_START_FILE = path.join(process.cwd(), ".cache", "day-start-blocks.json");

function isBlockMap(v: unknown): v is Record<string, number> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  return Object.entries(v).every(
    ([k, n]) => /^\d+$/.test(k) && typeof n === "number" && Number.isInteger(n) && n >= 0,
  );
}

/** Parses file text; returns null when it is not a valid cache file. */
function parse(text: string): FileShape | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const d = data as { version?: unknown; chains?: unknown };
  if (d.version !== FILE_VERSION || typeof d.chains !== "object" || d.chains === null) return null;
  const chains = d.chains as Record<string, unknown>;
  if (!Object.values(chains).every(isBlockMap)) return null;
  return { version: FILE_VERSION, chains: chains as Record<string, Record<string, number>> };
}

export class DayStartStore {
  private readonly entries = new Map<number, number>();
  private dirty = false;
  private writing: Promise<void> = Promise.resolve();
  private tempCounter = 0;

  constructor(
    private readonly filePath: string,
    private readonly chainId: number,
    private readonly warn: (msg: string) => void = (m) => console.warn(m),
  ) {
    let text: string;
    try {
      text = readFileSync(filePath, "utf8");
    } catch (err) {
      // Missing file is normal on first run; other read errors get a warning.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        this.warn(`[pion] Could not read day-start cache (${(err as Error).name}); starting empty.`);
      }
      return;
    }
    const file = parse(text);
    if (!file) {
      this.warn("[pion] Day-start cache file is corrupted; starting empty. It will be rewritten.");
      return;
    }
    for (const [day, block] of Object.entries(file.chains[String(chainId)] ?? {})) {
      this.entries.set(Number(day), block);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  get(day: number): number | undefined {
    return this.entries.get(day);
  }

  set(day: number, block: number): void {
    if (this.entries.get(day) === block) return;
    this.entries.set(day, block);
    this.dirty = true;
  }

  /**
   * Writes new entries to disk if there are any. Never throws (a failed write only warns and
   * keeps the entries in memory for the next flush). Flushes run one at a time.
   */
  flush(): Promise<void> {
    this.writing = this.writing.then(() => this.writeNow());
    return this.writing;
  }

  private async writeNow(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const tmp = `${this.filePath}.${process.pid}.${++this.tempCounter}.tmp`;
    try {
      await fsp.mkdir(path.dirname(this.filePath), { recursive: true });

      // Merge with what is on disk now, so other chains and other processes' entries are kept.
      let onDisk: FileShape = { version: FILE_VERSION, chains: {} };
      try {
        onDisk = parse(await fsp.readFile(this.filePath, "utf8")) ?? onDisk;
      } catch {
        // Missing or unreadable: write a fresh file.
      }
      const key = String(this.chainId);
      const merged: Record<string, number> = { ...(onDisk.chains[key] ?? {}) };
      for (const [day, block] of this.entries) merged[String(day)] = block;
      onDisk.chains[key] = merged;

      await fsp.writeFile(tmp, JSON.stringify(onDisk), "utf8");
      try {
        await fsp.rename(tmp, this.filePath);
      } catch {
        // Windows can refuse a rename while another process has the file open; retry once.
        await new Promise((r) => setTimeout(r, 50));
        await fsp.rename(tmp, this.filePath);
      }
    } catch (err) {
      this.dirty = true;
      await fsp.rm(tmp, { force: true }).catch(() => {});
      this.warn(`[pion] Could not save day-start cache (${(err as Error).name}); will retry on the next lookup.`);
    }
  }
}

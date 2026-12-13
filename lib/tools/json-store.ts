import { promises as fsp, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Small disk-backed key/value store for facts about chain history that never change once found
// (day-start blocks, a wallet's first sent block). Used by day-start-store.ts and wallet-age.ts.
//
// File format (one file per kind of fact, under .cache/):
//   { "version": 1, "chains": { "<chainId>": { "<key>": <value>, ... } } }
// so data from different chains can never mix.
//
// Safety:
//  - The file is read once, when the store is created. A missing file is normal (no warning);
//    an unreadable or corrupted file means an empty store and one short warning.
//  - Writes merge with what is on disk (other chains and other processes' entries survive),
//    go to a temp file, and are renamed over the real file in one step.
//  - A failed write never throws: it warns, keeps the entries in memory, and retries next flush.
//  - Entries never expire. Callers must only store facts that cannot change.

const FILE_VERSION = 1;

type FileShape<V> = { version: 1; chains: Record<string, Record<string, V>> };

/**
 * Folder for local caches, in this order:
 *  1. PION_CACHE_DIR if set (tests use a temp folder);
 *  2. on Vercel (VERCEL is set), <os temp dir>/pion-cache: the deployed project folder is read-only there, and
 *     the temp folder is per instance and short-lived, so the cache simply starts empty more often;
 *  3. otherwise <project>/.cache.
 * Every reader treats a missing folder, a missing file or an empty file as an empty cache.
 */
export function resolveCacheDir(env: Record<string, string | undefined>, cwd: string, tempDir: string): string {
  const explicit = env.PION_CACHE_DIR?.trim();
  if (explicit) return explicit;
  if (env.VERCEL) return path.join(tempDir, "pion-cache");
  return path.join(cwd, ".cache");
}

export function cacheDir(): string {
  return resolveCacheDir(process.env, process.cwd(), tmpdir());
}

export type JsonStoreOptions<V> = {
  filePath: string;
  chainId: number;
  /** Short name used in warnings, e.g. "day-start cache". */
  label: string;
  isKey: (key: string) => boolean;
  isValue: (value: unknown) => value is V;
  warn?: (message: string) => void;
};

export class JsonChainStore<V> {
  private readonly entries = new Map<string, V>();
  private dirty = false;
  private writing: Promise<void> = Promise.resolve();
  private tempCounter = 0;
  private readonly warn: (message: string) => void;

  private readonly opts: JsonStoreOptions<V>;

  constructor(opts: JsonStoreOptions<V>) {
    this.opts = opts;
    this.warn = opts.warn ?? ((m) => console.warn(m));
    let text: string;
    try {
      text = readFileSync(opts.filePath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        this.warn(`[pion] Could not read ${opts.label} (${(err as Error).name}); starting empty.`);
      }
      return;
    }
    // An empty file (for example cut short when a host stopped mid-write) is an empty cache, not a warning.
    if (text.trim() === "") return;
    const file = this.parse(text);
    if (!file) {
      this.warn(`[pion] ${opts.label} file is corrupted; starting empty. It will be rewritten.`);
      return;
    }
    for (const [key, value] of Object.entries(file.chains[String(opts.chainId)] ?? {})) {
      this.entries.set(key, value);
    }
  }

  /** Returns the file contents if every chain's entries are valid; null otherwise. */
  private parse(text: string): FileShape<V> | null {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    if (typeof data !== "object" || data === null) return null;
    const d = data as { version?: unknown; chains?: unknown };
    if (d.version !== FILE_VERSION || typeof d.chains !== "object" || d.chains === null || Array.isArray(d.chains)) {
      return null;
    }
    for (const entries of Object.values(d.chains as Record<string, unknown>)) {
      if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return null;
      for (const [k, v] of Object.entries(entries)) {
        if (!this.opts.isKey(k) || !this.opts.isValue(v)) return null;
      }
    }
    return { version: FILE_VERSION, chains: d.chains as Record<string, Record<string, V>> };
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): V | undefined {
    return this.entries.get(key);
  }

  set(key: string, value: V): void {
    if (!this.opts.isKey(key) || !this.opts.isValue(value)) {
      throw new Error(`Invalid ${this.opts.label} entry.`);
    }
    if (JSON.stringify(this.entries.get(key)) === JSON.stringify(value)) return;
    this.entries.set(key, value);
    this.dirty = true;
  }

  /** Writes new entries to disk if there are any. Never throws. Flushes run one at a time. */
  flush(): Promise<void> {
    this.writing = this.writing.then(() => this.writeNow());
    return this.writing;
  }

  private async writeNow(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const { filePath, chainId, label } = this.opts;
    const tmp = `${filePath}.${process.pid}.${++this.tempCounter}.tmp`;
    try {
      await fsp.mkdir(path.dirname(filePath), { recursive: true });

      let onDisk: FileShape<V> = { version: FILE_VERSION, chains: {} };
      try {
        onDisk = this.parse(await fsp.readFile(filePath, "utf8")) ?? onDisk;
      } catch {
        // Missing or unreadable: write a fresh file.
      }
      const key = String(chainId);
      const merged: Record<string, V> = { ...(onDisk.chains[key] ?? {}) };
      for (const [k, v] of this.entries) merged[k] = v;
      onDisk.chains[key] = merged;

      await fsp.writeFile(tmp, JSON.stringify(onDisk), "utf8");
      try {
        await fsp.rename(tmp, filePath);
      } catch {
        // Windows can refuse a rename while another process has the file open; retry once.
        await new Promise((r) => setTimeout(r, 50));
        await fsp.rename(tmp, filePath);
      }
    } catch (err) {
      this.dirty = true;
      await fsp.rm(tmp, { force: true }).catch(() => {});
      this.warn(`[pion] Could not save ${label} (${(err as Error).name}); will retry on the next lookup.`);
    }
  }
}

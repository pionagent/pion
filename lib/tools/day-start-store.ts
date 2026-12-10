import path from "node:path";
import { cacheDir, JsonChainStore } from "@/lib/tools/json-store";

// Disk-backed cache of "first block of each UTC day", per chain, in .cache/day-start-blocks.json.
// Day-start blocks never change once found, so entries never expire.
// Keys are UTC day numbers (days since 1970-01-01); values are block numbers.
// Storage, safe writes and corrupted-file recovery live in json-store.ts.

export const DEFAULT_DAY_START_FILE = path.join(cacheDir(), "day-start-blocks.json");

const isBlockNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export class DayStartStore {
  private readonly store: JsonChainStore<number>;

  constructor(filePath: string, chainId: number, warn?: (msg: string) => void) {
    this.store = new JsonChainStore<number>({
      filePath,
      chainId,
      label: "Day-start cache",
      isKey: (k) => /^\d+$/.test(k),
      isValue: isBlockNumber,
      warn,
    });
  }

  get size(): number {
    return this.store.size;
  }

  get(day: number): number | undefined {
    return this.store.get(String(day));
  }

  set(day: number, block: number): void {
    this.store.set(String(day), block);
  }

  flush(): Promise<void> {
    return this.store.flush();
  }
}

// A small in-memory cache shared by every visitor of one server process, for public network data shown on
// every page (status bar) or on the home page (stat cards, latest launches). It keeps chain reads per visitor
// at zero:
//  - at most one load per `ttlMs`, successful or not (a failed load is not retried sooner);
//  - one load at a time: concurrent visitors share the same promise;
//  - once a value exists, visitors never wait: a stale value is returned at once while a refresh runs;
//  - a failed refresh keeps the last good value.
// Like the other in-memory caches (active days, launcher index), each server instance has its own copy.

export type CacheRead<T> = {
  /** The last good value, or null when no load has succeeded yet. */
  value: T | null;
  /** When the value was loaded (ms since epoch), or null. */
  loadedAt: number | null;
  /** True when the most recent load failed (the value, if any, is older). */
  lastLoadFailed: boolean;
};

export type SharedCache<T> = { read(): Promise<CacheRead<T>>; reset(): void };

export function sharedCache<T>(opts: { ttlMs: number; load: () => Promise<T>; now?: () => number }): SharedCache<T> {
  const now = opts.now ?? Date.now;
  let value: T | null = null;
  let loadedAt: number | null = null;
  let lastAttempt = Number.NEGATIVE_INFINITY;
  let lastLoadFailed = false;
  let inflight: Promise<void> | null = null;

  const start = (): Promise<void> => {
    if (inflight) return inflight;
    lastAttempt = now();
    inflight = Promise.resolve()
      .then(opts.load)
      .then(
        (v) => {
          value = v;
          loadedAt = now();
          lastLoadFailed = false;
        },
        () => {
          lastLoadFailed = true;
        },
      )
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  return {
    async read() {
      if (!inflight && now() - lastAttempt >= opts.ttlMs) start();
      // Only the very first load is awaited; after that the last good value is served immediately.
      if (value === null && inflight) await inflight;
      return { value, loadedAt, lastLoadFailed };
    },
    reset() {
      value = null;
      loadedAt = null;
      lastAttempt = Number.NEGATIVE_INFINITY;
      lastLoadFailed = false;
      inflight = null;
    },
  };
}

/** Rejects after `ms` (default 4 s), so one slow chain read never holds a page for long. */
export function withTimeout<T>(work: Promise<T>, ms = 4_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** The time a page is rendered at (kept out of components, which must stay pure). */
export function requestTimeMs(): number {
  return Date.now();
}

export interface FreshCacheOptions<T> {
  /** A copy older than this is never served while a new one can be loaded. */
  maxAgeMs: number;
  /** Whether a newly loaded value may replace the last good one (default: always). */
  usable?: (value: T) => boolean;
  /** Injected for tests. */
  now?: () => number;
}

export interface FreshCache<T> {
  get(): Promise<T>;
  /** The copy held now, however old, without loading. */
  peek(): T | null;
}

/** After a failed load, the last good copy is served this long before trying again. */
const RETRY_MS = 10_000;

/**
 * An in-memory cache that makes the caller wait for fresh data, unlike
 * `"use cache"` (and a CDN's stale-while-revalidate), which hand this visitor
 * the old copy and refresh it for the next one. Concurrent callers share one
 * load. If loading fails, the last good copy is served; with none, it throws.
 */
export function freshCache<T>(
  load: () => Promise<T>,
  { maxAgeMs, usable = () => true, now = Date.now }: FreshCacheOptions<T>,
): FreshCache<T> {
  let held: { value: T; freshUntil: number } | null = null;
  let pending: Promise<T> | null = null;

  async function refresh(): Promise<T> {
    const startedAt = now();
    try {
      const value = await load();
      if (!held || usable(value)) {
        held = { value, freshUntil: startedAt + maxAgeMs };
        return value;
      }
    } catch (err) {
      if (!held) throw err;
      console.warn(`Refresh failed, serving the last good copy: ${String(err)}`);
    }
    held.freshUntil = now() + RETRY_MS;
    return held.value;
  }

  return {
    async get() {
      if (held && now() < held.freshUntil) return held.value;
      pending ??= refresh().finally(() => (pending = null));
      return pending;
    },
    peek: () => held?.value ?? null,
  };
}

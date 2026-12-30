import { readCachedBootstrap, writeCachedBootstrap } from "./db";
import { decodeBootstrap } from "./decode";
import { BOOTSTRAP_FORMAT, type BootstrapFile } from "./format";
import { BOOTSTRAP_HASH_HEADER, type Manifest } from "./manifest";
import type { GameData } from "./model";

export interface LoadResult {
  data: GameData;
  hash: string;
  source: "cache" | "network";
  ms: number;
}

export interface LoadOptions {
  /** Called when a newer bootstrap is found after serving from cache. */
  onUpdate?: (result: LoadResult) => void;
  fetchImpl?: typeof fetch;
}

async function fetchVersion(fetchImpl: typeof fetch): Promise<Manifest> {
  const res = await fetchImpl("/api/version", { cache: "no-store" });
  if (!res.ok) throw new Error(`/api/version failed with ${res.status}`);
  return res.json() as Promise<Manifest>;
}

interface Download {
  hash: string;
  file: BootstrapFile;
}

async function download(manifest: Manifest, fetchImpl: typeof fetch): Promise<Download> {
  // Content-hashed and immutable, so the HTTP cache can serve it too.
  const res = await fetchImpl(manifest.url);
  if (!res.ok) throw new Error(`${manifest.url} failed with ${res.status}`);
  const file = (await res.json()) as BootstrapFile;
  // The server sends its current data when it no longer has this hash: file it under its own.
  const hash = res.headers.get(BOOTSTRAP_HASH_HEADER) ?? manifest.hash;
  // A cached file keeps the time it was first built; the manifest knows the data still held later.
  return { hash, file: hash === manifest.hash ? { ...file, generatedAt: manifest.generatedAt } : file };
}

/** Saving is best-effort: private mode or full storage shouldn't block planning. */
const save = ({ hash, file }: Download) => writeCachedBootstrap(hash, file).catch(() => {});

async function readCache() {
  try {
    const cached = await readCachedBootstrap();
    return cached?.file.format === BOOTSTRAP_FORMAT ? cached : null;
  } catch {
    return null;
  }
}

/**
 * Loads game data at launch. Serves the IndexedDB copy immediately when there
 * is one and checks for newer data in the background; otherwise downloads the
 * current file.
 */
export async function loadGameData(opts: LoadOptions = {}): Promise<LoadResult> {
  const fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
  const t0 = performance.now();

  const cached = await readCache();
  if (cached) {
    const result: LoadResult = {
      data: decodeBootstrap(cached.file),
      hash: cached.hash,
      source: "cache",
      ms: performance.now() - t0,
    };
    void checkForUpdate(result, fetchImpl).then(
      (fresh) => fresh && opts.onUpdate?.(fresh),
      () => {}, // offline or server down: keep using the cached copy
    );
    return result;
  }

  const got = await download(await fetchVersion(fetchImpl), fetchImpl);
  await save(got);
  return {
    data: decodeBootstrap(got.file),
    hash: got.hash,
    source: "network",
    ms: performance.now() - t0,
  };
}

/**
 * Asks the server for data newer than `current`, and saves it. Null when
 * there's none. Data that is merely different but older (from a server or
 * cache that's behind) is ignored, so the app never goes back in time.
 */
export async function checkForUpdate(
  current: Pick<LoadResult, "hash" | "data">,
  fetchImpl: typeof fetch = fetch.bind(globalThis),
): Promise<LoadResult | null> {
  const isNewer = (hash: string, generatedAt: number) =>
    hash !== current.hash && generatedAt * 1000 >= current.data.generatedAt;

  const manifest = await fetchVersion(fetchImpl);
  if (!isNewer(manifest.hash, manifest.generatedAt)) return null;
  const t0 = performance.now();
  const got = await download(manifest, fetchImpl);
  if (!isNewer(got.hash, got.file.generatedAt)) return null;
  await save(got);
  return {
    data: decodeBootstrap(got.file),
    hash: got.hash,
    source: "network",
    ms: performance.now() - t0,
  };
}

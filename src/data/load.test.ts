import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbConnection } from "./db";
import { BOOTSTRAP_FORMAT, type BootstrapFile } from "./format";
import { checkForUpdate, loadGameData, type LoadResult } from "./load";
import { BOOTSTRAP_HASH_HEADER, type Manifest } from "./manifest";

function file(players: number, generatedAt = 0): BootstrapFile {
  const ids = Array.from({ length: players }, (_, i) => i + 1);
  return {
    format: BOOTSTRAP_FORMAT,
    season: "2026-27",
    generatedAt,
    currentGw: 1,
    nextGw: 2,
    events: { deadline: [1, 2], finished: [1, 0] },
    teams: {
      id: [1],
      code: [3],
      name: ["Arsenal"],
      short: ["ARS"],
      kit: [["plain", "#f00", "#fff", "#ff0"]],
    },
    players: {
      id: ids,
      code: ids,
      name: ids.map((i) => `P${i}`),
      team: ids.map(() => 1),
      pos: ids.map(() => 3),
      price: ids.map(() => 50),
      status: "a".repeat(players),
      chance: ids.map(() => -1),
      news: ids.map(() => ""),
      form: ids.map(() => 0),
      sel: ids.map(() => 0),
      pts: ids.map(() => 0),
    },
    fixtures: { id: [], gw: [], h: [], a: [], hd: [], ad: [], ko: [], fin: [], hs: [], as: [] },
    xp: { gws: 2, values: ids.flatMap(() => [-1, -1]) },
  };
}

/** A fake server: /api/version returns the current manifest, /data/* the matching file. */
function server(initial: { hash: string; file: BootstrapFile }) {
  let current = initial;
  let online = true;
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    if (!online) throw new TypeError("offline");
    const url = String(input);
    if (url === "/api/version") {
      const manifest: Manifest = {
        hash: current.hash,
        url: `/api/bootstrap/${current.hash}`,
        season: "2026-27",
        currentGw: 1,
        nextGw: 2,
        generatedAt: current.file.generatedAt,
      };
      return Response.json(manifest);
    }
    if (url === `/api/bootstrap/${current.hash}`) return Response.json(current.file);
    return new Response(null, { status: 404 });
  });
  return {
    fetchImpl,
    publish(next: { hash: string; file: BootstrapFile }) {
      current = next;
    },
    goOffline() {
      online = false;
    },
  };
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetDbConnection();
});

describe("loadGameData", () => {
  it("downloads on first visit, then serves from IndexedDB", async () => {
    const srv = server({ hash: "aaa", file: file(3) });

    const first = await loadGameData({ fetchImpl: srv.fetchImpl });
    expect(first.source).toBe("network");
    expect(first.data.players).toHaveLength(3);

    const second = await loadGameData({ fetchImpl: srv.fetchImpl });
    expect(second.source).toBe("cache");
    expect(second.hash).toBe("aaa");
    expect(second.data.players).toHaveLength(3);
  });

  it("serves the cached copy and reports a newer version in the background", async () => {
    const srv = server({ hash: "aaa", file: file(3) });
    await loadGameData({ fetchImpl: srv.fetchImpl });
    srv.publish({ hash: "bbb", file: file(5) });

    const update = new Promise<LoadResult>((resolve) => {
      void loadGameData({ fetchImpl: srv.fetchImpl, onUpdate: resolve }).then((r) => {
        expect(r.source).toBe("cache");
        expect(r.data.players).toHaveLength(3);
      });
    });
    const fresh = await update;
    expect(fresh.hash).toBe("bbb");
    expect(fresh.data.players).toHaveLength(5);

    const third = await loadGameData({ fetchImpl: srv.fetchImpl });
    expect(third).toMatchObject({ source: "cache", hash: "bbb" });
  });

  it("works offline once cached", async () => {
    const srv = server({ hash: "aaa", file: file(3) });
    await loadGameData({ fetchImpl: srv.fetchImpl });
    srv.goOffline();
    const onUpdate = vi.fn();
    const r = await loadGameData({ fetchImpl: srv.fetchImpl, onUpdate });
    expect(r.source).toBe("cache");
    await new Promise((r) => setTimeout(r, 10));
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("fails with no cache and no network", async () => {
    const srv = server({ hash: "aaa", file: file(3) });
    srv.goOffline();
    await expect(loadGameData({ fetchImpl: srv.fetchImpl })).rejects.toThrow("offline");
  });
});

describe("checkForUpdate", () => {
  it("ignores a server that is behind, so data never goes back", async () => {
    const srv = server({ hash: "gw18", file: file(5, 1800) });
    const loaded = await loadGameData({ fetchImpl: srv.fetchImpl });
    srv.publish({ hash: "gw12", file: file(3, 1200) });

    expect(await checkForUpdate(loaded, srv.fetchImpl)).toBeNull();
    expect(await loadGameData({ fetchImpl: srv.fetchImpl })).toMatchObject({ source: "cache", hash: "gw18" });
  });

  it("returns null when nothing changed, and newer data when it has", async () => {
    const srv = server({ hash: "aaa", file: file(3, 100) });
    const loaded = await loadGameData({ fetchImpl: srv.fetchImpl });
    expect(await checkForUpdate(loaded, srv.fetchImpl)).toBeNull();
    srv.publish({ hash: "bbb", file: file(5, 200) });
    expect(await checkForUpdate(loaded, srv.fetchImpl)).toMatchObject({ hash: "bbb" });
  });

  /** The manifest says `hash`, but the server holding the file sends other data. */
  const mismatched = (hash: string, generatedAt: number, sent: string, body: BootstrapFile) =>
    (async (input: string | URL | Request) =>
      String(input) === "/api/version"
        ? Response.json({ hash, url: `/api/bootstrap/${hash}`, generatedAt })
        : Response.json(body, { headers: { [BOOTSTRAP_HASH_HEADER]: sent } })) as typeof fetch;

  it("files data under the hash it really is, so the right data is still fetched later", async () => {
    const first = await loadGameData({ fetchImpl: mismatched("gw18", 1800, "gw16", file(3, 1600)) });
    expect(first.hash).toBe("gw16");

    const srv = server({ hash: "gw18", file: file(5, 1800) });
    expect(await checkForUpdate(first, srv.fetchImpl)).toMatchObject({ hash: "gw18" });
  });

  it("doesn't take or save older data sent in place of the newer version asked for", async () => {
    const srv = server({ hash: "gw17", file: file(5, 1700) });
    const loaded = await loadGameData({ fetchImpl: srv.fetchImpl });
    const behind = mismatched("gw18", 1800, "gw16", file(3, 1600));
    expect(await checkForUpdate(loaded, behind)).toBeNull();
    srv.goOffline();
    expect(await loadGameData({ fetchImpl: srv.fetchImpl })).toMatchObject({ hash: "gw17" });
  });

  it("dates a cached file by the manifest, so data that comes back is still accepted", async () => {
    // b's data was first built (and cached for good) at 100, and is current again at 300.
    const srv = server({ hash: "a", file: file(3, 200) });
    const loaded = await loadGameData({ fetchImpl: srv.fetchImpl });
    const back = await checkForUpdate(loaded, mismatched("b", 300, "b", file(5, 100)));
    expect(back?.hash).toBe("b");
    expect(back?.data.generatedAt).toBe(300_000);
  });
});

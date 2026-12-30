import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readCachedBootstrap, writeCachedBootstrap, writeTeam } from "@/data/db";
import { BOOTSTRAP_FORMAT, type BootstrapFile } from "@/data/format";
import type { PastPicks, TeamImport } from "@/lib/fpl/types";
import { boot, usePlanner, watchGameData } from "./store";

const T0 = Date.parse("2026-12-29T17:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** 38 gameweeks a day apart: GW18's deadline is an hour after T0. */
function file(nextGw: number, builtAt: number, finished = nextGw - 1): BootstrapFile {
  return {
    format: BOOTSTRAP_FORMAT,
    season: "2026-27",
    generatedAt: builtAt / 1000,
    currentGw: nextGw - 1,
    nextGw,
    events: {
      deadline: Array.from({ length: 38 }, (_, i) => (T0 + HOUR + (i - 17) * DAY) / 1000),
      finished: Array.from({ length: 38 }, (_, i) => (i < finished ? 1 : 0)),
    },
    teams: { id: [], code: [], name: [], short: [], kit: [] },
    players: {
      id: [],
      code: [],
      name: [],
      team: [],
      pos: [],
      price: [],
      status: "",
      chance: [],
      news: [],
      form: [],
      sel: [],
      pts: [],
    },
    fixtures: { id: [], gw: [], h: [], a: [], hd: [], ad: [], ko: [], fin: [], hs: [], as: [] },
    xp: { gws: 38, values: [] },
  };
}

const team = (planFromGw: number): TeamImport => ({
  entryId: 1,
  teamName: "T",
  managerName: "M",
  importedAt: 0,
  startedGw: 1,
  currentGw: planFromGw - 1,
  planFromGw,
  slots: [],
  captain: 0,
  vice: 0,
  bank: 0,
  freeTransfers: 1,
  prices: {},
  chipsUsed: [],
  history: [],
});

const server = { hash: "", file: file(18, T0), team: team(18), points: 0, calls: [] as string[] };
let stop = () => {};
const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
const win = new EventTarget();

const settle = () => vi.advanceTimersByTimeAsync(0).then(() => new Promise((r) => setImmediate(r)));
async function flush() {
  for (let i = 0; i < 20; i++) await settle();
}
const callsTo = (path: string) => server.calls.filter((c) => c.startsWith(path)).length;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: T0 });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (k === "fpl-lineup:entry" ? "1" : null),
    setItem() {},
  });
  vi.stubGlobal("fetch", async (input: string) => {
    server.calls.push(input);
    if (input === "/api/version") {
      const { hash, file: f } = server;
      return Response.json({ hash, url: `/api/bootstrap/${hash}`, generatedAt: f.generatedAt });
    }
    if (input.startsWith("/api/bootstrap/")) return Response.json(server.file);
    if (input === "/api/team/1") return Response.json(server.team);
    const picks: PastPicks = {
      gw: 17,
      slots: [],
      captain: 0,
      vice: 0,
      chip: null,
      points: server.points,
      playerPoints: {},
    };
    return Response.json(picks);
  });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Opens the app on a device holding `saved` data and a team planning from `planFrom`. */
async function open(saved: { hash: string; file: BootstrapFile }, planFrom: number) {
  await writeCachedBootstrap(saved.hash, saved.file);
  await writeTeam(team(planFrom));
  server.calls = [];
  void boot();
  stop = watchGameData();
  await flush();
}

// The store is a module singleton, so this is one visit from start to finish.
it("keeps the gameweek current for as long as the app stays open", async () => {
  // Saved ten days ago with GW16 next; the server can't be reached at first.
  server.hash = "old";
  server.file = file(16, T0 - 10 * DAY);
  await open({ hash: "old", file: server.file }, 18);
  expect(usePlanner.getState().data).toMatchObject({ currentGw: 17, nextGw: 18 });

  // Newer data, picked up on returning to the app.
  server.hash = "gw18";
  server.file = file(18, T0, 16);
  await vi.advanceTimersByTimeAsync(20_000);
  doc.dispatchEvent(new Event("visibilitychange"));
  await flush();
  expect((await readCachedBootstrap())?.hash).toBe("gw18");
  const checks = callsTo("/api/version");
  win.dispatchEvent(new Event("focus")); // straight after: no second check
  await flush();
  expect(callsTo("/api/version")).toBe(checks);

  // Looking back at GW17 while it's still being played: points update in place.
  server.points = 40;
  usePlanner.setState({ gw: 17 });
  const { loadPast } = await import("./store");
  await loadPast(17);
  expect(usePlanner.getState().past[17]).toMatchObject({ points: 40 });
  server.points = 55;
  server.hash = "gw18b";
  server.file = file(18, T0 + 60_000);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await flush();
  expect(usePlanner.getState().past[17]).toMatchObject({ points: 55 });

  // GW18's deadline passes with the app open. FPL is slow to move on, so the team is retried.
  usePlanner.setState({ gw: 18 });
  server.calls = [];
  for (let m = 0; m < 58; m++) {
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
  }
  expect(Date.now()).toBeGreaterThan(T0 + HOUR);
  expect(usePlanner.getState().data).toMatchObject({ currentGw: 18, nextGw: 19 });
  expect(callsTo("/api/team/1")).toBeGreaterThan(1);
  expect(usePlanner.getState().gw).toBe(18);

  server.team = team(19);
  await vi.advanceTimersByTimeAsync(61_000);
  await flush();
  expect(usePlanner.getState().team?.planFromGw).toBe(19);
  expect(usePlanner.getState().gw).toBe(19);

  // Settled: no more team requests, and nothing at all while hidden.
  server.calls = [];
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await flush();
  expect(callsTo("/api/team/1")).toBe(0);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  server.calls = [];
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(server.calls).toEqual([]);
});

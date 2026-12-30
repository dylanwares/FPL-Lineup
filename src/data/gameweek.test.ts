import { expect, it } from "vitest";
import { firstTickerGw } from "@/fixtures/ticker";
import { withCurrentGameweek } from "./gameweek";
import type { GameData } from "./model";

// Deadlines at 100, 200, 300, 400.
const data = (currentGw: number | null, nextGw: number | null) =>
  ({
    currentGw,
    nextGw,
    events: [1, 2, 3, 4].map((gw) => ({ gw, deadline: gw * 100, finished: false })),
  }) as GameData;

it("leaves up-to-date data alone", () => {
  const d = data(1, 2);
  expect(withCurrentGameweek(d, 199)).toBe(d);
});

it("moves on once deadlines have passed, however many", () => {
  expect(withCurrentGameweek(data(1, 2), 200)).toMatchObject({ currentGw: 2, nextGw: 3 });
  expect(withCurrentGameweek(data(1, 2), 350)).toMatchObject({ currentGw: 3, nextGw: 4 });
  expect(firstTickerGw(withCurrentGameweek(data(1, 2), 350))).toBe(4);
});

it("never moves back behind what FPL says", () => {
  const d = data(2, 3);
  expect(withCurrentGameweek(d, 50)).toBe(d);
});

it("has no next gameweek after the last deadline", () => {
  expect(withCurrentGameweek(data(3, 4), 400)).toMatchObject({ currentGw: 4, nextGw: null });
  const over = data(4, null);
  expect(withCurrentGameweek(over, 999)).toBe(over);
});

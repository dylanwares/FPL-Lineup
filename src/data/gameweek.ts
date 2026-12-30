import type { GameData } from "./model";

/**
 * The game data with its current and next gameweek moved on past any deadline
 * that has gone since it was built. A saved copy can be days old (or offline),
 * and FPL itself takes a while to roll over after a deadline. Never moves back,
 * so a slow device clock can't undo what FPL says. Returns the same object
 * when nothing changes.
 */
export function withCurrentGameweek(data: GameData, now = Date.now()): GameData {
  if (data.nextGw === null) return data; // the season's last deadline has passed
  let next = data.nextGw;
  while (next <= data.events.length && data.events[next - 1].deadline <= now) next++;
  if (next === data.nextGw) return data;
  return { ...data, currentGw: next - 1, nextGw: next > data.events.length ? null : next };
}

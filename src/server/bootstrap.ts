import "server-only";
import { getRules } from "@/config/rules";
import { buildLiveBootstrap } from "@/lib/bootstrap/build";
import { fplSource } from "@/lib/bootstrap/fpl-api-source";
import { xpSource } from "@/lib/bootstrap/xp-source";
import { freshCache } from "./fresh-cache";

/*
 * The game data every screen reads (players, fixtures, projections and which
 * gameweek is next), built from the live FPL API.
 *
 * Whoever asks gets data at most MAX_AGE_MS old, waiting for a rebuild if need
 * be. It isn't `"use cache"` or prerendered: both answer with the old copy and
 * refresh it for the next visitor, so after a quiet spell people saw
 * gameweeks that had long passed.
 */
const MAX_AGE_MS = 30_000;

// Someone is waiting, so give up sooner than a build script would.
const LIVE_FETCH = { retries: 1, baseDelayMs: 400, timeoutMs: 8_000 };

const game = fplSource(LIVE_FETCH);
const xp = xpSource(getRules().lastGw, LIVE_FETCH);
// Cached apart, so a projections outage keeps the last good ones.
const projections = freshCache(() => xp.load(), { maxAgeMs: MAX_AGE_MS });

let lastWarnings = "";

const bootstrap = freshCache(
  async () => {
    const { json, manifest, warnings } = await buildLiveBootstrap({
      game,
      projections: { name: xp.name, load: () => projections.get() },
    });
    // Rebuilt often: only log warnings when they change.
    const text = warnings.join("\n");
    if (text && text !== lastWarnings) console.warn(`bootstrap: warning: ${text}`);
    lastWarnings = text;
    return { json, manifest };
  },
  { maxAgeMs: MAX_AGE_MS },
);

export const getBootstrap = () => bootstrap.get();

/** The copy this server already holds, if it's the one with this hash. */
export function heldBootstrap(hash: string) {
  const held = bootstrap.peek();
  return held?.manifest.hash === hash ? held : null;
}

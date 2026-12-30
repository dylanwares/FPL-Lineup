import { connection } from "next/server";
import { loadContent } from "@/content/load";
import type { ContentFeed } from "@/content/model";
import { freshCache } from "@/server/fresh-cache";

/** Pictures already looked up on article pages, so a refresh doesn't fetch every page again. */
const pageImages = new Map<string, string | null>();

const content = freshCache(
  async (): Promise<ContentFeed> => ({ items: await loadContent({ pageImages }) }),
  // Every source failing is likely a blip: keep the last good feed over an empty one.
  { maxAgeMs: 30_000, usable: (feed) => feed.items.length > 0 },
);

/**
 * GET /api/content: the latest FPL articles and videos from every source,
 * newest first. Read live from the feeds on request (about a second), so this
 * visitor gets the new items, not the next one. Requests within 30 seconds
 * share a copy to go easy on the sources.
 */
export async function GET() {
  await connection();
  return Response.json(await content.get(), { headers: { "cache-control": "no-store" } });
}

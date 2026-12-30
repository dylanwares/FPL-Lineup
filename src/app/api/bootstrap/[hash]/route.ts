import { connection } from "next/server";
import { BOOTSTRAP_HASH_HEADER } from "@/data/manifest";
import { getBootstrap, heldBootstrap } from "@/server/bootstrap";

/**
 * GET /api/bootstrap/{hash}: the game data file /api/version points at.
 * The current hash is immutable, so browsers and the CDN keep it for good.
 * Any other hash (the data changed in between, or another server built the
 * manifest) gets the current data uncached. The header says which data was
 * really sent, so clients never file it under the wrong hash.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ hash: string }> }) {
  await connection();
  const { hash } = await ctx.params;
  const { json, manifest } = heldBootstrap(hash) ?? (await getBootstrap());
  return new Response(json, {
    headers: {
      "content-type": "application/json",
      "cache-control": hash === manifest.hash ? "public, max-age=31536000, immutable" : "no-store",
      [BOOTSTRAP_HASH_HEADER]: manifest.hash,
    },
  });
}

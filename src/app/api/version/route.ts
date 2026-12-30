import { connection } from "next/server";
import { getBootstrap } from "@/server/bootstrap";

/**
 * GET /api/version: the current bootstrap hash and gameweek. Answered live on
 * every request, never prerendered or kept by the CDN, so whoever asks gets
 * the current gameweek rather than whatever the last visitor left behind.
 */
export async function GET() {
  await connection();
  const { manifest } = await getBootstrap();
  return Response.json(manifest, { headers: { "cache-control": "no-store" } });
}

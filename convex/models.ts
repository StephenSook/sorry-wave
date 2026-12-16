// AR model files for "See it on your table". The static site serves public/ with a fixed
// MIME table that has no .usdz or .glb, so it would send them as application/octet-stream,
// and AR Quick Look may then download the file instead of opening it. This route proxies
// exactly six files (two per corner the site shows) from the site's own /models/ path
// with the right content type.
import { httpAction } from "./_generated/server";
import { rateLimiter } from "./limits";

// The browser typecheck reaches this file through convex/_generated/api and
// has no Node types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

/** The corners the site shows. A test keeps this equal to the site's corner list. */
export const MODEL_SLUGS = [
  "chi-halsted-roosevelt",
  "nyc-atlantic-flatbush",
  "ga-chastain-frey",
] as const;

/** The content type for one of the six model files, or null for any other name. */
export function modelContentType(name: string): string | null {
  for (const slug of MODEL_SLUGS) {
    if (name === slug + ".usdz") return "model/vnd.usdz+zip";
    if (name === slug + "-ar.glb") return "model/gltf-binary";
  }
  return null;
}

export const serveModel = httpAction(async (ctx, request): Promise<Response> => {
  const name = new URL(request.url).pathname.replace(/^(?:\/api)?\/models\//, "");
  const type = modelContentType(name);
  if (!type) return Response.json({ error: "Not found" }, { status: 404 });
  // Its own bucket: each answer is up to a few megabytes, and a flood of them must not
  // use up the window the public data routes share.
  if (!(await rateLimiter.limit(ctx, "models")).ok)
    return Response.json({ error: "Too many requests" }, { status: 429 });

  // The deployment's own site URL, never the request's Host header.
  const site = process.env.CONVEX_SITE_URL;
  if (!site) return Response.json({ error: "Unavailable" }, { status: 503 });
  const upstream = await fetch(new URL("/models/" + name, site), { redirect: "error" }).catch(
    () => null,
  );
  // A missing file can come back as the site's HTML page with status 200.
  const html = upstream?.headers.get("content-type")?.startsWith("text/html");
  if (!upstream || upstream.status !== 200 || !upstream.body || html)
    return Response.json({ error: "Bad gateway" }, { status: 502 });

  const headers = new Headers({
    "content-type": type,
    "cache-control": "public, max-age=3600",
    "x-content-type-options": "nosniff",
  });
  const length = upstream.headers.get("content-length");
  if (length && /^\d+$/.test(length)) headers.set("content-length", length);
  return new Response(upstream.body, { status: 200, headers });
});

// AR model files for "See it on your table". The static site serves public/ with a fixed
// MIME table that has no .usdz or .glb, so it would send them as application/octet-stream,
// and AR Quick Look may then download the file instead of opening it. This route proxies
// exactly eight files (two per corner the site shows) from the site's own /models/ path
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
  "ga-frey-skipspann",
] as const;

/** The largest model file the route passes on. The biggest real file is about 1.2 MB. */
export const MODEL_MAX_BYTES = 8 * 1024 * 1024;

/** How long the route waits for the static site, headers and body together. */
export const MODEL_FETCH_TIMEOUT_MS = 10_000;

/** The content type for one of the eight model files, or null for any other name. */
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
  // A name outside the allowlist costs nothing (no fetch), so it does not take a slot.
  if (!type) return Response.json({ error: "Not found" }, { status: 404 });
  // Its own bucket: each answer is up to a few megabytes, and a flood of them must not
  // use up the window the public data routes share.
  if (!(await rateLimiter.limit(ctx, "models")).ok)
    return Response.json({ error: "Too many requests" }, { status: 429 });

  // The deployment's own site URL, never the request's Host header. This route is served
  // under /api (convex.config.ts), and /models/ on the same host belongs to the static
  // site, so this fetch reads the file and never calls the route again.
  const site = process.env.CONVEX_SITE_URL;
  if (!site) return Response.json({ error: "Unavailable" }, { status: 503 });
  const bad = () => Response.json({ error: "Bad gateway" }, { status: 502 });
  // A hung read would hold the action until Convex's own limit. Abort it, like speech.ts.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), MODEL_FETCH_TIMEOUT_MS);
  const late = () => Response.json({ error: "Gateway timeout" }, { status: 504 });
  let bytes: ArrayBuffer | null;
  try {
    const upstream = await fetch(new URL("/models/" + name, site), {
      redirect: "error",
      signal: abort.signal,
    }).catch(() => null);
    if (abort.signal.aborted) return late();
    if (!upstream || upstream.status !== 200) return bad();
    // A missing file can come back as the site's HTML page with status 200.
    const media = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (media === "text/html") return bad();
    const declared = Number(upstream.headers.get("content-length") ?? "0");
    if (declared > MODEL_MAX_BYTES) return bad();
    // Read the whole file so the length sent is the length of the bytes sent, and so a
    // body larger than any real model is refused rather than passed on.
    bytes = await upstream.arrayBuffer().catch(() => null);
    if (abort.signal.aborted) return late();
  } finally {
    clearTimeout(timer);
  }
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MODEL_MAX_BYTES) return bad();

  return new Response(bytes, {
    status: 200,
    headers: {
      "content-type": type,
      "content-length": String(bytes.byteLength),
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
});

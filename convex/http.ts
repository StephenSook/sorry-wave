import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { countAsOf } from "../src/components/freshness";
import { rateLimiter } from "./limits";
import { serveModel } from "./models";
import { webhook as photonWebhook } from "./photonWebhook";

const http = httpRouter();

// convex.config.ts sets httpPrefix "/api", so this route is served at /api/health
// on the deployment's .convex.site host. The static site owns "/".
http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }),
});

// All projections share one validated, account-free query. Reject bad paths before reading it.
const publicApi = httpAction(async (ctx, request): Promise<Response> => {
  const limit = await rateLimiter.limit(ctx, "publicApi");
  if (!limit.ok) return Response.json({ error: "Too many requests" }, { status: 429 });

  const path = new URL(request.url).pathname.replace(/^\/api\//, "/");
  const match = /^\/corners\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/counts)?$/.exec(path);
  const missing = () => Response.json({ error: "Not found" }, { status: 404 });
  if (!match && path !== "/proof" && path !== "/stats") return missing();

  const proof = await ctx.runQuery(api.proof.summary, {});
  if (path === "/proof") return Response.json(proof);
  // Each count with the time it was on file as of (src/components/freshness.ts countAsOf), and
  // the total with the latest of them: the refresh adds Chicago and New York records daily.
  if (path === "/stats") {
    const days = proof.corners.map((c) => countAsOf(c));
    const known = days.filter((d): d is string => d !== undefined);
    return Response.json({
      corners: proof.corners.length,
      records: proof.corners.reduce((sum, c) => sum + c.recordsTotal, 0),
      as_of:
        known.length === days.length && known.length > 0
          ? known.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
          : null,
    });
  }

  const corner = proof.corners.find((c) => c.slug === match?.[1]);
  if (!corner) return missing();
  const snapshot = {
    radius_m: corner.radiusM,
    window_start: corner.windowStart,
    window_end: corner.windowEnd,
    snapshot_sha256: corner.snapshotSha256,
  };
  if (match?.[2]) {
    return Response.json({
      ...snapshot,
      records: corner.recordsTotal,
      as_of: countAsOf(corner) ?? null,
    });
  }
  return Response.json({
    slug: corner.slug,
    title: corner.title,
    city: corner.city,
    ...snapshot,
    retrieved_at: corner.retrievedAt,
    attribution: corner.attribution,
  });
});

http.route({ pathPrefix: "/corners/", method: "GET", handler: publicApi });
http.route({ path: "/proof", method: "GET", handler: publicApi });
http.route({ path: "/stats", method: "GET", handler: publicApi });

// AR models with the content types AR Quick Look and Scene Viewer expect (convex/models.ts).
http.route({ pathPrefix: "/models/", method: "GET", handler: serveModel });

for (const operation of ["scrub", "publish", "takedown"] as const) {
  http.route({
    path: "/clerk/" + operation,
    method: "POST",
    handler: httpAction(async (ctx, request): Promise<Response> => {
      if (!(await rateLimiter.limit(ctx, "clerkApi")).ok)
        return Response.json({ error: "rate_limited" }, { status: 429 });
      const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
      // Check the credential even for a bodyless request. Never forward the
      // whole request, or use an unverified story string in an audit event.
      const body: unknown = await request.json().catch(() => null);
      const story =
        body && typeof body === "object" && "story" in body && typeof body.story === "string"
          ? body.story
          : "";
      if (story.length > 64) return Response.json({ error: "story_too_long" }, { status: 400 });
      const result = await ctx.runAction(internal.clerk.route, {
        operation,
        bearer: bearer ?? "",
        story,
      });
      return Response.json(result.body, { status: result.status });
    }),
  });
}

// Text it instead: Photon's signed deliveries, served at /api/photon/webhook.
http.route({ path: "/photon/webhook", method: "POST", handler: photonWebhook });

export default http;

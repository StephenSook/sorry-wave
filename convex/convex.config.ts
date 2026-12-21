import { defineApp } from "convex/server";
import { v } from "convex/values";
import staticHosting from "@convex-dev/static-hosting/convex.config";
import rateLimiter from "@convex-dev/rate-limiter/convex.config";
import photon from "@photon-ai/convex/convex.config";
import geospatial from "@convex-dev/geospatial/convex.config";
import presence from "@convex-dev/presence/convex.config";

// The static site (the Vite build in dist/) is served from "/" by the
// static-hosting component. This app's own HTTP routes in convex/http.ts
// move under "/api".
const app = defineApp({
  httpPrefix: "/api",
  // Every variable the backend reads, and no others (scripts/check-claims.mjs checks both ways).
  // All are optional: a new clone deploys with none set, and a feature whose variable is missing
  // stays off or refuses. What each one does is in .env.example.
  env: {
    // Voice, and the model's street check.
    ASSEMBLYAI_API_KEY: v.optional(v.string()),
    SW_GATEWAY: v.optional(v.string()),
    SW_DAILY_USD_CAP: v.optional(v.string()),
    SW_PAUSE: v.optional(v.string()),
    // Georgia's crash records.
    SW_GDOT_PUBLIC: v.optional(v.string()),
    // The corner clerk, which asks WorkOS what it may do.
    WORKOS_API_KEY: v.optional(v.string()),
    SW_CLERK_MODE: v.optional(v.string()),
    SW_CLERK_ORG_ID: v.optional(v.string()),
    SW_CLERK_BLUEPRINT_ID: v.optional(v.string()),
    SW_CLERK_BLUEPRINT_SCOPED: v.optional(v.string()),
    SW_CLERK_KEY: v.optional(v.string()),
    SW_CLERK_KEY_SCOPED: v.optional(v.string()),
    SW_CLERK_KEY_REVOKED: v.optional(v.string()),
    // Text it instead, through Photon.
    SW_PHOTON: v.optional(v.string()),
    SW_PHOTON_HMAC_KEY: v.optional(v.string()),
    PHOTON_PROJECT_ID: v.optional(v.string()),
    PHOTON_API_KEY: v.optional(v.string()),
    PHOTON_WEBHOOK_SECRET: v.optional(v.string()),
    // Sentry check-ins for the scheduled jobs.
    SENTRY_DSN: v.optional(v.string()),
  },
});
app.use(staticHosting, { httpPrefix: "/" });
app.use(rateLimiter);
// Text it instead (convex/photon.ts). Its webhook route is our own, in convex/http.ts.
app.use(photon);
// The nearest corner to a point picked on the map (convex/geo.ts).
app.use(geospatial);
// "N here now" on a corner page, a count only (convex/presence.ts).
app.use(presence);

export default app;

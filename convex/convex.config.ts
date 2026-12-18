import { defineApp } from "convex/server";
import { v } from "convex/values";
import firecrawl from "@firecrawl/firecrawl-convex/convex.config";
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
  env: { FIRECRAWL_API_KEY: v.string() },
});
app.use(staticHosting, { httpPrefix: "/" });
app.use(rateLimiter);
// Text it instead (convex/photon.ts). Its webhook route is our own, in convex/http.ts.
app.use(photon);
// The nearest corner to a point picked on the map (convex/geo.ts).
app.use(geospatial);
// "N here now" on a corner page, a count only (convex/presence.ts).
app.use(presence);
// Who is already working on a corner: official pages, found and read by Firecrawl (convex/cornerWork.ts).
app.use(firecrawl, { env: { FIRECRAWL_API_KEY: app.env.FIRECRAWL_API_KEY } });

export default app;

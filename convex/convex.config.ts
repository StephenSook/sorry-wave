import { defineApp } from "convex/server";
import staticHosting from "@convex-dev/static-hosting/convex.config";
import rateLimiter from "@convex-dev/rate-limiter/convex.config";
import photon from "@photon-ai/convex/convex.config";

// The static site (the Vite build in dist/) is served from "/" by the
// static-hosting component. This app's own HTTP routes in convex/http.ts
// move under "/api".
const app = defineApp({ httpPrefix: "/api" });
app.use(staticHosting, { httpPrefix: "/" });
app.use(rateLimiter);
// Text it instead (convex/photon.ts). Its webhook route is our own, in convex/http.ts.
app.use(photon);

export default app;

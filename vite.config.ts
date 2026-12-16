import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Set by @convex-dev/static-hosting when it builds for a sub-path mount.
  base: process.env.STATIC_HOSTING_BASE_PATH ?? "/",
  build: {
    // Source maps are written for Sentry but not linked from the bundle.
    // scripts/sentry-sourcemaps.sh uploads them, then deletes them from dist/.
    sourcemap: "hidden",
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
});

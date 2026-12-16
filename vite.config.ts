import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Writes chunk names, imports and module ids to .bundle-stats/ for scripts/check-bundle.mjs. */
function bundleStats(): Plugin {
  return {
    name: "bundle-stats",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle)
        .filter((item) => item.type === "chunk")
        .map((chunk) => ({
          fileName: chunk.fileName,
          name: chunk.name,
          isEntry: chunk.isEntry,
          imports: chunk.imports,
          dynamicImports: chunk.dynamicImports,
          modules: Object.keys(chunk.modules),
        }));
      mkdirSync(".bundle-stats", { recursive: true });
      writeFileSync(".bundle-stats/chunks.json", JSON.stringify(chunks, null, 2));
    },
  };
}

/**
 * The body of dist/status.json: the commit the build came from and when it was built.
 * `release` is VITE_SENTRY_RELEASE, the same value the bundle carries as its Sentry
 * release; scripts/deploy.sh sets it to `git rev-parse HEAD` before it builds. A local
 * build has none, so its sha is null.
 */
export function buildStatus(release: string | undefined, builtAt: Date): string {
  if (release && !/^[0-9a-f]{40}$/.test(release)) {
    throw new Error(
      `VITE_SENTRY_RELEASE is ${JSON.stringify(release)}, not a full 40-character commit SHA`,
    );
  }
  return `${JSON.stringify({ sha: release || null, builtAt: builtAt.toISOString() })}\n`;
}

/**
 * Writes dist/status.json, so anyone can ask the deployed site which commit it serves.
 * Static hosting serves it with max-age=0 (its name holds no hash), so it is never stale.
 */
function statusFile(): Plugin {
  let body = "";
  return {
    name: "status-file",
    apply: "build",
    buildStart() {
      // Read before the build, from the same variable the release in the bundle comes from.
      body = buildStatus(process.env.VITE_SENTRY_RELEASE, new Date());
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "status.json", source: body });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), bundleStats(), statusFile()],
  // Set by @convex-dev/static-hosting when it builds for a sub-path mount.
  base: process.env.STATIC_HOSTING_BASE_PATH ?? "/",
  build: {
    // Source maps are written for Sentry but not linked from the bundle.
    // scripts/sentry-sourcemaps.sh uploads them, then deletes them from dist/.
    sourcemap: "hidden",
    rollupOptions: {
      output: {
        // @convex-dev/static-hosting caches a file for a year only when its hash holds a digit,
        // "_" or "-". A fixed "-0" suffix makes every hashed file match.
        entryFileNames: "assets/[name]-[hash]-0.js",
        chunkFileNames: "assets/[name]-[hash]-0.js",
        assetFileNames: "assets/[name]-[hash]-0[extname]",
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
});

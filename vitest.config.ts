import { readFile } from "node:fs/promises";
import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";

// convex-test loads convex/kernel.ts, which imports a .wasm file. The Convex bundler turns
// that import into a WebAssembly.Module; this does the same under Vitest, from the bytes.
const wasmModule: Plugin = {
  name: "wasm-module",
  enforce: "pre",
  async load(id) {
    if (!id.endsWith(".wasm")) return null;
    const base64 = (await readFile(id)).toString("base64");
    return [
      `const bytes = Uint8Array.from(atob("${base64}"), (c) => c.charCodeAt(0));`,
      "export default new WebAssembly.Module(bytes);",
    ].join("\n");
  },
};

export default defineConfig({
  plugins: [react()],
  test: {
    // A run that finds no tests fails instead of passing.
    passWithNoTests: false,
    projects: [
      {
        plugins: [wasmModule],
        test: {
          name: "convex",
          include: ["convex/**/*.test.ts"],
          exclude: ["convex/**/*.node.test.ts"],
          environment: "edge-runtime",
          server: {
            deps: {
              inline: ["convex-test", "@convex-dev/rate-limiter", "@convex-dev/batch-worker"],
            },
          },
        },
      },
      {
        // Convex Node actions that need Node APIs (Mastra), on the same convex-test harness.
        plugins: [wasmModule],
        test: {
          name: "convex-node",
          include: ["convex/**/*.node.test.ts"],
          environment: "node",
          server: {
            deps: {
              inline: ["convex-test", "@convex-dev/rate-limiter", "@convex-dev/batch-worker"],
            },
          },
        },
      },
      {
        test: {
          name: "kernel",
          include: ["kernel/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "web",
          include: ["src/**/*.test.{ts,tsx}"],
          environment: "jsdom",
          setupFiles: ["./src/test/setup.ts"],
          // The token test reads tokens.css as text. Without this, Vitest
          // hands every stylesheet import an empty string.
          css: { include: [/src\/styles\/tokens\.css/] },
        },
      },
      {
        test: {
          name: "data",
          include: ["data/**/*.test.{ts,mjs}"],
          environment: "node",
        },
      },
      {
        test: {
          name: "config",
          include: ["vite.config.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});

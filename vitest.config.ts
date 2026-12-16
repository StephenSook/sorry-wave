import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    // A run that finds no tests fails instead of passing.
    passWithNoTests: false,
    projects: [
      {
        test: {
          name: "convex",
          include: ["convex/**/*.test.ts"],
          environment: "edge-runtime",
          server: { deps: { inline: ["convex-test"] } },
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
    ],
  },
});

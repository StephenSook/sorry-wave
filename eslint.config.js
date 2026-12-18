import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import { reactRefresh } from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores([
    "dist",
    "dist-e2e",
    ".bundle-stats",
    "coverage",
    "playwright-report",
    "test-results",
    ".convex",
    ".local-logs",
    "convex/_generated",
    "kernel/target",
  ]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite()],
  },
  {
    files: ["*.config.{js,ts}", "e2e/**/*.ts", "kernel/**/*.ts", "data/**/*.ts"],
    languageOptions: {
      globals: globals.node,
    },
  },
]);

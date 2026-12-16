/// <reference types="vite/client" />

// The Convex modules convexTest() loads, plus _generated so it can find the
// module root. Test files are left out. Note: the extglob pattern in the
// convex-test docs ("./**/!(*.*.*)*.*s") matches nothing under Vite 8.
export const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"]);

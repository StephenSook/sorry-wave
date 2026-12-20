import { expect, test } from "@playwright/test";
import { CONVEX_URL } from "./urls";
import { KERNEL_SHA256 } from "../src/kernel/artifact";

// Kernel parity on real data. Convex runs proof:kernelParity: the kernel's
// sw_count_same_movement over the judge-door corner's crash records (the committed City of
// Chicago snapshot, seeded by e2e/seed.setup.ts) for its three most common movements. The
// page loads the same .wasm file through WebAssembly.instantiateStreaming, reads the same
// records through corners:pile, and counts the same keys with the same function. Both must
// give the same kernelHash and the same counts, and both must equal a plain recount.

const convexUrl = process.env.E2E_CONVEX_URL ?? CONVEX_URL;

interface Parity {
  slug: string;
  kernelHash: string;
  records: number;
  keys: string[];
  counts: number[];
  recount: number[];
}

test("browser and Convex give the same kernelHash and counts for three movement keys", async ({
  page,
  request,
}) => {
  const response = await request.post(`${convexUrl}/api/query`, {
    data: { path: "proof:kernelParity", args: {}, format: "json" },
  });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { status: string; value: Parity | null };
  expect(body.status).toBe("success");
  const server = body.value;
  if (server === null) throw new Error("the judge-door corner is not seeded");
  // Not vacuous: the whole snapshot is there and each key has records.
  expect(server.records).toBe(384);
  expect(server.keys).toHaveLength(3);
  expect(server.counts.every((n) => n > 0)).toBe(true);
  expect(server.counts).toEqual(server.recount);
  expect(server.kernelHash).toBe(KERNEL_SHA256);

  await page.goto("/");
  const browser = await page.evaluate(
    async ([url, slug, keys]) => {
      // Variables, so neither TypeScript nor Vite tries to resolve these at build time.
      const loadPath = "/src/kernel/load.ts";
      const movementsPath = "/src/kernel/movements.ts";
      const { loadKernel } = (await import(
        /* @vite-ignore */ loadPath
      )) as typeof import("../src/kernel/load");
      const { countSameMovements } = (await import(
        /* @vite-ignore */ movementsPath
      )) as typeof import("../src/kernel/movements");
      const res = await fetch(`${url}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "corners:pile", args: { slug }, format: "json" }),
      });
      const pile = (await res.json()) as {
        value: {
          corner: { legs: { legId: string; bearingDeg: number }[] };
          records: { x: number; y: number; movementKey?: string; otherMovements?: string[] }[];
        };
      };
      const loaded = await loadKernel();
      return {
        via: loaded.via,
        kernelHash: loaded.kernelHash,
        records: pile.value.records.length,
        counts: countSameMovements(loaded.kernel, pile.value.corner.legs, pile.value.records, keys),
      };
    },
    [convexUrl, server.slug, server.keys] as const,
  );

  expect(browser.via).toBe("streaming");
  expect(browser.kernelHash).toBe(server.kernelHash);
  expect(browser.records).toBe(server.records);
  expect(browser.counts).toEqual(server.counts);
});

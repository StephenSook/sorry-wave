import { expect, test } from "@playwright/test";
import { CONVEX_URL } from "./urls";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { fixtureKeys, fixtureRecords, type FixtureRun } from "../src/kernel/fixture";

// Kernel parity across both runtimes. The page loads the committed .wasm file through
// WebAssembly.instantiateStreaming and runs the synthetic fixture; the same fixture runs in
// the kernel:selfTest Convex query; both must equal a plain TypeScript count. The page
// imports the kernel modules from the Vite dev server, so this runs under the default e2e
// config (`npm run dev`), not against a production build.

// The Convex backend the selfTest query is sent to. E2E_CONVEX_URL points a one-off run at
// a backend on other ports; the default config uses the fixed local one.
const convexUrl = process.env.E2E_CONVEX_URL ?? CONVEX_URL;

type BrowserRun = FixtureRun & { via: string; sha256: string; bytes: number };

/** Plain TypeScript count, independent of the kernel: what every runtime must agree with. */
function expectedCounts(): number[] {
  const records = fixtureRecords();
  return fixtureKeys().map(
    (key) =>
      records.filter((r) => r.fromLeg >= 0 && r.turn <= 3 && ((r.fromLeg << 8) | r.turn) === key)
        .length,
  );
}

test("the kernel streams into the browser and agrees with Convex on the fixture", async ({
  page,
  request,
}) => {
  const wasmContentTypes: string[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.endsWith(".wasm")) {
      wasmContentTypes.push(response.headers()["content-type"] ?? "");
    }
  });
  await page.goto("/");

  const browser: BrowserRun = await page.evaluate(async () => {
    // Variables, so neither TypeScript nor Vite tries to resolve these at build time.
    const loadPath = "/src/kernel/load.ts";
    const fixturePath = "/src/kernel/fixture.ts";
    const { loadKernel } = (await import(
      /* @vite-ignore */ loadPath
    )) as typeof import("../src/kernel/load");
    const { runFixture } = (await import(
      /* @vite-ignore */ fixturePath
    )) as typeof import("../src/kernel/fixture");
    const loaded = await loadKernel();
    return {
      via: loaded.via,
      sha256: loaded.sha256,
      bytes: loaded.bytes,
      ...runFixture(loaded.kernel),
    };
  });

  expect(browser.via).toBe("streaming");
  expect(wasmContentTypes).toContain("application/wasm");
  expect(browser.sha256).toBe(KERNEL_SHA256);
  expect(browser.records).toBe(fixtureRecords().length);
  expect(browser.countsByKey).toEqual(expectedCounts());
  expect(browser.withinRadius40).toBe(browser.records);

  const response = await request.post(`${convexUrl}/api/query`, {
    data: { path: "kernel:selfTest", args: {}, format: "json" },
  });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as {
    status: string;
    value: FixtureRun & { buildSha256: string };
  };
  expect(body.status).toBe("success");
  // Convex reports the hash recorded at build time; the browser measured the bytes it fetched.
  expect(body.value.buildSha256).toBe(browser.sha256);
  expect(body.value.records).toBe(browser.records);
  expect(body.value.countsByKey).toEqual(browser.countsByKey);
  expect(body.value.withinRadius40).toBe(browser.withinRadius40);
});

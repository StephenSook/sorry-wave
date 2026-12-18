import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { cornerGeometryProblem } from "../src/corner/geometry";
import { CORNER_SLUGS } from "../src/routes/corners";
import { expectSameRelease } from "./release";

// Each deploy opens one corner page in a browser (console.spec.ts), and each corner's road file
// is its own hashed static file (src/corner/cornerFiles.ts). So this reads the map from corner
// to road file that the deployed scripts use, fetches every corner's file, and checks it is
// this commit's road for that corner, byte for byte as JSON. It opens no page and calls no
// backend, so it adds nothing to the backend's reads.
test("every corner's road file is served and is that corner's road", async ({ request }) => {
  await expectSameRelease(request);
  const home = await request.get("/");
  expect(home.ok()).toBe(true);
  const scripts = [...(await home.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map(
    (m) => m[1],
  );
  expect(scripts.length).toBeGreaterThan(0);
  let code = "";
  for (const script of scripts) {
    const response = await request.get(script);
    expect(response.ok(), script).toBe(true);
    code += await response.text();
  }
  for (const slug of CORNER_SLUGS) {
    // The entry in cornerFiles.ts's FILES map, as the build writes it: "slug":`/assets/x.json`.
    // Only a hashed file under /assets/ counts: a bare or outside path is not the build's file.
    const entry = new RegExp(`"${slug}":[\`"'](\\/assets\\/[^\`"'/]+\\.json)[\`"']`, "g");
    const names = new Set([...code.matchAll(entry)].map((m) => m[1]));
    expect([...names], `${slug}: its road file in the deployed scripts' map`).toHaveLength(1);
    const [name] = names;
    const response = await request.get(name);
    expect(response.ok(), name).toBe(true);
    const served: unknown = await response.json();
    expect(cornerGeometryProblem(served, slug), name).toBeUndefined();
    const committed: unknown = JSON.parse(
      readFileSync(new URL(`../data/corners/${slug}.json`, import.meta.url), "utf8"),
    );
    expect(served, `${name} against data/corners/${slug}.json`).toEqual(committed);
  }
});

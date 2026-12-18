import { expect, test } from "@playwright/test";
import { cornerGeometryProblem } from "../src/corner/geometry";
import { CORNER_SLUGS } from "../src/routes/corners";

// Each deploy opens one corner page in a browser (console.spec.ts), and each corner's road file
// is its own hashed static file (src/corner/cornerFiles.ts). So this fetches the road file of
// every corner, by the name the deployed scripts give it, and checks it is that corner's road.
// It opens no page and calls no backend, so it adds nothing to the backend's reads.
test("every corner's road file is served and is that corner's road", async ({ request }) => {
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
    const names = new Set(code.match(new RegExp(`/assets/${slug}-[\\w-]+\\.json`, "g")) ?? []);
    expect([...names], `${slug}: the road file names in the deployed scripts`).toHaveLength(1);
    const [name] = names;
    const response = await request.get(name);
    expect(response.ok(), name).toBe(true);
    expect(cornerGeometryProblem(await response.json(), slug), name).toBeUndefined();
  }
});

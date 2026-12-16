import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// The web project runs in jsdom, so paths are resolved from the repo root like the other tests.
const file = (path: string) => readFileSync(join(process.cwd(), path));
const read = (path: string) => file(path).toString("utf8");

// Without a linked icon every browser asks for /favicon.ico, which 404s and logs a console
// error on every page. The links must point at files the static site actually serves.
it("links a tab icon and a home screen icon that exist in public/", () => {
  const html = read("index.html");
  expect(html).toMatch(/<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml" \/>/);
  expect(html).toMatch(/<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" \/>/);
  expect(read("public/favicon.svg")).toContain("<svg");
  const png = file("public/apple-touch-icon.png");
  expect([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG");
  // 180 x 180 is the size iOS uses for a home screen icon.
  expect(png.readUInt32BE(16)).toBe(180);
  expect(png.readUInt32BE(20)).toBe(180);
});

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

// iOS rounds the home screen icon itself and fills any transparent pixel with black, so the PNG
// must be opaque: colour type 2 (RGB, no alpha channel) and no tRNS transparency chunk.
it("ships an opaque home screen icon", () => {
  const png = file("public/apple-touch-icon.png");
  expect(png[25]).toBe(2);
  expect(png.includes(Buffer.from("tRNS"))).toBe(false);
});

// The tab icon and the brand files draw with no font, script or linked file: the wordmark text
// is outlined to paths. They use only the locked colours: accent, the base and white ink.
const LOCKED = ["#FFD21F", "#070912", "#FFFFFF"];
const WORDMARKS = [
  "public/brand/sorry-wave-wordmark.svg",
  "public/brand/sorry-wave-wordmark-light.svg",
  "public/brand/sorry-wave-wordmark-stacked.svg",
  "public/brand/sorry-wave-wordmark-stacked-light.svg",
];
it.each(["public/favicon.svg", "public/brand/sorry-wave-mark.svg", ...WORDMARKS])(
  "%s is a self-contained SVG in the locked colours",
  (path) => {
    const svg = read(path);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).not.toMatch(/<(script|text|image|foreignObject|style)\b|href=/i);
    const fills = new Set(
      [...svg.matchAll(/fill="(#[0-9a-f]{6})"/gi)].map((m) => m[1].toUpperCase()),
    );
    expect(fills.size).toBeGreaterThan(0);
    for (const fill of fills) expect(LOCKED).toContain(fill);
  },
);

it.each(WORDMARKS)("%s names itself for screen readers", (path) => {
  expect(read(path)).toContain("<title>Sorry Wave</title>");
});

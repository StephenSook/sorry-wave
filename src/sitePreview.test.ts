import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// The web project runs in jsdom, so paths are resolved from the repo root like the other tests.
const file = (path: string) => readFileSync(join(process.cwd(), path));
const read = (path: string) => file(path).toString("utf8");

const SITE = "https://moonlit-salmon-276.convex.site";
const LINE =
  "Nearly got hit crossing? Say what happened. Watch it land on the real corner, next to every crash on file.";

function meta(html: string, attr: "name" | "property", key: string): string | undefined {
  // Long tags are wrapped across lines by the formatter, so any whitespace may follow "<meta".
  const tag = html.match(new RegExp(`<meta\\s+${attr}="${key.replace(/[.:]/g, "\\$&")}"[^>]*>`));
  return tag?.[0].match(/content="([^"]*)"/)?.[1];
}

// A link to the site shared on X, LinkedIn, Discord or iMessage previews blank without these.
// Crawlers fetch the image without running the page, so its URL must be absolute.
it("describes the site and names a preview card for shared links", () => {
  const html = read("index.html");
  expect(meta(html, "name", "description")).toBe(LINE);
  expect(meta(html, "property", "og:title")).toBe("Sorry Wave");
  expect(meta(html, "property", "og:description")).toBe(LINE);
  expect(meta(html, "property", "og:type")).toBe("website");
  expect(meta(html, "property", "og:url")).toBe(`${SITE}/`);
  expect(meta(html, "property", "og:image")).toBe(`${SITE}/og.png`);
  expect(meta(html, "property", "og:image:width")).toBe("1200");
  expect(meta(html, "property", "og:image:height")).toBe("630");
  expect(meta(html, "property", "og:image:alt")).toMatch(/Halsted St and Roosevelt Rd/);
  expect(meta(html, "name", "twitter:card")).toBe("summary_large_image");
  expect(meta(html, "name", "twitter:image")).toBe(`${SITE}/og.png`);
});

it("serves the preview card from public/ at the size the tags declare", () => {
  const png = file("public/og.png");
  expect([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG");
  expect(png.readUInt32BE(16)).toBe(1200);
  expect(png.readUInt32BE(20)).toBe(630);
  // X refuses preview images over 5 MB; stay far below it.
  expect(png.length).toBeLessThan(1_000_000);
});

// Without this file every crawler's first request is a 404 in the logs.
it("serves a robots.txt that lets crawlers read the site", () => {
  expect(existsSync(join(process.cwd(), "public/robots.txt"))).toBe(true);
  const robots = read("public/robots.txt");
  expect(robots).toMatch(/^User-agent: \*$/m);
  expect(robots).not.toMatch(/^Disallow: \/\s*$/m);
});

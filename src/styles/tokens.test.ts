import { describe, expect, it } from "vitest";
import css from "./tokens.css?raw";

/** The locked palette. A change here is a design decision, not a refactor. */
const LOCKED: Record<string, string> = {
  bg: "#070912",
  panel: "#10131c",
  "panel-head": "#171b26",
  ink: "#ffffff",
  "ink-body": "#c7cad1",
  "ink-dim": "#8e93a0",
  accent: "#ffd21f",
  "on-accent": "#14130e",
  info: "#8faaf2",
  pass: "#3ddba4",
  fail: "#ff6b57",
  kerb: "#7a8091",
  buildings: "#262b38",
};

const SURFACES = ["bg", "panel", "panel-head"] as const;
const TEXT = ["ink", "ink-body", "ink-dim", "accent", "info", "pass", "fail"] as const;

function token(name: string): string {
  const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})\\s*;`, "i"));
  if (!match) throw new Error(`tokens.css has no six-digit --color-${name}`);
  return match[1].toLowerCase();
}

/** WCAG 2.x relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("colour tokens", () => {
  it("measures contrast the way WCAG does", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it.each(Object.entries(LOCKED))("keeps %s at its locked value", (name, hex) => {
    expect(token(name)).toBe(hex);
  });

  it.each(TEXT.flatMap((fg) => SURFACES.map((bg) => [fg, bg] as const)))(
    "%s passes AA as body text on %s",
    (fg, bg) => {
      expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("passes AA for text on the accent fill", () => {
    expect(contrast(token("on-accent"), token("accent"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the kerb line readable as a line on every surface, and as text on the base", () => {
    for (const bg of SURFACES) {
      expect(contrast(token("kerb"), token(bg))).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(token("kerb"), token("bg"))).toBeGreaterThanOrEqual(4.5);
  });

  it("writes true ratios in the comment table", () => {
    const rows = [
      ...css.matchAll(
        /^\s*([a-z-]+)\s+#[0-9A-Fa-f]{6}\s+(\d+\.\d\d)\s+(\d+\.\d\d)\s+(\d+\.\d\d)\s*$/gm,
      ),
    ];
    expect(rows.map((r) => r[1])).toEqual([...TEXT, "kerb", "buildings"]);
    for (const [, name, ...written] of rows) {
      const measured = SURFACES.map((bg) => contrast(token(name), token(bg)).toFixed(2));
      expect(written, name).toEqual(measured);
    }
    const onAccent = css.match(/on-accent #14130E on accent #FFD21F\s+(\d+\.\d\d)/);
    expect(onAccent?.[1]).toBe(contrast(token("on-accent"), token("accent")).toFixed(2));
  });
});

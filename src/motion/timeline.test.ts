import { describe, expect, it } from "vitest";
import {
  CORNER_DRAW,
  cornerDrawMs,
  dropAt,
  dropStaggerMs,
  fadeAt,
  RECORDS_DROP,
  recordsDropMs,
  REDUCED_FADE_MS,
} from "./timeline";

describe("the named intro motions", () => {
  it("match the plan: M1 corner.draw and M2 records.drop", () => {
    expect(CORNER_DRAW).toMatchObject({
      name: "corner.draw",
      durationMs: 600,
      staggerMs: 60,
      ease: "power2.out",
    });
    expect(RECORDS_DROP).toMatchObject({
      name: "records.drop",
      durationMs: 200,
      ease: "power3.out",
      fromScale: 0.6,
      startAtFraction: 0.7,
      maxStaggerMs: 15,
      staggerCapMs: 900,
    });
    expect(REDUCED_FADE_MS).toBe(150);
  });
});

describe("corner.draw length", () => {
  it("is one road's draw plus a stagger per road after the first", () => {
    expect(cornerDrawMs(1)).toBe(600);
    expect(cornerDrawMs(9)).toBe(600 + 8 * 60);
    expect(cornerDrawMs(0)).toBe(0);
  });
});

describe("records.drop stagger", () => {
  it("is 15 ms for a small pile", () => {
    expect(dropStaggerMs(10)).toBe(15);
    expect(dropStaggerMs(60)).toBe(15);
  });

  it("shrinks so the whole stagger never passes 900 ms", () => {
    for (const n of [61, 113, 384, 674, 5000]) {
      expect(dropStaggerMs(n)).toBeCloseTo(900 / n, 10);
      expect(dropStaggerMs(n) * n).toBeLessThanOrEqual(900 + 1e-9);
    }
  });

  it("gives the drop's length from the first record's start to the last one's end", () => {
    expect(recordsDropMs(0)).toBe(0);
    expect(recordsDropMs(1)).toBe(200);
    expect(recordsDropMs(10)).toBe(200 + 9 * 15);
    expect(recordsDropMs(384)).toBeCloseTo(200 + 383 * (900 / 384), 10);
  });
});

describe("one record's drop", () => {
  it("is hidden before its turn, starts at 0.6 scale and lands at full size", () => {
    const n = 10;
    expect(dropAt(0, 3, n)).toEqual({ scale: 0.6, alpha: 0 });
    const start = 3 * dropStaggerMs(n);
    expect(dropAt(start, 3, n).scale).toBeCloseTo(0.6, 10);
    const mid = dropAt(start + 100, 3, n);
    expect(mid.scale).toBeGreaterThan(0.6);
    expect(mid.scale).toBeLessThan(1);
    expect(mid.alpha).toBeGreaterThan(0);
    expect(dropAt(start + 200, 3, n)).toEqual({ scale: 1, alpha: 1 });
    expect(dropAt(1e6, 3, n)).toEqual({ scale: 1, alpha: 1 });
  });

  it("eases out: more than half the growth happens in the first half", () => {
    const half = dropAt(100, 0, 1);
    expect(half.scale - 0.6).toBeGreaterThan((1 - 0.6) / 2);
  });
});

describe("the reduced-motion fade", () => {
  it("goes from 0 to 1 in 150 ms", () => {
    expect(fadeAt(-5)).toBe(0);
    expect(fadeAt(0)).toBe(0);
    expect(fadeAt(75)).toBeCloseTo(0.5, 10);
    expect(fadeAt(150)).toBe(1);
    expect(fadeAt(400)).toBe(1);
  });
});

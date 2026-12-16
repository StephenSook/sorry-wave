import { expect, it } from "vitest";
import { wilson } from "./wilson";

it("gives the Wilson interval for eight of ten", () => {
  expect(wilson(8, 10).map((x) => Number(x.toFixed(2)))).toEqual([0.49, 0.94]);
});
it("leaves the whole range open without trials and bounds the endpoints", () => {
  expect(wilson(0, 0)).toEqual([0, 1]);
  expect(wilson(0, 10)[0]).toBe(0);
  expect(wilson(10, 10)[1]).toBe(1);
});

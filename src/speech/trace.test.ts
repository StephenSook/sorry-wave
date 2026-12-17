import { expect, it, vi } from "vitest";
import { startVoiceTrace, timeStep } from "./trace";

it("copies only fixed timing names and measured milliseconds to the sample writer", async () => {
  const write = vi.fn();
  const trace = startVoiceTrace("ga-chastain-frey", write);
  trace.live("test model");
  trace.turn(false);
  trace.turn(true);
  expect(trace.measure("parse.movement", () => "test words")).toBe("test words");
  await trace.measure("convex.save_account", async () => "test account");
  trace.finish();
  trace.finish();
  expect(write.mock.calls).toEqual(
    [
      "stt.first_partial",
      "stt.end_of_turn",
      "parse.movement",
      "convex.save_account",
      "corner.voice",
    ].map((name) => [{ name, ms: expect.any(Number) }]),
  );
});

it("times one step outside a voice session and writes its sample, even when it fails", async () => {
  const write = vi.fn();
  expect(timeStep("parse.movement", () => "test words", write)).toBe("test words");
  expect(await timeStep("convex.save_account", async () => "test account", write)).toBe(
    "test account",
  );
  await expect(
    timeStep("convex.save_account", () => Promise.reject(new Error("test refusal")), write),
  ).rejects.toThrow("test refusal");
  expect(write.mock.calls).toEqual(
    ["parse.movement", "convex.save_account", "convex.save_account"].map((name) => [
      { name, ms: expect.any(Number) },
    ]),
  );
});

it("never lets a failing writer change a step's result or its error", async () => {
  const write = vi.fn(() => {
    throw new Error("test writer failure");
  });
  expect(timeStep("parse.movement", () => "test words", write)).toBe("test words");
  await expect(
    timeStep("convex.save_account", () => Promise.reject(new Error("test refusal")), write),
  ).rejects.toThrow("test refusal");
  expect(write).toHaveBeenCalledTimes(2);
});

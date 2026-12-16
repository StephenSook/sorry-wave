import { expect, it, vi } from "vitest";
import { startVoiceTrace } from "./trace";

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

import * as Sentry from "@sentry/react";
import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { UnconfiguredApp } from "./App";
import { initSentry } from "./sentry";

// Test data planted in the scope and the SDK's default feedback fields.
const words = "test plate SW12345";
function capture() {
  const sent: string[] = [];
  initSentry("https://public@example.invalid/1", {
    transport: (opts) =>
      Sentry.createTransport(opts, async ({ body }) => {
        sent.push(typeof body === "string" ? body : new TextDecoder().decode(body));
        return { statusCode: 200 };
      }),
  });
  return async () => {
    await Sentry.flush(2000);
    return sent.join("\n");
  };
}
afterEach(async () => {
  await Sentry.close(2000);
});

it("scans feedback for names, email, text, page URLs and screenshots", async () => {
  const read = capture();
  Sentry.withScope((scope) => {
    scope.setUser({ name: words, email: "test@example.invalid" });
    scope.setExtra("text", words);
    scope.addAttachment({ filename: "test.png", data: words });
    Sentry.captureFeedback({
      name: words,
      email: "test@example.invalid",
      message: words,
      url: words,
      tags: { feedback: "drawing", text: words },
    });
  });
  const body = await read();
  expect(body).toContain('"type":"feedback"');
  expect(body).not.toMatch(
    /SW12345|test@example|test.png|"text"|"contact_email"|"user"|"attachment"/,
  );
  const event = JSON.parse(body.split("\n").find((line) => line.includes('"contexts":'))!);
  expect(event.contexts.feedback).toEqual({ message: "Feedback" });
  expect(event.tags).toEqual({ feedback: "drawing" });
});

it("offers only three choices and loads the integration on demand", async () => {
  const read = capture();
  render(<UnconfiguredApp />);
  expect(Sentry.getClient()?.getIntegrationByName("Feedback")).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Feedback" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  for (const name of ["The drawing is wrong", "The words are wrong", "Something else"])
    expect(screen.getByRole("button", { name })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "The words are wrong" }));
  expect(await screen.findByText("Thanks")).toBeVisible();
  expect(Sentry.getClient()?.getIntegrationByName("Feedback")).toBeDefined();
  expect(await read()).toContain('"feedback":"words"');
});

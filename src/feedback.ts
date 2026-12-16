import * as Sentry from "@sentry/react";
import { ALLOWED } from "./telemetry";

export function sendChoice(feedback: string) {
  const client = Sentry.getClient();
  if (!client || !Object.hasOwn(ALLOWED.feedback, feedback))
    throw new Error("Feedback unavailable");
  if (!client.getIntegrationByName("Feedback")) {
    client.addIntegration(
      Sentry.feedbackIntegration({
        autoInject: false,
        showName: false,
        showEmail: false,
        enableScreenshot: false,
      }),
    );
  }
  return Sentry.withScope(() =>
    Sentry.sendFeedback({ message: "Feedback", tags: { feedback } }, { includeReplay: false }),
  );
}

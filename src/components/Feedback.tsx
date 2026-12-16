import { useState } from "react";
import { isEnabled } from "@sentry/react";
import { ALLOWED } from "../telemetry";

const button =
  "min-h-11 font-display text-label text-ink-body uppercase underline-offset-4 hover:text-ink hover:underline";

export function Feedback() {
  const [state, setState] = useState<"closed" | "open" | "sending" | "failed" | "sent">("closed");
  if (!isEnabled()) return null;
  if (state === "sent") return <span role="status">Thanks</span>;
  if (state === "closed")
    return (
      <button type="button" className={button} onClick={() => setState("open")}>
        Feedback
      </button>
    );
  async function send(choice: string) {
    setState("sending");
    try {
      const { sendChoice } = await import("../feedback");
      await sendChoice(choice);
      setState("sent");
    } catch {
      setState("failed");
    }
  }
  return (
    <fieldset className="flex flex-wrap gap-x-4" disabled={state === "sending"}>
      <legend className="sr-only">Feedback</legend>
      {Object.entries(ALLOWED.feedback).map(([choice, label]) => (
        <button type="button" className={button} key={choice} onClick={() => void send(choice)}>
          {label}
        </button>
      ))}
      <button type="button" className={button} onClick={() => setState("closed")}>
        Cancel
      </button>
      {state === "failed" && <span role="alert">Could not send feedback. Try again.</span>}
    </fieldset>
  );
}

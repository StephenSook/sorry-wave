import { useAction, useQuery } from "convex/react";
import { Component, useId, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import { deviceKeyHash, type RoomKind } from "../room/device";

/** What each refusal from photonSeats.optIn tells the person. */
const REFUSED: Record<string, string> = {
  OFF: "Texting is off right now.",
  PAUSED: "Texting is paused right now.",
  BAD_NUMBER: "That is not a phone number or email.",
  SLOW_DOWN: "Too many tries. Wait an hour.",
  BUSY: "Busy right now. Try again soon.",
  FULL: "All lines are taken right now.",
  UPSTREAM: "That did not work. Try again soon.",
};

type State =
  | { step: "ask" }
  | { step: "sending" }
  | { step: "ready"; line: string }
  | { step: "refused"; text: string };

/** Hides the panel if its query throws, so the corner page around it keeps working. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function TextItInstead({ kind }: { kind: RoomKind }) {
  return (
    <Quiet>
      <Panel kind={kind} />
    </Quiet>
  );
}

/**
 * Text it instead: the person gives their number (or iMessage email) and gets a line to text
 * what happened to. The number goes to the server for this one call; nothing here keeps it.
 * Hidden while the server's switch is off.
 */
function Panel({ kind }: { kind: RoomKind }) {
  const status = useQuery(api.photon.status);
  const optIn = useAction(api.photonSeats.optIn);
  const [open, setOpen] = useState(false);
  const [handle, setHandle] = useState("");
  const [state, setState] = useState<State>({ step: "ask" });
  const fieldId = useId();
  if (!status?.on) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState({ step: "sending" });
    try {
      const out = await optIn({ handle, keyHash: await deviceKeyHash(), room: kind });
      setHandle("");
      setState(
        out.ok
          ? { step: "ready", line: out.line }
          : { step: "refused", text: REFUSED[out.reason] ?? REFUSED.UPSTREAM! },
      );
    } catch {
      setState({ step: "refused", text: REFUSED.UPSTREAM! });
    }
  }

  return (
    <section className="max-w-prose short-wide:col-span-full" data-testid="text-it-instead">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="group inline-flex min-h-11 items-center gap-3 text-left font-display text-button leading-snug text-accent uppercase hover:text-ink"
        >
          Text it instead
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rotate-45 border-r-2 border-b-2 group-aria-expanded:rotate-225"
          />
        </button>
      </h2>
      {open &&
        (state.step === "ready" ? (
          <p className="mt-2 text-body text-ink-body" aria-live="polite">
            Text what happened to{" "}
            <a href={`sms:${state.line}`} className="text-accent underline underline-offset-4">
              {state.line}
            </a>{" "}
            from iMessage.{/* A thread keeps the room of its first text (convex/photonData.ts). */}
            {kind === "judge" && " Judge room, unless this number texted the public line first."}
          </p>
        ) : (
          <form onSubmit={submit} className="mt-2 flex flex-col gap-2">
            {/* Photon's shared-line guide says to send as iMessage, not SMS, and lists a green
                SMS bubble under "If your message doesn't arrive"
                (https://photon.codes/docs/beta/get-started/imessage). */}
            <p className="text-body text-ink-body">
              It works only from iMessage, so not from an Android phone.
            </p>
            <label htmlFor={fieldId} className="text-body text-ink-body">
              Your number or iMessage email. We keep a coded copy, never the number.
            </label>
            <div className="flex gap-2">
              <input
                id={fieldId}
                type="text"
                inputMode="tel"
                autoComplete="tel"
                required
                maxLength={254}
                value={handle}
                onChange={(event) => setHandle(event.target.value)}
                className="min-h-11 w-full min-w-0 border border-line bg-bg px-2 text-body text-ink"
              />
              <button
                type="submit"
                disabled={state.step === "sending" || handle.trim() === ""}
                className="inline-flex min-h-11 shrink-0 cursor-pointer items-center bg-accent px-4 font-display text-button text-on-accent uppercase disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-dim"
              >
                Get the line
              </button>
            </div>
            {state.step === "refused" && (
              <p className="text-micro text-ink-body" aria-live="polite">
                {state.text}
              </p>
            )}
          </form>
        ))}
    </section>
  );
}

import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { startSpeech, type StartSpeech } from "../speech/stream";
import { fakeVoice } from "../test/speechFakes";
import { TalkControl, type TalkControlProps } from "./TalkControl";

const CORNER = CORNER_LEXICONS["nyc-atlantic-flatbush"];

// A press can land after React commits a render but before it runs that render's passive
// effects (useEffect). It must still reach the handlers that render passed in: a Big screen
// that just opened has to be shared by the very next press.
it("a press right after a re-render calls that render's onStart", async () => {
  const voice = fakeVoice();
  const start = (options: StartSpeech) =>
    startSpeech({ ...options, openMic: voice.openMic, loadSdk: async () => voice.sdk });
  const first = vi.fn();
  const second = vi.fn();
  const ui = (onStart: () => void, screenNotice?: string) => (
    <TalkControl
      corner={CORNER}
      keyterms={[]}
      mint={voice.mint}
      onMovement={vi.fn<TalkControlProps["onMovement"]>()}
      start={start}
      onStart={onStart}
      screenNotice={screenNotice}
    />
  );
  // Outside act(), so React schedules the commit and the passive effects as separate tasks,
  // as it does in a browser.
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const actEnvironment = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = false;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = () =>
    [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Tell what"));
  try {
    root.render(ui(first));
    for (let i = 0; i < 100 && !button(); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    expect(button()).toBeDefined();

    // The observer's callback runs as a microtask right after the commit's DOM changes,
    // before React's separately scheduled passive effects.
    const pressed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        button()!.click();
        resolve();
      });
      observer.observe(container, { childList: true, subtree: true, characterData: true });
    });
    root.render(ui(second, "Your words show on the big screen."));
    await pressed;
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  } finally {
    root.unmount();
    container.remove();
    env.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  }
});

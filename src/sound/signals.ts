import type { TalkStore } from "../components/talk";
import { ARROW_LAND_EVENT } from "../corner/useLandSignal";
import { PILE_LIT_MARK } from "../motion/probe";
import { disableSound, muteSound, play } from "./cues";

export function listenForLandings() {
  const land = () => play("land");
  const match = () => play("match");
  window.addEventListener(ARROW_LAND_EVENT, land);
  window.addEventListener(PILE_LIT_MARK, match);
  return () => {
    window.removeEventListener(ARROW_LAND_EVENT, land);
    window.removeEventListener(PILE_LIT_MARK, match);
    disableSound();
  };
}

// Follow the store synchronously so a partial can't sound before React draws "Listening".
export function listenForSpeech(store: TalkStore) {
  let release: (() => void) | undefined;
  let previous = store.getState();
  const unsubscribe = store.subscribe(() => {
    const state = store.getState();
    const status = state.speech.status;
    if (status === "connecting" || status === "live") {
      release ??= muteSound();
    } else {
      release?.();
      release = undefined;
      const failed =
        status !== previous.speech.status &&
        (status === "mic_blocked" ||
          status === "busy" ||
          status === "paused" ||
          status === "error");
      if (failed || (state.missed && state.missed !== previous.missed)) play("error");
    }
    previous = state;
  });
  return () => {
    unsubscribe();
    release?.();
  };
}

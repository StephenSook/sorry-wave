import { useSyncExternalStore } from "react";
import { readPref, subscribePrefs, writePref } from "./pref";

const KEY = "sw:sound";

/** Sound is off until the reader turns it on. */
export function soundOn(): boolean {
  return readPref(KEY) === "on";
}

export function setSound(on: boolean) {
  writePref(KEY, on ? "on" : "off");
}

export const onSoundChange = subscribePrefs;

export function useSound(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribePrefs, soundOn), setSound];
}

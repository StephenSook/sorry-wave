import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const android = "android/app/src/main/java/com/stephensookra/sorrywave";
const line = "Your voice goes to AssemblyAI to become words.";

it("uses the same voice notice on web, Android and iOS", () => {
  expect(read("src/components/TalkControl.tsx")).toContain(line);
  expect(read(`${android}/VoiceNotice.kt`)).toContain(line);
  expect(read("ios/SorryWave/VoiceNotice.swift")).toContain(line);
});

it("shows the notice and link in Android Talk", () => {
  const talk = read(`${android}/Talk.kt`);
  expect(talk).not.toContain("AssemblyAI transcribes your audio.");
  expect(talk).toContain("VOICE_NOTICE");
  expect(talk).toContain("Where it goes");
});

it("shows the notice and link in the iOS Tell sheet", () => {
  const sheet = read("ios/SorryWave/TellSheet.swift");
  expect(sheet).toContain("VoiceNotice.line");
  expect(sheet).toContain("Where it goes");
});

// Every generated-speech fixture row (fixtures/speech/, generated speech, not human), with an
// id of its file and index, so a scorer's miss names the row it missed.
import elevenlabs from "../../../fixtures/speech/stress-elevenlabs.json";
import macos from "../../../fixtures/speech/stress-macos-say.json";
import vendors from "../../../fixtures/speech/stress-vendors.json";
import type { SpeechRow } from "./expected";

const FILES = {
  "stress-macos-say": macos,
  "stress-elevenlabs": elevenlabs,
  "stress-vendors": vendors,
};

export const SPEECH_ROWS: (SpeechRow & { id: string })[] = Object.entries(FILES).flatMap(
  ([name, file]) =>
    (file.rows as SpeechRow[]).map((row, i) => ({
      id: `${name}:${i}`,
      corner: row.corner,
      said: row.said,
      heard: row.heard,
      expect: row.expect,
    })),
);

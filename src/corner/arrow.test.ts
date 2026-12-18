import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { parseFinal, parsePartial, type Maneuver } from "../../convex/parse/grammar";
import type { Word } from "../../convex/parse/lexicon";
import { SorryKernel } from "../kernel/api";
import type { PlaceLeg } from "../kernel/place";
import {
  ENGINE_LABEL,
  arrowParts,
  followPartial,
  legSide,
  moveFor,
  placeWords,
  tapSentence,
  wordSegments,
} from "./arrow";

let module: WebAssembly.Module;
const legsBySlug = new Map<string, PlaceLeg[]>();
const TURNS: Maneuver[] = ["LEFT", "RIGHT", "STRAIGHT", "U_TURN"];
const SLUGS = ["chi-halsted-roosevelt", "nyc-atlantic-flatbush", "ga-chastain-frey"];

async function kernel(): Promise<SorryKernel> {
  return new SorryKernel(await WebAssembly.instantiate(module, {}));
}

beforeAll(async () => {
  const file = await readFile(join(process.cwd(), "convex/kernel/sorry_kernel.wasm"));
  module = await WebAssembly.compile(file);
  for (const slug of SLUGS) {
    const text = await readFile(join(process.cwd(), `data/corners/${slug}.json`), "utf8");
    legsBySlug.set(slug, (JSON.parse(text) as { legs: PlaceLeg[] }).legs);
  }
});

/** Words as the speech model sends them, every one final unless `draftFrom` says otherwise. */
function wordsOf(text: string, draftFrom = Number.POSITIVE_INFINITY): Word[] {
  return text.split(" ").map((t, i) => ({
    text: t,
    start: i * 300,
    end: i * 300 + 250,
    confidence: 0.9,
    word_is_final: i < draftFrom,
  }));
}

describe("one Movement from voice, typing and tapping", () => {
  it("tapping a leg and a turn gives a sentence the grammar reads back as the same movement", async () => {
    const k = await kernel();
    let checked = 0;
    for (const slug of SLUGS) {
      const legs = legsBySlug.get(slug) ?? [];
      const lexicon = CORNER_LEXICONS[slug];
      for (const leg of legs) {
        for (const turn of TURNS) {
          const tapped = moveFor(k, legs, leg.legId, turn);
          if (tapped === null) continue;
          const sentence = tapSentence(lexicon, tapped, turn);
          const typed = parseFinal(sentence, lexicon);
          // The voice path parses the same words the same way, streamed or typed.
          const voice = parsePartial(wordsOf(sentence), lexicon).committed;
          expect(typed.kind, sentence).toBe("movement");
          if (typed.kind !== "movement" || voice === null) throw new Error(sentence);
          expect(typed.movement, sentence).toBe(turn);
          expect(voice.movement).toBe(typed.movement);
          expect(voice.fromStreet).toBe(typed.fromStreet);
          expect(voice.toStreet).toBe(typed.toStreet);
          // And the kernel puts the arrow in the same place for all three.
          const placed = placeWords(k, legs, typed, tapped.fromLeg);
          expect(placed.status, sentence).toBe("placed");
          if (placed.status !== "placed") continue;
          expect(placed.move).toEqual(tapped);
          expect(placeWords(k, legs, voice, tapped.fromLeg)).toEqual(placed);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("names a leg by its side of the corner", () => {
    expect(legSide("roosevelt-w")).toBe("west");
    expect(legSide("barrett-lakes-se")).toBe("southeast");
  });

  it("labels every arrow with how it was told, and home's newest story as that", () => {
    expect(ENGINE_LABEL).toEqual({
      voice: "Voice",
      typed: "Typed",
      tap: "Tap",
      replay: "Recorded example",
      story: "Newest story",
    });
  });
});

describe("followPartial", () => {
  const corner = CORNER_LEXICONS["chi-halsted-roosevelt"];
  const legs = () => legsBySlug.get("chi-halsted-roosevelt") ?? [];

  it("commits the arrow only from words marked final", async () => {
    const k = await kernel();
    // "left" is final; the speech model has not settled on the word after it.
    const words = wordsOf("a car turning left from Roosevelt onto Halsted", 4);
    const target = followPartial(k, legs(), parsePartial(words, corner));
    expect(target.committed?.movement).toBe("LEFT");
    expect(target.committed?.placement.status).toBe("ambiguous");
    // The draft already reads the streets; the committed arrow waits for them to be final.
    expect(target.draft?.placement.status).toBe("ambiguous");
    if (target.draft?.placement.status !== "ambiguous") throw new Error("no draft");
    expect(target.draft.placement.options.map((o) => o.toLeg).sort()).toEqual([
      "halsted-n",
      "halsted-s",
    ]);

    // A non-final word that changes the turn moves the draft, never the committed arrow.
    const changing = wordsOf("a car turning left sorry right", 4);
    const moved = followPartial(k, legs(), parsePartial(changing, corner));
    expect(moved.committed?.movement).toBe("LEFT");
    expect(moved.draft?.movement).toBe("RIGHT");
  });

  it("has nothing to draw before a movement is said", async () => {
    const k = await kernel();
    const target = followPartial(k, legs(), parsePartial(wordsOf("so um"), corner));
    expect(target).toEqual({ committed: null, draft: null });
  });
});

describe("wordSegments", () => {
  it("maps each lit word to the part of the arrow it moved", () => {
    const corner = CORNER_LEXICONS["chi-halsted-roosevelt"];
    const sentence = "a car on Roosevelt turning left onto Halsted almost hit me";
    const committed = parsePartial(wordsOf(sentence), corner).committed;
    if (committed === null) throw new Error("no movement");
    const segments = wordSegments(committed);
    const words = sentence.split(" ");
    const at = (w: string) => segments.get(words.indexOf(w));
    expect(at("Roosevelt")).toBe("approach");
    expect(at("turning")).toBe("turn");
    expect(at("left")).toBe("turn");
    expect(at("Halsted")).toBe("exit");
    expect(at("me")).toBeUndefined();
  });
});

describe("arrowParts", () => {
  it("splits the path into approach, turn and exit that join end to end", async () => {
    const k = await kernel();
    const move = moveFor(k, legsBySlug.get("chi-halsted-roosevelt") ?? [], "roosevelt-w", "LEFT");
    if (move === null) throw new Error("no move");
    const parts = arrowParts(move.arc);
    expect(parts.map((p) => p.segment)).toEqual(["approach", "turn", "exit"]);
    const ends = parts.map((p) => p.d.match(/[ML](-?[\d.]+) (-?[\d.]+)/g) ?? []);
    expect(ends[0][ends[0].length - 1].slice(1)).toBe(ends[1][0].slice(1));
    expect(ends[1][ends[1].length - 1].slice(1)).toBe(ends[2][0].slice(1));
  });
});

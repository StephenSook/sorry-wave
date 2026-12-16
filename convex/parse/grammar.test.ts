import { describe, expect, it } from "vitest";
import { parseFinal, parsePartial, type Movement, type ParseResult } from "./grammar";
import type { CornerLexicon, Word } from "./lexicon";

// Leg bearings are the known answers from the corner survey (degrees from north,
// clockwise, pointing out of the junction along each leg).
const ATLANTIC_FLATBUSH: CornerLexicon = {
  slug: "nyc-atlantic-flatbush",
  streets: [
    { id: "atlantic", name: "Atlantic Ave", variants: ["atlantic"] },
    { id: "flatbush", name: "Flatbush Ave", variants: ["flatbush"] },
  ],
  legs: [
    { legId: "atlantic-e", streetId: "atlantic", bearingDeg: 118 },
    { legId: "atlantic-w", streetId: "atlantic", bearingDeg: 295 },
    { legId: "flatbush-s", streetId: "flatbush", bearingDeg: 149 },
    { legId: "flatbush-n", streetId: "flatbush", bearingDeg: 334 },
  ],
};

const CHASTAIN_FREY: CornerLexicon = {
  slug: "ga-chastain-frey",
  streets: [
    { id: "chastain", name: "Chastain Rd", variants: ["chastain", "chastaine", "chasten"] },
    { id: "frey", name: "Frey Rd", variants: ["frey", "frye", "fry"] },
    { id: "barrett", name: "Barrett Lakes Blvd", variants: ["barrett lakes", "barrett"] },
  ],
  legs: [
    { legId: "frey-n", streetId: "frey", bearingDeg: 327 },
    { legId: "barrett-s", streetId: "barrett", bearingDeg: 143 },
    { legId: "chastain-e", streetId: "chastain", bearingDeg: 78 },
    { legId: "chastain-w", streetId: "chastain", bearingDeg: 223.5 },
  ],
};

function movement(result: ParseResult): Movement {
  if (result.kind !== "movement") {
    throw new Error(`expected a movement, got refusal ${result.reason}`);
  }
  return result;
}

describe("parseFinal: the plan's known answers", () => {
  it("reads a walker nearly hit by a right-turning car", () => {
    const m = movement(
      parseFinal("a car turning right almost hit me in the crosswalk", ATLANTIC_FLATBUSH),
    );
    expect(m.seat).toBe("walker");
    expect(m.otherParty?.kind).toBe("vehicle");
    expect(m.movement).toBe("RIGHT");
    expect(m.mover).toBe("other");
    expect(m.involved).toBe("me");
  });

  // The ten sentences from the synthetic voice spike, with the movement each was
  // recorded with and both streets each one names.
  const SPIKE: [CornerLexicon, string, Movement["movement"], string[]][] = [
    [
      ATLANTIC_FLATBUSH,
      "I was crossing Atlantic Avenue at Flatbush and a car turning right almost hit me in the crosswalk.",
      "RIGHT",
      ["atlantic", "flatbush"],
    ],
    [
      ATLANTIC_FLATBUSH,
      "A taxi going straight on Flatbush ran the red light while I was walking across Atlantic Avenue.",
      "STRAIGHT",
      ["atlantic", "flatbush"],
    ],
    [
      ATLANTIC_FLATBUSH,
      "On Flatbush Avenue at Atlantic, a bus turning left cut right in front of my bike.",
      "LEFT",
      ["atlantic", "flatbush"],
    ],
    [
      ATLANTIC_FLATBUSH,
      "At Atlantic and Flatbush, a car made a left turn and nearly clipped me on the corner.",
      "LEFT",
      ["atlantic", "flatbush"],
    ],
    [
      ATLANTIC_FLATBUSH,
      "A delivery truck was turning right from Atlantic onto Flatbush and almost ran me over.",
      "RIGHT",
      ["atlantic", "flatbush"],
    ],
    [
      CHASTAIN_FREY,
      "Walking to class at Chastain and Frey, a car turning right on red almost hit me.",
      "RIGHT",
      ["chastain", "frey"],
    ],
    [
      CHASTAIN_FREY,
      "At Frey Road and Chastain Road, a pickup going straight blew through the light as I crossed.",
      "STRAIGHT",
      ["chastain", "frey"],
    ],
    [
      CHASTAIN_FREY,
      "A car turning left from Chastain onto Frye nearly hit me in the crosswalk.",
      "LEFT",
      ["chastain", "frey"],
    ],
    [
      CHASTAIN_FREY,
      "I was crossing Chastain Road at Frey when an SUV went straight through the red.",
      "STRAIGHT",
      ["chastain", "frey"],
    ],
    [
      CHASTAIN_FREY,
      "On Frey at Chastain, a driver making a right turn didn't even look and almost hit me.",
      "RIGHT",
      ["chastain", "frey"],
    ],
  ];

  it.each(SPIKE)("spike sentence: %s / %s", (corner, text, want, streets) => {
    const m = movement(parseFinal(text, corner));
    expect(m.movement).toBe(want);
    expect([...new Set(m.streetsHeard.map((s) => s.streetId))].sort()).toEqual(streets);
  });

  it("lets a spoken correction flip the movement", () => {
    const first = movement(
      parseFinal("a car turning left almost hit me", ATLANTIC_FLATBUSH),
    ).movement;
    expect(first).toBe("LEFT");
    const fixed = movement(
      parseFinal("a car turning left almost hit me, sorry, my right", ATLANTIC_FLATBUSH),
    );
    expect(fixed.movement).toBe("RIGHT");
    expect(fixed.corrected).toBe(true);
  });

  it("resolves a misheard street name and reports the variant", () => {
    const m = movement(
      parseFinal("a car turning left from Chastain onto Frye Road almost hit me", CHASTAIN_FREY),
    );
    const frey = m.streetsHeard.find((s) => s.streetId === "frey");
    expect(frey?.name).toBe("Frey Rd");
    expect(frey?.heard.toLowerCase()).toContain("frye");
    expect(frey?.variant).toBe(true);
  });

  it("asks which street when the sentence names a street this corner lacks", () => {
    const r = parseFinal("a car turning left from Main Street almost hit me", CHASTAIN_FREY);
    expect(r.kind).toBe("refusal");
    if (r.kind === "refusal") {
      expect(r.reason).toBe("SAY_WHICH_STREET");
      expect(r.unknownStreets).toEqual(["main street"]);
    }
  });

  it("refuses with NO_MOVEMENT when nothing moved", () => {
    const r = parseFinal("it was scary at Chastain and Frey", CHASTAIN_FREY);
    expect(r.kind).toBe("refusal");
    if (r.kind === "refusal") expect(r.reason).toBe("NO_MOVEMENT");
  });

  it("keeps fault words, plates and names out of the evidence", () => {
    const text =
      "my name is Maria Lopez, a drunk idiot in plate ABC1234 turning right from Chastain onto Frey almost hit me";
    const m = movement(parseFinal(text, CHASTAIN_FREY));
    const evidence = m.evidence.map((e) => e.text.toLowerCase()).join(" | ");
    for (const banned of ["maria", "lopez", "drunk", "idiot", "abc1234", "plate"]) {
      expect(evidence).not.toContain(banned);
    }
    for (const e of m.evidence) expect(text.slice(e.start, e.end)).toBe(e.text);
  });
});

describe("parseFinal: who moved, seat, signal, time of day", () => {
  it("reads a cyclist seat from 'my bike'", () => {
    const m = movement(
      parseFinal("a bus turning left cut right in front of my bike", ATLANTIC_FLATBUSH),
    );
    expect(m.seat).toBe("cyclist");
    expect(m.movement).toBe("LEFT");
  });

  it("does not read 'cut right in front' as a right turn", () => {
    const r = parseFinal("a bus cut right in front of me on Flatbush", ATLANTIC_FLATBUSH);
    expect(r.kind).toBe("refusal");
  });

  it("prefers the other party's movement over the speaker's", () => {
    const m = movement(
      parseFinal(
        "I was turning left on my bike when a car going straight ran the red",
        ATLANTIC_FLATBUSH,
      ),
    );
    expect(m.movement).toBe("STRAIGHT");
    expect(m.mover).toBe("other");
    expect(m.onRed).toBe(true);
    expect(m.seat).toBe("cyclist");
  });

  it("uses the speaker's own movement when no one else moved", () => {
    const m = movement(
      parseFinal("I was driving and turning right when a kid ran out", ATLANTIC_FLATBUSH),
    );
    expect(m.seat).toBe("driver");
    expect(m.mover).toBe("self");
    expect(m.movement).toBe("RIGHT");
  });

  it("marks a witness account", () => {
    const m = movement(
      parseFinal("I saw a truck turning left nearly hit a woman crossing", ATLANTIC_FLATBUSH),
    );
    expect(m.involved).toBe("witness");
  });

  it("reads a U-turn, night and right on red", () => {
    expect(
      movement(parseFinal("a car pulled a u-turn and almost hit me", CHASTAIN_FREY)).movement,
    ).toBe("U_TURN");
    const night = movement(
      parseFinal("at night a car turning right on red almost hit me", CHASTAIN_FREY),
    );
    expect(night.dayNight).toBe("night");
    expect(night.onRed).toBe(true);
  });
});

describe("legs: the turn rule picks the approach", () => {
  it("places a right turn from Chastain onto Frey on the one leg that can make it", () => {
    const m = movement(
      parseFinal("a car turning right from Chastain onto Frey almost hit me", CHASTAIN_FREY),
    );
    expect(m.fromLeg).toBe("chastain-e");
    expect(m.toLeg).toBe("frey-n");
    expect(m.legStatus).toBe("placed");
  });

  it("leaves both Atlantic approaches open for a right onto Flatbush", () => {
    const m = movement(
      parseFinal("a truck turning right from Atlantic onto Flatbush", ATLANTIC_FLATBUSH),
    );
    expect(m.legStatus).toBe("ambiguous");
    expect(m.fromLeg).toBeUndefined();
    expect(m.legOptions?.map((o) => o.fromLeg).sort()).toEqual(["atlantic-e", "atlantic-w"]);
  });

  it("says no street when no street was named", () => {
    const m = movement(parseFinal("a car turning right almost hit me", CHASTAIN_FREY));
    expect(m.legStatus).toBe("no_street");
  });
});

describe("parsePartial", () => {
  function words(text: string, finalCount: number): Word[] {
    return text.split(" ").map((w, i) => ({
      text: w,
      start: i * 300,
      end: i * 300 + 250,
      confidence: 0.9,
      word_is_final: i < finalCount,
    }));
  }

  it("drafts from every word but commits only from final words", () => {
    const ws = words("a car turning right almost hit me", 3);
    const p = parsePartial(ws, ATLANTIC_FLATBUSH);
    expect(p.draft?.kind === "movement" && p.draft.movement).toBe("RIGHT");
    expect(p.committed).toBeNull();
    const all = parsePartial(words("a car turning right almost hit me", 7), ATLANTIC_FLATBUSH);
    expect(all.committed?.movement).toBe("RIGHT");
  });

  it("maps evidence back to word indexes", () => {
    const p = parsePartial(words("a car turning right almost hit me", 7), ATLANTIC_FLATBUSH);
    const turn = p.committed?.evidence.find((e) => e.role === "maneuver");
    expect(turn?.words).toEqual([2, 3]);
  });

  it("does not refuse mid-sentence", () => {
    const p = parsePartial(words("I was walking on", 2), ATLANTIC_FLATBUSH);
    expect(p.draft).toBeNull();
  });
});

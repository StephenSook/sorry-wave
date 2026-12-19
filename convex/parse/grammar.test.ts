import { describe, expect, it } from "vitest";
import {
  approachStreetsFor,
  parseFinal,
  parsePartial,
  type Movement,
  type ParseResult,
} from "./grammar";
import { CORNER_LEXICONS } from "./corners";
import type { CornerLexicon, Word } from "./lexicon";

// The real lexicons the app uses, so a test cannot pass on a spelling the app lacks.
const ATLANTIC_FLATBUSH = CORNER_LEXICONS["nyc-atlantic-flatbush"];
const CHASTAIN_FREY = CORNER_LEXICONS["ga-chastain-frey"];
const HALSTED_ROOSEVELT = CORNER_LEXICONS["chi-halsted-roosevelt"];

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

describe("street roles: words only, no legs", () => {
  it("reads from and onto", () => {
    const m = movement(
      parseFinal("a car turning right from Chastain onto Frey almost hit me", CHASTAIN_FREY),
    );
    expect([m.fromStreet, m.toStreet]).toEqual(["chastain", "frey"]);
  });

  it("takes the speaker's own street before the turn as the approach", () => {
    const m = movement(
      parseFinal(
        "I was driving on Chastain, turning right onto Frey, and I almost hit someone",
        CHASTAIN_FREY,
      ),
    );
    expect(m.mover).toBe("self");
    expect(m.seat).toBe("driver");
    expect([m.fromStreet, m.toStreet]).toEqual(["chastain", "frey"]);
  });

  it("takes the party's street before the turn as the approach", () => {
    const m = movement(parseFinal("a car on Frey turned left onto Chastain", CHASTAIN_FREY));
    expect([m.fromStreet, m.toStreet]).toEqual(["frey", "chastain"]);
  });

  it.each([
    "a car coming off Chastain turned right onto Frey and almost hit me",
    "a car coming out of Chastain turned right onto Frey and almost hit me",
    "a truck pulling out of Chastain turned right onto Frey and almost hit me",
    "a car coming off of Chastain turned right onto Frey and almost hit me",
    "a car turned right off Chastain onto Frey and almost hit me",
    "a truck pulled out of Chastain and turned right onto Frey",
    "a car came off of Chastain and turned right onto Frey",
    "I saw a car pull out of Chastain and turn right onto Frey",
    "A car that came off Chastain turned right onto Frey",
    "I was pulling out of Chastain and turned right onto Frey",
    "I was walking to class at Chastain and Frey, and a car coming off Chastain turned right onto Frey and almost hit me.",
  ])("reads 'off' and 'out of' a street as where the mover came from: %s", (text) => {
    const m = movement(parseFinal(text, CHASTAIN_FREY));
    expect(m.movement).toBe("RIGHT");
    expect([m.fromStreet, m.toStreet]).toEqual(["chastain", "frey"]);
  });

  it("does not give the speaker's 'pulling out of' street to the party that turned", () => {
    const m = movement(
      parseFinal(
        "I was pulling out of Frey when a truck turned right from Chastain onto Frey",
        CHASTAIN_FREY,
      ),
    );
    expect([m.fromStreet, m.toStreet]).toEqual(["chastain", "frey"]);
  });

  it.each([
    "I was pulling out of Frey when a truck I hadn't seen turned right off Chastain onto Frey.",
    "A truck pulled out of Frey as I turned right off Chastain onto Frey.",
  ])("takes the street left right after the turn over another leaving: %s", (text) => {
    const m = movement(parseFinal(text, CHASTAIN_FREY));
    expect([m.fromStreet, m.toStreet]).toEqual(["chastain", "frey"]);
  });

  it("does not give the speaker's leaving street, said after the turn, to the party", () => {
    const m = movement(
      parseFinal("A car turned right onto Frey while I was pulling out of Chastain", CHASTAIN_FREY),
    );
    expect([m.fromStreet, m.toStreet]).toEqual([undefined, "frey"]);
  });

  it("does not read a place 'just off' a street as where the mover came from", () => {
    const text = "A car in a parking lot just off Chastain turned right onto Frey";
    const m = movement(parseFinal(text, CHASTAIN_FREY));
    expect([m.fromStreet, m.toStreet]).toEqual([undefined, "frey"]);
    expect(approachStreetsFor(text, CHASTAIN_FREY, "RIGHT")).toEqual([]);
  });

  it("does not read 'out of nowhere' as a street", () => {
    const m = movement(
      parseFinal("a car came out of nowhere and turned right onto Frey", CHASTAIN_FREY),
    );
    expect([m.fromStreet, m.toStreet]).toEqual([undefined, "frey"]);
  });

  it("does not give the speaker's street to the other party", () => {
    const m = movement(
      parseFinal(
        "I was on my bike going down Frey Road and somebody turning left onto Chastain cut me off",
        CHASTAIN_FREY,
      ),
    );
    expect(m.mover).toBe("other");
    expect(m.seat).toBe("cyclist");
    expect(m.fromStreet).toBeUndefined();
    expect(m.toStreet).toBe("chastain");
  });

  it("treats a leading 'On Halsted' as where the speaker was", () => {
    const m = movement(
      parseFinal(
        "On Halsted Street at Roosevelt Road, a bus turning left nearly hit me on my scooter.",
        HALSTED_ROOSEVELT,
      ),
    );
    expect(m.otherParty?.kind).toBe("vehicle");
    expect([m.fromStreet, m.toStreet]).toEqual([undefined, undefined]);
  });

  it("reads 'on the Chastain' after the turn as onto", () => {
    const m = movement(
      parseFinal("somebody turning left on the Chastain cut me off", CHASTAIN_FREY),
    );
    expect(m.toStreet).toBe("chastain");
  });

  it("gives a crossing walker's street to a turning car", () => {
    const m = movement(
      parseFinal(
        "Crossing Roosevelt at Allstate by UIC, a car hanging a right almost hit me.",
        HALSTED_ROOSEVELT,
      ),
    );
    expect(m.movement).toBe("RIGHT");
    expect(m.crossedStreet).toBe("roosevelt");
    expect(m.toStreet).toBe("roosevelt");
    expect(m.streetsHeard.map((s) => [s.streetId, s.variant])).toEqual([
      ["roosevelt", false],
      ["halsted", true],
    ]);
  });

  it("does not call a landmark an unknown street", () => {
    const m = movement(
      parseFinal(
        "By Barclays Center at Atlantic and Flatbush, a cab turning right brushed my bag.",
        ATLANTIC_FLATBUSH,
      ),
    );
    expect(m.movement).toBe("RIGHT");
  });
});

describe("parseFinal: travel words, crossings, signs and lanes", () => {
  it("takes the street a party travelled with a heading as the approach", () => {
    const m = movement(
      parseFinal(
        "A truck heading north on Halsted made a left turn in front of me",
        HALSTED_ROOSEVELT,
      ),
    );
    expect(m.movement).toBe("LEFT");
    expect(m.fromStreet).toBe("halsted");
  });

  it("keeps a street abbreviation's period inside the clause", () => {
    const m = movement(
      parseFinal(
        "A truck heading north on Halsted St. made a left turn in front of me",
        HALSTED_ROOSEVELT,
      ),
    );
    expect(m.otherParty?.label).toBe("truck");
    expect(m.fromStreet).toBe("halsted");
  });

  it("ends the sentence at an abbreviation's period when a new subject follows", () => {
    const m = movement(
      parseFinal(
        "I was driving on Frey Rd. They turned right from Chastain and hit me.",
        CHASTAIN_FREY,
      ),
    );
    expect(m.mover).toBe("other");
    expect(m.fromStreet).toBe("chastain");
  });

  it("reads plural road users as the party", () => {
    const m = movement(
      parseFinal("Cyclists heading north on Halsted turn left without looking", HALSTED_ROOSEVELT),
    );
    expect(m.otherParty?.kind).toBe("cyclist");
    expect(m.fromStreet).toBe("halsted");
  });

  it("reads a crossing at a named street as straight along that street", () => {
    const m = movement(
      parseFinal("A woman crossing Atlantic at Flatbush was nearly hit", ATLANTIC_FLATBUSH),
    );
    expect(m.movement).toBe("STRAIGHT");
    expect(m.fromStreet).toBe("flatbush");
  });

  it("reads a crossing along a named street", () => {
    const m = movement(
      parseFinal("Once cyclists cross Atlantic along Flatbush, it gets tricky", ATLANTIC_FLATBUSH),
    );
    expect(m.movement).toBe("STRAIGHT");
    expect(m.fromStreet).toBe("flatbush");
  });

  it("keeps the crossing's own approach over a later street", () => {
    const m = movement(
      parseFinal(
        "Cars on Frey often miss walkers when trying to cross Chastain, because they look for traffic on Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(m.movement).toBe("STRAIGHT");
    expect(m.fromStreet).toBe("frey");
  });

  it("does not read a requested crosswalk as a crossing", () => {
    const r = parseFinal("We need a crosswalk across Atlantic at Flatbush", ATLANTIC_FLATBUSH);
    expect(r).toMatchObject({ kind: "refusal", reason: "NO_MOVEMENT" });
  });

  it("does not read waiting to cross, or never crossing, as a crossing", () => {
    for (const text of [
      "I was waiting to cross Chastain at Frey when a car backed into me",
      "I never cross Chastain at Frey",
      "I wasn't crossing Chastain at Frey",
      "I was waiting for the light to cross Chastain at Frey",
      "I didn't even cross Chastain from Frey",
      "I waited for the light to change to cross Chastain from Frey but stayed on the curb",
    ]) {
      expect(parseFinal(text, CHASTAIN_FREY)).toMatchObject({
        kind: "refusal",
        reason: "NO_MOVEMENT",
      });
    }
  });

  it("takes a crossing's approach from the one crossing, not the speaker", () => {
    const m = movement(
      parseFinal(
        "I was stopped on Frey when a cyclist coming from Barrett Lakes crossed Chastain in front of me",
        CHASTAIN_FREY,
      ),
    );
    expect(m.movement).toBe("STRAIGHT");
    expect(m.otherParty?.kind).toBe("cyclist");
    expect(m.fromStreet).toBe("barrett-lakes");
  });

  it("takes a crossing's approach from the crosser's own words", () => {
    for (const [text, from] of [
      ["I was stopped on Frey when they crossed Chastain from Barrett Lakes", "barrett-lakes"],
      ["I was on Frey when a cyclist crossed Chastain from Barrett Lakes", "barrett-lakes"],
      ["A cyclist riding along Frey Rd. crossed Chastain", "frey"],
      ["The signal isn't visible to pedestrians trying to cross Chastain at Frey", "frey"],
      [
        "I was walking along Barrett Lakes, he waited on Frey, and I crossed Chastain",
        "barrett-lakes",
      ],
    ]) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe("STRAIGHT");
      expect(m.fromStreet).toBe(from);
    }
    // A street with no subject of its own, or someone else's, is not the crosser's.
    for (const text of [
      "I was stopped on Frey when they crossed Chastain",
      "I was stopped on Frey and he crossed Chastain",
      "Coming from Barrett Lakes, a cyclist crossed Chastain",
    ]) {
      expect(parseFinal(text, CHASTAIN_FREY)).toMatchObject({
        kind: "refusal",
        reason: "NO_MOVEMENT",
      });
    }
  });

  it("refuses road users turning both ways", () => {
    for (const text of [
      "Cars trying to turn left, or cars turning right, cut off cyclists on Frey",
      "Drivers making a left or a right from Chastain do not yield",
    ]) {
      expect(parseFinal(text, CHASTAIN_FREY)).toMatchObject({
        kind: "refusal",
        reason: "NO_MOVEMENT",
      });
    }
  });

  it("does not read 'looking left or right' as two turns", () => {
    const m = movement(
      parseFinal("A truck turned right from Frey without looking left or right", CHASTAIN_FREY),
    );
    expect(m.movement).toBe("RIGHT");
    expect(m.fromStreet).toBe("frey");
  });

  it("still reads the other party when the speaker turned the other way", () => {
    const m = movement(
      parseFinal("I was turning left and a car turning right hit me", CHASTAIN_FREY),
    );
    expect(m.movement).toBe("RIGHT");
  });

  it("does not take a possessed car or kids as the subject", () => {
    const mine = movement(
      parseFinal(
        "A truck turning right from Frey hit me while my car was turning left",
        CHASTAIN_FREY,
      ),
    );
    expect(mine.movement).toBe("RIGHT");
    expect(mine.otherParty?.label).toBe("truck");
    expect(mine.fromStreet).toBe("frey");
    const kids = movement(
      parseFinal(
        "I was driving my kids to school, turning left when a truck going straight hit me",
        CHASTAIN_FREY,
      ),
    );
    expect(kids.movement).toBe("STRAIGHT");
    expect(kids.otherParty?.label).toBe("truck");
  });

  it("takes a turn's own 'from' street when the party is 'another'", () => {
    const m = movement(
      parseFinal(
        "A car heading south on Frey was cut off by another turning right from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(m.movement).toBe("RIGHT");
    expect(m.fromStreet).toBe("chastain");
  });

  it("still takes someone else's truck as the one who turned", () => {
    const m = movement(
      parseFinal(
        "i was going straight on frey and their truck turned right from chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(m.movement).toBe("RIGHT");
    expect(m.otherParty?.label).toBe("truck");
    expect(m.fromStreet).toBe("chastain");
  });

  it("never takes 'my two kids' as the subject, but takes cars after 'my friend'", () => {
    const kids = movement(
      parseFinal(
        "I was driving my two kids to school, turning left when a truck going straight from Frey hit me",
        CHASTAIN_FREY,
      ),
    );
    expect(kids.movement).toBe("STRAIGHT");
    expect(kids.otherParty?.label).toBe("truck");
    expect(kids.fromStreet).toBe("frey");
    const friend = movement(parseFinal("I told my friend cars turn left from Frey", CHASTAIN_FREY));
    expect(friend.mover).toBe("other");
    expect(friend.otherParty?.label).toBe("cars");
  });

  it("does not read 'another minute' or 'the bus lane' as a road user", () => {
    const minute = movement(
      parseFinal(
        "I waited another minute before turning left when a truck went straight from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(minute.movement).toBe("STRAIGHT");
    expect(minute.otherParty?.label).toBe("truck");
    const lane = movement(
      parseFinal("A car cut across the bus lane turning left from Frey", CHASTAIN_FREY),
    );
    expect(lane.otherParty?.label).toBe("car");
  });

  it("never takes a vehicle word inside a place as the road user", () => {
    const party = (text: string) => movement(parseFinal(text, CHASTAIN_FREY)).otherParty;
    expect(party("A cyclist near the bus stop turned right from Chastain onto Frey")).toEqual({
      kind: "cyclist",
      label: "cyclist",
    });
    expect(party("A car near the bus stop turned right from Chastain onto Frey")?.label).toBe(
      "car",
    );
    expect(party("A car near the bus-stop turned right from Chastain onto Frey")?.label).toBe(
      "car",
    );
    expect(party("A car by the bus station turned right from Chastain onto Frey")?.label).toBe(
      "car",
    );
    expect(
      party("Someone in the school pickup line turned right from Chastain onto Frey")?.label,
    ).toBe("someone");
    // "Stopped" and "lines up" are the vehicle moving, not a place: the first bus, and the car.
    const stopped = movement(
      parseFinal(
        "The bus stopped at the bus stop before turning right from Chastain onto Frey",
        CHASTAIN_FREY,
      ),
    );
    expect(stopped.otherParty?.label).toBe("bus");
    expect(stopped.evidence.find((e) => e.role === "party")?.start).toBe(4);
    expect(party("A car lines up behind me and turns right from Chastain onto Frey")?.label).toBe(
      "car",
    );
    expect(
      party("A cyclist just beyond the bus stop turned right from Chastain onto Frey")?.kind,
    ).toBe("cyclist");
    // Passing a bus stop is no bus going straight: the truck turned.
    const passing = movement(
      parseFinal(
        "I was passing the bus stop going straight on Frey when a truck turned left from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect([
      passing.mover,
      passing.movement,
      passing.otherParty?.label,
      passing.fromStreet,
    ]).toEqual(["other", "LEFT", "truck", "chastain"]);
  });

  it("reads 'stop', 'line' and 'stand' after a road user as what it did, not a place", () => {
    // "Saw a truck stop and turn": the truck moved, not the speaker going straight.
    const truck = movement(
      parseFinal(
        "I was going straight on Frey when I saw a truck stop and turn left from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect([truck.mover, truck.movement, truck.otherParty?.label, truck.fromStreet]).toEqual([
      "other",
      "LEFT",
      "truck",
      "chastain",
    ]);
    const car = movement(
      parseFinal("I watched a car line up to turn right from Chastain onto Frey", CHASTAIN_FREY),
    );
    expect([car.mover, car.movement, car.otherParty?.label]).toEqual(["other", "RIGHT", "car"]);
    const cyclist = movement(
      parseFinal("I saw a cyclist stand up and turn left from Chastain", CHASTAIN_FREY),
    );
    expect([cyclist.mover, cyclist.movement, cyclist.otherParty?.kind]).toEqual([
      "other",
      "LEFT",
      "cyclist",
    ]);
    // "One of the trucks stops": a road user in a group, and "stops" is what it did.
    for (const [text, label] of [
      [
        "I'm going straight on Frey and one of the trucks stops and turns left from Chastain",
        "trucks",
      ],
      [
        "I'm going straight on Frey and one of the cars lines up to turn left from Chastain",
        "cars",
      ],
      ["I'm going straight on Frey and two of the cars stop and turn left from Chastain", "cars"],
      // "Approaching" and "passing" here say which road user, not where it was.
      [
        "I was going straight on Frey when I saw the approaching truck stop and turn left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey when I saw a passing car stop and turn left from Chastain",
        "car",
      ],
      [
        "I was going straight on Frey when I saw the first of those two cars stop and turn left from Chastain",
        "cars",
      ],
    ] as const) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect([m.mover, m.movement, m.otherParty?.label, m.fromStreet]).toEqual([
        "other",
        "LEFT",
        label,
        "chastain",
      ]);
    }
    // After "the", "stands" can be what the taxi did ("right behind the truck stops and turns
    // left"), so the taxi stays. Only "two", "those" or "one of the" make stands a place.
    expect(
      movement(
        parseFinal(
          "A cyclist near the taxi stands turned right from Chastain onto Frey",
          CHASTAIN_FREY,
        ),
      ).otherParty?.label,
    ).toBe("taxi");
  });

  it("reads more wordings of a place as a place, never the road user", () => {
    const party = (text: string) => movement(parseFinal(text, CHASTAIN_FREY)).otherParty;
    for (const place of [
      // Other words before the vehicle, plural stops, two describing words, "in front of".
      "near another bus stop",
      "near one of the taxi stands",
      "near two taxi stands",
      "near his bus stop",
      "near those bus stops",
      "near a busy school bus stop",
      "in front of the bus stop",
      "in the car park",
      "at the pickup spot",
      // Nouns that make a place whatever comes before them.
      "near the car wash",
      "by the car lot",
      "near the car dealership",
      "at the taxi rank",
      "in the bus bay",
      "near the bus garage",
      "in the Uber pickup zone",
      "near the busy school bus pickup zone",
      "on the truck route",
      "in the bus only lane",
      "at the pedestrian bridge",
      "near the pedestrian crosswalk",
      "in the bus yard",
      "near the car rental",
      "near those car lots",
      "near two pedestrian bridges",
      "in the bus drop-off zone",
      "by the student parking lot",
      // Each place noun of the wider frame, one and many, and "next to".
      "in another school bus line",
      "next to another taxi stand",
      "next to the car wash",
      "near those bus lines",
      "near two car parks",
      "by those taxi spots",
      "near two car washes",
      "on those truck routes",
      "in two bus zones",
      "near two taxi ranks",
      "by those bus yards",
    ]) {
      expect(party(`A cyclist ${place} turned right from Chastain onto Frey`), place).toEqual({
        kind: "cyclist",
        label: "cyclist",
      });
    }
    // A person on foot, and a vehicle out of a place, stay the road user too.
    expect(
      party("A woman in front of the bus stop turned right from Chastain onto Frey")?.kind,
    ).toBe("walker");
    expect(party("A woman near the car wash turned right from Chastain onto Frey")?.kind).toBe(
      "walker",
    );
    expect(party("A van out of the car park turned left from Chastain onto Frey")?.label).toBe(
      "van",
    );
    // "Bay" is a place only in the frame, so "Bay Ridge" after a bus keeps the bus.
    expect(party("A bus Bay Ridge bound turned left from Chastain onto Frey")?.label).toBe("bus");
    // The road user named before the place stays the road user.
    expect(
      party("A truck in front of the bus stop turned right from Chastain onto Frey")?.label,
    ).toBe("truck");
    // The verb right after the place may be "was" or follow "suddenly".
    expect(
      party("A cyclist on the truck route was turning right from Chastain onto Frey")?.label,
    ).toBe("cyclist");
    expect(
      party("A cyclist near the car wash suddenly turned right from Chastain onto Frey")?.label,
    ).toBe("cyclist");
    // Many vehicles never make the wider frame's place, so this reads as main reads it.
    expect(
      party("A cyclist next to two trucks park turned right from Chastain onto Frey")?.label,
    ).toBe("trucks");
    // A person's word can name a place too, so the truck that turned is the road user.
    expect(party("A truck on the cyclist route turned right from Chastain onto Frey")?.label).toBe(
      "truck",
    );
    expect(
      party("A truck near the pedestrian zone turned right from Chastain onto Frey")?.label,
    ).toBe("truck");
    expect(party("A car near the car wash turned right from Chastain onto Frey")?.label).toBe(
      "car",
    );
    // What a vehicle did is no place, and these keep main's road user.
    for (const [text, label] of [
      ["I saw the bus only after it turned right from Chastain onto Frey", "bus"],
      ["A truck yards ahead of me turned right from Chastain onto Frey", "truck"],
      ["I was going straight on Frey when that truck stops and turns left from Chastain", "truck"],
      [
        "I was going straight on Frey and at that point the truck stops and turns left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey when I saw the truck park and turn left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey and behind me two cars stop and turn left from Chastain",
        "cars",
      ],
      // A place word can end one phrase just before the next road user's words.
      [
        "I was going straight on Frey and right behind the truck stops and turns left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey and right behind that truck stops and turns left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey and right behind two cars stop and turn left from Chastain",
        "cars",
      ],
      [
        "I was going straight on Frey and at the light one truck stops and turns left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey when I saw the bus routes around and turns left from Chastain",
        "bus",
      ],
      // Some speakers, and some transcripts, drop the -s: "the truck stop and turn" is the truck.
      [
        "I was going straight on Frey and at that point the truck stop and turn left from Chastain",
        "truck",
      ],
      [
        "I was going straight on Frey and at the light one truck stop and turn left from Chastain",
        "truck",
      ],
    ] as const) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect([m.mover, m.otherParty?.label], text).toEqual(["other", label]);
    }
  });

  it("keeps a road user whose place-like word is what it did, as main reads it", () => {
    // From a second-model review, round one, of the wider place frame: each story
    // read worse than main before the frame needed the clause's own verb right after the place.
    for (const [text, reading] of [
      [
        "I was going straight on Frey and at one of the lights someone stops and turns right, sorry, left from Chastain",
        ["other", "LEFT", true, "someone"],
      ],
      [
        "I was going straight on Frey and right behind that truck stop and turn left from Chastain",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a man in his truck spot me and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a woman in a dark blue Ford pickup stop and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "pickup"],
      ],
      [
        "I saw a truck - only a few feet away - turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a truck bridge the gap and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a truck lots bigger than mine turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      // Round two: a place describes only a road user the parser knows, right before it.
      [
        "I was going straight on Frey and at the light the truck stop turned left from Chastain",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I was going straight on Frey and behind those cars a truck stops turns left from Chastain",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "A truck - lot of smoke coming out of it - turned left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a truck lot bigger than mine turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a U-Haul truck rental turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw the bus only lane change once and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "bus"],
      ],
      // The parser has no word for the BMW, so the place's car stays the party, as on main.
      [
        "I was walking past the car dealership and a BMW turned right from Chastain onto Frey and almost hit me",
        ["other", "RIGHT", false, "car"],
      ],
      [
        "I was crossing Frey and out of the car wash came a BMW turning left onto Chastain",
        ["other", "LEFT", false, "car"],
      ],
      [
        "A truck stopped to let me cross and a BMW coming out of the car lot turned left from Chastain and almost hit me",
        ["other", "LEFT", false, "car"],
      ],
      // Round three: a person in or on the vehicle, a second "a" among the place's words, and two
      // vehicles joined by "and" before the place keep main's reading.
      [
        "A man in a Penske truck rental turned left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "A woman inside her blue car wash turned left from Chastain onto Frey",
        ["other", "LEFT", false, "car"],
      ],
      [
        "A man on a Penske truck rental turned left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I was going straight on Frey in my car at the light a truck stop turned right, sorry, left from Chastain",
        ["other", "LEFT", true, "truck"],
      ],
      [
        "Someone near the bus and taxi stand turned left from Chastain onto Frey in a BMW",
        ["other", "LEFT", false, "taxi"],
      ],
      [
        "A cyclist near the bus or taxi stand turned left from Chastain onto Frey",
        ["other", "LEFT", false, "taxi"],
      ],
      [
        "Some guy into a white van park turned left from Chastain onto Frey",
        ["other", "LEFT", false, "van"],
      ],
      [
        "A kid onto the bus lot turned left from Chastain onto Frey",
        ["other", "LEFT", false, "bus"],
      ],
      [
        "I was going straight on Frey in my car at the light one truck stop turned right, sorry, left from Chastain",
        ["other", "LEFT", true, "truck"],
      ],
      // A road user's word before the place, but the noun is what the vehicle did: the verb rule.
      [
        "I saw a cyclist behind his truck spot me and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "A cyclist next to a truck park and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a cyclist beside that truck bridge the gap and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "A cyclist behind my truck lot bigger than mine turned left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a van next to a truck spot me and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
      [
        "I saw a cyclist behind another truck stop and turn left from Chastain onto Frey",
        ["other", "LEFT", false, "truck"],
      ],
    ] as const) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect([m.mover, m.movement, m.corrected, m.otherParty?.label], text).toEqual(reading);
    }
  });

  it("ends the sentence at an abbreviation's period before 'suddenly'", () => {
    const m = movement(
      parseFinal(
        "i was stopped on frey rd. suddenly they turned right from chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(m.mover).toBe("other");
    expect(m.fromStreet).toBe("chastain");
  });

  it("lets a spoken correction settle 'left or right'", () => {
    const m = movement(
      parseFinal(
        "I cannot remember if the car turned left or right, sorry, it was right",
        CHASTAIN_FREY,
      ),
    );
    expect(m.movement).toBe("RIGHT");
    expect(m.corrected).toBe(true);
  });

  it("does not read a sign's name as a movement", () => {
    const r = parseFinal("This corner needs a no right on red sign", CHASTAIN_FREY);
    expect(r).toMatchObject({ kind: "refusal", reason: "NO_MOVEMENT" });
  });

  it("does not read a sign's name as a spoken correction", () => {
    const m = movement(
      parseFinal("A car turned left into me, and there is a no right on red sign", CHASTAIN_FREY),
    );
    expect(m.movement).toBe("LEFT");
    expect(m.corrected).toBe(false);
  });

  it("reads 'no left turn' as a sign only with a sign's words around it", () => {
    const spoken = movement(
      parseFinal("a car made a left no right turn from frey and hit me", CHASTAIN_FREY),
    );
    expect(spoken.movement).toBe("RIGHT");
    expect(spoken.corrected).toBe(true);
    const sign = movement(
      parseFinal("there is a no left turn sign but a car turned right from Frey", CHASTAIN_FREY),
    );
    expect(sign.movement).toBe("RIGHT");
    expect(sign.corrected).toBe(false);
  });

  it("does not ask which street a lane or a driving verb is", () => {
    for (const text of [
      "A car cut across the bike lane turning right onto Frey",
      "Every time I drive through here someone turns left from Chastain",
      "A CAR TURNED LEFT FROM FREY ACROSS THE BIKE LANE",
      "A driver in the left turn only lane turned right from Frey",
      "a truck moved from left lane to right lane and turned right from frey",
    ]) {
      expect(parseFinal(text, CHASTAIN_FREY).kind).toBe("movement");
    }
  });

  it("still asks which street a capitalized name is", () => {
    for (const [text, unknown] of [
      ["A car turning right from Major Avenue hit me.", "major avenue"],
      ["A truck turned right from Center Ln onto Frey and hit me", "center ln"],
      ["A car turned left from Will Drive and hit me", "will drive"],
      ["a truck turned right from center ln onto frey and hit me", "center ln"],
      ["Major Avenue is where the car turned left onto Frey", "major avenue"],
      ["A TRUCK HEADING NORTH ON CENTER LN TURNED LEFT ONTO FREY", "center ln"],
      ["a truck heading north on center ln turned left onto frey", "center ln"],
      ["A car turned left onto I Drive", "i drive"],
    ]) {
      expect(parseFinal(text, CHASTAIN_FREY)).toMatchObject({
        kind: "refusal",
        reason: "SAY_WHICH_STREET",
        unknownStreets: [unknown],
      });
    }
  });

  it("does not take a street in a later clause as the street turned onto", () => {
    const m = movement(
      parseFinal("A car turned left, and I was waiting on Roosevelt", HALSTED_ROOSEVELT),
    );
    expect(m.toStreet).toBeUndefined();
  });

  it("keeps the street turned onto around a spoken correction", () => {
    for (const text of [
      "A car turned left, sorry, right on Frey and hit me",
      "A car turned left on Frey, sorry, right",
    ]) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe("RIGHT");
      expect(m.corrected).toBe(true);
      expect(m.toStreet).toBe("frey");
    }
  });

  it("gives a corrected turn the streets said right after the correction", () => {
    const comma = movement(
      parseFinal("A car turned left, sorry, right, on Frey and hit me", CHASTAIN_FREY),
    );
    expect(comma.toStreet).toBe("frey");
    const onto = movement(
      parseFinal("A car turned left on Chastain, sorry, right onto Frey and hit me", CHASTAIN_FREY),
    );
    expect(onto.toStreet).toBe("frey");
    const off = movement(
      parseFinal("A car turned left, sorry, right off Frey onto Chastain", CHASTAIN_FREY),
    );
    expect(off.fromStreet).toBe("frey");
    expect(off.toStreet).toBe("chastain");
    const later = movement(
      parseFinal("A car turned left, sorry, right and I was stopped on Chastain", CHASTAIN_FREY),
    );
    expect(later.toStreet).toBeUndefined();
  });

  it("does not give the mover a street another road user came from", () => {
    const truck = movement(
      parseFinal(
        "I was coming from Frey when a truck heading north on Chastain turned right",
        CHASTAIN_FREY,
      ),
    );
    expect(truck.movement).toBe("RIGHT");
    expect(truck.fromStreet).toBe("chastain");
    const mine = movement(
      parseFinal("I turned left and a car coming from Frey hit me", CHASTAIN_FREY),
    );
    expect(mine.mover).toBe("self");
    expect(mine.fromStreet).toBeUndefined();
  });

  it("does not read a left turn lane or signal as a turn", () => {
    for (const text of [
      "A car in the left turn lane went straight from Frey and hit me",
      "the car had its left turn signal on and went straight from Frey",
    ]) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe("STRAIGHT");
      expect(m.fromStreet).toBe("frey");
    }
  });

  it("reads a turn 'only inches' away, but not 'took a left turn lane'", () => {
    const inches = movement(
      parseFinal(
        "I was crossing Chastain at Frey when a car turned left only inches from me",
        CHASTAIN_FREY,
      ),
    );
    expect(inches.movement).toBe("LEFT");
    expect(inches.otherParty?.label).toBe("car");
    const lane = movement(
      parseFinal("A driver took a left turn lane and went straight from Frey", CHASTAIN_FREY),
    );
    expect(lane.movement).toBe("STRAIGHT");
    expect(lane.fromStreet).toBe("frey");
  });

  it("refuses 'turn to the left or right', but not 'without turning left or right'", () => {
    expect(parseFinal("Drivers turn to the left or right from Frey", CHASTAIN_FREY)).toMatchObject({
      kind: "refusal",
      reason: "NO_MOVEMENT",
    });
    const m = movement(
      parseFinal("The car went straight from Frey without turning left or right", CHASTAIN_FREY),
    );
    expect(m.movement).toBe("STRAIGHT");
  });

  it("does not read a quoted sign or a missing signal as a correction", () => {
    for (const [text, move] of [
      ['A car turned right from Frey past a "No Left Turn" sign', "RIGHT"],
      ["A car went straight from Frey with no left turn signal", "STRAIGHT"],
    ] as const) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe(move);
      expect(m.corrected).toBe(false);
    }
  });

  it("reads 'sorry, no, right on red' as a correction, not a sign", () => {
    const m = movement(
      parseFinal("a car made a left sorry no right on red from frey", CHASTAIN_FREY),
    );
    expect(m.movement).toBe("RIGHT");
    expect(m.corrected).toBe(true);
  });

  it("ends a sentence at a period before a capital, not before a lowercase word", () => {
    expect(
      parseFinal("Traffic was stopped on Frey Rd. Pedestrians crossed Chastain", CHASTAIN_FREY),
    ).toMatchObject({ kind: "refusal", reason: "NO_MOVEMENT" });
    const both = movement(
      parseFinal(
        "I saw two trucks while I was stopped on Frey Rd. Both turned left from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(both.mover).toBe("other");
    expect(both.fromStreet).toBe("chastain");
    const median = movement(
      parseFinal(
        "I was driving on Frey Rd. next to the median and turning left when a truck went straight from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(median.movement).toBe("STRAIGHT");
    expect(median.otherParty?.label).toBe("truck");
    expect(
      parseFinal(
        "A car on Frey Rd. suddenly turned left and a truck turned right from Chastain",
        CHASTAIN_FREY,
      ),
    ).toMatchObject({ kind: "refusal", reason: "NO_MOVEMENT" });
  });

  it("does not take an object, a bus the speaker waits for or a stopping truck as the speaker", () => {
    const kids = movement(
      parseFinal(
        "I was going straight on Chastain when a truck swerved around my kids and turned left from Frey",
        CHASTAIN_FREY,
      ),
    );
    expect(kids.movement).toBe("LEFT");
    expect(kids.otherParty?.label).toBe("truck");
    expect(kids.fromStreet).toBe("frey");
    const bus = movement(
      parseFinal("I was waiting on Frey when my bus turned right from Chastain", CHASTAIN_FREY),
    );
    expect(bus.mover).toBe("other");
    expect(bus.fromStreet).toBe("chastain");
    const stops = movement(
      parseFinal(
        "i go straight on frey and a truck stops before turning left from chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(stops.movement).toBe("LEFT");
    expect(stops.otherParty?.label).toBe("truck");
  });

  it("reads 'he', 'she' and 'they' as someone else, and 'another red light' as no one", () => {
    const he = movement(parseFinal("I was stopped on Frey and he turned left", CHASTAIN_FREY));
    expect(he.mover).toBe("other");
    const light = movement(
      parseFinal(
        "I waited at another red light before turning left when a truck went straight from Frey",
        CHASTAIN_FREY,
      ),
    );
    expect(light.movement).toBe("STRAIGHT");
    expect(light.otherParty?.label).toBe("truck");
    expect(light.fromStreet).toBe("frey");
  });

  it("takes the street a turn's own 'from' names, and skips the speaker's", () => {
    for (const [text, from] of [
      ["A car heading north on Frey yielded and another made a left from Chastain", "chastain"],
      ["I was coming from Frey when they turned left from Chastain", "chastain"],
      ["A truck came from Frey and its driver turned left onto Chastain", "frey"],
    ]) {
      expect(movement(parseFinal(text, CHASTAIN_FREY)).fromStreet).toBe(from);
    }
  });

  it("does not read a negated turn as a movement", () => {
    for (const text of [
      "A truck didn't turn left or right and went straight from Frey",
      "A truck didn't turn to the left or right and went straight from Frey",
      "A truck ignored the left turn only arrows and went straight from Frey",
    ]) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe("STRAIGHT");
      expect(m.fromStreet).toBe("frey");
    }
  });

  it("tells a sign's name from a spoken correction by the words around it", () => {
    const lane = movement(
      parseFinal(
        "A truck went straight from Frey. We have no left turn only lane here.",
        CHASTAIN_FREY,
      ),
    );
    expect(lane.movement).toBe("STRAIGHT");
    expect(lane.corrected).toBe(false);
    const word = movement(
      parseFinal("A car turned left, correction, no right on red from Frey", CHASTAIN_FREY),
    );
    expect(word.movement).toBe("RIGHT");
    expect(word.corrected).toBe(true);
    const signs = movement(
      parseFinal(
        "A car turned left from Frey. Actually, no right on red signs were posted.",
        CHASTAIN_FREY,
      ),
    );
    expect(signs.movement).toBe("LEFT");
    expect(signs.corrected).toBe(false);
  });

  it("does not give a truck the speaker's own correction or streets", () => {
    const off = movement(
      parseFinal(
        "A truck turned left onto Frey. I turned right, sorry, left off Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(off.movement).toBe("LEFT");
    expect(off.corrected).toBe(false);
    expect(off.fromStreet).toBeUndefined();
    expect(off.toStreet).toBe("frey");
    const onto = movement(
      parseFinal(
        "A truck turned left from Frey onto Chastain. I turned right, sorry, left onto Barrett Lakes",
        CHASTAIN_FREY,
      ),
    );
    expect(onto.toStreet).toBe("chastain");
  });

  it("keeps a corrected turn's street, and never one street for both ends", () => {
    const turnOn = movement(
      parseFinal("A truck turned left, sorry, right turn on Frey", CHASTAIN_FREY),
    );
    expect(turnOn.toStreet).toBe("frey");
    const both = movement(
      parseFinal(
        "A truck turned left from Frey onto Chastain, sorry, right onto Frey from Chastain",
        CHASTAIN_FREY,
      ),
    );
    expect(both.toStreet).toBe("frey");
    expect(both.fromStreet).toBeUndefined();
  });

  it("ends a sentence at a lowercase word that opens one, after a street abbreviation", () => {
    const m = movement(
      parseFinal(
        "I was stopped on Frey Rd. a BMW turned right off Chastain and nearly hit me.",
        CHASTAIN_FREY,
      ),
    );
    expect(m.mover).toBe("other");
    expect(m.fromStreet).toBe("chastain");
  });

  it("takes 'my bus' as someone else, and 'my car' as the speaker", () => {
    const bus = movement(
      parseFinal(
        "I was waiting on Frey and my bus turned right off Chastain and almost hit me.",
        CHASTAIN_FREY,
      ),
    );
    expect(bus.mover).toBe("other");
    expect(bus.otherParty?.label).toBe("bus");
    expect(bus.fromStreet).toBe("chastain");
    for (const text of [
      "A truck turning right from Frey hit me while my car was turning left",
      "My car was turning left when a truck turning right from Frey hit me",
    ]) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe("RIGHT");
      expect(m.otherParty?.label).toBe("truck");
      expect(m.fromStreet).toBe("frey");
    }
  });

  it("keeps a turn that is looked, stressed, repeated, corrected or followed by a later one", () => {
    const cases: [string, Movement["movement"], boolean, string][] = [
      [
        "A driver on Frey turned to the left to look at me and kept going straight.",
        "STRAIGHT",
        false,
        "frey",
      ],
      [
        "I was going straight on Frey. A truck from Chastain didn't just turn right, it swung so wide it nearly hit me head on.",
        "RIGHT",
        false,
        "chastain",
      ],
      [
        "A driver on Frey was turning left, he was turning left, sorry, right, and nearly hit me.",
        "RIGHT",
        true,
        "frey",
      ],
      [
        "a car on frey turned left no right on red it was a right and it nearly hit me",
        "RIGHT",
        true,
        "frey",
      ],
      [
        "A car on Frey turned left and almost hit me. The driver turned right into a parking lot a block later.",
        "LEFT",
        false,
        "frey",
      ],
      [
        "A car on Frey turned left in front of me. I couldn't turn left or right to avoid it.",
        "LEFT",
        false,
        "frey",
      ],
    ];
    for (const [text, move, corrected, from] of cases) {
      const m = movement(parseFinal(text, CHASTAIN_FREY));
      expect(m.movement).toBe(move);
      expect(m.corrected).toBe(corrected);
      expect(m.fromStreet).toBe(from);
    }
  });

  it("draws no crossing with two possible approaches, or one the speaker only could make", () => {
    for (const text of [
      "I was walking along Frey watching traffic from Barrett Lakes as I crossed Chastain and almost got hit.",
      "I was waiting for a gap so I could cross Frey at Chastain. I never left the curb.",
    ]) {
      expect(parseFinal(text, CHASTAIN_FREY)).toMatchObject({
        kind: "refusal",
        reason: "NO_MOVEMENT",
      });
    }
  });

  it("keeps the mover's own street over traffic's, and a 'from' street next to the turn", () => {
    for (const [text, from] of [
      ["a car on frey turned left and cut off traffic coming from chastain", "frey"],
      [
        "A car coming down Frey stopped for me and another one from Chastain turned right and nearly hit me.",
        "chastain",
      ],
      ["I came from Frey then turned left onto Chastain and almost got hit.", "frey"],
      ["A truck turned right from Frey and nearly hit a cyclist riding on Frey.", "frey"],
    ]) {
      expect(movement(parseFinal(text, CHASTAIN_FREY)).fromStreet).toBe(from);
    }
  });

  it("reads a size word as a kind of road only after 'a', 'the' or the like", () => {
    expect(
      parseFinal("a car on major avenue turned left and almost hit me", CHASTAIN_FREY),
    ).toMatchObject({
      kind: "refusal",
      reason: "SAY_WHICH_STREET",
      unknownStreets: ["major avenue"],
    });
    const road = movement(
      parseFinal("We drove down a large road and a car turned left from Frey", CHASTAIN_FREY),
    );
    expect(road.fromStreet).toBe("frey");
  });

  it("reads 'turned to the left' as a turn", () => {
    const m = movement(
      parseFinal(
        "I was crossing Chastain at Frey when a car turned to the left and hit me",
        CHASTAIN_FREY,
      ),
    );
    expect(m.movement).toBe("LEFT");
    expect(m.mover).toBe("other");
    expect(m.otherParty?.label).toBe("car");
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

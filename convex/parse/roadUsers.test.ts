import { describe, expect, it } from "vitest";
import { heardLine } from "../photonText";
import { CORNER_LEXICONS } from "./corners";
import { approachStreetsFor, parseFinal, parsePartial } from "./grammar";
import { moverBesideAPlace } from "./roadUsers";

// docs/PARTY-IDENTITY.md holds the rules and the reason for each story. "Main" below is the
// parser before this step (2b97e48): what it read for each story was run and written down there.

const SLUG = "ga-chastain-frey";
const CORNER = CORNER_LEXICONS[SLUG];
const ON = "from Chastain onto Frey";

/** The road user, the turn, whether it was corrected, the streets, and who the reply names. */
function read(text: string) {
  const r = parseFinal(text, CORNER);
  if (r.kind === "refusal") throw new Error(`refused: ${text}`);
  const party = r.evidence.find((e) => e.role === "party");
  return {
    who: r.mover === "self" ? "me" : `${r.otherParty?.kind ?? "-"}:${r.otherParty?.label ?? "-"}`,
    turn: `${r.movement}${r.corrected ? " corrected" : ""}`,
    streets: `${r.fromStreet ?? "-"}>${r.toStreet ?? "-"}`,
    reply: heardLine(r, text, SLUG).split(/ (?:was|were) /)[0],
    at: party && text.slice(Math.max(0, party.start - 9), party.end),
  };
}
const brief = (text: string) => {
  const r = read(text);
  return [text, r.who, r.turn, r.reply];
};

describe("the road user beside a parked vehicle or a place is the one who moved", () => {
  it.each([
    [`A cyclist next to a parked truck turned right ${ON}.`, "cyclist:cyclist", "A cyclist"],
    [`A cyclist near another bus stop turned right ${ON}.`, "cyclist:cyclist", "A cyclist"],
    [`A cyclist near the car wash turned right ${ON}.`, "cyclist:cyclist", "A cyclist"],
    [`A cyclist who was behind a parked truck turned right ${ON}.`, "cyclist:cyclist", "A cyclist"],
    [`A cyclist leaving the car wash turned right ${ON}.`, "cyclist:cyclist", "A cyclist"],
    [`The first car behind a parked truck turned right ${ON}.`, "vehicle:car", "A car"],
    [`A cyclist riding next to parked cars turned right ${ON}.`, "cyclist:cyclist", "A cyclist"],
    [`A pedestrian by a parked van turned right ${ON}.`, "walker:pedestrian", "Someone walking"],
    [`A car next to a parked truck turned right ${ON}.`, "vehicle:car", "A car"],
    [`The white car behind the stopped bus was turning right ${ON}.`, "vehicle:car", "A car"],
    [`A truck near another bus stop turned right ${ON}.`, "vehicle:truck", "A truck"],
    [`A car next to a parked car just turned right ${ON}.`, "vehicle:car", "A car"],
    [
      `I was crossing, and a cyclist in front of a parked van turned right ${ON}.`,
      "cyclist:cyclist",
      "A cyclist",
    ],
    [
      `I was crossing Frey when a cyclist next to a parked truck turned right ${ON}.`,
      "cyclist:cyclist",
      "A cyclist",
    ],
    [
      `A cyclist behind a parked car near the bus stop turned right ${ON}.`,
      "cyclist:cyclist",
      "A cyclist",
    ],
    [
      `A cyclist near the bus stop next to a parked car turned right ${ON}.`,
      "cyclist:cyclist",
      "A cyclist",
    ],
    [`A second car coming the other way turned right ${ON}.`, "vehicle:car", "A car"],
    [
      `A car next to a parked truck coming the other way turned right ${ON}.`,
      "vehicle:car",
      "A car",
    ],
  ])("%s", (text, who, reply) => {
    const r = read(text);
    expect([r.who, r.turn, r.streets, r.reply]).toEqual([who, "RIGHT", "chastain>frey", reply]);
  });

  it("quotes the subject's own word as the evidence, not the parked car's", () => {
    expect(read(`A car next to a parked car turned right ${ON}.`).at).toBe("A car");
  });

  it("reads a straight move and a U-turn the same way", () => {
    expect(
      brief("A cyclist next to a parked truck ran the red light on Chastain.").slice(1),
    ).toEqual(["cyclist:cyclist", "STRAIGHT", "A cyclist"]);
    expect(brief("A car next to a parked truck made a U-turn on Chastain.").slice(1)).toEqual([
      "vehicle:car",
      "U_TURN",
      "A car",
    ]);
  });

  it("keeps the turn and the correction that main read, and names the road user for it", () => {
    for (const [text, who, turn] of [
      [
        `A cyclist next to a parked truck turned right, sorry, left ${ON}.`,
        "cyclist:cyclist",
        "LEFT corrected",
      ],
      [
        `A cyclist next to a parked truck turned right ${ON}. No, wait, left.`,
        "cyclist:cyclist",
        "LEFT corrected",
      ],
      // Main gives no correction here, so RIGHT stays, and the car is not the parked truck.
      [
        `A car next to a parked truck turned right ${ON}. A second car coming the other way turned right, sorry, left, and hit the first one.`,
        "vehicle:car",
        "RIGHT",
      ],
    ] as const) {
      const r = read(text);
      expect([text, r.who, r.turn]).toEqual([text, who, turn]);
    }
  });
});

describe("later words can take the name back", () => {
  it.each([
    // Main's LEFT is the second car's turn, so the cyclist must not be named with it.
    [
      `A cyclist next to a parked car turned right ${ON}. A car behind him turned right, sorry, left, and hit him.`,
      "vehicle:car",
      "LEFT corrected",
    ],
    [
      `A cyclist next to a parked truck turned right ${ON}. A BMW turned right, sorry, left, and hit him.`,
      "vehicle:truck",
      "LEFT corrected",
    ],
    [
      `A cyclist next to a parked truck turned right ${ON}. He turned right, sorry, left.`,
      "vehicle:truck",
      "LEFT corrected",
    ],
    [
      `A cyclist who was behind a stopped bus turned right ${ON}. Scratch that, the bus did.`,
      "vehicle:bus",
      "RIGHT",
    ],
    [
      `A cyclist who was behind a stopped bus turned right ${ON}. No wait, the bus did.`,
      "vehicle:bus",
      "RIGHT",
    ],
    [
      `A cyclist next to a parked truck turned right ${ON}, no wait, that was the other one.`,
      "vehicle:truck",
      "RIGHT",
    ],
    [
      `A cyclist next to a parked truck turned right ${ON}. My mistake, it was him.`,
      "vehicle:truck",
      "RIGHT",
    ],
    [
      `A cyclist next to a parked truck turned right ${ON} and the truck pulled out.`,
      "vehicle:truck",
      "RIGHT",
    ],
    [
      `A cyclist next to a parked truck turned right ${ON}. It was the driver who turned.`,
      "vehicle:truck",
      "RIGHT",
    ],
    [`A cyclist near another bus stop turned right ${ON}. I mean the bus.`, "vehicle:bus", "RIGHT"],
  ])("%s", (text, who, turn) => {
    const r = read(text);
    expect([r.who, r.turn]).toEqual([who, turn]);
  });

  it("a repair that only comes before a correction, with other words between, still counts", () => {
    const text = `A cyclist near another bus stop turned right ${ON}, no wait, that was the other one, sorry, left.`;
    expect([read(text).who, read(text).turn]).toEqual(["vehicle:bus", "LEFT corrected"]);
  });

  it("answers only when the grammar's word is inside the place phrase", () => {
    const lower = "a truck stopped. a cyclist next to a parked truck turned right";
    const move = { start: lower.indexOf("turned"), end: lower.length };
    const at = (start: number) => ({ start, end: start + "truck".length });
    const ask = (named: { start: number; end: number }) =>
      moverBesideAPlace(lower, lower.indexOf(".") + 1, move, named, {
        corrections: [],
        applied: undefined,
        streets: [],
      });
    const cyclist = lower.indexOf("cyclist");
    expect(ask(at(lower.lastIndexOf("truck")))).toEqual({ start: cyclist, end: cyclist + 7 });
    expect(ask(at(lower.indexOf("truck")))).toBeUndefined();
  });

  // Found by the first review of this step: each one named the cyclist (or the cab) for a turn that
  // is not theirs. Main's name stays.
  const NEXT_TO = `a cyclist next to a parked truck turned right ${ON}`;
  it.each([
    // The words between the turn and its correction name someone else.
    [
      `a cyclist next to a stopped pickup turned right ${ON} then the truck went right sorry left and hit him`,
      "vehicle:pickup",
      "LEFT corrected",
    ],
    [`${NEXT_TO} his buddy went right sorry left`, "vehicle:truck", "LEFT corrected"],
    [`${NEXT_TO} and the second guy right sorry left`, "vehicle:truck", "LEFT corrected"],
    // The clause starts in the middle of a comparison, or after "everyone but".
    [
      `the car in the same lane as a cyclist next to a parked car turned right ${ON} and nearly hit him`,
      "vehicle:car",
      "RIGHT",
    ],
    [
      `the van as well as a cyclist next to a parked car turned right ${ON}`,
      "vehicle:car",
      "RIGHT",
    ],
    [`everyone but a cyclist next to a parked car turned right ${ON}`, "vehicle:car", "RIGHT"],
    // Taken back in other words.
    [
      `a cyclist behind a stopped bus turned right ${ON} I take that back the one in front turned the cyclist stayed put`,
      "vehicle:bus",
      "RIGHT",
    ],
    [`${NEXT_TO}. I take it back.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO} strike that`, "vehicle:truck", "RIGHT"],
    // Each of these has one sign only, so each rule is tested alone.
    [`${NEXT_TO}. Actually somebody else.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. My mistake. I turned right, sorry, left.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO} and the driver honked`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}, or rather his friend`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. Never mind.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. Nevermind.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. The cyclist didn't turn.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. The cyclist was just standing there.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. He stayed put.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. Turns out it was the mailman.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. The one in front did it.`, "vehicle:truck", "RIGHT"],
    [`${NEXT_TO}. Not the cyclist, the guy behind.`, "vehicle:truck", "RIGHT"],
    // "Cab" can be a truck's cab, and a person who drives is not on a bike or on foot.
    [
      `the cab next to a parked van turned right ${ON} and the rest of the tractor trailer followed`,
      "vehicle:van",
      "RIGHT",
    ],
    [
      `the cyclist who was driving past a parked car turned right ${ON} with his bike on the roof`,
      "vehicle:car",
      "RIGHT",
    ],
    [`a pedestrian driving past a parked car turned right ${ON}`, "vehicle:car", "RIGHT"],
    [`a driver who was walking past a parked truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
  ])("%s", (text, who, turn) => {
    const r = read(text);
    expect([r.who, r.turn]).toEqual([who, turn]);
  });

  // One everyday way to take it back each. Main's name is wrong in most of these too: what matters
  // is that the step does not add a name that the person just took away.
  it.each([
    ". Hold on, some other guy turned.",
    ". Excuse me, a jogger turned.",
    ". Maybe the jogger turned.",
    ". It might be the jogger who turned.",
    ". Could have been a jogger.",
    ", I think so at least",
    ", or the guy behind did",
    ". Make that a jogger.",
    ". I mixed them up.",
    ". I got that backwards.",
    ". That is incorrect.",
    ". Ignore that.",
    ". Let me start over.",
    ". Let me try again.",
    ". Both of them turned.",
  ])("a cyclist next to a parked truck turned right%s", (later) => {
    expect(read(`${NEXT_TO}${later}`).who).toBe("vehicle:truck");
  });

  it("words that take nothing back leave the cyclist named", () => {
    for (const [text, turn] of [
      [`${NEXT_TO} sorry left`, "LEFT corrected"],
      [`${NEXT_TO}, sorry, left, no, right`, "RIGHT"],
      [
        "a cyclist next to a parked truck turned right from Chastain Road onto Frey Road, no, left",
        "LEFT corrected",
      ],
      [`I had the light but ${NEXT_TO}`, "RIGHT"],
      [`${NEXT_TO} and almost hit me`, "RIGHT"],
      [`${NEXT_TO} and didn't signal`, "RIGHT"],
      [`${NEXT_TO} and never looked`, "RIGHT"],
      [`${NEXT_TO} without looking`, "RIGHT"],
      [`${NEXT_TO}. I had to stop short. He could have killed me.`, "RIGHT"],
      [`${NEXT_TO} on a red light and kept going. I think he saw me.`, "RIGHT"],
      [`a cyclist riding past a parked truck turned right ${ON}`, "RIGHT"],
    ] as const) {
      const r = read(text);
      expect([text, r.who, r.turn]).toEqual([text, "cyclist:cyclist", turn]);
    }
  });

  it("stays fast on a long run of repair words", () => {
    const words = `A cyclist next to a parked truck turned right ${ON} ${"no,".repeat(1300)}wait left`;
    expect(read(words).who).toBe("cyclist:cyclist");
    const times = [1, 2, 3, 4, 5, 6, 7].map(() => {
      const started = performance.now();
      parseFinal(words, CORNER);
      return performance.now() - started;
    });
    // Under 1 ms when each word is read once. Looking again from every word took 27 ms.
    expect(Math.min(...times)).toBeLessThan(10);
  });

  it("a later bus stop is a place, not the bus again", () => {
    const text = `A cyclist near another bus stop turned right ${ON} by the bus stop.`;
    expect(read(text).who).toBe("cyclist:cyclist");
  });
});

describe("words that do not fit the frame keep main's name", () => {
  it.each([
    // #143's four groups.
    [
      `I was in my car behind a Penske truck rental turned left ${ON} and almost hit me`,
      "vehicle:truck",
      "LEFT",
    ],
    [
      `I was in my car behind her car stop turned left ${ON} and I had to brake`,
      "vehicle:car",
      "LEFT",
    ],
    [`My car next to the car wash was hit by a BMW turning left ${ON}`, "vehicle:car", "LEFT"],
    [`A cyclist next to the car wash was hit by a BMW turning left ${ON}`, "vehicle:car", "LEFT"],
    [`A man leaving the car wash turned left ${ON} and almost hit me`, "vehicle:car", "LEFT"],
    // A person who can be driving, the speaker, and a road user with no word.
    [`A woman driving around a parked truck turned right ${ON}.`, "vehicle:truck", "RIGHT"],
    [`A biker riding past a parked van turned right ${ON}.`, "vehicle:van", "RIGHT"],
    [`Someone behind a parked van turned right ${ON}.`, "vehicle:van", "RIGHT"],
    [`I next to a parked car turned right ${ON}.`, "vehicle:car", "RIGHT"],
    [`A BMW coming out of the car lot turned right ${ON}`, "vehicle:car", "RIGHT"],
    [`I was walking past the car dealership and a BMW turned right ${ON}`, "vehicle:car", "RIGHT"],
    // The parked vehicle is the one that moved.
    [
      `A cyclist was next to a parked car that pulled out and turned right ${ON}`,
      "vehicle:car",
      "RIGHT",
    ],
    [`A cyclist hit by a parked truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [`A cyclist and a truck next to a parked truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [`The parked truck next to a car turned right ${ON}`, "vehicle:car", "RIGHT"],
    [`A cyclist next to a parked truck as the truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    // Either one can be the mover.
    [`A cyclist next to a parked truck turning right ${ON} hit me`, "vehicle:truck", "RIGHT"],
    [`I saw a cyclist next to a parked truck turn right ${ON}`, "vehicle:truck", "RIGHT"],
    [
      `A cyclist passing a broken-down bus and a parked truck turned right ${ON}`,
      "vehicle:truck",
      "RIGHT",
    ],
    [`A cyclist next to a truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [`A cyclist next to a parked truck was hooked right ${ON}`, "vehicle:truck", "RIGHT"],
    [`My car next to a parked truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [`A cyclist behind her parked car turned right ${ON}`, "vehicle:car", "RIGHT"],
    [`A cyclist next to a parked big old white truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [`I was behind a cyclist next to a parked truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [`My friend and a cyclist next to a parked truck turned right ${ON}`, "vehicle:truck", "RIGHT"],
    [
      `My friend and a cyclist next to a parked truck near the bus stop turned right ${ON}`,
      "vehicle:truck",
      "RIGHT",
    ],
    // Two standing vehicles.
    [
      `A cyclist passing a broken-down bus next to a parked truck turned right ${ON}`,
      "vehicle:truck",
      "RIGHT",
    ],
    [`A cyclist behind her car stop turned right ${ON}`, "vehicle:car", "RIGHT"],
    [`A cyclist near the bus and taxi stand turned right ${ON}`, "vehicle:taxi", "RIGHT"],
    [`A cyclist near the cars park turned right ${ON}`, "vehicle:cars", "RIGHT"],
    // "As" can compare, so it keeps main's name also where it means "while".
    [
      `I was crossing as a cyclist next to a parked truck turned right ${ON}`,
      "vehicle:truck",
      "RIGHT",
    ],
    [`A taxi cab next to a parked van turned right ${ON}`, "vehicle:van", "RIGHT"],
  ])("%s", (text, who, turn) => {
    const r = read(text);
    expect([r.who, r.turn]).toEqual([who, turn]);
  });

  it("a street before the move keeps main's reading, street and all", () => {
    const r = read("A cyclist next to a parked truck on Frey turned right onto Chastain");
    expect([r.who, r.streets]).toEqual(["vehicle:truck", "frey>chastain"]);
  });

  it("the stories with no place phrase read as main reads them", () => {
    for (const [text, who, turn] of [
      [
        `I was following a car and turned right ${ON}. A second car coming the other way turned right, sorry, left, and hit me.`,
        "vehicle:car",
        "LEFT corrected",
      ],
      [
        "A car ran the red light, passed another car and turned right, sorry, left onto Frey.",
        "vehicle:car",
        "LEFT corrected",
      ],
      [
        `The first car turned right ${ON}. The second car went straight. The first car turned right, sorry, left.`,
        "vehicle:car",
        "LEFT corrected",
      ],
      [
        `The first car turned right ${ON}, sorry, left. The second car went straight, sorry, left too.`,
        "vehicle:car",
        "LEFT corrected",
      ],
      [
        `The first car turned right ${ON}. The second car turned right, sorry, left, and hit the first one.`,
        "vehicle:car",
        "LEFT corrected",
      ],
      [
        `The first car turned right ${ON}. The second car next to a parked truck turned right, sorry, left, and hit the first one.`,
        "vehicle:car",
        "RIGHT",
      ],
      [
        `A cyclist was waiting at the light. A BMW cut her off as it turned right ${ON}.`,
        "-:-",
        "RIGHT",
      ],
    ] as const) {
      const r = read(text);
      expect([text, r.who, r.turn]).toEqual([text, who, turn]);
    }
  });
});

// The 23 stories that the last review round of #143 found worse than main, with main's reading as
// that review recorded it.
const ROUND_FOUR = [
  [
    "I was in my car behind a Penske truck rental turned left from Chastain onto Frey and almost hit me",
    "vehicle:truck",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in my car behind a Budget truck rental was turning left from Chastain onto Frey when it clipped me",
    "vehicle:truck",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in my car behind a Penske truck rental turned right, sorry, left from Chastain onto Frey",
    "vehicle:truck",
    "LEFT corrected",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in a cab behind a Penske truck rental turned left from Chastain onto Frey",
    "vehicle:truck",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was riding my motorcycle next to a Penske truck rental turned right onto Frey into my lane",
    "vehicle:truck",
    "RIGHT",
    "->frey",
    "A vehicle",
  ],
  [
    "I was in my car behind her car stop turned left from Chastain onto Frey and I had to brake",
    "vehicle:car",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in my car behind this big white truck stop turned left from Chastain onto Frey",
    "vehicle:truck",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in my car behind his truck stop made a right, no, left from Chastain onto Frey",
    "vehicle:truck",
    "LEFT corrected",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in a cab behind this truck stop turned left from Chastain onto Frey",
    "vehicle:truck",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "I was in my car behind a Chevy pickup stop turned left from Chastain onto Frey",
    "vehicle:chevy",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "My car next to the car wash was hit by a BMW turning left from Chastain onto Frey",
    "vehicle:car",
    "LEFT",
    "chastain>frey",
    "A car",
  ],
  [
    "My car in front of the Toyota dealership was rear-ended by a Kia turning right onto Frey",
    "vehicle:toyota",
    "RIGHT",
    "->frey",
    "A vehicle",
  ],
  [
    "A cyclist next to the car wash was hit by a BMW turning left from Chastain onto Frey",
    "vehicle:car",
    "LEFT",
    "chastain>frey",
    "A car",
  ],
  [
    "The SUV that almost hit a woman near the car wash was turning right onto Frey",
    "vehicle:car",
    "RIGHT",
    "->frey",
    "A vehicle",
  ],
  [
    "The truck behind a cyclist near the car wash turned left from Chastain onto Frey",
    "vehicle:car",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "A truck near the car wash was stopped and a BMW turned left from Chastain onto Frey",
    "vehicle:car",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "My car next to the bus garage was going straight on Frey, sorry, turning left",
    "vehicle:bus",
    "LEFT corrected",
    "->frey",
    "A vehicle",
  ],
  [
    "A man leaving the car wash turned left from Chastain onto Frey and almost hit me",
    "vehicle:car",
    "LEFT",
    "chastain>frey",
    "A car",
  ],
  [
    "A woman leaving the Honda dealership turned left from Chastain onto Frey",
    "vehicle:honda",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "A biker leaving the motorcycle dealership turned left from Chastain onto Frey",
    "vehicle:motorcycle",
    "LEFT",
    "chastain>frey",
    "A motorcycle",
  ],
  ["A lady leaving the car wash turned right onto Frey", "vehicle:car", "RIGHT", "->frey", "A car"],
  [
    "After pickup at the bus zone turned left from Chastain onto Frey",
    "vehicle:bus",
    "LEFT",
    "chastain>frey",
    "A vehicle",
  ],
  [
    "A biker on a motorcycle rental turned left from Chastain onto Frey",
    "vehicle:motorcycle",
    "LEFT",
    "chastain>frey",
    "A motorcycle",
  ],
];

it.each(ROUND_FOUR)("#143, last round: %s", (text, who, turn, streets, reply) => {
  const r = read(text);
  expect([r.who, r.turn, r.streets, r.reply]).toEqual([who, turn, streets, reply]);
});

describe("what never changes", () => {
  it("the model check still accepts the mover's own street", () => {
    const text = `A cyclist next to a parked truck turned right ${ON}.`;
    expect(approachStreetsFor(text, CORNER, "RIGHT")).toEqual(["chastain"]);
  });

  it("while a story is spoken, only the name can differ from the same story with no parked truck", () => {
    const tail = `turned right ${ON}. No, wait, left.`;
    const words = (text: string) =>
      text.split(" ").map((w) => ({ text: w, start: 0, end: 0, word_is_final: true }) as never);
    const beside = words(`A cyclist next to a parked truck ${tail}`);
    const alone = words(`A cyclist ${tail}`);
    const extra = beside.length - alone.length;
    const arrow = (w: never[]) => {
      const d = parsePartial(w, CORNER).draft;
      return d?.kind === "movement" ? [d.mover, d.movement, d.fromStreet, d.toStreet] : d;
    };
    let drawn = 0;
    for (let n = 3; n <= alone.length; n++) {
      const a = arrow(alone.slice(0, n));
      const b = arrow(beside.slice(0, n + extra));
      if (Array.isArray(a)) drawn++;
      expect([n, b]).toEqual([n, a]);
    }
    expect(drawn).toBeGreaterThan(4);
  });
});

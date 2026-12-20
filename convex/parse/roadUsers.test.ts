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

/** What the reviews and we made up to say that someone else turned, or that it is not clear who. */
const TAKEN_BACK = [
  ". Hang on, it was the truck.",
  ". Hmm, no, the truck.",
  ". Correction, the truck.",
  ". I misspoke.",
  ". That's wrong.",
  ". That isn't right.",
  ". Strike that.",
  ". Rewind.",
  ". Start over.",
  ". He was a driver.",
  ". He was in a car.",
  ". He was driving.",
  ". She was in the truck.",
  ". They were in a van.",
  ". The cyclist was in a car.",
  ". The cyclist was going straight.",
  ". The cyclist was turning left.",
  ". The cyclist was parked.",
  ". The cyclist stopped.",
  ". The cyclist was stopped.",
  ". The cyclist was waiting.",
  ". The cyclist fell.",
  ". The cyclist got hit.",
  ". The cyclist had stopped.",
  ". The cyclist didn't go.",
  ". The cyclist didn't move.",
  ". The cyclist didn't stop, the truck did.",
  ". He didn't.",
  ". He never did.",
  ". He never turned.",
  ". He never moved.",
  ". He went straight.",
  ". He went left.",
  ". He kept straight.",
  ". He stayed.",
  ". She stayed there.",
  ". They stayed on Chastain.",
  ". I think.",
  ". I think it was him.",
  ". I think he was driving.",
  ". I guess.",
  ". Maybe.",
  ". Possibly.",
  ". Not him.",
  ". Not the cyclist.",
  ". Not a cyclist.",
  ". No cyclist.",
  ". No.",
  ". Nope, car.",
  ". I was the cyclist.",
  ". I was the one.",
  ". That was me.",
  ". Me.",
  ". It was me.",
  ". We did.",
  ". I turned.",
  ". I turned right.",
  ". I was turning right.",
  ". I was on the bike.",
  ". I was in the truck.",
  ". I was driving the truck.",
  ". I was behind the truck.",
  ". The truck hit me.",
  ". The driver hit me.",
  ". The driver never looked.",
  ". The bus hit me.",
  ". A bus did.",
  ". A second truck did.",
  ". Another one did.",
  ". Another cyclist was in the truck.",
  ". The other cyclist did.",
  ". Another cyclist did.",
  ". A second cyclist did.",
  ". The second cyclist, not the first.",
  ". Both did.",
  ". Both of them.",
  ". Neither did.",
  ". One of them.",
  " and so did a car",
  ", or so I thought",
  ", or the truck did",
  ", or a car did",
  ", or maybe a bus",
  ", I mean a car",
  ", I mean the truck",
  ", sorry, a car",
  ", sorry, the truck",
  ", actually a car",
  ", wait, a car",
  ", no, a car",
  ", no the truck",
  ", not him",
  ", or was it the truck",
  ", as did the truck",
  ", then the truck turned right",
  ", then he got in the truck",
  ", and then the truck hit me",
  ", and the truck too",
  " when the truck pulled out",
  ", while the truck was turning",
  ", behind the truck",
  ", behind a car",
  ", in a car",
  ", in the truck",
  ", in his truck",
  ", in front of the truck",
  ", into the truck",
  ", right after the car",
  ". At the light, a car.",
  ". In the crosswalk, a car.",
  ". On the corner, the truck.",
  ". From Frey, a car.",
  ". And then a car.",
  ". So the car.",
  ". But the car.",
  ". But a car.",
  ". Because the truck.",
  ". Before that, a car.",
  ". Cut. The truck turned.",
  ". Forget it.",
  ". Skip that.",
  ". Ignore me.",
  ". Never mind me.",
  ". Nevermind.",
  ". Delete that.",
  ". Undo.",
  ". Redo.",
  ". Hmm, the jogger, I should say.",
  ". The jogger I mean.",
  ". Not him. A car.",
  ". I got that mixed up.",
  ". My friend says it was a car.",
  ". Never mind that.",
  ". They were both cars.",
  ". Ope, a car.",
  ". The one next to me.",
  ", or so",
];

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

  it.each([
    "parked",
    "double parked",
    "double-parked",
    "stopped",
    "stalled",
    "broken down",
    "waiting",
  ])("a %s truck is set aside", (mark) => {
    expect(read(`A cyclist next to a ${mark} truck turned right ${ON}.`).who).toBe(
      "cyclist:cyclist",
    );
  });

  it("knows each place word, each place and each way to start", () => {
    const beside = ["next to", "near", "by", "beside", "behind", "alongside", "past", "passing"];
    const places = ["stop", "station", "depot", "shelter", "terminal", "garage", "lane"];
    for (const story of [
      ...[...beside, "outside", "in front of", "across from"].map(
        (b) => `A cyclist ${b} a parked truck`,
      ),
      ...places.map((p) => `A cyclist next to a parked truck near the bus ${p}`),
      ...["taxi stand", "taxi rank", "cab stand", "truck stop"].map(
        (p) => `A cyclist next to a parked truck by a ${p}`,
      ),
      ...["wash", "park", "lot", "dealership"].map((p) => `A cyclist outside the car ${p}`),
      ...["A", "The", "Another", "The first", "The second", "The third", "The other"].map(
        (which) => `${which} cyclist next to a parked truck`,
      ),
    ]) {
      expect([story, read(`${story} turned right ${ON}.`).who]).toEqual([story, "cyclist:cyclist"]);
    }
    expect(read(`An old car next to a parked truck turned right ${ON}.`).who).toBe("vehicle:car");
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

  it("a repair word counts unless it leads straight into the turn's correction", () => {
    const at = (later: string) => {
      const r = read(`A cyclist near another bus stop turned right ${ON}${later}`);
      return [r.who, r.turn];
    };
    expect(at(", no wait, sorry, left.")).toEqual(["cyclist:cyclist", "LEFT corrected"]);
    expect(at(", sorry, left. No, wait.")).toEqual(["vehicle:bus", "LEFT corrected"]);
    expect(at(". Sorry.")).toEqual(["vehicle:bus", "RIGHT"]);
  });

  it("answers only when the grammar's word is inside the place phrase", () => {
    const lower = "i stopped. a cyclist next to a parked truck turned right";
    const move = { start: lower.indexOf("turned"), end: lower.length };
    const at = (word: string) => ({
      start: lower.indexOf(word),
      end: lower.indexOf(word) + word.length,
    });
    const ask = (named: { start: number; end: number }) =>
      moverBesideAPlace(lower, lower.indexOf(".") + 1, move, named, {
        corrections: [],
        applied: undefined,
        streets: [],
      });
    const cyclist = lower.indexOf("cyclist");
    expect(ask(at("truck"))).toEqual({ start: cyclist, end: cyclist + 7 });
    expect(ask(at("cyclist"))).toBeUndefined();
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

  // Found by the second review, and then by asking what else no list of take-back words would hold.
  // Where the person meant a car, main's "A vehicle" is right and "A cyclist" is worse. So a name
  // needs every later word to be known and harmless: an unknown word keeps main's name.
  it.each([
    ", but never mind.",
    ", but nevermind.",
    ", but not the cyclist, the guy behind him.",
    ", and not the cyclist, the guy behind him.",
    ". It was another car.",
    ". It was someone else.",
    ". That was somebody else.",
    ". It was one of the cars.",
    ". Another car did.",
    ". A jogger did.",
    ". A car, that is.",
    ". Or was it a car?",
    ". Um, a car.",
    ". Car, I should say.",
    ". Some kid, I should say.",
    ". I should have said a car.",
    ". What I saw was a car.",
    ". These were two cars.",
    ". The guy behind him did that.",
    ". Well, a jogger.",
    ". Whoops, a jogger turned.",
    ". My fault, a jogger did.",
    ". Apologies, a car did.",
    ". Pardon, the car.",
    ". Forget what I said.",
    ". Let me rephrase, a car turned.",
    ". Let me start from the top.",
    // Harmless words put together in a way that says someone else turned.
    ". The cyclist went straight.",
    ". The cyclist kept going straight.",
    ". The cyclist almost turned.",
    ". The cyclist never turned.",
    ". He did not.",
    ". I did.",
    ". They did.",
  ])("an unknown word keeps main's name: ...turned right%s", (later) => {
    expect(read(`${NEXT_TO}${later}`).who).toBe("vehicle:truck");
  });

  it("no other way of saying that someone else turned gets past the list", () => {
    const changed = TAKEN_BACK.filter(
      (later) => read(`${NEXT_TO}${later}`).who !== "vehicle:truck",
    );
    expect(changed).toEqual([]);
  });

  it.each([
    " and hit me",
    " and cut me off",
    " right in front of me",
    " and nearly clipped my bike",
    " without signaling",
    " without even looking",
    " while I was crossing",
    " when I was in the crosswalk",
    " into my lane",
    " on red",
    " at the light this morning",
    " yesterday around 5pm",
    " at 8:30 am",
    ". I almost got hit.",
    ". He was going to hit me.",
    " and knocked me over",
    ". He wasn't looking.",
    " and didn\u2019t look",
    ". It was a close call.",
    ". I yelled.",
    " and ran the red light",
    " and just missed me",
    " and sped off",
    ". He didn't look.",
    ". She didn't even see me.",
    ". The cyclist never stopped.",
    ". I had the walk signal.",
    ". I had to jump back.",
    ". I slammed on my brakes.",
    ". I was on my bike, going straight.",
    ". It was really close.",
    ". I was scared.",
    ". They were going too fast.",
    ", sorry, left, and almost hit me",
  ])("an ordinary ending leaves the cyclist named: ...turned right%s", (later) => {
    expect(read(`${NEXT_TO}${later}`).who).toBe("cyclist:cyclist");
  });

  it("a correction after other words may not be the turn's, even when those words are harmless", () => {
    // "Left" can be the side of the hit.
    const r = read(`${NEXT_TO}. He hit me, sorry, left.`);
    expect([r.who, r.turn]).toEqual(["vehicle:truck", "LEFT corrected"]);
    // "No, wait" takes something back here: the correction belongs to the second car.
    const car = `A car next to a parked truck turned right ${ON}`;
    const other = "A second car turned right, sorry, left.";
    expect(read(`${car}. ${other}`).who).toBe("vehicle:car");
    expect(read(`${car}. No, wait. ${other}`).who).toBe("vehicle:truck");
  });

  it("another of the same kind has the same name, so it takes nothing back", () => {
    const car = `A car next to a parked truck turned right ${ON}`;
    for (const later of [
      ". A second car coming the other way turned left.",
      ". Another car went straight.",
      ". The other car was turning left and hit the first one.",
    ]) {
      const r = read(`${car}${later}`);
      expect([later, r.who, r.turn]).toEqual([later, "vehicle:car", "RIGHT"]);
    }
    expect(read(`${car}. A second truck went straight.`).who).toBe("vehicle:truck");
  });

  // Found by the third review. With anyone but the speaker in the words before it, the clause can be
  // the second half of another one, and then its first road user did not turn.
  it.each([
    "Everyone else but",
    "Everybody in line but",
    "All the cars but",
    "Nobody at the light but",
    "None of them but",
    "The whole line but",
    "I saw everyone but",
    "We waited for all of them but",
    "I think the whole line but",
    "The truck that passed first a cyclist and then",
    "The truck that nearly hit, but just missed,",
    "The truck that stopped for, then passed,",
    "The truck behind me,",
    "The truck I was next to,",
    "He hit, or almost hit,",
    "I hit, but just missed,",
    "I was crossing as",
    // A full stop proves nothing: it can be part of a word, or a pause in speech.
    "The truck that passed on Chastain Rd.",
    "The truck that passed at 5 p.m.",
    "The truck that hit, um...",
    "The truck that nearly hit.",
    "The truck that missed!",
    "The truck that hit;",
    "A truck hit me.",
    "I was crossing, or",
    "I was crossing or,",
    "It was not",
  ])("words about anyone else before the clause keep main's name: %s a cyclist ...", (before) => {
    expect(read(`${before} ${NEXT_TO.toLowerCase()}`).who).toBe("vehicle:truck");
  });

  it("keeps main's name and its correction when the clause is half of the truck's", () => {
    const story =
      "The truck that passed first a cyclist and then a pedestrian next to a waiting truck turned right, sorry, left from Chastain onto Frey.";
    expect([read(story).who, read(story).turn]).toEqual(["vehicle:truck", "LEFT corrected"]);
  });

  it.each([
    "",
    "I was crossing.",
    "Last night at 8:30 pm. I had the light;",
    "I was crossing when",
    "I was crossing Frey Rd when",
    "I was walking on Chastain, and",
    "I had the light but",
    "Yesterday, we waited but",
    "This morning, while I was in the crosswalk,",
    "I had to stop because",
    "I was on my bike, then",
    "At the light,",
  ])(
    "a new sentence or the speaker's own words leave the clause whole: %s a cyclist ...",
    (before) => {
      expect(read(`${before} ${NEXT_TO.toLowerCase()}`).who).toBe("cyclist:cyclist");
    },
  );

  it("words that only fit a driver keep main's name", () => {
    for (const later of [
      " and drove off",
      " and honked at me",
      " without a blinker",
      " without a turn signal",
    ]) {
      expect([later, read(`${NEXT_TO}${later}`).who]).toEqual([later, "vehicle:truck"]);
    }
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
    [`The cab next to a parked van turned right ${ON}`, "vehicle:van", "RIGHT"],
    [`A cyclist who was driving past a parked car turned right ${ON}`, "vehicle:car", "RIGHT"],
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

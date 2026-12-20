import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "./parse/corners";
import { parseFinal } from "./parse/grammar";
import { VEHICLE_WORDS } from "./parse/lexicon";
import {
  approachLabel,
  cornerFromWords,
  decide,
  type Draft,
  E164_ANYWHERE,
  handleKey,
  heardLine,
  intentOf,
  LINES,
  normalizeHandle,
  sanitizeMessage,
  savedLine,
  scrubThread,
  takeBackCode,
  THREAD_CORNERS,
  type TurnMessage,
} from "./photonText";

// Every number and address here is TEST DATA (555 numbers, example.com).
const PHONE = "+14045550123";
const EMAIL = "someone@example.com";

describe("normalizeHandle", () => {
  it.each([
    ["(404) 555-0123", PHONE],
    ["404.555.0123", PHONE],
    ["1 404 555 0123", PHONE],
    ["+44 20 7946 0958", "+442079460958"],
    ["Someone@Example.com", EMAIL],
  ])("reads %s", (raw, want) => expect(normalizeHandle(raw)).toBe(want));

  it.each(["", "555-0123", "0123456789", "hello", "+0123456789", "a@b"])("refuses %j", (raw) =>
    expect(normalizeHandle(raw)).toBeNull(),
  );
});

describe("handleKey", () => {
  it("is a stable hex key that is not the number and changes with the secret", async () => {
    const a = await handleKey(PHONE, "secret-one");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await handleKey(PHONE, "secret-one")).toBe(a);
    expect(await handleKey(PHONE, "secret-two")).not.toBe(a);
    expect(a).not.toContain("4045550123");
  });
});

function message(content: Record<string, unknown>) {
  return {
    id: "pho_msg_1",
    platform: "imessage",
    status: "received",
    createdAt: "2026-12-16T18:00:00Z",
    space: { id: "pho_spc_1", kind: "direct", platform: "imessage", participantIds: ["u1"] },
    sentBy: {
      id: "pho_usr_them",
      handle: PHONE,
      kind: "person",
      platform: "imessage",
      details: {},
    },
    receivedBy: { id: "pho_usr_us", handle: "+14045559999", kind: "line", platform: "imessage" },
    addressedTo: { id: "pho_usr_us", handle: EMAIL },
    content,
    metadata: { note: `call me at ${PHONE}` },
  };
}

describe("sanitizeMessage", () => {
  const said = `A car on Frey turned right. Text me at ${PHONE} or ${EMAIL}, I'm Jordan.`;

  it("keeps ids and content types, and no handle, email or word", () => {
    const { kind, text, stored } = sanitizeMessage(
      message({ type: "text", format: "plain", text: said }),
    );
    expect(kind).toBe("text");
    expect(text).toBe(said);
    const json = JSON.stringify(stored);
    expect(json).not.toMatch(E164_ANYWHERE);
    expect(json).not.toContain("example.com");
    expect(json).not.toContain("Frey");
    expect(json).not.toContain("Jordan");
    expect(json).toContain("pho_msg_1");
    expect(json).toContain("pho_spc_1");
    expect(json).toContain("pho_usr_them");
  });

  it("finds a voice note, alone or in a group with text", () => {
    expect(sanitizeMessage(message({ type: "voice", attachmentId: "pho_att_1" }))).toMatchObject({
      kind: "voice",
      voiceAttachmentId: "pho_att_1",
    });
    const group = sanitizeMessage(
      message({
        type: "group",
        parts: [
          { type: "text", format: "plain", text: "listen" },
          {
            type: "attachment",
            attachmentId: "pho_att_2",
            metadata: { voice: { durationMs: 4000 } },
          },
        ],
      }),
    );
    expect(group).toMatchObject({
      kind: "voice",
      voiceAttachmentId: "pho_att_2",
      text: "listen",
    });
    expect(JSON.stringify(group.stored)).not.toContain("listen");
  });

  it("reads a reaction or read receipt as nothing to answer", () => {
    expect(sanitizeMessage(message({ type: "reaction", reaction: "love" })).kind).toBe("other");
    expect(sanitizeMessage(message({ type: "message.read" })).kind).toBe("other");
    expect(sanitizeMessage(message({ type: "attachment", attachmentId: "pho_att_3" })).kind).toBe(
      "attachment",
    );
  });
});

describe("intentOf", () => {
  it.each([
    ["STOP", { kind: "stop" }],
    ["stop.", { kind: "stop" }],
    ["Yes!", { kind: "yes" }],
    ["y", { kind: "words", text: "y" }],
    ["yeah", { kind: "words", text: "yeah" }],
    ["yep", { kind: "words", text: "yep" }],
    ["2", { kind: "pick", index: 2 }],
    ["yes a car turned left", { kind: "words", text: "yes a car turned left" }],
    ["TAKE BACK", { kind: "takeBack" }],
    ["take   back.", { kind: "takeBack" }],
    ["Takeback", { kind: "takeBack" }],
    ["UNDO!", { kind: "takeBack" }],
    ["TAKE BACK 4821", { kind: "takeBack", code: "4821" }],
    ["undo #4821.", { kind: "takeBack", code: "4821" }],
    ["Take back 4821!", { kind: "takeBack", code: "4821" }],
    ["take back 48", { kind: "words", text: "take back 48" }],
    ["take back 48210", { kind: "words", text: "take back 48210" }],
    ["take it back", { kind: "words", text: "take it back" }],
    ["undo that left turn", { kind: "words", text: "undo that left turn" }],
  ])("reads %j", (text, want) => expect(intentOf(text)).toEqual(want));
});

describe("takeBackCode", () => {
  it("is four digits, the same for the same id, and spread across ids", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `k57${i.toString(36).padStart(6, "0")}`);
    const codes = ids.map(takeBackCode);
    expect(codes.every((c) => /^[1-9]\d{3}$/.test(c))).toBe(true);
    expect(takeBackCode(ids[7]!)).toBe(codes[7]);
    expect(new Set(codes).size).toBeGreaterThan(1500);
  });
});

describe("heardLine", () => {
  // TEST DATA: made-up stories at the Georgia corner.
  const GA = "ga-chastain-frey";
  const heard = (text: string) => {
    const result = parseFinal(text, CORNER_LEXICONS[GA]!);
    if (result.kind === "refusal") throw new Error(`refused: ${result.reason}`);
    return heardLine(result, text, GA, approachLabel(GA, "chastain-e"));
  };

  it("names the vehicle the person said", () => {
    expect(heard("a bus on Chastain turned right onto Frey and almost hit me")).toBe(
      "A bus was turning right from the east on Chastain Rd.",
    );
    expect(heard("a truck on Chastain turned right onto Frey")).toMatch(/^A truck was /);
    expect(heard("an SUV on Chastain turned right onto Frey")).toMatch(/^An SUV was /);
  });

  it("says a vehicle when no kind of vehicle was said", () => {
    expect(heard("someone on Chastain turned right onto Frey and almost hit me")).toBe(
      "A vehicle was turning right from the east on Chastain Rd.",
    );
    expect(heard("a driver on Chastain turned right onto Frey")).toMatch(/^A vehicle was /);
  });

  it("says a vehicle when the words name more than one kind, so it never names the wrong one", () => {
    // The parser reads the last vehicle word before the turn, the bus, which did not turn.
    expect(heard("A car behind the bus turned right from Chastain onto Frey")).toBe(
      "A vehicle was turning right from the east on Chastain Rd.",
    );
    expect(heard("a car on Chastain turned right onto Frey past a parked truck")).toMatch(
      /^A vehicle was /,
    );
    // The speaker's own car is not the one that turned.
    expect(heard("someone on Chastain turned right onto Frey in front of my car")).toMatch(
      /^A vehicle was /,
    );
    // "Driver" names no kind, so it cannot confirm the truck parked beside it.
    expect(heard("A driver next to a parked truck turned right from Chastain onto Frey")).toMatch(
      /^A vehicle was /,
    );
  });

  it("never names a vehicle from a place such as a bus stop", () => {
    expect(heard("Someone near the bus stop turned right from Chastain onto Frey")).toBe(
      "A vehicle was turning right from the east on Chastain Rd.",
    );
    expect(heard("A cyclist near the bus stop turned right from Chastain onto Frey")).toBe(
      "A cyclist was turning right from the east on Chastain Rd.",
    );
    // The parser keeps the taxi of "the taxi stands", so the reply names no kind.
    expect(heard("A cyclist near the taxi stands turned right from Chastain onto Frey")).toBe(
      "A vehicle was turning right from the east on Chastain Rd.",
    );
    expect(heard("A cyclist just beyond the bus stop turned right from Chastain onto Frey")).toBe(
      "A cyclist was turning right from the east on Chastain Rd.",
    );
    expect(
      heard("A cyclist near one of the taxi stands turned right from Chastain onto Frey"),
    ).toBe("A vehicle was turning right from the east on Chastain Rd.");
    // The parser keeps these trucks (convex/parse/grammar.test.ts), and the reply stays careful.
    expect(
      heard("I'm going straight on Frey and one of the trucks stops and turns left from Chastain"),
    ).toBe("A vehicle was turning left from the east on Chastain Rd.");
    // The bus of a place is no second kind of vehicle.
    expect(heard("A car near the bus stop turned right from Chastain onto Frey")).toBe(
      "A car was turning right from the east on Chastain Rd.",
    );
    expect(heard("a car near the bus station turned right from Chastain onto Frey")).toMatch(
      /^A car was /,
    );
    expect(heard("Someone near the bus-stop turned right from Chastain onto Frey")).toMatch(
      /^A vehicle was /,
    );
    expect(heard("Someone in the school pickup line turned right from Chastain onto Frey")).toMatch(
      /^A vehicle was /,
    );
  });

  it("never names a parked vehicle, or one followed by a stop, line or stand", () => {
    expect(heard("Someone next to a parked truck turned right from Chastain onto Frey")).toMatch(
      /^A vehicle was /,
    );
    // The parser keeps this truck (convex/parse/grammar.test.ts), but "truck stops" can be a
    // place, so the reply names no kind.
    expect(heard("i go straight on frey and a truck stops before turning left from chastain")).toBe(
      "A vehicle was turning left from the east on Chastain Rd.",
    );
    expect(heard("A cyclist near two taxi stands turned right from Chastain onto Frey")).toBe(
      "A vehicle was turning right from the east on Chastain Rd.",
    );
  });

  it("names the road user beside a parked vehicle or a place, not what stands there", () => {
    // The parser finds who moved (convex/parse/roadUsers.ts).
    for (const [text, who] of [
      ["A cyclist near another bus stop turned right from Chastain onto Frey", "A cyclist"],
      ["A cyclist next to a parked truck turned right from Chastain onto Frey", "A cyclist"],
      ["A car next to a parked truck turned right from Chastain onto Frey", "A car"],
      // Another truck, outside the place phrase, can still be meant: no kind is named.
      [
        "A car next to a parked truck turned right from Chastain onto Frey and a van stopped",
        "A vehicle",
      ],
    ]) {
      expect(heard(text)).toBe(`${who} was turning right from the east on Chastain Rd.`);
    }
  });

  it("still says a car for a car, and never repeats the word said", () => {
    expect(heard("a car on Chastain turned right onto Frey and almost hit me")).toBe(
      "A car was turning right from the east on Chastain Rd.",
    );
    // A brand makes cars and trucks, so it names no kind of vehicle.
    const tesla = heard("a Tesla on Chastain turned right onto Frey");
    expect(tesla).toMatch(/^A vehicle was /);
    expect(tesla.toLowerCase()).not.toContain("tesla");
  });

  it("never calls a pickup's or a truck's cab a taxi", () => {
    // From a second-model review of PR #141, without the parked van those stories also had.
    expect(
      heard(
        "A crew cab turned right from Chastain onto Frey and the lumber sticking out of its bed nearly hit me.",
      ),
    ).toBe("A vehicle was turning right from the east on Chastain Rd.");
    expect(
      heard(
        "A sleeper cab turned right from Chastain onto Frey and its trailer knocked me off my bike.",
      ),
    ).toBe("A vehicle was turning right from the east on Chastain Rd.");
    for (const kind of ["extended", "ext", "king", "double", "quad", "super", "mega"]) {
      expect(heard(`a ${kind} cab on Chastain turned right onto Frey`), kind).toMatch(
        /^A vehicle /,
      );
    }
    expect(heard("a crew-cab on Chastain turned right onto Frey")).toMatch(/^A vehicle was /);
    expect(heard("two crew cabs on Chastain turned right onto Frey")).toMatch(/^A vehicle was /);
    // The pickup's word opens the words, after at most a word such as "a", "the" or "two".
    for (const before of ["a", "an", "the", "that", "this", "his", "her", "my", "our", "their"]) {
      expect(heard(`${before} crew cab on Chastain turned right onto Frey`), before).toMatch(
        /^A vehicle was /,
      );
    }
    for (const before of [
      "your",
      "its",
      "one",
      "two",
      "three",
      "another",
      "some",
      "those",
      "these",
    ]) {
      expect(heard(`${before} crew cab on Chastain turned right onto Frey`), before).toMatch(
        /^A vehicle was /,
      );
    }
    // Or it opens a sentence or a clause after a comma, with such a word before it.
    for (const text of [
      "Crew cab on Chastain turned right onto Frey",
      "  the crew cab on Chastain turned right onto Frey",
      "I waited. The crew cab on Chastain turned right onto Frey",
      "I waited! The crew cab on Chastain turned right onto Frey",
      "Did you see? The crew cab on Chastain turned right onto Frey",
      "Then, a crew cab on Chastain turned right onto Frey",
      "I waited.\nThe crew cab on Chastain turned right onto Frey",
      "Then, the\ncrew cab on Chastain turned right onto Frey",
      "the\ncrew cab on Chastain turned right onto Frey",
    ]) {
      expect(heard(text), text).toMatch(/^A vehicle was /);
    }
    // King Cab and Super Cab are pickup names, so these read "A vehicle", where main said "A taxi".
    expect(heard("A King Cab turned right from Chastain onto Frey.")).toMatch(/^A vehicle was /);
    expect(heard("A Super Cab turned right from Chastain onto Frey.")).toMatch(/^A vehicle was /);
    expect(heard("A SuperCab turned right from Chastain onto Frey.")).toMatch(/^A vehicle was /);
    // A cab alone, or a taxi's cab, is still a taxi, and the words before other vehicles change
    // nothing.
    expect(heard("a cab on Chastain turned right onto Frey")).toMatch(/^A taxi was /);
    expect(heard("a taxi cab on Chastain turned right onto Frey")).toMatch(/^A taxi was /);
    expect(heard("a crew van on Chastain turned right onto Frey")).toMatch(/^A van was /);
  });

  it("still calls a taxi a taxi where a pickup's word is everyday English", () => {
    // From the second-model review of this change: each read "A vehicle" in its first version.
    for (const text of [
      "Every single cab turns right from Chastain onto Frey without stopping.",
      "Not a single cab stopped and one turned right from Chastain onto Frey and hit me.",
      "During the day cabs turn right from Chastain onto Frey way too fast.",
      "A regular cab turned right from Chastain onto Frey and cut me off in the bike lane.",
      "A wheelchair access cab turned right from Chastain onto Frey and nearly hit me.",
      "Outside the club cabs turn right from Chastain onto Frey all night.",
      // A pickup's word that ends one line or phrase is not before the next line's cab.
      "It happened in the crew\nCab turned right from Chastain onto Frey and hit my bike",
      "We were a crew - cab turned right from Chastain onto Frey, nearly hit me",
      "That was the crew\nCab turned right from Chastain onto Frey and hit my bike",
      "The crew\nCab turned right from Chastain onto Frey and hit my bike",
      "The crew - cab turned right from Chastain onto Frey, nearly hit me",
      // From the second review round: the pickup's word ends another phrase, so it needs a word
      // such as "a" or "the" right before it.
      "Since the bike lane was extended cabs turn right from Chastain onto Frey to pick up fares.",
      "With my arm extended cabs kept turning right from Chastain onto Frey instead of stopping for me.",
      "Near the quad cabs turn right from Chastain onto Frey to pick up students.",
      "outside burger king cabs turn right from Chastain onto Frey to pick up passengers.",
      // A crew that flies rides a taxi.
      "A flight crew cab turned right from Chastain onto Frey.",
      "An airline crew cab turned right from Chastain onto Frey.",
      "The cabin crew cab turned right from Chastain onto Frey.",
      // From the third review round: a phrase that ends in "the quad", "my crew" or "a double"
      // with no comma, and a taxi that moved past a pickup's cab. The pickup's word must open the
      // words, a sentence or a clause after a comma.
      "When I left the quad cabs were turning right from Chastain onto Frey",
      "Leaving the quad cabs were turning right from Chastain onto Frey without looking",
      "In front of the quad cabs were turning right from Chastain onto Frey",
      "Me and my crew cabs kept turning right from Chastain onto Frey",
      "After working a double cabs were turning right from Chastain onto Frey",
      "Walking home after a double cab turned right from Chastain onto Frey almost hit me",
      "A taxi passed a crew cab and turned right from Chastain onto Frey",
      "A taxi, not the crew cab, turned right from Chastain onto Frey",
      "The taxi in front of my crew cab turned right from Chastain onto Frey without signaling",
      "A taxi clipped my crew cab and turned right from Chastain onto Frey",
      // A sentence that opens with the pickup's word and no word such as "the" before it.
      "At 5 p.m. double cabs were turning right from Chastain onto Frey",
      "I was with Mr. King cabs were turning right from Chastain onto Frey",
    ]) {
      expect(heard(text), text).toMatch(/^A taxi was /);
    }
    // After a place word and "the" or "a", the words are a place and the cab, as main reads them.
    for (const place of ["near", "outside", "behind", "past"]) {
      const text = `I was waiting ${place} the quad cabs turn right from Chastain onto Frey.`;
      expect(heard(text), text).toMatch(/^A taxi was /);
    }
  });

  it("reads every word in the lexicon's vehicle list, and says only the list's own words", () => {
    expect(VEHICLE_WORDS.size).toBeGreaterThan(30);
    for (const [word, said] of VEHICLE_WORDS) {
      expect(word).toMatch(/^[a-z]+$/);
      const line = heard(`a ${word} on Chastain turned right onto Frey`);
      expect(line, word).toBe(
        `${said ?? "A vehicle"} was turning right from the east on Chastain Rd.`,
      );
    }
  });
});

describe("savedLine", () => {
  it("gives the story's number for TAKE BACK, whether it shows or is held", () => {
    for (const held of [false, true]) {
      const line = savedLine("ga-chastain-frey", "https://x/c/ga-chastain-frey", held, "4821");
      expect(line).toContain("Reply TAKE BACK 4821 to remove it.");
      expect(line).toMatch(/https:\/\/x\/c\/ga-chastain-frey$/);
    }
  });
});

describe("scrubThread", () => {
  it.each([
    ["mail someone@example.com", "example.com"],
    ["call +44 20 7946 0958", "7946"],
    ["call 0049 30 1234 5678", "1234"],
    ["text 404.555.0123 later", "555"],
    ["see https://example.com/x", "example.com"],
    ["see www.example.com", "example.com"],
  ])("removes the contact from %j", (text, gone) => {
    const kept = scrubThread(text);
    expect(kept).not.toContain(gone);
    expect(kept).not.toMatch(E164_ANYWHERE);
  });

  it.each(["TAKE BACK", "Take Back!", "UNDO"])(
    "keeps the command %j, which the name scrub would take",
    (cmd) => {
      expect(intentOf(scrubThread(cmd))).toEqual({ kind: "takeBack" });
      expect(intentOf(scrubThread(`${cmd} 4821`))).toEqual({ kind: "takeBack", code: "4821" });
    },
  );

  it.each([
    "take https://example.com back",
    "take 404 555 0123 back",
    "undo www.example.com",
    "undo www.example.com !",
    "take back 12345678.",
  ])("never turns %j into the command by cutting out a link or number", (said) => {
    const kept = scrubThread(said);
    expect(intentOf(kept)).toMatchObject({ kind: "words" });
    expect(kept).not.toMatch(/example\.com|0123/);
  });

  it("still scrubs a name beside the words take back", () => {
    expect(scrubThread("take back what John Smith said")).not.toMatch(/John Smith/);
  });

  it("keeps street words and short numbers", () => {
    expect(scrubThread("A car on Frey turned right at 5 pm, lane 2")).toMatch(/Frey turned right/);
  });
});

const NOW = 1_800_000_000_000;
const text = (words: string): TurnMessage => ({ kind: "text", words });
const waiting: Draft = {
  words: "a car on Chastain turned right onto Frey",
  step: "yes",
  cornerSlug: "ga-chastain-frey",
  fromLeg: "chastain-e",
  movement: "RIGHT",
  heldSince: NOW - 60_000,
};
const turn = (draft: Draft | null, ...messages: TurnMessage[]) =>
  decide({
    draft,
    messages,
    now: NOW,
    place: async () => ({ status: "placed", fromLeg: "chastain-e" }),
    legLabel: (_slug, leg) => leg,
  });

describe("decide", () => {
  it("STOP anywhere in a turn wins, even beside YES", async () => {
    for (const messages of [
      [text("yes"), text("stop")],
      [text("stop"), text("yes")],
    ]) {
      expect(await turn(waiting, ...messages)).toEqual({
        replies: [LINES.stopped],
        draft: null,
        act: "stop",
      });
    }
  });

  it("TAKE BACK alone asks to take back, leaving any reading as it was", async () => {
    expect(await turn(waiting, text("TAKE BACK"), text("undo"))).toEqual({
      replies: [],
      act: "takeBack",
    });
  });

  it("TAKE BACK beside other words takes nothing back, and the words are read without it", async () => {
    const d = await turn(null, text("take back"), text("a car on Chastain turned right onto Frey"));
    expect(d.act).toBeUndefined();
    expect(d.draft?.words).toBe("a car on Chastain turned right onto Frey");
  });

  it("YES beside TAKE BACK does neither and leaves the reading waiting", async () => {
    expect(await turn(waiting, text("yes"), text("undo"))).toEqual({
      replies: [LINES.oneAtATime],
    });
  });

  it("a TAKE BACK voice note heard late still counts: its number names its story", async () => {
    const late: TurnMessage = {
      kind: "voice",
      words: "take back 4821",
      voice: "heard",
      late: true,
    };
    expect((await turn(waiting, late)).act).toBe("takeBack");
  });

  it("STOP beside TAKE BACK still stops", async () => {
    expect((await turn(waiting, text("take back"), text("stop"))).act).toBe("stop");
  });

  it("YES alone with a reading waiting saves it", async () => {
    expect((await turn(waiting, text("YES"))).act).toBe("publish");
  });

  it("a reply keeps the approach and turn it stated, so its YES can be checked against them", async () => {
    const d = await turn(null, text("a car on Chastain turned right onto Frey"));
    expect(d.replies.at(-1)).toMatch(/turning right .*Reply YES to put it on Chastain and Frey\.$/);
    expect(d.draft).toMatchObject({ step: "yes", fromLeg: "chastain-e", movement: "RIGHT" });
  });

  it("YES saves nothing when the words now read another turn or approach, and states the new reading", async () => {
    // The reply stated a left turn; the same words now read a right turn.
    const turned = await turn({ ...waiting, movement: "LEFT" }, text("YES"));
    expect(turned.act).toBeUndefined();
    expect(turned.replies[0]).toBe(LINES.readAgain);
    expect(turned.replies.at(-1)).toMatch(
      /turning right .*Reply YES to put it on Chastain and Frey\.$/,
    );
    expect(turned.draft).toMatchObject({
      step: "yes",
      fromLeg: "chastain-e",
      movement: "RIGHT",
      heldSince: waiting.heldSince,
    });
    // The reply stated another approach than the words now give.
    const moved = await turn({ ...waiting, fromLeg: "chastain-sw" }, text("YES"));
    expect(moved.act).toBeUndefined();
    expect(moved.draft).toMatchObject({ fromLeg: "chastain-e", movement: "RIGHT" });
    // The next YES, after the new reading went out, saves it.
    expect((await turn(turned.draft!, text("YES"))).act).toBe("publish");
  });

  it("a draft saved before replies kept their reading is read again on YES, never saved", async () => {
    const legacy: Draft = {
      words: waiting.words,
      step: "yes",
      cornerSlug: waiting.cornerSlug,
      heldSince: waiting.heldSince,
    };
    const d = await turn(legacy, text("YES"));
    expect(d.act).toBeUndefined();
    expect(d.replies[0]).toBe(LINES.readAgain);
    expect(d.replies.at(-1)).toMatch(/Reply YES to put it on Chastain and Frey\.$/);
    expect(d.draft).toMatchObject({ step: "yes", fromLeg: "chastain-e", movement: "RIGHT" });
    expect((await turn(d.draft!, text("YES"))).act).toBe("publish");
  });

  it("a picked approach keeps the stated turn, and YES saves it while the words still allow it", async () => {
    const twoWays = (draft: Draft | null, ...messages: TurnMessage[]) =>
      decide({
        draft,
        messages,
        now: NOW,
        place: async () => ({ status: "options", options: ["chastain-e", "chastain-sw"] }),
        legLabel: (_slug, leg) => leg,
      });
    const asked = await twoWays(null, text("a car on Chastain turned right onto Frey"));
    expect(asked.draft).toMatchObject({ step: "leg", movement: "RIGHT" });
    const picked = await twoWays(asked.draft!, text("2"));
    expect(picked.draft).toMatchObject({ step: "yes", fromLeg: "chastain-sw", movement: "RIGHT" });
    expect((await twoWays(picked.draft!, text("YES"))).act).toBe("publish");
    // A picked approach the words no longer allow is asked again.
    const gone = await twoWays({ ...picked.draft!, fromLeg: "frey-nw" }, text("YES"));
    expect(gone.act).toBeUndefined();
    expect(gone.draft).toMatchObject({ step: "leg" });
  });

  it("a correction beside YES is read again, not saved", async () => {
    const d = await turn(waiting, text("no it was a left turn on Chastain at Frey"), text("yes"));
    expect(d.act).toBeUndefined();
    expect(d.draft?.words).toMatch(/left turn/);
    expect(d.draft?.words).not.toMatch(/\byes\b/);
    expect(d.draft?.heldSince).toBe(NOW);
  });

  it("YES with nothing waiting saves nothing", async () => {
    const d = await turn(null, text("yes"));
    expect(d.act).toBeUndefined();
    expect(d.replies).toEqual([LINES.nothingWaiting]);
  });

  it('"yeah" is read as words, never as consent', async () => {
    expect((await turn(waiting, text("yeah"))).act).toBeUndefined();
  });

  it("clarifying keeps the first time the words arrived", async () => {
    const asking: Draft = { words: "a car almost hit me", step: "corner", heldSince: NOW - 5_000 };
    const d = await turn(asking, text("1"));
    expect(d.draft?.heldSince).toBe(NOW - 5_000);
  });

  it("reads a heard voice note's words like a text", async () => {
    const d = await turn(null, {
      kind: "voice",
      voice: "heard",
      words: "a car on Chastain turned right onto Frey",
    });
    expect(d.replies.at(-1)).toMatch(/Reply YES to put it on Chastain and Frey\.$/);
    expect(d.replies).not.toContain(LINES.voiceFailed);
  });

  it("a voice note not heard says why, once per reason, beside what was read", async () => {
    const early = { kind: "voice" as const, voice: "early" as const, words: "" };
    const busy = { kind: "voice" as const, voice: "busy" as const, words: "" };
    const failed = { kind: "voice" as const, voice: "failed" as const, words: "" };
    expect((await turn(null, early)).replies).toEqual([LINES.voiceEarly]);
    // "early" also covers a consent line whose send is pending, failed or missing, so the
    // reply says only what was not confirmed, never that the note came first.
    expect(LINES.voiceEarly).toBe(
      "I couldn't confirm our message about voice notes went out before that note, so I did not play it. Send it again, or type what happened.",
    );
    expect(LINES.voiceEarly).not.toMatch(/came before/);
    expect((await turn(null, busy, busy)).replies).toEqual([LINES.voiceBusy]);
    expect((await turn(null, failed)).replies).toEqual([LINES.voiceFailed]);
    const beside = await turn(null, busy, text("a car on Frey turned right"));
    expect(beside.replies[0]).toBe(LINES.voiceBusy);
    expect(beside.draft?.words).toMatch(/Frey/);
  });

  it("a spoken STOP stops like a typed one", async () => {
    const d = await turn(waiting, { kind: "voice", voice: "heard", words: "Stop." });
    expect(d.act).toBe("stop");
  });
});

type Row = { corner: string; heard: string; expect: string };
const rows: Row[] = readdirSync(new URL("../fixtures/speech/", import.meta.url))
  .filter((f) => f.endsWith(".json"))
  .flatMap(
    (f) =>
      (
        JSON.parse(readFileSync(new URL(`../fixtures/speech/${f}`, import.meta.url), "utf8")) as {
          rows: Row[];
        }
      ).rows,
  );

describe("the speech fixtures, read the way a text is read", () => {
  it("has the fixture rows", () => expect(rows.length).toBeGreaterThanOrEqual(200));

  it("scrubbing first never changes the reading at the right corner", () => {
    const changed = rows.filter((row) => {
      const lexicon = CORNER_LEXICONS[row.corner]!;
      const raw = parseFinal(row.heard, lexicon);
      const kept = parseFinal(scrubThread(row.heard), lexicon);
      if (raw.kind === "refusal" || kept.kind === "refusal") return raw.kind !== kept.kind;
      return raw.movement !== kept.movement || raw.fromStreet !== kept.fromStreet;
    });
    expect(changed.map((r) => r.heard)).toEqual([]);
  });

  it("never picks a wrong corner: it names the right one or asks", () => {
    const slugs = new Set<string>(THREAD_CORNERS.map((c) => c.slug));
    const wrong = rows.filter((row) => {
      const choice = cornerFromWords(scrubThread(row.heard));
      return slugs.has(row.corner) && choice.kind === "one" && choice.slug !== row.corner;
    });
    expect(wrong.map((r) => `${r.corner}: ${r.heard}`)).toEqual([]);
  });
});

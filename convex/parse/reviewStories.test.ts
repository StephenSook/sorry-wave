import { describe, expect, it } from "vitest";
import { heardLine } from "../photonText";
import { CORNER_LEXICONS } from "./corners";
import { parseFinal } from "./grammar";

// Each story here is one that an outside review of the parked-vehicle rule (PR #141) found read
// wrong, kept word for word, with the reading it should get. A story that main also reads wrong
// in a way this branch does not change is listed in docs/PARTY-IDENTITY.md, not asserted here.

const SLUG = "ga-chastain-frey";
const CHASTAIN_FREY = CORNER_LEXICONS[SLUG];

function read(text: string) {
  const r = parseFinal(text, CHASTAIN_FREY);
  if (r.kind === "refusal") throw new Error(`refused: ${text}`);
  return {
    reading: [
      r.mover,
      r.movement,
      r.corrected,
      r.otherParty?.kind,
      r.otherParty?.label,
      r.fromStreet,
      r.toStreet,
    ],
    reply: heardLine(r, text, SLUG),
  };
}

describe("review round 1", () => {
  it("a car that knocked the speaker off a bike is the mover, though it was parked", () => {
    expect(
      read("I was knocked off my bike by a parked car pulling a U-turn from the curb on Chastain."),
    ).toEqual({
      reading: ["other", "U_TURN", false, "vehicle", "car", "chastain", undefined],
      reply: "A vehicle was making a U-turn from Chastain Rd.",
    });
  });

  it("a witness's own movement is not taken for the car the witness saw turn", () => {
    const { reading, reply } = read(
      "I was going straight on Frey and saw a BMW next to a parked truck turn right from Chastain onto Frey.",
    );
    // Not the speaker going straight on Frey. The label (truck) is a gap main shares: BMW is not
    // a vehicle word.
    expect([reading[0], reading[1], reading[2], reading[3], reading[5], reading[6]]).toEqual([
      "other",
      "RIGHT",
      false,
      "vehicle",
      "chastain",
      "frey",
    ]);
    expect(reply).toBe("A vehicle was turning right from Chastain Rd.");
  });

  it("the reply never names a broken-down bus the cyclist was passing", () => {
    const { reading, reply } = read(
      "A cyclist passing a broken-down bus next to a parked truck turned right from Chastain onto Frey.",
    );
    expect([reading[0], reading[1], reading[5], reading[6]]).toEqual([
      "other",
      "RIGHT",
      "chastain",
      "frey",
    ]);
    // The cyclist turned; main and this branch both read a vehicle (a party identity gap).
    expect(reply).not.toMatch(/\b(?:bus|truck)\b/i);
  });
});

describe("review round 2", () => {
  it("a second car's correction is not the first car's", () => {
    expect(
      read(
        "A car next to a parked truck turned right from Chastain onto Frey. A second car coming the other way turned right, sorry, left, and hit the first one.",
      ),
    ).toEqual({
      reading: ["other", "RIGHT", false, "vehicle", "car", "chastain", "frey"],
      reply: "A car was turning right from Chastain Rd.",
    });
  });

  it("a woman driving is stored as a vehicle, never as someone walking", () => {
    const { reading, reply } = read(
      "A woman driving around a parked truck turned right from Chastain onto Frey and clipped me.",
    );
    // The label (truck) is a gap main shares.
    expect([reading[0], reading[1], reading[2], reading[3], reading[5], reading[6]]).toEqual([
      "other",
      "RIGHT",
      false,
      "vehicle",
      "chastain",
      "frey",
    ]);
    expect(reply).toBe("A vehicle was turning right from Chastain Rd.");
  });

  it("a crew cab is a pickup, never a taxi", () => {
    expect(
      read(
        "A crew cab next to a parked van turned right from Chastain onto Frey and the lumber sticking out of its bed nearly hit me.",
      ),
    ).toEqual({
      // The label (van) is a gap main shares: a pickup's "crew" is no describing word.
      reading: ["other", "RIGHT", false, "vehicle", "van", "chastain", "frey"],
      reply: "A vehicle was turning right from Chastain Rd.",
    });
  });
});

describe("review round 3", () => {
  it("the second car named twice keeps its own correction", () => {
    expect(
      read(
        "The first car stopped. The second car started turning right from Chastain onto Frey. As the second car turned right, sorry, left, it clipped me.",
      ),
    ).toEqual({
      reading: ["other", "LEFT", true, "vehicle", "car", "chastain", "frey"],
      reply: "A car was turning left from Chastain Rd.",
    });
  });

  it("a biker on a motorcycle is stored as a vehicle, never as a cyclist", () => {
    const { reading, reply } = read(
      "A biker riding past a parked van turned right from Chastain onto Frey and hit me with his motorcycle.",
    );
    // The label (van) is a gap main shares.
    expect([reading[0], reading[1], reading[2], reading[3], reading[5], reading[6]]).toEqual([
      "other",
      "RIGHT",
      false,
      "vehicle",
      "chastain",
      "frey",
    ]);
    expect(reply).toBe("A vehicle was turning right from Chastain Rd.");
  });

  it("a sleeper cab is a truck's cab, never a taxi", () => {
    expect(
      read(
        "A sleeper cab beside a parked van turned right from Chastain onto Frey and its trailer knocked me off my bike.",
      ),
    ).toEqual({
      // The label (van) is a gap main shares: a pickup's "crew" is no describing word.
      reading: ["other", "RIGHT", false, "vehicle", "van", "chastain", "frey"],
      reply: "A vehicle was turning right from Chastain Rd.",
    });
  });

  it("a day cab is a truck's cab, never a taxi", () => {
    expect(
      read(
        "A day cab next to a parked van turned right from Chastain onto Frey and its trailer clipped me.",
      ),
    ).toEqual({
      // The label (van) is a gap main shares: a pickup's "crew" is no describing word.
      reading: ["other", "RIGHT", false, "vehicle", "van", "chastain", "frey"],
      reply: "A vehicle was turning right from Chastain Rd.",
    });
  });
});

describe("review round 4", () => {
  it("the second car's correction is not the first car's", () => {
    expect(
      read(
        "The first car turned right from Chastain onto Frey. The second car next to a parked truck turned right, sorry, left, and hit the first car.",
      ),
    ).toEqual({
      reading: ["other", "RIGHT", false, "vehicle", "car", "chastain", "frey"],
      reply: "A vehicle was turning right from Chastain Rd.",
    });
  });

  it("another car's two moves are one driver's, so its correction stands", () => {
    expect(
      read(
        "A car stopped for me, but another car ran the red light and turned right, sorry, left from Chastain onto Frey and hit me.",
      ),
    ).toEqual({
      reading: ["other", "LEFT", true, "vehicle", "car", "chastain", "frey"],
      reply: "A car was turning left from Chastain Rd.",
    });
  });
});

describe("review claims", () => {
  it("a road user, then 'who was' and a place word, still sets the parked truck aside", () => {
    expect(
      read("A cyclist who was behind a parked truck turned right from Chastain onto Frey."),
    ).toEqual({
      reading: ["other", "RIGHT", false, "cyclist", "cyclist", "chastain", "frey"],
      reply: "A cyclist was turning right from Chastain Rd.",
    });
  });
});

describe("which car a correction belongs to", () => {
  const turn = (text: string) => {
    const { reading } = read(text);
    return [text, reading[1], reading[2]];
  };

  it("the turn that hit the first car is the one saved, as main reads it", () => {
    // The correction is the second car's, and so is the saved turn. That these are three cars is
    // for the later design in docs/PARTY-IDENTITY.md.
    for (const text of [
      "The first car turned right from Chastain onto Frey. The second car turned right, sorry, left, and hit the first car.",
      "The first car turned right from Chastain onto Frey. The other car turned right, sorry, left, and hit the first car.",
      "The first car turned right from Chastain onto Frey. The second white car turned right, sorry, left, and hit the first car.",
      "That first car turned right from Chastain onto Frey. This second car turned right, sorry, left, and hit the first car.",
    ]) {
      expect(turn(text)).toEqual([text, "LEFT", true]);
    }
  });

  it("a parked vehicle set aside for one move never splits one road user in two", () => {
    const one =
      "A car stopped for me, but another car next to a parked truck ran the red light and turned right, sorry, left from Chastain onto Frey and hit me.";
    expect(turn(one)).toEqual([one, "LEFT", true]);
    // As main reads it: the parked truck still stands between the two cars' moves here.
    const two =
      "A car turned right from Chastain onto Frey. A car next to a parked truck turned right, sorry, left.";
    expect(turn(two)).toEqual([two, "RIGHT", false]);
  });

  it("a speaker beside a car keeps main's reading of a later car's correction", () => {
    // Main and this branch both give the speaker's turn to the car beside them (a party identity
    // gap); main then gives that car the second car's correction, which is the second car's turn.
    for (const text of [
      "I next to a parked car turned right from Chastain onto Frey. A second car coming the other way turned right, sorry, left, and hit the first one.",
      "I next to a car turned right from Chastain onto Frey. A second car coming the other way turned right, sorry, left, and hit the first one.",
      "I was waiting behind the car and turned right from Chastain onto Frey. A second car coming the other way turned right, sorry, left, and hit the first one.",
    ]) {
      expect(turn(text)).toEqual([text, "LEFT", true]);
    }
  });

  it("the same car named the same way corrects its own turn", () => {
    for (const text of [
      "The other car turned right from Chastain onto Frey. The other car turned right, sorry, left",
      "Another car turned right from Chastain onto Frey, sorry, left",
    ]) {
      expect(turn(text)).toEqual([text, "LEFT", true]);
    }
  });
});

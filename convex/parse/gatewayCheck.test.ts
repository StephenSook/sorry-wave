import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "./corners";
import {
  GATEWAY_MODEL,
  gatewayRequest,
  readProposal,
  validateProposal,
  withModelCheck,
  type Proposal,
} from "./gatewayCheck";
import { parseFinal } from "./grammar";

const CHASTAIN_FREY = CORNER_LEXICONS["ga-chastain-frey"];

function proposal(overrides: Partial<Proposal>): Proposal {
  return {
    kind: "movement",
    fromStreet: "frey",
    fromQuote: "on Frey",
    movement: "RIGHT",
    movementQuote: "turning right",
    ...overrides,
  };
}

const SAID = "A car coming down on Frey was turning right and almost hit me.";

describe("validateProposal: the model may propose, never invent", () => {
  it("accepts a street and movement quoted from the words said", () => {
    expect(validateProposal(proposal({}), SAID, CHASTAIN_FREY)).toEqual({
      ok: true,
      fromStreet: "frey",
      movement: "RIGHT",
    });
  });

  it("refuses the corner's other street when the person named only Frey", () => {
    // Chastain is in the lexicon, so a lexicon check alone would pass it.
    const named = proposal({ fromStreet: "chastain", fromQuote: "on Chastain" });
    expect(validateProposal(named, SAID, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "QUOTE_NOT_SAID",
    });
    // Quoting the real words while naming the other street fails too.
    const swapped = proposal({ fromStreet: "chastain", fromQuote: "on Frey" });
    expect(validateProposal(swapped, SAID, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "STREET_NOT_IN_QUOTE",
    });
  });

  it("refuses a street named only as the corner, which says nothing about the approach", () => {
    const corner = "At Frey and Chastain a car made a left and nearly clipped me.";
    // Both quotes are real words, but "Chastain" here only names the corner.
    const guess = proposal({
      fromStreet: "chastain",
      fromQuote: "Chastain",
      movement: "LEFT",
      movementQuote: "made a left",
    });
    expect(validateProposal(guess, corner, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "NO_APPROACH_WORD",
    });
    const cued = "A car coming from Chastain made a left and nearly clipped me.";
    expect(validateProposal({ ...guess, fromQuote: "from Chastain" }, cued, CHASTAIN_FREY)).toEqual(
      { ok: true, fromStreet: "chastain", movement: "LEFT" },
    );
  });

  it("refuses the speaker's own street given to someone else's movement", () => {
    // Real answers from the dev set: each quote is real, but Frey is where the cyclist was.
    const bike =
      "I was on my bike going down Frey Road and somebody turning left onto Chastain cut me off.";
    const speakers = proposal({
      fromStreet: "frey",
      fromQuote: "going down Frey Road",
      movement: "LEFT",
      movementQuote: "turning left",
    });
    expect(validateProposal(speakers, bike, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "NOT_THE_MOVERS_STREET",
    });
    // No one is named before Halsted, so it does not say where the bus came from.
    const bus = "On Halsted Street at Roosevelt Road, a bus turning left nearly hit me.";
    const unattached = proposal({
      fromStreet: "halsted",
      fromQuote: "On Halsted Street",
      movement: "LEFT",
      movementQuote: "turning left",
    });
    expect(validateProposal(unattached, bus, CORNER_LEXICONS["chi-halsted-roosevelt"])).toEqual({
      ok: false,
      reason: "NOT_THE_MOVERS_STREET",
    });
    // The driver's own street with the driver's own turn is kept.
    const driver =
      "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the crosswalk.";
    const own = proposal({ fromStreet: "chastain", fromQuote: "on Chastain" });
    expect(validateProposal(own, driver, CHASTAIN_FREY)).toEqual({
      ok: true,
      fromStreet: "chastain",
      movement: "RIGHT",
    });
  });

  it("refuses a street that is not at this corner", () => {
    const outside = proposal({ fromStreet: "main", fromQuote: "on Frey" });
    expect(validateProposal(outside, SAID, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "UNKNOWN_STREET",
    });
  });

  it("refuses a movement the quoted words do not say", () => {
    const left = proposal({ movement: "LEFT" });
    expect(validateProposal(left, SAID, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "MOVEMENT_NOT_IN_QUOTE",
    });
    const invented = proposal({ movementQuote: "turning left" });
    expect(validateProposal(invented, SAID, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "QUOTE_NOT_SAID",
    });
  });

  it("matches quotes after the grammar's own lowercasing and spacing", () => {
    const loose = proposal({ fromQuote: "ON  frey", movementQuote: "Turning Right" });
    expect(validateProposal(loose, SAID, CHASTAIN_FREY)).toMatchObject({ ok: true });
  });

  it("passes on an answer of none and refuses anything not shaped like a proposal", () => {
    const none = proposal({ kind: "none", fromStreet: "", fromQuote: "", movement: "NONE" });
    expect(validateProposal(none, SAID, CHASTAIN_FREY)).toEqual({ ok: false, reason: "NONE" });
    for (const bad of [null, "RIGHT", { kind: "movement" }, { ...proposal({}), extra: 1 }]) {
      expect(validateProposal(bad, SAID, CHASTAIN_FREY)).toEqual({
        ok: false,
        reason: "BAD_SHAPE",
      });
    }
    expect(validateProposal(proposal({ fromQuote: "" }), SAID, CHASTAIN_FREY)).toEqual({
      ok: false,
      reason: "BAD_SHAPE",
    });
  });
});

describe("readProposal", () => {
  it("reads the model's JSON and refuses anything else", () => {
    expect(readProposal(JSON.stringify(proposal({})))).toEqual(proposal({}));
    expect(readProposal("not json")).toBeNull();
    expect(readProposal(undefined)).toBeNull();
  });
});

describe("withModelCheck", () => {
  it("takes a checked proposal over the grammar, and keeps the grammar otherwise", () => {
    const grammar = parseFinal(SAID, CHASTAIN_FREY);
    const checked = validateProposal(proposal({}), SAID, CHASTAIN_FREY);
    expect(withModelCheck(grammar, checked)).toEqual({
      drawn: true,
      fromStreet: "frey",
      movement: "RIGHT",
      engine: "model",
    });
    const refused = validateProposal(proposal({ movement: "LEFT" }), SAID, CHASTAIN_FREY);
    expect(withModelCheck(grammar, refused)).toMatchObject({ engine: "grammar" });
    const refusal = parseFinal("It is scary here.", CHASTAIN_FREY);
    expect(withModelCheck(refusal, refused)).toEqual({ drawn: false, engine: "grammar" });
  });
});

describe("gatewayRequest", () => {
  it("sends the pinned model, the corner's streets and the words, nothing else", () => {
    const body = gatewayRequest(SAID, CHASTAIN_FREY);
    expect(body.model).toBe(GATEWAY_MODEL);
    expect(body.temperature).toBe(0);
    const user = JSON.parse(body.messages[1].content);
    expect(user).toEqual({
      streets: [
        { id: "chastain", name: "Chastain Rd" },
        { id: "frey", name: "Frey Rd" },
        { id: "barrett-lakes", name: "Barrett Lakes Blvd" },
      ],
      comment: SAID,
    });
    expect(body.response_format.json_schema.strict).toBe(true);
  });

  it("cuts a long comment to the most it sends", () => {
    const body = gatewayRequest("x".repeat(5000), CHASTAIN_FREY);
    expect(JSON.parse(body.messages[1].content).comment).toHaveLength(600);
  });
});

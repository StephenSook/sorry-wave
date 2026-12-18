import { expect, it } from "vitest";
import { HAZE_WORDS, movementWords } from "./words";
import { RATING_WORDS } from "../test/ratingWords";

it("knows a rating word when it sees one", () => {
  for (const bad of ["a safe corner", "Dangerous!", "risk", "ranks 3rd", "a score of 9", "hotspot"])
    expect(bad).toMatch(RATING_WORDS);
  // "safety" in "not a safety rating" disclaims a rating; it is not one.
  expect("This is not a safety rating.").not.toMatch(RATING_WORDS);
});

it.each(Object.entries(HAZE_WORDS))("keeps rating words out of the haze %s", (_, text) => {
  expect(text).not.toMatch(RATING_WORDS);
});

it("says the haze follows traffic and is not a rating", () => {
  expect(HAZE_WORDS.label).toBe("Where crash reports pile up");
  expect(HAZE_WORDS.note).toBe("More traffic means more reports. This is not a safety rating.");
});

it.each([
  ["roosevelt-w:STRAIGHT", "From Roosevelt W, straight"],
  ["flatbush-nw:LEFT", "From Flatbush NW, left turn"],
  ["barrett-lakes-se:RIGHT", "From Barrett Lakes SE, right turn"],
  ["skip-spann-e:U_TURN", "From Skip Spann E, U-turn"],
])("reads %s as %s", (key, words) => {
  expect(movementWords(key)).toBe(words);
});

it("says so when a record has no direction", () => {
  expect(movementWords(undefined)).toBe("No direction");
});

import { expect, it } from "vitest";
import { movementWords } from "./words";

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

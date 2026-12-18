// What each written sentence in fixtures/speech must reach, written by hand from each corner's
// surveyed bearings and from the sentence itself, not computed by the code under test.
// kernel/place.test.ts and the Mastra scorers (convex/mastraEvals.ts) both read it.
import type { Placement } from "../../../src/kernel/place";

// Every approach and its exit at each corner, per turn, from the surveyed bearings:
// Chastain x Frey: chastain-e 68.2, barrett-lakes-se 149.3, chastain-sw 234.8, frey-nw 319.2.
// Halsted x Roosevelt: roosevelt-e 89.1, halsted-s 178.8, roosevelt-w 268.8, halsted-n 359.1.
// Atlantic x Flatbush (skewed, about 34 degrees between the streets): atlantic-se 117.0,
// flatbush-se 151.2, atlantic-nw 296.8, flatbush-nw 332.8.
export const ALL: Record<string, Record<"LEFT" | "RIGHT" | "STRAIGHT", string[]>> = {
  "ga-chastain-frey": {
    LEFT: [
      "barrett-lakes-se>chastain-sw",
      "chastain-e>barrett-lakes-se",
      "chastain-sw>frey-nw",
      "frey-nw>chastain-e",
    ],
    RIGHT: [
      "barrett-lakes-se>chastain-e",
      "chastain-e>frey-nw",
      "chastain-sw>barrett-lakes-se",
      "frey-nw>chastain-sw",
    ],
    STRAIGHT: [
      "barrett-lakes-se>frey-nw",
      "chastain-e>chastain-sw",
      "chastain-sw>chastain-e",
      "frey-nw>barrett-lakes-se",
    ],
  },
  "chi-halsted-roosevelt": {
    LEFT: [
      "halsted-n>roosevelt-e",
      "halsted-s>roosevelt-w",
      "roosevelt-e>halsted-s",
      "roosevelt-w>halsted-n",
    ],
    RIGHT: [
      "halsted-n>roosevelt-w",
      "halsted-s>roosevelt-e",
      "roosevelt-e>halsted-n",
      "roosevelt-w>halsted-s",
    ],
    STRAIGHT: [
      "halsted-n>halsted-s",
      "halsted-s>halsted-n",
      "roosevelt-e>roosevelt-w",
      "roosevelt-w>roosevelt-e",
    ],
  },
  "nyc-atlantic-flatbush": {
    LEFT: [
      "atlantic-nw>flatbush-nw",
      "atlantic-se>flatbush-se",
      "flatbush-nw>atlantic-se",
      "flatbush-se>atlantic-nw",
    ],
    RIGHT: [
      "atlantic-nw>flatbush-se",
      "atlantic-se>flatbush-nw",
      "flatbush-nw>atlantic-nw",
      "flatbush-se>atlantic-se",
    ],
    STRAIGHT: [
      "atlantic-nw>atlantic-se",
      "atlantic-se>atlantic-nw",
      "flatbush-nw>flatbush-se",
      "flatbush-se>flatbush-nw",
    ],
  },
};

/**
 * The placement each written sentence must reach, whatever the speech model heard.
 * Most name no approach, so every approach that can make the turn stays open and the
 * screen asks which street. `streets` lists, sorted, every corner street the sentence names:
 * a transcript must still name each one, however the speech model spelled it.
 */
export const EXPECTED: Record<
  string,
  { status: Placement["status"]; pairs: string[]; streets: string[] }
> = {
  "So I'm walking to class, right, at Chastain and Frey, and this car turning right on red just doesn't even look and almost hits me.":
    { status: "ambiguous", pairs: ALL["ga-chastain-frey"].RIGHT, streets: ["chastain", "frey"] },
  "Bro, at Frey and Chastain this pickup came flying straight through the light while I was already in the crosswalk.":
    { status: "ambiguous", pairs: ALL["ga-chastain-frey"].STRAIGHT, streets: ["chastain", "frey"] },
  "I was on my bike going down Frey Road and somebody turning left onto Chastain cut me off.": {
    status: "ambiguous",
    pairs: ["barrett-lakes-se>chastain-sw", "frey-nw>chastain-e"],
    streets: ["chastain", "frey"],
  },
  "Um, okay, so Chastain Road by Frey, a car made a left and nearly clipped me.": {
    status: "ambiguous",
    pairs: ALL["ga-chastain-frey"].LEFT,
    streets: ["chastain", "frey"],
  },
  "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the crosswalk because I couldn't see them.":
    { status: "placed", pairs: ["chastain-e>frey-nw"], streets: ["chastain", "frey"] },
  "At the Chastain and Frey light a Camry ran the red going straight and almost took me out.": {
    status: "ambiguous",
    pairs: ALL["ga-chastain-frey"].STRAIGHT,
    streets: ["chastain", "frey"],
  },
  "Crossing Roosevelt at Halsted by UIC, a car hanging a right almost hit me.": {
    status: "ambiguous",
    pairs: ["halsted-n>roosevelt-w", "halsted-s>roosevelt-e"],
    streets: ["halsted", "roosevelt"],
  },
  "On Halsted Street at Roosevelt Road a bus turning left nearly hit me on my scooter.": {
    status: "ambiguous",
    pairs: ALL["chi-halsted-roosevelt"].LEFT,
    streets: ["halsted", "roosevelt"],
  },
  "This guy at Halsted and Roosevelt just blew through the red while I was crossing.": {
    status: "ambiguous",
    pairs: ALL["chi-halsted-roosevelt"].STRAIGHT,
    streets: ["halsted", "roosevelt"],
  },
  "By Barclays, at Atlantic and Flatbush, a cab turning right literally brushed my bag.": {
    status: "ambiguous",
    pairs: ALL["nyc-atlantic-flatbush"].RIGHT,
    streets: ["atlantic", "flatbush"],
  },
  "Crossing Flatbush at Atlantic, an Uber turning left didn't yield and I had to jump back.": {
    status: "ambiguous",
    pairs: ["atlantic-nw>flatbush-nw", "atlantic-se>flatbush-se"],
    streets: ["atlantic", "flatbush"],
  },
  "At Atlantic Avenue and Flatbush a delivery van went straight through the red light.": {
    status: "ambiguous",
    pairs: ALL["nyc-atlantic-flatbush"].STRAIGHT,
    streets: ["atlantic", "flatbush"],
  },
};

/** One generated-speech row: the corner, the sentence as written, and its transcript. */
export interface SpeechRow {
  corner: string;
  said: string;
  heard: string;
  expect: "LEFT" | "RIGHT" | "STRAIGHT" | "U_TURN";
}

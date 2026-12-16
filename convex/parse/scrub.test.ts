import { describe, expect, it } from "vitest";
import { FAULT_PHRASES, scrub, VEHICLE_MAKES, VEHICLE_MODELS } from "./scrub";
import type { RemovedKind } from "./scrub";

const example =
  "my name is Maria Lopez, a Honda Civic with plate ABC1234 turning right on Frey Road nearly hit me at 8:42, call me at 404-555-0182";

const keepWords = [
  "Frey",
  "Chastain",
  "Atlantic",
  "Flatbush",
  "Halsted",
  "Roosevelt",
  "Barrett Lakes",
];

const positiveCases: [RemovedKind, string, string, string][] = [
  ["plate", "a car with ABC1234", "a car with [plate]", "ABC1234"],
  ["plate", "I saw ABC 1234", "I saw [plate]", "ABC 1234"],
  ["plate", "I saw 7XYZ123", "I saw [plate]", "7XYZ123"],
  ["plate", "I saw KJH-4821", "I saw [plate]", "KJH-4821"],
  ["plate", "plate ABC1234", "[plate]", "plate ABC1234"],
  ["plate", "plate ABC 1234", "[plate]", "plate ABC 1234"],
  ["plate", "Plate: KJH-4821", "[plate]", "Plate: KJH-4821"],
  ["plate", "plate abc1234", "[plate]", "plate abc1234"],
  ["plate", "AB123", "[plate]", "AB123"],
  ["plate", "AB123456", "[plate]", "AB123456"],

  ["phone", "call 404-555-0182", "call [phone]", "404-555-0182"],
  ["phone", "call (404) 555 0182", "call [phone]", "(404) 555 0182"],
  ["phone", "call 4045550182", "call [phone]", "4045550182"],
  ["phone", "call +1 404 555 0182", "call [phone]", "+1 404 555 0182"],
  ["phone", "call 404.555.0182", "call [phone]", "404.555.0182"],
  ["phone", "call (404)555-0182", "call [phone]", "(404)555-0182"],

  ["time", "at 8:42", "at [time]", "8:42"],
  ["time", "at 8:42 pm", "at [time]", "8:42 pm"],
  ["time", "at 8 42", "at [time]", "8 42"],
  ["time", "at 8am", "at [time]", "8am"],
  ["time", "at 11 PM", "at [time]", "11 PM"],
  ["time", "at 23:59", "at [time]", "23:59"],
  ["time", "on Dec 3rd", "on [time]", "Dec 3rd"],
  ["time", "on 12/03", "on [time]", "12/03"],
  ["time", "on December 3", "on [time]", "December 3"],
  ["time", "on December 3, 2026", "on [time]", "December 3, 2026"],
  ["time", "on 12/03/2026", "on [time]", "12/03/2026"],
  ["time", "on 2026-12-03", "on [time]", "2026-12-03"],

  ["name", "my name is Maria Lopez", "my name is [name]", "Maria Lopez"],
  ["name", "I'm Dev", "I'm [name]", "Dev"],
  ["name", "I’m Dev", "I’m [name]", "Dev"],
  ["name", "my friend Jordan", "my friend [name]", "Jordan"],
  ["name", "the driver, Tom Baker,", "the driver, [name],", "Tom Baker"],
  ["name", "I saw Tom Baker crossing", "I saw [name] crossing", "Tom Baker"],
  ["name", "my name is maria lopez", "my name is [name]", "maria lopez"],
  ["name", "I saw María López", "I saw [name]", "María López"],
  ["name", "my friend Anne-Marie Jones", "my friend [name]", "Anne-Marie Jones"],
  ["name", "I saw Sean O'Connor", "I saw [name]", "Sean O'Connor"],

  ["fault", "a drunk driver turned", "a [fault] turned", "drunk driver"],
  ["fault", "he was drunk", "he was [fault]", "drunk"],
  ["fault", "an idiot turned", "an [fault] turned", "idiot"],
  ["fault", "a maniac turned", "a [fault] turned", "maniac"],
  ["fault", "his fault", "[fault]", "his fault"],
  ["fault", "her fault", "[fault]", "her fault"],
  ["fault", "their fault", "[fault]", "their fault"],
  ["fault", "it was the driver's fault", "[fault]", "it was the driver's fault"],
  ["fault", "It was the driver’s fault", "[fault]", "It was the driver’s fault"],
  ["fault", "texting and driving", "[fault] and driving", "texting"],
  ["fault", "he was on his phone", "he was [fault]", "on his phone"],
  ["fault", "ON HER PHONE", "[fault]", "ON HER PHONE"],

  ["vehicle_model", "a Honda Civic", "a Honda [vehicle_model]", "Civic"],
  ["vehicle_model", "a Toyota Camry", "a Toyota [vehicle_model]", "Camry"],
  ["vehicle_model", "a Tesla Model 3", "a Tesla [vehicle_model]", "Model 3"],
  ["vehicle_model", "a Ford F-150", "a Ford [vehicle_model]", "F-150"],
  ["vehicle_model", "a Jeep Wrangler", "a Jeep [vehicle_model]", "Wrangler"],
  ["vehicle_model", "a toyota camry", "a toyota [vehicle_model]", "camry"],
  ["vehicle_model", "a Honda CR-V", "a Honda [vehicle_model]", "CR-V"],
  ["vehicle_model", "a Toyota RAV4", "a Toyota [vehicle_model]", "RAV4"],
  ["vehicle_model", "a Jeep Grand Cherokee", "a Jeep [vehicle_model]", "Grand Cherokee"],
];

const negativeCases: [RemovedKind, string][] = [
  ["plate", "I-75"],
  ["plate", "Route 41"],
  ["plate", "4 Ave"],
  ["plate", "2 cars"],
  ["plate", "F-150"],
  ["plate", "AB12"],
  ["plate", "ABC123456"],
  ["plate", "ABCDEF"],
  ["plate", "1234567"],
  ["plate", "a truck on Route 41"],
  ["phone", "404-555"],
  ["phone", "404555018"],
  ["phone", "40455501822"],
  ["time", "Monday morning"],
  ["time", "Friday night"],
  ["time", "at noon"],
  ["time", "at night"],
  ["time", "at 8"],
  ["time", "25:99"],
  ["time", "December"],
  ["name", "I'm walking"],
  ["name", "I am driving"],
  ["name", "my friend is crossing"],
  ["name", "I saw Jordan"],
  ["name", "Tom Baker turned left"],
  ["name", "I stopped. Tom Baker turned left"],
  ["name", "I saw Frey Road"],
  ["name", "I was on Martin Luther King Boulevard"],
  ["fault", "speeding"],
  ["fault", "a speeding driver"],
  ["fault", "I dropped my phone"],
  ["fault", "the driver turned right"],
  ["fault", "default"],
  ["vehicle_model", "a Honda"],
  ["vehicle_model", "a Ford truck"],
  ["vehicle_model", "a Toyota SUV"],
  ["vehicle_model", "a Civic"],
  ["vehicle_model", "F-150"],
  ["vehicle_model", "a Tesla"],
];

describe("scrub", () => {
  it("removes identifying details while keeping movement, location and make", () => {
    const { kept, removed } = scrub(example);

    expect(kept).toBe(
      "my name is [name], a Honda [vehicle_model] with [plate] turning right on Frey Road nearly hit me at [time], call me at [phone]",
    );

    for (const value of ["Maria", "Lopez", "Civic", "ABC1234", "8:42", "404-555-0182"]) {
      expect(kept).not.toContain(value);
    }

    for (const value of ["turning right", "Frey Road", "Honda"]) {
      expect(kept).toContain(value);
    }

    expect(removed.map(({ kind }) => kind)).toEqual([
      "name",
      "vehicle_model",
      "plate",
      "time",
      "phone",
    ]);
  });

  it.each(positiveCases)("removes %s from %s", (kind, input, expected, original) => {
    const { kept, removed } = scrub(input);
    const start = input.indexOf(original);

    expect(start).toBeGreaterThanOrEqual(0);
    expect(kept).toBe(expected);
    expect(removed).toEqual([{ kind, span: [start, start + original.length] }]);
  });

  it.each(negativeCases)("keeps the %s lookalike %s", (_kind, input) => {
    expect(scrub(input)).toEqual({ kept: input, removed: [] });
  });

  it("protects consecutive capitalized street names and multiword landmarks", () => {
    const input =
      "I crossed Chastain Frey near Barrett Lakes and Atlantic Flatbush by Halsted Roosevelt";

    expect(scrub(input, { keepWords })).toEqual({ kept: input, removed: [] });
  });

  it("matches supplied landmarks without regard to case or repeated whitespace", () => {
    const input = "I crossed BARRETT   LAKES near chastain Frey";

    expect(scrub(input, { keepWords })).toEqual({
      kept: "I crossed BARRETT LAKES near chastain Frey",
      removed: [],
    });
  });

  it("protects an introduced word when the caller identifies it as a landmark", () => {
    expect(scrub("my friend Jordan", { keepWords: ["Jordan"] })).toEqual({
      kept: "my friend Jordan",
      removed: [],
    });
  });

  it("treats keepWords as literal text and ignores empty entries", () => {
    const input = "I crossed A+B Plaza near Barrett Lakes";
    const result = scrub(input, { keepWords: ["", "  ", "A+B Plaza", "Barrett Lakes"] });

    expect(result).toEqual({ kept: input, removed: [] });
  });

  it.each([
    "Road",
    "Rd",
    "Street",
    "St",
    "Avenue",
    "Ave",
    "Boulevard",
    "Blvd",
    "Drive",
    "Dr",
    "Connector",
    "Parkway",
    "Pkwy",
    "Lane",
    "Ln",
  ])("protects street names followed by %s", (suffix) => {
    const input = `I was crossing Barrett Lakes ${suffix} turning left`;

    expect(scrub(input)).toEqual({ kept: input, removed: [] });
  });

  it("keeps movement, seat, vehicle class and day or night words", () => {
    const input =
      "Monday night walking crossing biking driving turning left right straight u-turn on red ran the light car SUV truck bus taxi bike scooter speeding";

    expect(scrub(input)).toEqual({ kept: input, removed: [] });
  });

  it("uses word boundaries for blame terms", () => {
    const input = "the default route passed the drunkenness warning";

    expect(scrub(input)).toEqual({ kept: input, removed: [] });
  });

  it("exposes the reviewable phrase and vehicle lists", () => {
    expect(FAULT_PHRASES).toContain("drunk driver");
    expect(FAULT_PHRASES).toContain("texting");
    expect(FAULT_PHRASES).not.toContain("speeding");
    expect(VEHICLE_MAKES).toContain("honda");
    expect(VEHICLE_MODELS.honda).toContain("civic");
    expect(VEHICLE_MODELS.tesla).toContain("model 3");
  });

  it("returns sorted, non-overlapping spans into the original input", () => {
    const input = `🚲  ${example}, it was the driver's fault`;
    const { removed } = scrub(input);
    const originals = [
      "Maria Lopez",
      "Civic",
      "plate ABC1234",
      "8:42",
      "404-555-0182",
      "it was the driver's fault",
    ];

    expect(removed).toHaveLength(originals.length);

    let previousEnd = 0;

    for (const [i, { span }] of removed.entries()) {
      const [start, end] = span;

      expect(start).toBeGreaterThanOrEqual(previousEnd);
      expect(end).toBeGreaterThan(start);
      expect(end).toBeLessThanOrEqual(input.length);
      expect(input.slice(start, end)).toBe(originals[i]);

      previousEnd = end;
    }
  });

  it("keeps separate spans for repeated occurrences", () => {
    const input = "ABC1234, ABC1234";
    const result = scrub(input);

    expect(result.kept).toBe("[plate], [plate]");
    expect(result.removed).toEqual([
      { kind: "plate", span: [0, 7] },
      { kind: "plate", span: [9, 16] },
    ]);
  });

  it("prefers complete formats when several rules could match", () => {
    const input = "a Tesla Model 3 at 8:42 pm, plate ABC 1234, call +1 404 555 0182";
    const { kept, removed } = scrub(input);

    expect(kept).toBe("a Tesla [vehicle_model] at [time], [plate], call [phone]");
    expect(removed.map(({ kind }) => kind)).toEqual(["vehicle_model", "time", "plate", "phone"]);
  });

  it("tidies whitespace without changing original offsets", () => {
    const input = "  my name is  Maria   Lopez \n turning   right  ";
    const { kept, removed } = scrub(input);

    expect(kept).toBe("my name is [name] turning right");
    expect(removed).toHaveLength(1);
    expect(input.slice(...removed[0].span)).toBe("Maria   Lopez");
  });

  it("handles empty and whitespace-only input", () => {
    expect(scrub("")).toEqual({ kept: "", removed: [] });
    expect(scrub(" \n\t  ")).toEqual({ kept: "", removed: [] });
  });

  it("is idempotent across the examples and existing replacement labels", () => {
    const inputs = [
      example,
      ...positiveCases.map(([, input]) => input),
      ...negativeCases.map(([, input]) => input),
      "[name] [plate] [phone] [time] [fault] [vehicle_model]",
      "my name is [name], a Honda [vehicle_model] turning right",
      "I saw Chastain Frey near Barrett Lakes",
    ];

    for (const input of inputs) {
      const once = scrub(input, { keepWords });
      const twice = scrub(once.kept, { keepWords });

      expect(twice.kept).toBe(once.kept);
      expect(twice.removed).toEqual([]);
    }
  });

  it("returns a valid result for 200 deterministic generated strings", () => {
    const tokens = [
      ...positiveCases.map(([, input]) => input),
      ...negativeCases.map(([, input]) => input),
      ...keepWords,
      "turning right",
      "ran the light",
      "walking",
      "SUV",
      "speeding",
      "🚲",
      "[name]",
      "[plate]",
      "",
      "\n",
      "\t",
      "'",
      "!!!",
      "\u0000",
      "\ud800",
    ];

    const separators = [" ", "  ", ", ", ". ", "\n", "\t", " / ", ""];
    let seed = 107;

    function pick(values: string[]): string {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return values[seed % values.length];
    }

    for (let i = 0; i < 200; i++) {
      let input = "";

      for (let j = 0; j < 1 + (i % 20); j++) {
        input += pick(tokens) + pick(separators);
      }

      const result = scrub(input, { keepWords });

      expect(typeof result.kept).toBe("string");
      expect(Array.isArray(result.removed)).toBe(true);

      let previousEnd = 0;

      for (const { span } of result.removed) {
        expect(span[0]).toBeGreaterThanOrEqual(previousEnd);
        expect(span[1]).toBeGreaterThan(span[0]);
        expect(span[1]).toBeLessThanOrEqual(input.length);
        previousEnd = span[1];
      }

      expect(scrub(result.kept, { keepWords }).kept).toBe(result.kept);
    }
  });
});

export type RemovedKind = "name" | "plate" | "phone" | "time" | "fault" | "vehicle_model";

export type Removed = {
  kind: RemovedKind;
  span: [start: number, end: number];
};

export const FAULT_PHRASES = [
  "it was the driver's fault",
  "the driver's fault",
  "driver's fault",
  "drunk driver",
  "his fault",
  "her fault",
  "their fault",
  "on his phone",
  "on her phone",
  "on their phone",
  "drunk",
  "idiot",
  "maniac",
  "texting",
] as const;

export const VEHICLE_MODELS: Readonly<Record<string, readonly string[]>> = {
  honda: ["civic", "accord", "cr-v", "hr-v", "pilot", "odyssey", "fit"],
  toyota: ["camry", "corolla", "prius", "rav4", "tacoma", "highlander", "4runner"],
  tesla: ["model 3", "model y", "model s", "model x", "cybertruck"],
  ford: ["f-150", "f150", "f-250", "mustang", "escape", "explorer", "focus", "fusion"],
  jeep: ["grand cherokee", "cherokee", "wrangler", "compass", "renegade"],
  chevrolet: ["silverado", "malibu", "equinox", "tahoe", "cruze", "suburban"],
  chevy: ["silverado", "malibu", "equinox", "tahoe", "cruze", "suburban"],
  nissan: ["altima", "sentra", "rogue", "maxima", "versa"],
  hyundai: ["elantra", "sonata", "tucson", "santa fe"],
  kia: ["soul", "sportage", "sorento", "optima", "forte"],
  subaru: ["outback", "forester", "impreza", "crosstrek"],
  volkswagen: ["jetta", "golf", "passat", "tiguan"],
  mazda: ["cx-5", "cx-30", "cx-9", "mazda3"],
  bmw: ["x3", "x5", "3 series", "5 series"],
  dodge: ["charger", "challenger", "durango", "ram"],
  ram: ["1500", "2500", "3500"],
  gmc: ["sierra", "yukon", "terrain"],
  lexus: ["rx", "es", "is", "nx"],
};

export const VEHICLE_MAKES: readonly string[] = Object.keys(VEHICLE_MODELS);

const makes = new Set(VEHICLE_MAKES);

const streetSuffixes = new Set([
  "road",
  "rd",
  "street",
  "st",
  "avenue",
  "ave",
  "boulevard",
  "blvd",
  "drive",
  "dr",
  "connector",
  "parkway",
  "pkwy",
  "lane",
  "ln",
]);

const contextWords = new Set(
  `i i'm im i've we you he she it they me my our your his her their
   a an the this that these those and or but so then when while as if
   at by on in into from to of for with without near next behind beside
   across around along through past toward towards out over under down up
   is am are was were be been being had has have did do does just almost
   nearly got saw see hit missed stopped stop came went going go moving
   turn turns turned turning left right straight u-turn red green yellow
   ran run light lights signal intersection corner crosswalk sidewalk
   walk walks walked walking cross crosses crossed crossing bike bikes
   biking biked bicycle bicycles cyclist cyclists ride riding driving drove
   driver drivers passenger passengers pedestrian pedestrians scooter scooters
   car cars suv suvs truck trucks bus buses taxi taxis van vans motorcycle
   motorcycles vehicle vehicles speeding slow fast parked park
   day days night nights morning afternoon evening noon midnight today
   yesterday tonight monday tuesday wednesday thursday friday saturday sunday
   route highway interstate exit mile miles mph plate phone call name friend
   model fault drunk idiot maniac texting`
    .trim()
    .split(/\s+/u),
);

const introductions = ["my name is", "my friend", "i'm", "i am"] as const;

type Word = {
  raw: string;
  key: string;
  start: number;
  end: number;
  spaced: boolean;
};

function tokenize(text: string): Word[] {
  const words: Word[] = [];
  const pattern = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;

  for (const match of text.matchAll(pattern)) {
    if (match.index === undefined) continue;

    const raw = match[0];
    const start = match.index;
    const previous = words[words.length - 1];

    words.push({
      raw,
      key: raw.toLowerCase().replace(/’/gu, "'"),
      start,
      end: start + raw.length,
      spaced: previous !== undefined && /^\s+$/u.test(text.slice(previous.end, start)),
    });
  }

  return words;
}

function phraseEnd(words: Word[], start: number, phrases: readonly string[]): number {
  let last = -1;

  for (const phrase of phrases) {
    const parts = phrase.split(" ");
    const matches = parts.every((part, offset) => {
      const word = words[start + offset];
      return word !== undefined && word.key === part && (offset === 0 || word.spaced);
    });

    if (matches) last = Math.max(last, start + parts.length - 1);
  }

  return last;
}

function isCapitalized(word: Word): boolean {
  return /^\p{Lu}/u.test(word.raw);
}

function isContextWord(word: Word): boolean {
  return contextWords.has(word.key) || streetSuffixes.has(word.key) || makes.has(word.key);
}

function isPlate(value: string): boolean {
  if (!/^[a-z0-9]+(?:[ -][a-z0-9]+)?$/iu.test(value)) return false;

  const compact = value.replace(/[ -]/u, "");
  return (
    compact.length >= 5 && compact.length <= 8 && /[a-z]/iu.test(compact) && /\d/u.test(compact)
  );
}

export function scrub(
  text: string,
  opts?: { keepWords?: string[] },
): { kept: string; removed: Removed[] } {
  const words = tokenize(text);
  const removed: Removed[] = [];

  // Each position refers to a UTF-16 offset in the original input.
  const occupied = new Uint8Array(text.length);

  function available(start: number, end: number): boolean {
    return !occupied.subarray(start, end).includes(1);
  }

  function remove(kind: RemovedKind, start: number, end: number): boolean {
    if (start >= end || !available(start, end)) return false;

    occupied.fill(1, start, end);
    removed.push({ kind, span: [start, end] });
    return true;
  }

  function scan(pattern: RegExp, kind?: RemovedKind): void {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;

      const start = match.index;
      const end = start + match[0].length;

      if (kind === undefined) {
        occupied.fill(1, start, end);
      } else {
        remove(kind, start, end);
      }
    }
  }

  // Reserve supplied landmarks before any removal rule runs.
  for (const entry of opts?.keepWords ?? []) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const literal = trimmed
      .split(/\s+/u)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
      .join("\\s+");

    scan(new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, "giu"));
  }

  // Protect the street suffix, its preceding word and any preceding title words.
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!streetSuffixes.has(word.key)) continue;

    let first = i;
    if (word.spaced && i > 0) {
      first--;

      while (
        first > 0 &&
        words[first].spaced &&
        isCapitalized(words[first - 1]) &&
        !isContextWord(words[first - 1])
      ) {
        first--;
      }
    }

    occupied.fill(1, words[first].start, word.end);
  }

  // Specific numeric formats take priority over plate guesses.
  scan(
    /(?<![\p{L}\p{N}_])(?:\+?1[\s.-]*)?(?:\(\d{3}\)|\d{3})[\s.-]*\d{3}[\s.-]*\d{4}(?![\p{L}\p{N}_])/gu,
    "phone",
  );

  scan(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*[ap]\.?m)?\b/giu, "time");
  scan(/(?<=\bat\s+)(?:[01]?\d|2[0-3])\s+[0-5]\d(?:\s*[ap]\.?m)?\b/giu, "time");
  scan(/\b(?:0?[1-9]|1[0-2])\s*[ap]\.?m\b/giu, "time");

  scan(
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b/giu,
    "time",
  );
  scan(/\b(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/(?:\d{4}|\d{2}))?\b/gu, "time");
  scan(/\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/gu, "time");

  // Keep the make. Only the model receives a replacement label.
  for (let i = 0; i < words.length; i++) {
    const make = words[i];
    const model = words[i + 1];

    if (!makes.has(make.key) || !model?.spaced) continue;

    const last = phraseEnd(words, i + 1, VEHICLE_MODELS[make.key]);
    if (last !== -1) {
      remove("vehicle_model", model.start, words[last].end);
    }
  }

  for (let i = 0; i < words.length; i++) {
    const last = phraseEnd(words, i, FAULT_PHRASES);
    if (last !== -1) {
      remove("fault", words[i].start, words[last].end);
    }
  }

  function tryPlate(i: number, split: boolean, labelled: boolean): boolean {
    const first = words[i];
    const last = words[split ? i + 1 : i];

    if (!first || !last) return false;

    if (split) {
      if (!last.spaced) return false;
      if (!labelled && (isContextWord(first) || isContextWord(last))) return false;
    }

    const value = split ? `${first.raw} ${last.raw}` : first.raw;
    if (!isPlate(value)) return false;

    const start = labelled ? words[i - 1].start : first.start;
    return remove("plate", start, last.end);
  }

  // A plate label provides stronger evidence than an isolated mixed token.
  for (let i = 1; i < words.length; i++) {
    const previous = words[i - 1];
    if (previous.key !== "plate") continue;

    const gap = text.slice(previous.end, words[i].start);
    if (!/^(?:\s+|\s*[:#]\s*)$/u.test(gap)) continue;

    if (!tryPlate(i, false, true)) {
      tryPlate(i, true, true);
    }
  }

  // Prefer a complete token so a nearby word cannot become part of its plate.
  for (let i = 0; i < words.length; i++) {
    tryPlate(i, false, false);
  }

  for (let i = 0; i + 1 < words.length; i++) {
    tryPlate(i, true, false);
  }

  function nameCandidate(i: number, introduced: boolean): boolean {
    const word = words[i];
    if (!word || isContextWord(word)) return false;
    if (!available(word.start, word.end)) return false;
    if (!/^\p{L}[\p{L}\p{M}'’-]*$/u.test(word.raw)) return false;

    return introduced || isCapitalized(word);
  }

  function removeName(i: number, introduced: boolean): void {
    if (!nameCandidate(i, introduced)) return;

    const next = words[i + 1];
    const hasSecond = next?.spaced && nameCandidate(i + 1, introduced);

    if (!introduced && !hasSecond) return;

    const last = hasSecond ? next : words[i];
    remove("name", words[i].start, last.end);
  }

  // Explicit introductions also work with lowercase speech transcripts.
  for (let i = 0; i < words.length; i++) {
    const last = phraseEnd(words, i, introductions);

    if (last !== -1 && words[last + 1]?.spaced) {
      removeName(last + 1, true);
    }

    const next = words[i + 1];
    if (words[i].key === "driver" && next) {
      const gap = text.slice(words[i].end, next.start);
      if (/^\s*,\s*$/u.test(gap)) {
        removeName(i + 1, true);
      }
    }
  }

  // An unintroduced name needs two capitalized words away from sentence start.
  for (let i = 1; i < words.length; i++) {
    const gap = text.slice(words[i - 1].end, words[i].start);
    if (/[.!?]/u.test(gap)) continue;

    removeName(i, false);
  }

  removed.sort((a, b) => a.span[0] - b.span[0]);

  const parts: string[] = [];
  let cursor = 0;

  for (const { kind, span } of removed) {
    parts.push(text.slice(cursor, span[0]), `[${kind}]`);
    cursor = span[1];
  }

  parts.push(text.slice(cursor));

  return {
    kept: parts.join("").replace(/\s+/gu, " ").trim(),
    removed,
  };
}

import type { CornerLexicon } from "./lexicon";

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

// Suffixes that are also ordinary words ("no way", "in court") or surnames ("Gerard Way"). A
// Title-case one shields only the Title-case day word before it ("Friday Way", "Sunday Court"),
// and only after the name, plate and phone rules have run, so it never keeps one of those.
const titleSuffixes = new Set([
  "court",
  "ct",
  "way",
  "terrace",
  "circle",
  "trail",
  "highway",
  "hwy",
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

// A turn or through phrase from the grammar's maneuver patterns (grammar.ts): a verb, then
// the direction it went ("making a left", "hung a right", "heading straight", "blew the
// red"). After an introduction, keep the phrase only if every word is lowercase and the
// direction ends on a word boundary. "Hung a right" can start with a person's name.
const MANEUVER_START = new RegExp(
  "^(?:turn(?:s|ing|ed)?|mak(?:e|es|ing)|made|hang(?:s|ing)?|hung|tak(?:e|es|ing)|took|" +
    "swing(?:s|ing)?|swung|hook(?:s|ed|ing)?|whip(?:s|ped|ping)?|pull(?:s|ed|ing)?|" +
    "go(?:es|ing)?|went|dr(?:ive|ives|iving|ove)|com(?:e|es|ing)|came|head(?:s|ing|ed)?|" +
    "fl(?:y|ies|ying|ew)|speed(?:s|ing)?|sped|barrel(?:l?ed|l?ing)?|zoom(?:ed|ing)?|" +
    "rac(?:e|ed|es|ing)|cruis(?:e|ed|es|ing)|ran|run(?:s|ning)?|shot|roll(?:s|ed|ing)?|" +
    "blast(?:s|ed|ing)?|blew|blow(?:s|ing)?)\\s+(?:right\\s+)?(?:(?:a|an|the)\\s+)?" +
    "(?:(?:hard|quick|sharp|fast|wide|sudden)\\s+)?" +
    "(?:left|right|straight|through|thru|past|u-?turn|u|red|light|stop)(?![\\p{L}\\p{N}'’-])",
  "u",
);
// The same turn in any case, for a telling in capitals ("MAKING A LEFT"), and with the
// compound directions a telling uses ("TOOK A LEFT-HAND TURN", "MAKING A U TURN").
const MANEUVER_DIRECTIONS = "(?:left|right|straight|through|thru|past|u-?turn|u|red|light|stop)";
if (!MANEUVER_START.source.includes(MANEUVER_DIRECTIONS)) throw new Error("maneuver pattern");
const MANEUVER_START_ANY_CASE = new RegExp(
  MANEUVER_START.source.replace(
    MANEUVER_DIRECTIONS,
    "(?:(?:left|right)(?:-?hand|-turn)?|straight|through|thru|past|u[- ]?turn|u-?ey|u|red|light|stop)",
  ),
  "iu",
);
// Directions the grammar reads with no verb before them ("LEFT-HAND TURN", "UTURN").
const turnWords = new Set(
  `left right straight left-hand lefthand left-turn right-hand righthand right-turn
   u-turn uturn u-ey uey`
    .trim()
    .split(/\s+/u),
);

const introductions = ["my name is", "my friend", "i'm", "i am"] as const;
const relations = new Set([
  "roommate",
  "mom",
  "dad",
  "brother",
  "sister",
  "kid",
  "son",
  "daughter",
  "wife",
  "husband",
  "partner",
]);

// Words before a street that mark it as a place: "on Frey", "at Halsted", "and Flatbush".
const placeCues = new Set(
  `on onto at down up along crossing crossed cross from by near toward towards and past off
   into between via with`
    .trim()
    .split(/\s+/u),
);

// Fillers, hedges, pronouns and contractions a speaker puts anywhere, often first in a
// sentence. Capitalized or not, they are never part of a name.
const fillerWords = new Set(
  `um uh uhh umm er hmm bro bruh dude yeah yep yes no nope okay ok well like oh hey
   hi wow anyway anyways also plus because cause literally honestly basically seriously
   apparently suddenly luckily somehow maybe please thanks sorry look listen wait there
   here what why how who where which whatever everyone everybody someone somebody
   nobody anyone anybody nothing everything something anything
   didn't don't can't couldn't wasn't isn't won't wouldn't`
    .trim()
    .split(/\s+/u),
);

// Ordinary nouns, and "-ing" words, that are capitalized when they open a sentence ("Traffic
// was bad", "Police said", "Waiting was the worst part"). Only that lone opening word is
// skipped: mid-sentence or beside another capitalized word they can be a name ("I saw Rain
// Lee", "Grandma Rose"). A name that ends in "ing" ("Ming", "Irving") is not on this list.
const openingWords = new Set(
  `man people police cops cop mom dad grandma grandpa traffic construction rain weather
   parking school class work downtown horn horns ambulance ambulances neighbor neighbors
   witness witnesses security
   running waiting standing looking trying coming merging honking braking swerving passing
   yielding sitting jogging skating getting leaving heading backing pulling racing slowing
   stopping starting watching talking calling shopping working building meeting`
    .trim()
    .split(/\s+/u),
);

// One capitalized word that starts a sentence is a name only when a person's verb
// comes next: "Jordan crossed", "Maria was walking", "Jordan called for help".
const personFollowers = new Set(
  `was is were got had has saw sees crossed walked walks ran runs nearly almost and said
   says told yelled screamed waved stepped stopped tried went came turned called honked
   drove didn't wasn't couldn't`
    .trim()
    .split(/\s+/u),
);

// After "and", these mark the words before it as a subject: "Maria and I waved".
const subjectPronouns = new Set(["i", "we", "he", "she", "they", "you"]);

// Verbs a person takes and a car, a sign or a plate does not, for a companion after "with".
// "crossed" is not one: a car crosses too.
const companionVerbs = new Set(
  `walked walks said says told yelled screamed waved stepped`.trim().split(/\s+/u),
);

// A single word that is a vehicle model ("Camry was speeding") is not a name either.
const modelWords = new Set(
  Object.values(VEHICLE_MODELS).flatMap((models) => models.filter((m) => !m.includes(" "))),
);

const plateCues = new Set(["plate", "plates", "tag", "tags", "license", "licence"]);

// Words that may sit between a plate cue and its value: "plate number", "tag was".
const plateFillers = new Set(
  `plate plates number num no was is it's its read reads said says like um uh`.trim().split(/\s+/u),
);

const HOUR = String.raw`(?:(?<!\b(?:no|every|some|any|the|this|that|which|each|another)\s+)one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
const HOUR_OR_DIGITS = String.raw`(?:${HOUR}|1[0-2]|0?[1-9])`;
const UNIT = String.raw`(?:one|two|three|four|five|six|seven|eight|nine)`;
const MINUTES = String.raw`(?:(?:oh|zero)[\s-]+${UNIT}|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty)(?:[\s-]+${UNIT})?)`;
// Minutes said before "past" or "to": "five", "twenty-five", "10".
const CLOCK_MINUTES = String.raw`(?:(?:twenty|thirty|forty|fifty)(?:[\s-]+${UNIT})?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|${UNIT}|[1-5]\d|[1-9])`;
const MERIDIEM = String.raw`[ap]\.?m\b`;
const BEFORE = String.raw`(?<![\p{L}\p{N}_'’-])`;
const AFTER = String.raw`(?![\p{L}\p{N}_]|[-'’]\p{L})`;
const PART_OF_DAY = String.raw`(?:in\s+the\s+(?:morning|afternoon|evening)|at\s+night|tonight|this\s+(?:morning|afternoon|evening)|last\s+night|(?:yesterday|today)\s+(?:morning|afternoon|evening))`;
const TIME_LEAD = String.raw`(?<=\b(?:at|around|about|by|until|till|before|after|like|was|is|it's|maybe|probably|nearly|almost|past)\s+)`;
// What may follow "ten to seven" for it to be a time and not a count ("five to six cars"):
// punctuation, the end, am or pm, a part of day, or a word that starts the next clause. A
// removal label ("[time]") is not punctuation here, so scrubbing kept text again finds nothing.
const CLOCK_END = String.raw`(?=\s*(?:[^\p{L}\p{N}\s[]|$)|\s+(?:${MERIDIEM}|o['’]?\s*clock|${PART_OF_DAY}|(?:and|when|while|i|we|he|she|they|this|so|but|or|then|yesterday|today|tonight)(?![\p{L}\p{N}_])))`;
// After "at", "about" or "around", a place word also ends the clause: "at ten to seven on Frey
// Road". After other leads it does not ("like five to six on the sidewalk" is a count).
const PLACE_TIME_LEAD = String.raw`(?<=\b(?:at|about|around)\s+)`;
const PLACE_END = String.raw`(?=\s+(?:on|near|at|by|in|crossing)(?![\p{L}\p{N}_]))`;

// Spoken times. A part of day marks the number before it as a time (and is removed itself, below).
const spokenTimes: readonly RegExp[] = [
  // A 24-hour time said in words: "at nineteen thirty", "at eighteen hundred", "at twenty two
  // fifteen". First, so the shorter "two fifteen" below does not leave "twenty" behind.
  new RegExp(
    `${BEFORE}${TIME_LEAD}(?:thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[\\s-]+(?:one|two|three))?)\\s+(?:hundred|${MINUTES})(?:\\s+hours)?${AFTER}`,
    "giu",
  ),
  new RegExp(`${BEFORE}${HOUR}[\\s-]+${MINUTES}(?:\\s*${MERIDIEM})?(?:-?ish)?${AFTER}`, "giu"),
  new RegExp(`${BEFORE}${HOUR_OR_DIGITS}\\s*o['’]?\\s*clock${AFTER}`, "giu"),
  new RegExp(`${BEFORE}${HOUR}\\s*${MERIDIEM}`, "giu"),
  new RegExp(
    `${BEFORE}(?:half\\s+(?:past|to|after|till|til)|quarter\\s+(?:past|to|after|till|til|of))\\s+${HOUR_OR_DIGITS}${AFTER}`,
    "giu",
  ),
  // "twenty past seven", "10 after 7".
  new RegExp(`${BEFORE}${CLOCK_MINUTES}\\s+(?:past|after)\\s+${HOUR_OR_DIGITS}${AFTER}`, "giu"),
  // "at ten to seven": "two to three cars" is a count, so this needs a lead word before it and
  // a clause end after it.
  new RegExp(
    `${BEFORE}${TIME_LEAD}${CLOCK_MINUTES}\\s+(?:to|till|til|before|of)\\s+${HOUR_OR_DIGITS}${AFTER}${CLOCK_END}`,
    "giu",
  ),
  new RegExp(
    `${BEFORE}${PLACE_TIME_LEAD}${CLOCK_MINUTES}\\s+(?:to|till|til|before)\\s+${HOUR_OR_DIGITS}${AFTER}${PLACE_END}`,
    "giu",
  ),
  new RegExp(`${BEFORE}${HOUR_OR_DIGITS}-?ish${AFTER}`, "giu"),
  new RegExp(`${BEFORE}${TIME_LEAD}${HOUR_OR_DIGITS}(?=\\s+${PART_OF_DAY}${AFTER})`, "giu"),
];

// Days, dates and times of day. With the corner and the month, a weekday, a date or a time of
// day can point to one person, so these come out. A day said relative to the telling
// ("yesterday") stays, since the telling's own day is never shown. Words are free text: a form
// these rules do not know still gets through. They run after the name rules, so a day rule never
// splits a name those rules found ("On Fridays Jordan crossed" loses "Fridays Jordan").
const WEEKDAY = String.raw`(?:mon|tues|wednes|thurs|fri|satur|sun)days?(?:['’]s)?`;
// Short forms that are not also English words. "Wed", "Sat" and "Sun" need a day cue first.
const WEEKDAY_SHORT = String.raw`(?:mon|tues?|thu(?:rs?)?|weds|fri)`;
const DAY_PART = String.raw`(?:morning|afternoon|evening|night)s?`;
const ORDINAL_DIGITS = String.raw`(?:3[01]|[12]\d|0?[1-9])(?:st|nd|rd|th)`;
const ORDINAL_WORD = String.raw`(?:(?:(?:twenty|thirty)[\s-]+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth)`;
const ORDINAL = String.raw`(?:${ORDINAL_DIGITS}|${ORDINAL_WORD})`;
const DAY_NUMBER = String.raw`(?:3[01]|[12]\d|0?[1-9])`;
const DAY_NUMBER_WORD = String.raw`(?:(?:twenty|thirty)(?:[\s-]+${UNIT})?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|${UNIT})`;
const MONTH_NAME = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
// "May" and "March" are also verbs ("I may first turn", "we march first"): a date said with
// them counts only when they are capitalized (capitalMonthDates).
const MONTH_NOT_VERB = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|apr(?:il)?|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const VERB_MONTH = String.raw`(?:may|mar(?:ch)?)`;
// After a weekday a hyphen may join the next word: "Friday-night", "Friday-Dec 3".
const DAY_AFTER = String.raw`(?![\p{L}\p{N}_]|['’]\p{L})`;
// What may follow a date with no month for it to be a date and not a rank ("on the 3rd lane",
// "on the 3rd and final lane"): punctuation, the end, or a word that starts the next clause.
const DATE_END = String.raw`(?=\s*(?:[^\p{L}\p{N}\s[]|$)|\s+(?:(?:at|around|about|when|while|i|we|he|she|they|this|so|but|then|a|an|the|near|crossing)(?![\p{L}\p{N}_])|in\s+the\s+(?:morning|afternoon|evening)|and\s+(?:i|we|he|she|they|then)(?![\p{L}\p{N}_])))`;
// An hour said alone. "one" is left out: "looking at one, then the other".
const BARE_HOUR = String.raw`(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|1[0-2]|0?[1-9])`;
// After an hour, no hyphen or point joins another number: "about 10-12 mph", "about 7.5 mph".
const HOUR_AFTER = String.raw`(?![\p{L}\p{N}_]|[-'’–][\p{L}\p{N}]|[.,:]\p{N})`;
// What may follow a bare hour: punctuation, the end, am or pm, "o'clock", "or so", a part of
// day, or a word that starts the next clause. Not "or" alone: "about two or three cars". "or
// so" only before a clause end too: "about 3 or so cars" is a count.
const OR_SO = String.raw`or\s+so(?=\s*(?:[^\p{L}\p{N}\s[]|$)|\s+(?:a|an|the|and|when|while|i|we|he|she|they|this|but|then)(?![\p{L}\p{N}_]))`;
const BARE_END = String.raw`(?=\s*(?:[^\p{L}\p{N}\s[]|$)|\s+(?:${MERIDIEM}|o['’]?\s*clock|${OR_SO}|${PART_OF_DAY}|(?:and|when|while|i|we|he|she|they|this|so|but|then|yesterday|today|tonight)(?![\p{L}\p{N}_])))`;
// After a speed verb, "about 10" is a speed; after a verb of passing, "past 2" is a count.
// "going" and "driving" are left out: "I was going about seven" can be a time.
const NOT_MOTION = String.raw`(?<!\b(?:doing|moving|traveling|travelling|speeding)\s+(?:about|around)\s+)(?<!\b(?:drove|drive|drives|driving|went|go|goes|going|walked|walk|walking|ran|run|running|rode|ride|riding|passed|got)\s+past\s+)`;
// After "at", a place, an article or a day ends the hour too: "at 7 a car turned", "at seven
// on Halsted". "looked at seven cars" stays.
const AT_END = String.raw`(?=\s+(?:(?:a|an|the|on|near|in|at|by|crossing|last|that|every)(?![\p{L}\p{N}_])|${WEEKDAY}(?![\p{L}\p{N}_])))`;

const daysAndTimesOfDay: readonly RegExp[] = [
  // Holidays each name one day.
  new RegExp(
    `${BEFORE}(?:christmas(?:\\s+(?:eve|day))?|new\\s+year['’]?s(?:\\s+(?:eve|day))?|thanksgiving(?:\\s+day)?|halloween|easter(?:\\s+(?:sunday|monday))?|independence\\s+day|memorial\\s+day|labou?r\\s+day|veterans['’]?\\s+day|valentine['’]?s(?:\\s+day)?|juneteenth|black\\s+friday|mother['’]?s\\s+day|father['’]?s\\s+day|xmas(?:\\s+(?:eve|day))?|(?:saint\\s+)?patrick['’]?s\\s+day|saint\\s+patrick['’]?s|cinco\\s+de\\s+mayo|(?:mlk|martin\\s+luther\\s+king(?:\\s+jr\\.?)?)\\s+day|presidents['’]?\\s+day|groundhog\\s+day)${AFTER}`,
    "giu",
  ),
  // "the 17th of December", "the seventeenth of May", "3rd December", "17 December".
  new RegExp(`${BEFORE}(?:the\\s+)?${ORDINAL}\\s+of\\s+${MONTH_NAME}${AFTER}`, "giu"),
  // "the 3rd of the month", "the 17th of this month".
  new RegExp(
    `${BEFORE}(?:the\\s+)?${ORDINAL}\\s+of\\s+(?:the|this|last|that)\\s+month${AFTER}`,
    "giu",
  ),
  // A lowercase "may" or "march" is a month after a day cue: "on may fifth", "it was may the
  // fourth", "on march 3rd".
  new RegExp(
    `${BEFORE}(?<=\\b(?:on|since|until|till|by|before|after|last|this|next|was|is|it['’]s)\\s+)${VERB_MONTH}\\.?\\s+(?:the\\s+)?(?:${ORDINAL}|${DAY_NUMBER_WORD})${AFTER}`,
    "giu",
  ),
  new RegExp(
    `${BEFORE}${DAY_NUMBER}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_NOT_VERB}(?:,?\\s+\\d{4})?${AFTER}`,
    "giu",
  ),
  // "December the 17th", "December seventeenth", "December twenty five".
  new RegExp(`${BEFORE}${MONTH_NAME}\\.?\\s+the\\s+${ORDINAL_DIGITS}${AFTER}`, "giu"),
  new RegExp(`${BEFORE}${MONTH_NOT_VERB}\\.?\\s+(?:the\\s+)?${ORDINAL_WORD}${AFTER}`, "giu"),
  new RegExp(`${BEFORE}${MONTH_NOT_VERB}\\.?\\s+${DAY_NUMBER_WORD}${AFTER}${DATE_END}`, "giu"),
  // A weekday, with the part of day or the date after it: "Monday", "Fridays", "Friday's",
  // "Friday night", "Friday-night", "Monday the 3rd".
  new RegExp(
    `${BEFORE}${WEEKDAY}(?:[\\s-]+${DAY_PART})?(?:,?\\s+(?:the\\s+)?${ORDINAL}${AFTER}${DATE_END})?${DAY_AFTER}`,
    "giu",
  ),
  new RegExp(`${BEFORE}${WEEKDAY_SHORT}${DAY_AFTER}`, "giu"),
  new RegExp(
    `${BEFORE}(?<=\\b(?:on|last|next|this|every|since|until|till|from|by)\\s+)(?:wed|sat)${DAY_AFTER}`,
    "giu",
  ),
  new RegExp(
    `${BEFORE}(?<=\\b(?:on|last|next|every|since|until|till|from|by)\\s+)sun${DAY_AFTER}`,
    "giu",
  ),
  new RegExp(`${BEFORE}(?:wed|sat)[\\s-]+${DAY_PART}${AFTER}`, "giu"),
  // "this Sun morning": "sun" before a part of day is Sunday only after a day cue.
  new RegExp(
    `${BEFORE}(?<=\\b(?:on|last|next|this|every|since|until|till|from|by)\\s+)sun[\\s-]+${DAY_PART}${AFTER}`,
    "giu",
  ),
  // A date with no month: "on the 17th", "it was the third", "of the 3rd", "on the 3rd or 4th".
  // A rank keeps the noun after it ("on the 3rd lane"), so a date needs a clause end after it.
  new RegExp(
    `${BEFORE}(?<=\\b(?:on|since|until|till|before|after|of|was|is|it['’]s|by|happened)\\s+)the\\s+${ORDINAL}(?:\\s*(?:or|to|-|–)\\s*(?:the\\s+)?${ORDINAL})?${AFTER}${DATE_END}`,
    "giu",
  ),
  new RegExp(`${BEFORE}the\\s+${ORDINAL_DIGITS}${AFTER}(?=\\s*(?:[.!?,;:]|$))`, "giu"),
  // "on 17th", "since the 17": a day of the month. After a turn or a move ("left on 3rd",
  // "walking on 17th") an ordinal is a numbered street and stays; "the 17" is always a day.
  new RegExp(
    `${BEFORE}(?<!\\b(?:left|right|straight|around|turn|turns|turned|turning|onto|corner|stopped|waiting|parked|crossing|crossed|walking|walked|driving|drove|riding|rode|going|went|heading|headed|north|south|east|west|northbound|southbound|eastbound|westbound)\\s+on\\s+)(?<=\\b(?:on|since|until|till|by)\\s+)${ORDINAL_DIGITS}${HOUR_AFTER}${DATE_END}`,
    "giu",
  ),
  new RegExp(
    `${BEFORE}(?<=\\b(?:on|since|until|till|by)\\s+)the\\s+${DAY_NUMBER}${HOUR_AFTER}${DATE_END}`,
    "giu",
  ),
  // At the start of a sentence, "the 17th" before a verb or a clause end is a date: "The 17th
  // was cold". "The third car" keeps its rank.
  new RegExp(
    `${BEFORE}(?<=(?:^|[.!?]\\s+))the\\s+${ORDINAL}${AFTER}(?=\\s*[,;:]|\\s+(?:was|is|were|it|i|we|he|she|they|a|an)(?![\\p{L}\\p{N}_]))`,
    "giu",
  ),
  // "seven at night", "six in the morning": these parts of day mark an hour said as a word with
  // no lead word. Digits need a lead ("Route 1 at night" keeps its road). After names, so a
  // surname that is also a number ("Anna Six") goes with its name.
  new RegExp(
    `${BEFORE}(?<!\\b(?:route|highway|hwy|exit|interstate|lane|bus|number|gate|bay|row|level|floor)\\s+)(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=\\s+(?:at\\s+night|in\\s+the\\s+(?:morning|afternoon|evening))${AFTER})`,
    "giu",
  ),
  // "noon", "midnight", "tonight", "dawn", "rush hour", "after school", "during the day".
  new RegExp(
    `${BEFORE}(?:noon(?:time|ish)?|(?:lunch|dinner)\\s+(?:hour|break)|(?:(?:in\\s+the|early|late)\\s+)?wee\\s+(?:small\\s+)?hours|(?:in\\s+the|early|late)\\s+[ap]\\.?\\s?m\\b\\.?|mid-?day|midnight|tonight|tonite|overnight|dawn|dusk|daybreak|sunrise|sunup|sunset|sundown|twilight|nightfall|first\\s+light|(?:after|before)\\s+(?:dark|school|work)|rush[\\s-]+hours?|(?:lunch|dinner|supper|bed)[\\s-]?time|during\\s+the\\s+day)${AFTER}`,
    "giu",
  ),
  new RegExp(
    `${BEFORE}(?<=\\b(?:at|during|after|before|around|by)\\s+)(?:breakfast|brunch|lunch|dinner|supper)${AFTER}`,
    "giu",
  ),
  // "this evening", "last night", "early in the morning", "late-night", "mid-morning",
  // "nighttime", "night".
  new RegExp(
    `${BEFORE}(?:(?:early|late|mid)[\\s-]+(?:in\\s+the\\s+)?|(?:this|last|yesterday|today|tomorrow)\\s+)?(?:${DAY_PART}|(?:night|day)[\\s-]?times?)${AFTER}`,
    "giu",
  ),
];

// Hours said alone or in a range. These take number words only, which no name contains, so
// they run before plates like the other spoken times: "about 6" is not read as a plate.
const hoursSaidAlone: readonly RegExp[] = [
  // "half seven", "10 minutes past 7".
  new RegExp(`${BEFORE}half\\s+${HOUR_OR_DIGITS}${HOUR_AFTER}${BARE_END}`, "giu"),
  new RegExp(
    `${BEFORE}(?:${CLOCK_MINUTES}|[1-5]?\\d)\\s+min(?:ute)?s?\\s+(?:past|after|to|before|till|til)\\s+${HOUR_OR_DIGITS}${AFTER}`,
    "giu",
  ),
  // A range of hours: "at 7 or 8", "between 7 and 8". "about ten or twelve mph" is a speed.
  new RegExp(
    `${BEFORE}(?<=\\b(?:at|around|about|until|till|after|before|between|from)\\s+)${NOT_MOTION}${HOUR_OR_DIGITS}\\s*(?:or|to|and|-|–)\\s*${HOUR_OR_DIGITS}${HOUR_AFTER}${BARE_END}`,
    "giu",
  ),
  // A bare hour after a time word, at the end of a clause: "at 8", "about seven, I", "after
  // seven", "at 7 a car turned".
  new RegExp(
    `${BEFORE}(?<=\\b(?:at|around|about|until|till|after|before|past)\\s+)${NOT_MOTION}${BARE_HOUR}${HOUR_AFTER}${BARE_END}`,
    "giu",
  ),
  new RegExp(`${BEFORE}(?<=\\bat\\s+)${BARE_HOUR}${HOUR_AFTER}${AT_END}`, "giu"),
];

// Dates said with "May" or "March", kept only when the month is capitalized.
const capitalMonthDates: readonly RegExp[] = [
  new RegExp(`${BEFORE}${VERB_MONTH}\\.?\\s+(?:the\\s+)?${ORDINAL}${AFTER}`, "giu"),
  new RegExp(
    `${BEFORE}${DAY_NUMBER}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${VERB_MONTH}(?:,?\\s+\\d{4})?${AFTER}`,
    "giu",
  ),
];

// A word that says when, not where: before a lowercase "road", "street" or "lane" it is not
// part of a street name ("at night street lights", "at 19:30 road work"). "sunset", "sunrise",
// "dawn" and "twilight" are left out: they also name streets ("sunset blvd").
const TIME_WORD = new RegExp(
  `^(?:\\d+|${WEEKDAY}|${DAY_PART}|noon|midday|midnight|tonight|overnight|dusk|daybreak|sundown|nightfall|(?:night|day)-?time|lunchtime|rush)$`,
  "iu",
);

const TITLE_CASE = /^\p{Lu}\p{Ll}/u;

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

// A plate with no cue: 5 to 8 letters and digits in one or two groups, with at least one
// of each ("ABC1234", "KJH-4821", "ABC 1234").
function isPlate(value: string): boolean {
  if (!/^[a-z0-9]+(?:[ -][a-z0-9]+)?$/iu.test(value)) return false;

  const compact = value.replace(/[ -]/u, "");
  return (
    compact.length >= 5 && compact.length <= 8 && /\d/u.test(compact) && /[a-z]/iu.test(compact)
  );
}

/**
 * Which words are the corner's own street or landmark words used as a place: before a street
 * suffix ("Frey Road"), after a place cue ("on Frey", "Chastain and Frey"), inside a
 * multi-word street or landmark ("Barrett Lakes", "Barclays Center"), beside another of the
 * corner's words ("Chastain Frey") or joined to one by "and" ("Chastain and Frey Lighter").
 * cueOnly marks the words that are a place only because a place cue comes before them; a
 * name can still start there ("near Frey Smith"). Without a corner, no word is a place.
 */
function placesIn(
  words: Word[],
  corner: CornerLexicon | undefined,
): { placeAt: boolean[]; cueOnly: boolean[]; cornerWords: Set<string> } {
  const placeAt = words.map(() => false);
  const cueOnly = words.map(() => false);
  if (corner === undefined) return { placeAt, cueOnly, cornerWords: new Set() };

  const phrases = [...corner.streets.flatMap((street) => street.variants), ...corner.landmarks].map(
    (phrase) => phrase.toLowerCase().split(/\s+/u).join(" "),
  );
  const cornerWords = new Set(phrases.flatMap((phrase) => phrase.split(" ")));
  const multiWord = phrases.filter((phrase) => phrase.includes(" "));

  for (let i = 0; i < words.length; i++) {
    const last = phraseEnd(words, i, multiWord);
    for (let j = i; j <= last; j++) placeAt[j] = true;
  }

  // "Chastain and Frey": the words from a to b (a < b) are a corner word, "and", a corner word.
  function joinedByAnd(a: number, b: number): boolean {
    return (
      a >= 0 &&
      b < words.length &&
      words[a + 1].key === "and" &&
      words[a + 1].spaced &&
      words[b].spaced &&
      cornerWords.has(words[a].key) &&
      cornerWords.has(words[b].key)
    );
  }

  for (let i = 0; i < words.length; i++) {
    if (!cornerWords.has(words[i].key)) continue;

    const previous = words[i - 1];
    const next = words[i + 1];
    const afterPrevious = previous !== undefined && words[i].spaced;
    const beforeNext = next !== undefined && next.spaced;

    const named =
      placeAt[i] ||
      (beforeNext && streetSuffixes.has(next.key)) ||
      (afterPrevious && cornerWords.has(previous.key)) ||
      (beforeNext && cornerWords.has(next.key)) ||
      joinedByAnd(i, i + 2) ||
      joinedByAnd(i - 2, i);
    const cued = afterPrevious && placeCues.has(previous.key);

    placeAt[i] = named || cued;
    cueOnly[i] = cued && !named;
  }

  return { placeAt, cueOnly, cornerWords };
}

/** What the scrub takes besides the words. */
export type ScrubOptions = {
  keepWords?: string[];
  /**
   * The corner the words are about. Only its street and landmark words, used as a place,
   * are kept out of names; with no corner, every capitalized pair can be a name.
   */
  corner?: CornerLexicon;
};

/** The words with names, plates, phone numbers, days and times taken out, and what was taken. */
export type Scrubbed = { kept: string; removed: Removed[] };

/**
 * The scrub one step at a time: each next() runs one pattern, or one pass of a loop that runs
 * patterns, and stops. A pattern's first runs compile it, which is most of the scrub's cost on
 * a page, so a caller can spread that cost over several frames. scrub() runs every step in one
 * go; both give the same result.
 */
export function* scrubSteps(text: string, opts?: ScrubOptions): Generator<void, Scrubbed, void> {
  const words = tokenize(text);
  const removed: Removed[] = [];
  const { placeAt, cueOnly, cornerWords } = placesIn(words, opts?.corner);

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
    yield;
  }

  // Protect the street suffix, its preceding word and any preceding title words. A time word
  // before a lowercase suffix stays open to the time rules: "at night street lights were out".
  // Title suffixes are shielded later, after names (see titleSuffixes).
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const capital = isCapitalized(word);
    if (!streetSuffixes.has(word.key)) continue;

    let first = i;
    if (word.spaced && i > 0 && (capital || !TIME_WORD.test(words[i - 1].key))) {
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
  yield;

  // A range of hours with am or pm: "5 or 6 pm", "7-8am".
  scan(
    /(?<![\p{L}\p{N}_.])(?:0?[1-9]|1[0-2])\s*(?:or|to|and|-|–)\s*(?:0?[1-9]|1[0-2])(?:[.:][0-5]\d)?\s*[ap]\.?\s?m\b\.?/giu,
    "time",
  );
  yield;
  scan(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*[ap]\.?m)?\b/giu, "time");
  yield;
  scan(
    /(?<=\b(?:at|around|about|by|until|till|before|after|past)\s+)(?:[01]?\d|2[0-3])\s+[0-5]\d(?:\s*[ap]\.?m)?\b/giu,
    "time",
  );
  yield;
  // "at 5p", only before a clause end or a short word, so never the start of a plate
  // ("at 5P-0123", "at 5P 0123", "at 5P KJH").
  scan(
    /(?<=\bat\s+)(?:0?[1-9]|1[0-2])[ap](?=\s*(?:[.,!?;:](?!\s*\p{N})|$)|\s+(?:and|when|while|i|we|he|she|they|then|a|an|the|on|near|crossing|tonight)(?![\p{L}\p{N}_]))/giu,
    "time",
  );
  yield;
  scan(/\b(?:0?[1-9]|1[0-2])\s*[ap]\.?m\b/giu, "time");
  yield;

  scan(
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b/giu,
    "time",
  );
  yield;
  scan(/\b(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/(?:\d{4}|\d{2}))?\b/gu, "time");
  yield;
  scan(/\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/gu, "time");
  yield;
  // Dates written day first or with a year: "17/12", "17.12.2026", "12-17-2026".
  scan(
    /(?<![\p{L}\p{N}_/])(?:3[01]|[12]\d|0?[1-9])\/(?:0?[1-9]|1[0-2])(?:\/(?:\d{4}|\d{2}))?(?![\p{L}\p{N}_/])/gu,
    "time",
  );
  yield;
  scan(
    /(?<![\p{L}\p{N}_./-])(?:\d{1,2}[-./]\d{1,2}[-./](?:\d{4}|\d{2})|\d{4}[-./]\d{1,2}[-./]\d{1,2})(?![\p{L}\p{N}_]|[-./]\p{N})/gu,
    "time",
  );
  yield;
  // A day and month with no year after a day cue: "on 12.17", "on 17-12". Never the start of a
  // plate ("on 12-17-AB"), but a short word glued on by speech to text ("on 12.17-my name")
  // does not stop it.
  scan(
    /(?<=\b(?:on|since|by|until|till)\s+)(?:3[01]|[12]\d|0?[1-9])[-./](?:3[01]|[12]\d|0?[1-9])(?![\p{L}\p{N}_]|[-./](?!(?:my|i|we|he|she|they|and|then|when|the|a|an|at|so|but)(?![\p{L}\p{N}_]))[\p{L}\p{N}])/giu,
    "time",
  );
  yield;
  // A clock time run together, as speech to text can write it: "at 730", "around 615 pm". It
  // never ends where more digits follow ("at 555. 0142" is a phone).
  scan(
    /(?<=\b(?:at|around)\s+)[1-9][0-5]\d(?:\s*[ap]\.?\s?m\b\.?)?(?=\s*(?:[.,!?;:](?!\s*\p{N})|$)|\s+(?:and|when|while|i|we|he|she|they|then|a|an|the|on|near|crossing|in\s+the\s+(?:morning|afternoon|evening)|at\s+night|tonight)(?![\p{L}\p{N}_]))/giu,
    "time",
  );
  yield;
  // Clock times written other ways: "5:30ish", "7.30am", "7 p m", and after a time word
  // "17.30", "19h", "0730". A decimal ("7.5 mph") has one digit after its point and stays.
  scan(/(?<![\p{L}\p{N}_])(?:[01]?\d|2[0-3]):[0-5]\d-?ish(?![\p{L}\p{N}_])/giu, "time");
  yield;
  scan(/(?<![\p{L}\p{N}_.])(?:0?[1-9]|1[0-2])(?:[.:][0-5]\d)?\s*[ap]\.?\s?m\b\.?/giu, "time");
  yield;
  scan(
    /(?<=\b(?:at|around|about|by|until|till|before|after|past)\s+)(?:(?:[01]?\d|2[0-3])(?:\.[0-5]\d|h(?:[0-5]\d)?)|[01]\d[0-5]\d(?:\s*h(?:ou)?rs?)?|2[0-3][0-5]\d\s*h(?:ou)?rs?)(?![\p{L}\p{N}_]|[.,]\p{N})/giu,
    "time",
  );
  yield;

  for (const pattern of spokenTimes) {
    scan(pattern, "time");
    yield;
  }
  for (const pattern of hoursSaidAlone) {
    scan(pattern, "time");
    yield;
  }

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

  // A plate with no cue: one mixed token ("ABC1234") or two ("ABC 1234").
  function tryPlate(i: number, split: boolean): boolean {
    const first = words[i];
    const last = words[split ? i + 1 : i];

    if (!first || !last) return false;
    if (split && (!last.spaced || isContextWord(first) || isContextWord(last))) return false;

    const value = split ? `${first.raw} ${last.raw}` : first.raw;
    if (!isPlate(value)) return false;

    return remove("plate", first.start, last.end);
  }

  // One group of a plate read after its cue: digits, or letters and digits ("482", "KJH-48"),
  // or letters said as capitals ("ABC"). A short lowercase run ("abc") counts first, or right
  // before a group with a digit ("12 xy 34").
  function plateGroup(j: number, first: boolean): boolean {
    const word = words[j];

    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/iu.test(word.raw)) return false;
    if (!available(word.start, word.end)) return false;
    if (/\d/u.test(word.raw)) return true;
    if (plateFillers.has(word.key) || fillerWords.has(word.key) || isContextWord(word)) {
      return false;
    }
    if (word.raw === word.raw.toUpperCase()) return true;
    if (word.raw.length > 3) return false;
    if (first) return true;

    const next = words[j + 1];
    return next?.spaced === true && /\d/u.test(next.raw) && plateGroup(j + 1, false);
  }

  // After a plate cue, the plate is the longest run of groups that fits one: 5 to 8 letters
  // and digits with a digit among them, spaces and hyphens aside ("12345 67", "ABC 12 34").
  function tryCuedPlate(i: number, cue: number): boolean {
    let compact = "";
    let last = -1;

    for (
      let j = i;
      j < words.length && (j === i || words[j].spaced) && plateGroup(j, j === i);
      j++
    ) {
      compact += words[j].raw.replace(/-/gu, "");
      if (compact.length > 8) break;
      if (compact.length >= 5 && /\d/u.test(compact)) last = j;
    }

    return last !== -1 && remove("plate", words[cue].start, words[last].end);
  }

  function plateGap(i: number): boolean {
    return /^(?:\s+|\s*[:#]\s*)$/u.test(text.slice(words[i - 1].end, words[i].start));
  }

  // A plate cue ("plate", "tag", "license") is stronger evidence than an isolated mixed
  // token, so a number alone counts, up to three filler words after the cue.
  for (let cue = 0; cue < words.length; cue++) {
    if (!plateCues.has(words[cue].key)) continue;

    for (let i = cue + 1; i <= cue + 4 && i < words.length && plateGap(i); i++) {
      if (tryCuedPlate(i, cue)) break;
      if (!plateFillers.has(words[i].key)) break;
    }
  }

  // Seven-digit local numbers, split or run together ("555-0142", "5550142"), after plates so
  // "tag 482 9915" and "tag 5550142" stay plates. A number glued to a word by "-" or "."
  // ("Lopez404-555 1234") is part of that word, and stays glued once that word is a label
  // ("[plate].1234567"), so a second scrub removes nothing new.
  scan(
    /(?<![\p{L}\p{N}_]|[\p{L}\p{N}\]][-.'’])\d{3}(?:\s*[-.]\s*|\s+)?\d{4}(?![\p{L}\p{N}_]|[-.'’]\p{N})/gu,
    "phone",
  );
  yield;

  // Prefer a complete token so a nearby word cannot become part of its plate.
  for (let i = 0; i < words.length; i++) {
    tryPlate(i, false);
  }

  for (let i = 0; i + 1 < words.length; i++) {
    tryPlate(i, true);
  }

  function nameCandidate(i: number, position: "first" | "later" | "plain" = "plain"): boolean {
    const word = words[i];
    if (!word || !available(word.start, word.end)) return false;
    if (!/^\p{L}[\p{L}\p{M}'’-]*$/u.test(word.raw)) return false;
    // Only the word right after a person cue can override the context list.
    if (isContextWord(word) && !(position === "first" && isCapitalized(word))) return false;
    if (position !== "plain") return !MANEUVER_START.test(text.slice(word.start));

    return (
      isCapitalized(word) && (!placeAt[i] || startsNameAfterCue(i)) && !fillerWords.has(word.key)
    );
  }

  // A street word that is a place only by its cue starts a name when a name-like word follows
  // it: "near Frey Smith". A suffix, landmark, street, ordinary word, vehicle model or acronym
  // after it ("near Frey Road", "near Frey KSU", "near Frey Police") keeps it a place. So does
  // a person's verb after the capitalized words: in "By Halsted Maria waved", Maria is who
  // waved, so Halsted ends the place.
  function startsNameAfterCue(i: number): boolean {
    if (!cueOnly[i] || !nameFollower(i + 1)) return false;

    let end = i + 1;
    while (end - i < 4 && nameFollower(end + 1)) end++;

    return !actsNext(end + 1);
  }

  // A person's verb at j. "and" counts only when a pronoun or a person's verb comes after it
  // ("Maria and I waved"); in "near Frey Smith and then left", Frey Smith is who was near.
  function actsNext(j: number): boolean {
    const word = words[j];
    if (!word?.spaced || !personFollowers.has(word.key)) return false;
    if (word.key !== "and") return true;

    const after = words[j + 1];
    return (
      after !== undefined &&
      after.spaced &&
      (subjectPronouns.has(after.key) || (after.key !== "and" && personFollowers.has(after.key)))
    );
  }

  function nameFollower(i: number): boolean {
    const word = words[i];

    return (
      word !== undefined &&
      word.spaced &&
      !cornerWords.has(word.key) &&
      !openingWords.has(word.key) &&
      !modelWords.has(word.key) &&
      word.raw !== word.raw.toUpperCase() &&
      nameCandidate(i)
    );
  }

  function removeName(i: number, cue: "explicit" | "capitalized" | "none" = "none"): void {
    if (!nameCandidate(i, cue === "none" ? "plain" : "first")) return;

    const next = words[i + 1];
    const hasSecond = next?.spaced && nameCandidate(i + 1, cue === "explicit" ? "later" : "plain");

    if (cue === "none" && !hasSecond) return;

    let last = hasSecond ? i + 1 : i;

    // "Maria Lopez Garcia": a name of two words, introduced or not, keeps the capitalized words
    // after it, up to four words. It stops at a place and before the corner's own words, so
    // "Maria Lopez Halsted was packed" keeps Halsted. After an introduction a lowercase word
    // counts too ("my name is Maria Lopez garcia").
    while (
      hasSecond &&
      last - i < 3 &&
      words[last + 1]?.spaced &&
      !cornerWords.has(words[last + 1].key) &&
      (nameCandidate(last + 1) || (cue === "explicit" && introducedNamePart(last + 1)))
    ) {
      last++;
    }

    remove("name", words[i].start, words[last].end);
  }

  // A word of any case that can end an introduced name. Not an ordinary word: a context word,
  // street suffix or make (all refused by nameCandidate), a person's verb, filler, opening
  // word or vehicle model, so "my name is maria lopez coming home" keeps "coming home".
  function introducedNamePart(j: number): boolean {
    const word = words[j];

    return (
      nameCandidate(j, "later") &&
      !personFollowers.has(word.key) &&
      !fillerWords.has(word.key) &&
      !openingWords.has(word.key) &&
      !modelWords.has(word.key)
    );
  }

  function sentenceStart(i: number): boolean {
    return i === 0 || /[.!?]/u.test(text.slice(words[i - 1].end, words[i].start));
  }

  // One word alone at the start of a sentence: "Jordan crossed the street." The corner's own
  // street and landmark words and ordinary nouns are left alone here ("Halsted was packed.",
  // "Traffic was bad.").
  function singleStartName(i: number): boolean {
    const word = words[i];
    const next = words[i + 1];

    return (
      nameCandidate(i) &&
      !cornerWords.has(word.key) &&
      !openingWords.has(word.key) &&
      word.raw.length > 1 &&
      word.raw !== word.raw.toUpperCase() &&
      !modelWords.has(word.key) &&
      next !== undefined &&
      next.spaced &&
      personFollowers.has(next.key)
    );
  }

  // Explicit introductions also work with lowercase speech transcripts.
  for (let i = 0; i < words.length; i++) {
    const last = phraseEnd(words, i, introductions);

    if (last !== -1 && words[last + 1]?.spaced) {
      removeName(last + 1, "explicit");
    }

    const next = words[i + 1];
    const word = words[i];
    if (word.key === "driver" && next) {
      const gap = text.slice(word.end, next.start);
      if (/^\s*,\s*$/u.test(gap)) {
        removeName(i + 1, "explicit");
      }
    }

    // These cues need a capital. "with" can also introduce the corner's own places.
    if (!next?.spaced || !isCapitalized(next)) continue;
    if (
      (word.spaced && words[i - 1].key === "my" && relations.has(word.key)) ||
      word.key === "named" ||
      word.key === "called" ||
      (word.key === "with" && !placeAt[i + 1])
    ) {
      removeName(i + 1, "capitalized");
    }

    // "with" names a companion, so a corner word after it that starts a name is a person:
    // "with Frey Smith and we crossed". The person's verb after the name that ends a place
    // after "near" or "by" does not apply here.
    if (word.key === "with" && cueOnly[i + 1] && companionAfterWith(i + 1)) {
      // The name keeps its capitalized words after the second, up to four words, by the same
      // rule as removeName ("with Frey Lee SMITH", across a line break too). It stops at a
      // person's verb, a pronoun ("WITH FREY SMITH AND WE CROSSED") or a turn in any case
      // ("with Roosevelt Smith MAKING a left").
      let last = i + 2;
      while (
        last - (i + 1) < 3 &&
        words[last + 1]?.spaced &&
        !cornerWords.has(words[last + 1].key) &&
        !personFollowers.has(words[last + 1].key) &&
        !subjectPronouns.has(words[last + 1].key) &&
        !turnAt(last + 1) &&
        nameCandidate(last + 1)
      ) {
        last++;
      }
      remove("name", words[i + 1].start, words[last].end);
    }
  }

  function sameLine(a: number, b: number): boolean {
    return !/[\n\r]/u.test(text.slice(words[a].end, words[b].start));
  }

  function maneuverAt(j: number): boolean {
    return MANEUVER_START_ANY_CASE.test(text.slice(words[j].start));
  }

  // A turn with or without a verb: "LEFT-HAND TURN", "U TURN", "MAKING A LEFT-HAND TURN".
  function turnAt(j: number): boolean {
    const word = words[j];
    if (turnWords.has(word.key)) return true;
    if (word.key === "u" && words[j + 1]?.key.startsWith("turn")) return true;
    return maneuverAt(j);
  }

  // A person's verb that a car or a thing does not take, or "and" with a pronoun after it:
  // "with Frey SMITH and we crossed", "with Barrett Horn walked". "turned", "crossed" or "was"
  // is not enough here ("A CAR WITH HALSTED PLATES CROSSED IN FRONT OF ME").
  function personOnlyNext(j: number): boolean {
    const word = words[j];
    if (!word?.spaced) return false;
    if (word.key === "and") {
      const after = words[j + 1];
      return after !== undefined && after.spaced && subjectPronouns.has(after.key);
    }
    return companionVerbs.has(word.key);
  }

  // The corner word at j, after "with", starts a companion's name when a name-like word follows
  // it on the same line ("with Frey Smith", "with Halsted Grace crossed"). Any other capitalized
  // word, in capitals, an opening word, a model or a context word ("with Frey SMITH", "with
  // Barrett Horn", "with Roosevelt Sierra", "with Roosevelt Green"), counts only before a verb
  // only a person takes. A pronoun, a contraction like "I've", a street suffix, a plate cue, a
  // turn, or a word with no such verb after it ("with UIC Police decals", "WITH HALSTED PLATES
  // CROSSED") keeps the place.
  function companionAfterWith(j: number): boolean {
    const second = words[j + 1];
    if (second === undefined || !second.spaced || !sameLine(j, j + 1)) return false;
    if (nameFollower(j + 1)) return true;

    return (
      available(second.start, second.end) &&
      /^\p{L}[\p{L}\p{M}'’-]*$/u.test(second.raw) &&
      isCapitalized(second) &&
      !cornerWords.has(second.key) &&
      !streetSuffixes.has(second.key) &&
      !fillerWords.has(second.key) &&
      !plateCues.has(second.key) &&
      !subjectPronouns.has(second.key) &&
      second.key !== "it" &&
      !/^i'/u.test(second.key) &&
      !personFollowers.has(second.key) &&
      !maneuverAt(j + 1) &&
      personOnlyNext(j + 2)
    );
  }

  // An unintroduced name needs two capitalized words, or one at the start of a sentence
  // with a person's verb after it. The corner's places and ordinary words never count.
  for (let i = 0; i < words.length; i++) {
    if (!sentenceStart(i)) {
      removeName(i);
    } else if (nameCandidate(i)) {
      if (words[i + 1]?.spaced && nameCandidate(i + 1)) {
        removeName(i);
      } else if (singleStartName(i)) {
        remove("name", words[i].start, words[i].end);
      }
    }
  }

  // "Sunday Court", "Friday Way": a Title-case suffix keeps the Title-case word before it from
  // the day rules only. Names, plates and phones are already out.
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    const previous = words[i - 1];
    if (!word.spaced || !titleSuffixes.has(word.key) || !TITLE_CASE.test(word.raw)) continue;
    if (TITLE_CASE.test(previous.raw) && available(previous.start, word.end)) {
      occupied.fill(1, previous.start, word.end);
    }
  }

  // Days and times of day, after names (see daysAndTimesOfDay).
  for (const pattern of daysAndTimesOfDay) {
    scan(pattern, "time");
    yield;
  }
  for (const pattern of capitalMonthDates) {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined || !/\b(?:May|Mar)/u.test(match[0])) continue;
      remove("time", match.index, match.index + match[0].length);
    }
    yield;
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

/** Takes names, plates, phone numbers, days and times out of what a person said. */
export function scrub(text: string, opts?: ScrubOptions): Scrubbed {
  const steps = scrubSteps(text, opts);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

const MAX_PASSES = 5;

/**
 * The words to store or show: the scrub run again until a pass removes nothing more. A label
 * can split a word that hid a match, so one pass is not always the last: in "at 8:42-my name
 * is maria lopez" the first pass leaves the name ("42-my" reads as one word) and the second
 * finds it. Mixed tellings needed two passes at most; after MAX_PASSES the last result stays.
 */
export function scrubKept(text: string, opts?: ScrubOptions): string {
  let kept = scrub(text, opts).kept;
  for (let pass = 1; pass < MAX_PASSES; pass++) {
    const again = scrub(kept, opts).kept;
    if (again === kept) break;
    kept = again;
  }
  return kept;
}

import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS, cornerLexicon } from "./corners";
import { parseFinal } from "./grammar";
import { FAULT_PHRASES, scrub, scrubKept, VEHICLE_MAKES, VEHICLE_MODELS } from "./scrub";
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
  // A plate cue word makes a number alone enough, and reaches past a few filler words.
  ["plate", "The plate was 1234567.", "The [plate].", "plate was 1234567"],
  ["plate", "plate number 1234567", "[plate]", "plate number 1234567"],
  ["plate", "my license plate is 1234567", "my [plate]", "license plate is 1234567"],
  ["plate", "the tag was 482 9915", "the [plate]", "tag was 482 9915"],
  ["plate", "Tag: 48291", "[plate]", "Tag: 48291"],
  // After a cue, the longest run of groups that fits a plate (8 letters and digits at most).
  ["plate", "The plate was 12345 67.", "The [plate].", "plate was 12345 67"],
  ["plate", "plate ABC 12 34", "[plate]", "plate ABC 12 34"],
  ["plate", "plate abc 1234", "[plate]", "plate abc 1234"],
  ["plate", "my plate is 1 2 3 4 5 6 7", "my [plate]", "plate is 1 2 3 4 5 6 7"],
  ["plate", "the tag was KJH-48 21 and", "the [plate] and", "tag was KJH-48 21"],
  ["plate", "plate 1234 5678 9", "[plate] 9", "plate 1234 5678"],
  // A short lowercase group counts between groups with digits.
  ["plate", "The plate was 12 xy 34.", "The [plate].", "plate was 12 xy 34"],
  ["plate", "plate 12 AB xy 34", "[plate]", "plate 12 AB xy 34"],
  ["plate", "plate 4 xy 5 zz 6", "[plate]", "plate 4 xy 5 zz 6"],
  // Words after the digits are not groups: lowercase, context words and fillers.
  ["plate", "plate 48291 big dent", "[plate] big dent", "plate 48291"],
  ["plate", "plate 48291 ab", "[plate] ab", "plate 48291"],
  ["plate", "the plate was 48291 I think", "the [plate] I think", "plate was 48291"],
  ["plate", "plate ABC12 OK", "[plate] OK", "plate ABC12"],

  ["phone", "call 404-555-0182", "call [phone]", "404-555-0182"],
  ["phone", "call (404) 555 0182", "call [phone]", "(404) 555 0182"],
  ["phone", "call 4045550182", "call [phone]", "4045550182"],
  ["phone", "call +1 404 555 0182", "call [phone]", "+1 404 555 0182"],
  ["phone", "call 404.555.0182", "call [phone]", "404.555.0182"],
  ["phone", "call (404)555-0182", "call [phone]", "(404)555-0182"],
  // Seven-digit local numbers, said without an area code.
  ["phone", "Call 555-0142.", "Call [phone].", "555-0142"],
  ["phone", "call 555 0142", "call [phone]", "555 0142"],
  ["phone", "call 555.0142", "call [phone]", "555.0142"],
  // Seven digits run together are a phone too, unless a plate cue claims them first.
  ["phone", "Call 5550142.", "Call [phone].", "5550142"],
  ["phone", "1234567", "[phone]", "1234567"],
  ["plate", "my tag is 5550142", "my [plate]", "tag is 5550142"],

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
  // Spoken times. A part of day ("in the morning", "tonight") only marks the number as a
  // time; it is as coarse as "Monday morning", so it stays.
  ["time", "It happened at seven thirty.", "It happened at [time].", "seven thirty"],
  ["time", "at seven fifteen", "at [time]", "seven fifteen"],
  ["time", "at seven forty-five", "at [time]", "seven forty-five"],
  ["time", "at ten oh five", "at [time]", "ten oh five"],
  ["time", "around seven o'clock", "around [time]", "seven o'clock"],
  ["time", "around 7 o’clock", "around [time]", "7 o’clock"],
  ["time", "at eight pm", "at [time]", "eight pm"],
  ["time", "at Nine AM", "at [time]", "Nine AM"],
  ["time", "at seven thirty pm", "at [time]", "seven thirty pm"],
  ["time", "at sevenish", "at [time]", "sevenish"],
  ["time", "at seven-ish", "at [time]", "seven-ish"],
  ["time", "half past seven", "[time]", "half past seven"],
  ["time", "a quarter to eight", "a [time]", "quarter to eight"],
  ["time", "at quarter past seven", "at [time]", "quarter past seven"],
  // Minutes past or to an hour, and "zero" said for "oh".
  ["time", "It happened at twenty past seven.", "It happened at [time].", "twenty past seven"],
  ["time", "It happened at seven zero five.", "It happened at [time].", "seven zero five"],
  ["time", "at five past six", "at [time]", "five past six"],
  ["time", "at 10 past 7", "at [time]", "10 past 7"],
  ["time", "around twenty-five to nine", "around [time]", "twenty-five to nine"],
  ["time", "at ten to seven I was walking", "at [time] I was walking", "ten to seven"],
  // After at, about or around, a place word after the time also ends its clause.
  [
    "time",
    "It happened at twenty to seven on Frey Road.",
    "It happened at [time] on Frey Road.",
    "twenty to seven",
  ],
  ["time", "about ten to six near the corner", "about [time] near the corner", "ten to six"],
  [
    "time",
    "around five to eight crossing Halsted",
    "around [time] crossing Halsted",
    "five to eight",
  ],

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
  // A capitalized pair at the start of a sentence is a name too.
  ["name", "Jordan Lee crossed the street.", "[name] crossed the street.", "Jordan Lee"],
  ["name", "Tom Baker turned left", "[name] turned left", "Tom Baker"],
  ["name", "I stopped. Tom Baker turned left", "I stopped. [name] turned left", "Tom Baker"],
  ["name", "Okay. Maria Lopez was there", "Okay. [name] was there", "Maria Lopez"],
  // A third capitalized word stays with the name it follows.
  ["name", "I saw Maria Lopez Garcia", "I saw [name]", "Maria Lopez Garcia"],
  ["name", "Maria Lopez Garcia crossed", "[name] crossed", "Maria Lopez Garcia"],
  // So does it after an introduction.
  ["name", "My name is Maria Lopez Garcia.", "My name is [name].", "Maria Lopez Garcia"],
  ["name", "I'm Dev Patel Kumar and I bike", "I'm [name] and I bike", "Dev Patel Kumar"],
  ["name", "my friend Jordan Lee Smith waved", "my friend [name] waved", "Jordan Lee Smith"],
  // After an introduction, a lowercase word joins the name too.
  ["name", "My name is Maria Lopez garcia.", "My name is [name].", "Maria Lopez garcia"],
  ["name", "my name is maria lopez garcia", "my name is [name]", "maria lopez garcia"],
  // An ordinary first word of a sentence is not part of the name after it.
  ["name", "Dude Maria Lopez crossed", "Dude [name] crossed", "Maria Lopez"],
  // An ordinary noun ("Rain", "Mom") is skipped only as the lone word opening a sentence.
  ["name", "I saw Rain Lee crossing.", "I saw [name] crossing.", "Rain Lee"],
  ["name", "Rain Lee crossed the street.", "[name] crossed the street.", "Rain Lee"],
  ["name", "I yelled at Grandma Rose", "I yelled at [name]", "Grandma Rose"],
  // One word that starts a sentence is a name when a person's verb follows it.
  ["name", "Jordan crossed the street.", "[name] crossed the street.", "Jordan"],
  ["name", "I yelled. Maria was walking", "I yelled. [name] was walking", "Maria"],
  ["name", "Jordan and I were crossing", "[name] and I were crossing", "Jordan"],
  // A name that ends in "ing", and ordinary past-tense verbs after a name.
  ["name", "Ming was walking.", "[name] was walking.", "Ming"],
  ["name", "Irving crossed first.", "[name] crossed first.", "Irving"],
  ["name", "Jordan called for help.", "[name] called for help.", "Jordan"],
  ["name", "Maria honked twice.", "[name] honked twice.", "Maria"],
  ["name", "Dev drove off.", "[name] drove off.", "Dev"],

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
  // Digits alone, with no plate cue, are not a plate (seven of them are a phone, above).
  ["plate", "123456"],
  ["plate", "a truck on Route 41"],
  ["plate", "the plate was bent"],
  ["plate", "the license plate fell off"],
  ["plate", "bus number 12345"],
  ["plate", "plate 1234"],
  ["plate", "the plate was 12 and 34"],
  ["plate", "the plate was 12 or so"],
  ["phone", "404-555"],
  ["phone", "404555018"],
  ["phone", "40455501822"],
  ["phone", "1234 5678"],
  ["phone", "555-01423"],
  ["phone", "55501423"],
  ["phone", "AB5550142"],
  ["time", "seven cars ran the light"],
  ["time", "two of them"],
  ["time", "two thirty-year-olds"],
  ["time", "I saw seven yesterday"],
  // The month and a day said relative to the telling stay: the page already shows the month.
  ["time", "it was in December"],
  ["time", "back in December 2026"],
  ["time", "I saw it yesterday"],
  ["time", "today a car ran the light"],
  ["time", "the other day"],
  // An ordinal that counts or ranks, not a date.
  ["time", "the third car ran the light"],
  ["time", "the 2nd car stopped"],
  ["time", "I was on the 3rd lane"],
  ["time", "I may first turn left"],
  ["time", "looked at seven cars"],
  // Counts that look like "ten to seven".
  ["time", "two to three cars ran the light"],
  ["time", "there were two to three, maybe more"],
  ["time", "like five to six cars were there"],
  ["time", "it was one to two blocks away"],
  // A place word ends the clause only after at, about or around.
  ["time", "like five to six on the sidewalk"],
  ["time", "two to three on the corner"],
  ["time", "it was two to three in the crosswalk"],
  ["time", "I looked at two to three intersections"],
  ["time", "I drove past seven cars"],
  ["time", "25:99"],
  ["time", "December"],
  ["name", "I'm walking"],
  ["name", "I am driving"],
  ["name", "my friend is crossing"],
  ["name", "I saw Jordan"],
  ["name", "I saw Frey Road"],
  ["name", "I was on Martin Luther King Boulevard"],
  // Ordinary first words of a sentence.
  ["name", "Literally almost hit me."],
  ["name", "Yeah, I was walking"],
  ["name", "Okay Halsted was packed."],
  ["name", "Traffic was bad. Somebody honked."],
  ["name", "Rain was coming down. Police said nothing."],
  ["name", "We crossed. Um Bro Maria waved."],
  ["name", "UIC kids were crossing"],
  ["name", "Walking was scary"],
  // An "-ing" word or ordinary noun opening a sentence before a person's verb.
  ["name", "Running was hard."],
  ["name", "Waiting was the worst part."],
  ["name", "Merging was a mess. Honking was constant."],
  ["name", "Anything was better than that."],
  ["name", "Horns honked. Ambulances drove past."],
  ["name", "Neighbors called the police."],
  ["name", "Camry was speeding"],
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

function lexiconOf(slug: string) {
  const lexicon = cornerLexicon(slug);
  if (!lexicon) throw new Error(`no lexicon for ${slug}`);
  return lexicon;
}

// Street and landmark words of the corner the account is about, used as places there.
const placeCases: [slug: string, input: string][] = [
  ["chi-halsted-roosevelt", "Halsted was packed."],
  ["chi-halsted-roosevelt", "We crossed Halsted Roosevelt on foot"],
  ["ga-chastain-frey", "at Chastain and Frey Lighter ran the red"],
  ["ga-chastain-frey", "I was on Frey Road"],
  ["ga-chastain-frey", "I crossed Chastain Frey near Barrett Lakes"],
  ["ga-chastain-frey", "Kennesaw State traffic was bad"],
  ["ga-chastain-frey", "Barrett Lakes was backed up"],
  ["nyc-atlantic-flatbush", "Barclays Center was packed."],
  ["nyc-atlantic-flatbush", "By Barclays Center at Atlantic and Flatbush"],
  ["nyc-atlantic-flatbush", "Atlantic Flatbush was a mess"],
  ["ga-frey-skipspann", "Skip Spann was backed up at Frey"],
  ["ga-frey-skipspann", "I crossed Skip Spann near KSU"],
  // A street word after a place cue stays a place when a suffix, landmark or ordinary word
  // follows it, or when it is named with the other street ("Chastain and Frey").
  ["ga-chastain-frey", "I waited near Frey Road"],
  ["ga-chastain-frey", "I waited near Frey KSU was packed"],
  ["ga-chastain-frey", "I waited near Frey Police were there"],
  ["ga-chastain-frey", "I waited near Frey Camry drivers"],
  ["ga-chastain-frey", "I waited near Frey Construction crews"],
  ["ga-chastain-frey", "I waited near Frey UPS trucks"],
  ["nyc-atlantic-flatbush", "I waited on Atlantic Barclays was packed"],
  ["ga-chastain-frey", "I waited at Chastain and Frey and then left."],
];

// A person's name that shares a word with a street: only the corner's own words used as a
// place are kept, so the name goes everywhere else.
const nameWithPlaceWordCases: [slug: string | undefined, input: string, expected: string][] = [
  ["chi-halsted-roosevelt", "Mike Frey crossed the street.", "[name] crossed the street."],
  ["ga-chastain-frey", "Mike Frey crossed Frey Road", "[name] crossed Frey Road"],
  ["ga-chastain-frey", "Mike Frey crossed the street.", "[name] crossed the street."],
  ["chi-halsted-roosevelt", "I saw Jordan Roosevelt crossing", "I saw [name] crossing"],
  ["nyc-atlantic-flatbush", "Lee Atlantic was there", "[name] was there"],
  ["nyc-atlantic-flatbush", "I yelled at Mike Frey", "I yelled at [name]"],
  // "near" marks a place, but Frey is not a street at Chicago, so this is a person.
  ["chi-halsted-roosevelt", "I waited near Frey Smith", "I waited near [name]"],
  // At its own corner too: a place cue does not protect a street word that starts a name.
  ["ga-chastain-frey", "I waited near Frey Smith.", "I waited near [name]."],
  ["ga-chastain-frey", "I yelled at Chastain Lopez.", "I yelled at [name]."],
  // A person's verb after the capitalized words makes them who acted, so the street stays.
  ["ga-chastain-frey", "By Frey Maria Lopez waved", "By Frey [name] waved"],
  // "and" with no pronoun or person's verb after it does not mark a subject.
  [
    "ga-chastain-frey",
    "I waited near Frey Smith and then left.",
    "I waited near [name] and then left.",
  ],
  // Named with the other street, it is a place whatever follows (a heard fixture sentence).
  [
    "ga-chastain-frey",
    "But the Chastain and Frey Lighter Camry ran the red",
    "But the Chastain and Frey [name] ran the red",
  ],
  [undefined, "I saw Mike Frey", "I saw [name]"],
  [undefined, "Barclays Center was packed.", "[name] was packed."],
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

  // Words that are shown on the corner say the month at most: a day, a date or a time of day
  // with the month and the corner can point to one person.
  it.each([
    ["on Monday at noon", "on [time] at [time]"],
    ["on the 17th of December at noon", "on [time] at [time]"],
    ["on the seventeenth of December", "on [time]"],
    ["December the 17th", "[time]"],
    ["on December seventeenth", "on [time]"],
    ["on the 17th, a car turned left", "on [time], a car turned left"],
    ["on Sundays the light is short", "on [time] the light is short"],
    ["Monday morning", "[time]"],
    ["Friday night", "[time]"],
    ["at noon", "at [time]"],
    ["at midnight", "at [time]"],
    ["at night", "at [time]"],
    ["this evening", "[time]"],
    ["early in the morning", "[time]"],
    ["it was seven in the morning", "it was [time] in the [time]"],
    ["about ten after six in the morning", "about [time] in the [time]"],
    ["like nine at night", "like [time] at [time]"],
    ["at 7 in the morning", "at [time] in the [time]"],
    ["at seven tonight", "at [time] [time]"],
    ["around six last night", "around [time] [time]"],
    ["at 8", "at [time]"],
    ["at seven", "at [time]"],
    ["about 6, I was walking", "about [time], I was walking"],
    ["no one at night stops here", "no one at [time] stops here"],
    ["every one in the morning", "every one in the [time]"],
    ["Route 1 at night", "Route 1 at [time]"],
    // Short, possessive and joined weekdays, and a date with no month.
    ["on Mon.", "on [time]."],
    ["last Tues", "last [time]"],
    ["on Sat, a car", "on [time], a car"],
    ["last Wed", "last [time]"],
    ["on Friday's commute", "on [time] commute"],
    ["Friday-night", "[time]"],
    ["Friday-Dec 3", "[time]-[time]"],
    ["Monday-June 3", "[time]-[time]"],
    ["it was the 3rd", "it was [time]"],
    ["on the third", "on [time]"],
    ["on the 3rd near Halsted", "on [time] near Halsted"],
    ["on the 3rd or 4th, at noon", "on [time], at [time]"],
    ["on Monday the 3rd", "on [time]"],
    ["on the morning of the 3rd", "on the [time] of [time]"],
    ["the 3rd.", "[time]."],
    ["3rd December", "[time]"],
    ["17 December", "[time]"],
    ["May first", "[time]"],
    ["March the third", "[time]"],
    ["on 3 May", "on [time]"],
    ["December twenty five", "[time]"],
    ["on 17/12", "on [time]"],
    ["on 12-17-2026", "on [time]"],
    ["on 17.12.2026", "on [time]"],
    ["on christmas eve", "on [time]"],
    ["on thanksgiving", "on [time]"],
    ["on new year's eve", "on [time]"],
    // Clock times written other ways.
    ["at 19h", "at [time]"],
    ["at 17.30", "at [time]"],
    ["at 7.30", "at [time]"],
    ["at 7.30am", "at [time]"],
    ["5:30ish", "[time]"],
    ["at 5:30ish", "at [time]"],
    ["at 7o'clock", "at [time]"],
    ["at 7 o  clock", "at [time]"],
    ["at 0730", "at [time]"],
    ["at 7 p m", "at [time]"],
    ["at 7 a car turned", "at [time] a car turned"],
    ["at 7 on Tuesday", "at [time] on [time]"],
    ["at seven on Halsted", "at [time] on Halsted"],
    ["at seven-thirty", "at [time]"],
    ["half seven", "[time]"],
    ["after seven", "after [time]"],
    ["10 minutes past 7", "[time]"],
    ["at 7 or 8", "at [time]"],
    ["between 7 and 8, a car", "between [time], a car"],
    ["at 7 or so", "at [time] or so"],
    // Times of day said other ways.
    ["rush hour", "[time]"],
    ["after school", "[time]"],
    ["at dawn", "at [time]"],
    ["at dusk", "at [time]"],
    ["at sunrise", "at [time]"],
    ["at sunset", "at [time]"],
    ["after dark", "[time]"],
    ["at lunchtime", "at [time]"],
    ["at lunch", "at [time]"],
    ["nighttime", "[time]"],
    ["daytime", "[time]"],
    ["mid-morning", "[time]"],
    ["late-night", "[time]"],
    ["during the day", "[time]"],
    // A time word before an ordinary "road", "street" or "lane" is not a street name.
    ["at 19:30 road work started", "at [time] road work started"],
    ["at 7:30 street lights came on", "at [time] street lights came on"],
    ["on Friday road work started", "on [time] road work started"],
    ["at night street lights were out", "at [time] street lights were out"],
    ["Monday morning lane closures", "[time] lane closures"],
    // A day of the month with no month: with the month shown, it is the exact day.
    ["The 17th was cold", "[time] was cold"],
    ["it happened the seventeenth, a car", "it happened [time], a car"],
    ["on the 3rd of the month a car", "on [time] a car"],
    ["on 12-17", "on [time]"],
    ["on 12.17", "on [time]"],
    ["on 17.12 a car", "on [time] a car"],
    ["On 12.17 I turned left.", "On [time] I turned left."],
    ["this Sun morning a car turned", "this [time] a car turned"],
    ["on 17th a car turned", "on [time] a car turned"],
    ["on the 17 a car turned", "on [time] a car turned"],
    ["I was walking on the 17 when a car turned", "I was walking on [time] when a car turned"],
    ["at 5p", "at [time]"],
    ["at 5p we left", "at [time] we left"],
    ["on may fifth when a car", "on [time] when a car"],
    ["on march third a truck", "on [time] a truck"],
    ["it was may the fourth and", "it was [time] and"],
    ["on Xmas eve", "on [time]"],
    ["on St. Patrick's Day", "on St. [time]"],
    ["on Cinco de Mayo", "on [time]"],
    ["on MLK Day", "on [time]"],
    ["on Presidents Day", "on [time]"],
    // Clock times and times of day said still other ways.
    ["around 730", "around [time]"],
    ["around 7 15", "around [time]"],
    ["around 730 in the morning", "around [time] in the [time]"],
    ["at 730 pm", "at [time]"],
    ["at twenty two fifteen", "at [time]"],
    ["5 or 6 pm", "[time]"],
    ["quarter of seven", "[time]"],
    ["at twenty of six", "at [time]"],
    ["around seven thirty-ish", "around [time]"],
    ["noonish", "[time]"],
    ["during my lunch hour", "during my [time]"],
    ["Sat night", "[time]"],
    ["Wed night", "[time]"],
    ["seven at night", "[time] at [time]"],
    ["at nineteen thirty", "at [time]"],
    ["at eighteen hundred", "at [time]"],
    ["in the wee hours", "[time]"],
    ["early a.m.", "[time]"],
    ["in the a.m.", "[time]"],
  ])("removes the day or time in %s", (input, expected) => {
    const { kept, removed } = scrub(input);
    expect(kept).toBe(expected);
    expect(removed.every((r) => r.kind === "time")).toBe(true);
    // Scrubbing the kept words again finds nothing more.
    expect(scrub(kept).kept).toBe(kept);
  });

  // A day or time rule never takes words that tell the story: a street named for a day, a
  // month used as a verb, a rank, a speed or a count.
  it.each([
    "I crossed Sunday Court",
    "I turned onto Friday Way",
    "I turned left on Monday Street",
    "I turned on May Avenue",
    "I turned on March Drive",
    "I turned left on Sunset Boulevard",
    "we march first",
    "a second later",
    "I had to stop on the 3rd and final lane",
    "on the 3rd and last car",
    "I was on the third floor",
    "I was the 3rd in line",
    "I was doing about 10-12 mph",
    "I was going about ten or twelve mph",
    "we were going at 7.5 mph",
    "I was looking at one, then the other",
    "I looked at 2 or 3 cars",
    "the sun was in my eyes",
    "I sat at the light",
    "since 2020 the light has been short",
    "The third car hit me",
    "on 3rd and Main",
    "this sun was bright",
    "sunset blvd was busy",
    "there were about two or so cars",
    "he was doing about ten when he hit the bike",
    "we drove past two and then turned",
    "I turned left on 3rd, then right on 4th.",
    "I was walking on 17th when a car turned.",
  ])("keeps the story's words in %s", (input) => {
    expect(scrub(input)).toEqual({ kept: input, removed: [] });
  });

  // The day and time rules run after names, so a day word next to a name never splits it and
  // leaves part of the name behind. Each output is the one the scrub gave before those rules.
  it.each([
    ["On Fridays Jordan crossed", "On [name] crossed"],
    ["At Midday Jordan turned left", "At [name] turned left"],
    ["My friend Sunday Smith was walking", "My friend [name] was walking"],
  ])("removes the whole name next to a day word in %s", (input, expected) => {
    expect(scrub(input).kept).toBe(expected);
  });

  // "Way", "Court" and the other title suffixes are also ordinary words and surnames. They
  // shield a day word only after the name, plate and phone rules have run, so they never keep
  // one of those, in ALL CAPS or not. Names, plates and phones come out as the base scrub took
  // them.
  it.each([
    ["MY NAME IS ANA WAY", "MY NAME IS [name]"],
    ["my friend Gerard Way crossed on Frey", "my friend [name] crossed on Frey"],
    ["Margaret Court was walking on Frey", "[name] was walking on Frey"],
    ["HIS PLATE WAS KJH4821 WAY TOO FAST", "HIS [plate] [name] FAST"],
    ["CALL ME AT 404-555-0142 WAY LATER", "CALL ME AT [phone] [name]"],
    ["ON DECEMBER 17TH WAY TOO FAST", "ON [time] [name] FAST"],
    ["at 7:30 Way too fast a car turned", "at [time] Way too fast a car turned"],
    ["with Sunday Adams Sunday Court we crossed", "with [name] Sunday Court we crossed"],
    ["IT WAS FRIDAY WAY.", "IT WAS [time] WAY."],
  ])("removes what a title suffix stands next to in %s", (input, expected) => {
    expect(scrub(input).kept).toBe(expected);
    expect(scrubKept(input)).toBe(expected);
  });

  // A surname that is also an hour goes with its name, and a plate that starts like a clock
  // time stays whole: each comes out as the base scrub took it.
  it.each([
    ["I saw Anna Six at night.", "I saw [name] at [time]."],
    ["I saw John Ten at night.", "I saw [name] at [time]."],
    ["I saw Jordan Nine in the morning.", "I saw [name] in the [time]."],
    ["I was looking at 5P-0123 on the plate.", "I was looking at [plate] on the plate."],
    ["I was looking at 5P 0123 on the plate.", "I was looking at [plate] on the plate."],
    ["I was looking at 5P KJH on the plate.", "I was looking at [plate] on the plate."],
    ["on 12.17-my name is maria lopez", "on [time]-my name is [name]"],
  ])("removes the name or plate a time rule stands next to in %s", (input, expected) => {
    expect(scrubKept(input)).toBe(expected);
  });

  // "at 730" is a clock time run together, but "at 555.0142" is a phone: a run-together time
  // never ends at a point with more digits after it.
  it("keeps a phone whole when its first digits could read as a clock time", () => {
    expect(scrub("text me at 555.0142").kept).toBe("text me at [phone]");
    expect(scrub("Call me at 555. 0142.").kept).toBe("Call me at [phone].");
    expect(scrub("at 730. A car turned").kept).toBe("at [time]. A car turned");
  });

  // One pass can leave a name a removal label uncovers: "42-my" reads as one word, so the
  // introduction only shows once "8:42" is a label. The stored and shown words take every pass.
  it("scrubs until nothing more comes out, so a name a label uncovers is removed too", () => {
    const input = "at 8:42-my name is maria lopez yeah";
    expect(scrub(input).kept).toContain("maria lopez");
    const kept = scrubKept(input);
    expect(kept).toBe("at [time]-my name is [name] yeah");
    expect(scrubKept(kept)).toBe(kept);
  });

  it.each(negativeCases)("keeps the %s lookalike %s", (_kind, input) => {
    expect(scrub(input)).toEqual({ kept: input, removed: [] });
  });

  it.each(placeCases)("keeps the %s street or landmark in %s", (slug, input) => {
    expect(scrub(input, { corner: lexiconOf(slug) })).toEqual({ kept: input, removed: [] });
  });

  it.each(nameWithPlaceWordCases)("at %s removes the name in %s", (slug, input, expected) => {
    const corner = slug === undefined ? undefined : lexiconOf(slug);

    expect(scrub(input, { corner }).kept).toBe(expected);
  });

  // The coordinator's review examples, word for word.
  it("removes a name that shares a word with another corner's street", () => {
    const input = "Mike Frey crossed the street.";

    expect(scrub(input, { corner: lexiconOf("chi-halsted-roosevelt") })).toEqual({
      kept: "[name] crossed the street.",
      removed: [{ kind: "name", span: [0, 9] }],
    });
  });

  it("keeps the corner's own street used as a place", () => {
    const input = "I was on Frey Road";

    expect(scrub(input, { corner: lexiconOf("ga-chastain-frey") })).toEqual({
      kept: input,
      removed: [],
    });
  });

  it("removes a name and keeps the same word used as the corner's street", () => {
    const input = "Mike Frey crossed Frey Road";

    expect(scrub(input, { corner: lexiconOf("ga-chastain-frey") })).toEqual({
      kept: "[name] crossed Frey Road",
      removed: [{ kind: "name", span: [0, 9] }],
    });
  });

  it.each([
    ["Halsted", "chi-halsted-roosevelt"],
    ["Roosevelt", "chi-halsted-roosevelt"],
    ["UIC", "chi-halsted-roosevelt"],
    ["Frey", "ga-chastain-frey"],
    ["Chastain", "ga-chastain-frey"],
    ["KSU", "ga-chastain-frey"],
    ["Atlantic", "nyc-atlantic-flatbush"],
    ["Flatbush", "nyc-atlantic-flatbush"],
    ["Barclays", "nyc-atlantic-flatbush"],
    ["So", "chi-halsted-roosevelt"],
    ["Crossing", "chi-halsted-roosevelt"],
    ["This", "chi-halsted-roosevelt"],
    ["Um", "chi-halsted-roosevelt"],
    ["Bro", "chi-halsted-roosevelt"],
    ["I", "chi-halsted-roosevelt"],
  ])("never removes %s at %s at the start of a sentence or as a place", (word, slug) => {
    const input = `${word} was right there. We crossed at ${word} today. By ${word} Maria waved.`;

    expect(scrub(input, { corner: lexiconOf(slug) })).toEqual({ kept: input, removed: [] });
  });

  it("keeps a turn verb after an introduction, so the words still say how they moved", () => {
    for (const input of [
      "I'm making a left onto Halsted and a car almost hit me",
      "I am taking a right onto Roosevelt when a bus nearly hit me",
      "My friend made a left onto Halsted and a truck almost hit us",
      "The driver, making a left onto Halsted, almost hit me",
      "I'm heading straight on Roosevelt and a van cut me off",
      "my friend took a right onto roosevelt and a car almost hit us",
      "I'm coming through on Roosevelt when a car ran the red",
    ]) {
      expect(scrub(input).removed, input).toEqual([]);
    }
  });

  it("still removes a name after an introduction, even one spelled like a verb", () => {
    expect(scrub("My friend Dana made a left onto Halsted").kept).toBe(
      "My friend [name] made a left onto Halsted",
    );
    expect(scrub("My friend Hung made a left onto Halsted").kept).toBe(
      "My friend [name] made a left onto Halsted",
    );
    expect(scrub("I'm Cruise and a car ran the red").kept).toBe("I'm [name] and a car ran the red");
    // Lowercase speech: only the introduction marks these as names.
    expect(scrub("my friend head leftwich made a left onto halsted").kept).toBe(
      "my friend [name] made a left onto halsted",
    );
    expect(scrub("i'm cruise lightman and a car ran the red").kept).toBe(
      "i'm [name] and a car ran the red",
    );
    expect(scrub("Tom Cruise ran the red on Halsted").kept).toBe("[name] ran the red on Halsted");
    expect(scrub("A car hit Sam Head on Halsted").kept).toBe("A car hit [name] on Halsted");
    // A capitalized direction is part of a name, not how they moved.
    expect(scrub("My friend Rolls Right made a left onto Halsted").kept).not.toMatch(/Rolls/);
  });

  // The three examples from the second-model review, word for word.
  it("removes a name that starts a sentence", () => {
    expect(scrub("Jordan Lee crossed the street.")).toEqual({
      kept: "[name] crossed the street.",
      removed: [{ kind: "name", span: [0, 10] }],
    });
  });

  it("removes a plate made only of digits when a plate word is near it", () => {
    expect(scrub("The plate was 1234567.")).toEqual({
      kept: "The [plate].",
      removed: [{ kind: "plate", span: [4, 21] }],
    });
  });

  it("removes a local phone number and a spoken time", () => {
    const input = "Call 555-0142. It happened at seven thirty.";
    const { kept, removed } = scrub(input);

    expect(kept).toBe("Call [phone]. It happened at [time].");
    expect(removed.map(({ kind, span }) => [kind, input.slice(...span)])).toEqual([
      ["phone", "555-0142"],
      ["time", "seven thirty"],
    ]);
  });

  // Examples from the second review of the scrub, word for word, as [kind, removed text].
  function removedText(input: string, opts?: Parameters<typeof scrub>[1]) {
    const { kept, removed } = scrub(input, opts);
    return { kept, removed: removed.map(({ kind, span }) => [kind, input.slice(...span)]) };
  }

  // Test data for names that sound like ordinary words or directions.
  it.each([
    ["my friend Will was crossing", "Will"],
    ["my friend Ran across Roosevelt", "Ran"],
    ["my friend Ran through the light", "Ran"],
    ["my friend Hung a right", "Hung"],
    ["my name is Right", "Right"],
    ["I'm Light", "Light"],
    ["I am Park", "Park"],
    ["the driver, Green, stopped", "Green"],
    ["I was walking with Grace on Halsted", "Grace"],
    ["I was walking with Park nearby", "Park"],
    ["I was walking with Frey", "Frey"],
    ["I was walking with Grace Lee on Halsted", "Grace Lee"],
  ])("removes only the introduced name in %s", (input, name) => {
    expect(removedText(input, { corner: lexiconOf("chi-halsted-roosevelt") })).toEqual({
      kept: input.replace(name, "[name]"),
      removed: [["name", name]],
    });
  });

  it.each([
    "my roommate",
    "my mom",
    "my dad",
    "my brother",
    "my sister",
    "my kid",
    "my son",
    "my daughter",
    "my wife",
    "my husband",
    "my partner",
    "named",
    "called",
  ])("removes a capitalized context word after %s", (cue) => {
    expect(removedText(`${cue} Park crossed`)).toEqual({
      kept: `${cue} [name] crossed`,
      removed: [["name", "Park"]],
    });
  });

  it.each([
    "I will turn left onto Halsted",
    "i'm making a left onto Halsted",
    "my friend ran through the light",
    "my friend hung a right",
    "my mom ran across Roosevelt",
    "I called for help",
    "I was walking with my dog on Halsted",
    "I was walking with grace on Halsted",
    "I was walking with, Grace on Halsted",
    "a car with Halsted plates",
    "a bus with UIC signs",
    "a car with UIC Police decals",
  ])("keeps the words and corner places in %s", (input) => {
    expect(scrub(input, { corner: lexiconOf("chi-halsted-roosevelt") })).toEqual({
      kept: input,
      removed: [],
    });
  });

  // Test data: a companion's name after "with" that starts with the corner's own word.
  it.each([
    [
      "ga-chastain-frey",
      "with Frey Smith and we crossed when a car turning left almost hit me",
      "Frey Smith",
    ],
    [
      "chi-halsted-roosevelt",
      "with Halsted Grace crossed when a car turning left onto Roosevelt almost hit me",
      "Halsted Grace",
    ],
    ["chi-halsted-roosevelt", "with Roosevelt June and I turned left", "Roosevelt June"],
    [
      "nyc-atlantic-flatbush",
      "with Atlantic Rose and we crossed when a car turning left almost hit me",
      "Atlantic Rose",
    ],
    ["nyc-atlantic-flatbush", "with Flatbush Mark and she turned left", "Flatbush Mark"],
    [
      "chi-halsted-roosevelt",
      "with UIC Smith and we crossed when a car turning left almost hit me",
      "UIC Smith",
    ],
    [
      "ga-chastain-frey",
      "with KSU Smith and we crossed when a car turning left onto Chastain almost hit me",
      "KSU Smith",
    ],
    // A third word stays with the name, whatever its case.
    [
      "ga-chastain-frey",
      "with Frey Lee SMITH and we crossed when a car turning left almost hit me",
      "Frey Lee SMITH",
    ],
    [
      "ga-chastain-frey",
      "with Barrett Lee Horn when a car turning left almost hit me",
      "Barrett Lee Horn",
    ],
    [
      "chi-halsted-roosevelt",
      "with Roosevelt James Sierra and we crossed when a car turning left almost hit me",
      "Roosevelt James Sierra",
    ],
    // A second word in capitals, an opening word or a model, before a verb only a person takes.
    [
      "ga-chastain-frey",
      "with Frey SMITH and we crossed when a car turning left almost hit me",
      "Frey SMITH",
    ],
    [
      "ga-chastain-frey",
      "with Barrett Horn and we crossed when a car turning left almost hit me",
      "Barrett Horn",
    ],
    [
      "chi-halsted-roosevelt",
      "with Roosevelt Sierra walked across when a car turning left almost hit me",
      "Roosevelt Sierra",
    ],
    // A surname that is also a context word or a make, before "and" with a pronoun.
    [
      "chi-halsted-roosevelt",
      "with Roosevelt Green and we turned left onto Halsted.",
      "Roosevelt Green",
    ],
    [
      "chi-halsted-roosevelt",
      "with Roosevelt Ford and we turned left onto Halsted.",
      "Roosevelt Ford",
    ],
  ])("removes a companion named after 'with' at %s: %s", (slug, rest, name) => {
    const input = `I was walking ${rest}`;
    expect(removedText(input, { corner: lexiconOf(slug) })).toEqual({
      kept: input.replace(name, "[name]"),
      removed: [["name", name]],
    });
  });

  it.each([
    ["ga-chastain-frey", "I was walking with Frey and a car turning left almost hit me"],
    ["ga-chastain-frey", "a truck with Frey Road dirt on it turned left"],
    ["chi-halsted-roosevelt", "a car with UIC Police decals"],
    // A car's verb is not enough after a word in capitals.
    ["chi-halsted-roosevelt", "A CAR WITH HALSTED PLATES TURNED LEFT"],
    // A contraction or a pronoun after the street starts the next clause.
    [
      "chi-halsted-roosevelt",
      "At the junction with Halsted I've got the walk signal and a car turns left onto Roosevelt",
    ],
    ["chi-halsted-roosevelt", "At the junction with Halsted WE crossed and a car turned left"],
    // A plate cue, or "crossed", which a car does too, keeps the street.
    ["chi-halsted-roosevelt", "A CAR WITH HALSTED PLATES CROSSED IN FRONT OF ME AND TURNED LEFT."],
    // A make with a car's verb after it keeps the street.
    ["chi-halsted-roosevelt", "a car with Halsted Ford turned left onto Roosevelt"],
  ])("keeps the corner's place after 'with' at %s: %s", (slug, input) => {
    expect(scrub(input, { corner: lexiconOf(slug) })).toEqual({ kept: input, removed: [] });
  });

  it.each(["Car", "He", "Someone", "Honda"])(
    "keeps the street after 'with' at a line break before %s",
    (next) => {
      const input = `I was crossing Roosevelt at the corner with Halsted\n${next} turned left onto Roosevelt`;
      const { kept, removed } = scrub(input, { corner: lexiconOf("chi-halsted-roosevelt") });
      expect(removed).toEqual([]);
      expect(kept).toBe(input.replace("\n", " "));
    },
  );

  it("removes a companion's name across a line break inside it", () => {
    const input = "I was biking with Roosevelt James\nSmith and we turned left onto Halsted.";
    expect(removedText(input, { corner: lexiconOf("chi-halsted-roosevelt") })).toEqual({
      kept: "I was biking with [name] and we turned left onto Halsted.",
      removed: [["name", "Roosevelt James\nSmith"]],
    });
  });

  it("ends a companion's name before a turn in any case, so the turn still reads", () => {
    const corner = lexiconOf("chi-halsted-roosevelt");
    const input = "I was riding with Roosevelt Smith MAKING a left onto Halsted.";
    const { kept } = scrub(input, { corner });

    expect(kept).toBe("I was riding with [name] MAKING a left onto Halsted.");
    const read = (text: string) => {
      const result = parseFinal(text, corner);
      return result.kind === "refusal" ? result.reason : result.movement;
    };
    expect(read(input)).not.toBe("NO_MOVEMENT");
    expect(read(kept)).toBe(read(input));
  });

  it.each([
    "I was riding with Roosevelt Smith LEFT-HAND TURN onto Halsted.",
    "I was riding with Roosevelt Smith U TURN onto Halsted.",
    "I was riding with Roosevelt Smith LEFT-TURN onto Halsted.",
    "I was riding with Roosevelt Smith UTURN onto Halsted.",
    "I was riding with Roosevelt Smith\nLEFT-HAND TURN onto Halsted.",
    "I was riding with Roosevelt Smith MAKING A LEFT-HAND TURN onto Halsted.",
    "I was riding with Roosevelt Smith TOOK A LEFTHAND TURN onto Halsted.",
    "I was riding with Roosevelt Smith MAKING A U TURN onto Halsted.",
  ])("keeps every word of a turn after a companion's name: %j", (input) => {
    const corner = lexiconOf("chi-halsted-roosevelt");
    expect(removedText(input, { corner })).toEqual({
      kept: input.replace("Roosevelt Smith", "[name]").replace("\n", " "),
      removed: [["name", "Roosevelt Smith"]],
    });
    const read = (text: string) => {
      const result = parseFinal(text, corner);
      return result.kind === "refusal" ? result.reason : result.movement;
    };
    expect(read(input)).not.toBe("NO_MOVEMENT");
    expect(read(scrub(input, { corner }).kept)).toBe(read(input));
  });

  it("reads every word of an all-capitals telling with the same rule", () => {
    const corner = lexiconOf("ga-chastain-frey");
    const input =
      "I WAS WALKING WITH FREY SMITH AND WE CROSSED WHEN A CAR TURNING LEFT ALMOST HIT ME";

    expect(removedText(input, { corner })).toEqual({
      kept: input.replace("FREY SMITH", "[name]"),
      removed: [["name", "FREY SMITH"]],
    });
  });

  it("removes a name that starts with the corner's street after a place cue", () => {
    const corner = lexiconOf("ga-chastain-frey");

    expect(removedText("I waited near Frey Smith.", { corner })).toEqual({
      kept: "I waited near [name].",
      removed: [["name", "Frey Smith"]],
    });
    expect(removedText("I waited near Frey Road", { corner })).toEqual({
      kept: "I waited near Frey Road",
      removed: [],
    });
  });

  it("reads 'and' after a cued street's name as a subject only before a pronoun or verb", () => {
    const corner = lexiconOf("ga-chastain-frey");

    expect(removedText("I waited near Frey Smith and then left.", { corner })).toEqual({
      kept: "I waited near [name] and then left.",
      removed: [["name", "Frey Smith"]],
    });
    // "Maria and I waved": Maria is who waved, so Frey ends the place.
    for (const input of ["By Frey Maria and I waved.", "By Frey Maria and stopped."]) {
      expect(scrub(input, { corner }).kept).toMatch(/^By Frey /u);
    }
    expect(scrub("I waited at Chastain and Frey and then left.", { corner }).removed).toEqual([]);
  });

  it("removes every word of an introduced three-word name, up to a place", () => {
    expect(removedText("My name is Maria Lopez Garcia.")).toEqual({
      kept: "My name is [name].",
      removed: [["name", "Maria Lopez Garcia"]],
    });
    expect(
      removedText("my name is Maria Lopez Barrett Lakes", {
        corner: lexiconOf("ga-chastain-frey"),
      }),
    ).toEqual({
      kept: "my name is [name] Barrett Lakes",
      removed: [["name", "Maria Lopez"]],
    });
  });

  it("adds lowercase words to an introduced name, never an ordinary word or a place", () => {
    const corner = lexiconOf("ga-chastain-frey");
    const cases: [input: string, name: string][] = [
      ["My name is Maria Lopez garcia.", "Maria Lopez garcia"],
      ["the driver, tom baker garcia ran", "tom baker garcia"],
      // Up to four words, as with capitals.
      ["my name is maria lopez garcia perez ruiz", "maria lopez garcia perez"],
      ["my name is maria lopez and i bike", "maria lopez"],
      ["my name is maria lopez was walking", "maria lopez"],
      ["my name is maria lopez the whole time", "maria lopez"],
      ["my name is maria lopez coming home", "maria lopez"],
      ["i am dev patel honked twice", "dev patel"],
      ["my name is maria lopez yeah", "maria lopez"],
      ["my name is maria lopez camry", "maria lopez"],
      ["my name is maria lopez frey road", "maria lopez"],
      ["my name is maria lopez chastain", "maria lopez"],
    ];

    for (const [input, name] of cases) {
      expect(removedText(input, { corner }).removed, input).toEqual([["name", name]]);
    }
    // Without an introduction, a lowercase word is not part of the name.
    expect(removedText("I saw Maria Lopez garcia")).toEqual({
      kept: "I saw [name] garcia",
      removed: [["name", "Maria Lopez"]],
    });
  });

  it("removes spoken times said as minutes past an hour or with zero for oh", () => {
    expect(removedText("It happened at twenty past seven.")).toEqual({
      kept: "It happened at [time].",
      removed: [["time", "twenty past seven"]],
    });
    expect(removedText("It happened at seven zero five.")).toEqual({
      kept: "It happened at [time].",
      removed: [["time", "seven zero five"]],
    });
    // A label left by the first pass does not end the clause in the second.
    const once = scrub("around twenty-five to nine 8am");
    expect(once.kept).toBe("around twenty-five to nine [time]");
    expect(scrub(once.kept).removed).toEqual([]);
  });

  it("removes a spoken time said before a place word, and keeps the street", () => {
    const corner = lexiconOf("ga-chastain-frey");

    expect(removedText("It happened at twenty to seven on Frey Road.", { corner })).toEqual({
      kept: "It happened at [time] on Frey Road.",
      removed: [["time", "twenty to seven"]],
    });
    expect(removedText("It happened at twenty to seven near the corner.", { corner })).toEqual({
      kept: "It happened at [time] near the corner.",
      removed: [["time", "twenty to seven"]],
    });
    for (const place of ["on", "near", "at", "by", "in", "crossing"]) {
      const input = `It happened at ten to seven ${place} Frey.`;
      expect(removedText(input, { corner }).removed, input).toEqual([["time", "ten to seven"]]);
    }
  });

  it("removes seven digits run together as a phone, or as a plate after a plate cue", () => {
    expect(removedText("Call 5550142.")).toEqual({
      kept: "Call [phone].",
      removed: [["phone", "5550142"]],
    });
    expect(removedText("The plate was 5550142.")).toEqual({
      kept: "The [plate].",
      removed: [["plate", "plate was 5550142"]],
    });
  });

  it("removes every group of a plate read in parts after a plate cue", () => {
    expect(removedText("The plate was 12345 67.")).toEqual({
      kept: "The [plate].",
      removed: [["plate", "plate was 12345 67"]],
    });
    // A time after the plate is not one of its groups.
    expect(removedText("plate 48291 7:15 pm")).toEqual({
      kept: "[plate] [time]",
      removed: [
        ["plate", "plate 48291"],
        ["time", "7:15 pm"],
      ],
    });
  });

  it("removes a plate with a short lowercase group between its digit groups", () => {
    expect(removedText("The plate was 12 xy 34.")).toEqual({
      kept: "The [plate].",
      removed: [["plate", "plate was 12 xy 34"]],
    });
    // Nothing with digits after the lowercase group: it is not part of the plate.
    expect(removedText("plate 48291 ab")).toEqual({
      kept: "[plate] ab",
      removed: [["plate", "plate 48291"]],
    });
    expect(removedText("plate 48291 ab, 7")).toEqual({
      kept: "[plate] ab, 7",
      removed: [["plate", "plate 48291"]],
    });
    expect(removedText("plate 48291 ab 7:15 pm")).toEqual({
      kept: "[plate] ab [time]",
      removed: [
        ["plate", "plate 48291"],
        ["time", "7:15 pm"],
      ],
    });
    // Letters before it are enough: the digits after it make the plate.
    for (const input of ["plate ab cd 12", "plate AB xy 12", "plate KJH big 48"]) {
      expect(removedText(input).removed, input).toEqual([["plate", input]]);
    }
  });

  it("stops a name before the call's own corner word, with and without keepWords", () => {
    const corner = lexiconOf("chi-halsted-roosevelt");
    const keepWords = [...corner.streets.flatMap((s) => s.variants), ...corner.landmarks];

    for (const opts of [{ corner }, { corner, keepWords }]) {
      expect(removedText("I saw Maria Lopez Halsted was packed.", opts)).toEqual({
        kept: "I saw [name] Halsted was packed.",
        removed: [["name", "Maria Lopez"]],
      });
      expect(removedText("My name is Maria Lopez Roosevelt was busy.", opts)).toEqual({
        kept: "My name is [name] Roosevelt was busy.",
        removed: [["name", "Maria Lopez"]],
      });
    }
  });

  it("removes a name whose first word is also an ordinary word", () => {
    expect(removedText("I saw Rain Lee crossing.")).toEqual({
      kept: "I saw [name] crossing.",
      removed: [["name", "Rain Lee"]],
    });
  });

  // False-positive guard: every speech fixture sentence (said and heard), scrubbed at its own
  // corner, keeps every street and landmark word of that corner, with and without keepWords.
  // The fixtures are generated speech that names no person, plate, phone or time.
  it("removes no street or landmark word from any speech fixture sentence", () => {
    type FixtureRow = { corner: string; said: string; heard: string };
    const files = import.meta.glob<{ about: string; rows: FixtureRow[] }>(
      "../../fixtures/speech/*.json",
      { eager: true, import: "default" },
    );
    const offenders: string[] = [];
    const removals = { corner: [] as string[], keepWords: [] as string[] };
    let sentences = 0;
    let streetWordsSeen = 0;

    expect(Object.keys(files).length).toBeGreaterThanOrEqual(3);
    for (const fixture of Object.values(files)) {
      expect(fixture.about).toMatch(/^Generated speech, not human\./);
      for (const row of fixture.rows) {
        const lexicon = cornerLexicon(row.corner);
        expect(lexicon, row.corner).toBeDefined();
        if (!lexicon) continue;
        const phrases = [...lexicon.streets.flatMap((s) => s.variants), ...lexicon.landmarks];
        const words = [...new Set(phrases.flatMap((p) => p.toLowerCase().split(/\s+/u)))];
        const patterns = words.map(
          (w) => new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, "iu"),
        );

        for (const sentence of [row.said, row.heard]) {
          sentences++;
          for (const pattern of patterns) {
            if (pattern.test(sentence)) streetWordsSeen++;
          }
          for (const opts of [{ corner: lexicon }, { corner: lexicon, keepWords: phrases }]) {
            for (const { kind, span } of scrub(sentence, opts).removed) {
              const text = sentence.slice(...span);
              removals["keepWords" in opts ? "keepWords" : "corner"].push(`${kind} "${text}"`);
              if (patterns.some((p) => p.test(text))) {
                offenders.push(`${row.corner} ${kind} "${text}" in: ${sentence}`);
              }
            }
          }
        }
      }
    }

    expect(offenders).toEqual([]);
    // Every removal at all, so a new rule that eats any fixture word fails here. These three are
    // the speech model's spellings of "the light, a Camry", read as a name.
    const expectedRemovals = ['name "Lyda Camry"', 'name "Leiter Camry"', 'name "Lighter Camry"'];
    expect(removals.corner).toEqual(expectedRemovals);
    expect(removals.keepWords).toEqual(expectedRemovals);
    // 228 rows today, said and heard, at three of the four corners. The fourth (Frey and
    // Skip Spann) has no fixture rows yet; its words have their own lookalike cases.
    expect(sentences).toBeGreaterThanOrEqual(456);
    const corners = new Set(Object.values(files).flatMap((f) => f.rows.map((r) => r.corner)));
    expect(corners.size).toBeGreaterThanOrEqual(3);
    for (const corner of corners) expect(Object.keys(CORNER_LEXICONS)).toContain(corner);
    expect(streetWordsSeen).toBeGreaterThan(456);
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

  it("keeps movement, seat and vehicle class words, and takes out the day and time of day", () => {
    const input =
      "walking crossing biking driving turning left right straight u-turn on red ran the light car SUV truck bus taxi bike scooter speeding";

    expect(scrub(input)).toEqual({ kept: input, removed: [] });
    expect(scrub(`Monday night ${input}`).kept).toBe(`[time] ${input}`);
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
      // A number glued to a removed one stays glued to its label on the second pass.
      "The plate was 1234567.1234567 at seven",
      "The plate was 1234567-555-0142",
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

# Party identity

Which road user a story names as the one who moved. The story saves that road user's kind (vehicle,
cyclist or walker), and the reply names it ("A cyclist was turning right").

Status: built in `convex/parse/roadUsers.ts`. Two narrow fixes were tried first and are parked: #141 (a parked vehicle beside the road user) and #143 (a place with a vehicle
word in its name). Each review round found new stories that they read worse than main, because both
guessed from the words near the verb.

## The problem

> A cyclist next to a parked truck turned right from Chastain onto Frey.

Main looks back from "turned right", finds the nearest road user word, "truck", and names a truck. The
cyclist turned. "A cyclist near another bus stop turned right" names a bus in the same way.

## What changes, and what never changes

Main reads the story first, exactly as today. Then one new step can change one thing: the name of the
road user who made the saved move.

| Never changes                                      | Can change                                    |
| -------------------------------------------------- | --------------------------------------------- |
| The turn, and whether a correction applied         | The road user's kind and word (`otherParty`)  |
| Who moved: the speaker or someone else             | Where that word is in the text (the evidence) |
| The streets, the seat, the signal and the time     | The vehicle that the reply names              |
| A refusal, and the streets the model check accepts |                                               |

The new step runs last, after main has picked the move, the correction and the streets. So the left
column holds by how the code is built, and a test asserts it on each sweep story. The model check
(`approachStreetsFor`) keeps its own code. #141 broke it by changing the shared subject rule.

```mermaid
flowchart TD
  A[Main reads the story] --> B{Is main's road user word inside a place phrase of the saved move's clause?}
  B -- no --> M[Keep main's name]
  B -- yes --> C{Do all words from the start of the clause to the move fit the frame?}
  C -- no --> M
  C -- yes --> D{Is every word before the clause and after the move on a list of harmless phrases?}
  D -- no --> M
  D -- yes --> E[Name the clause's subject]
```

## The data model

| Record     | What it holds                                                                                |
| ---------- | -------------------------------------------------------------------------------------------- |
| Clause     | Where it starts and ends. The start is main's own clause break before the move.              |
| Mention    | A road user word in the clause and its job: the subject, or set aside in a place phrase.     |
| Move       | What `findManeuvers` returns today. It belongs to the clause it is in, so to that subject.   |
| Correction | What `correctionsIn` returns today. Main decides if it applies. This design never moves one. |

There is no list of road users for the whole story, and no link from "the car" to an earlier car. The
first version of this page had both. The review showed that they give a correction to the wrong road
user, and the turn then changes. See "The later design".

The code is one new file, `convex/parse/roadUsers.ts`, with one function. `parseFinal` calls it last.
The reply (`vehicleSaid`) calls it for the words that are set aside.

## The rules

### 1. The frame

All words from the start of the clause to the move must fit this frame, in this order. One word left
over means no answer.

1. **Subject.** "A", "an", "the", "another" or "the first" (or second, third, other), then at most two
   listed describing words ("white", "delivery"), then a road user word: main's vehicle words except
   "cab", cyclist, bicyclist, pedestrian, jogger or runner.
2. **Place phrases,** one or more, with one standing vehicle at most. "Who was", "that was" or what the
   road user was doing can come first, and it must suit them: a vehicle is "driving", a cyclist
   "riding", a pedestrian "walking", and any of them "waiting". Each phrase is a listed place word
   ("next to", "near", "behind", "leaving") and one of:
   - a marked vehicle: "a parked truck", "the stopped bus", "a broken-down van";
   - a place name from a closed list, with "a", "an", "the" or "another" before it: bus stop, station,
     depot, shelter, terminal, garage or lane; taxi stand or rank; cab stand; truck stop; car wash,
     car park, car lot or car dealership.
3. **Direction,** none or one: "coming the other way".
4. **The verb.** A finished verb ("turned", "turns", "went", "ran"), or "was", "were", "is" or "are"
   right before an "-ing" verb. "Just" and "suddenly" can come before it.

Words that do not fit, and so keep main's name:

| Words                                                    | Why they are left out                                             |
| -------------------------------------------------------- | ----------------------------------------------------------------- |
| "Man", "woman", "kid", "person", "biker", "someone"      | They can be driving.                                              |
| "I", "my car", "he", "she", "it", "a BMW"                | The subject must be a listed road user. "It" can be anyone.       |
| "Was hit by", "passed another car and", "pulled out and" | Another verb before the move.                                     |
| "I was in my car behind a truck turned left"             | "Was" with a finished verb is two sentences run together.         |
| "A cyclist next to a parked truck turning right"         | With no "was", either one can be turning.                         |
| "I saw a cyclist next to a parked truck turn right"      | A sweep control. Left as it is.                                   |
| "Next to a parked truck on Frey"                         | It does not say who was on Frey.                                  |
| "Behind her car stop"                                    | It can be "her car stopped". "Car stop" is not on the place list. |
| "A cyclist next to a truck turned right"                 | The truck has no mark, so speech can mean either one.             |
| "The cab next to a parked van"                           | A cab can be a taxi or the front of a truck.                      |
| "The cyclist who was driving past a parked car"          | That person is in a car, not on a bike.                           |

### 2. Every other word must be harmless

A person can take the name back in any words: "it was another car", "my fault, a jogger did", "let me
rephrase". And the clause can be the second half of another road user's: "the truck that nearly hit, but
just missed, a cyclist next to a stopped truck turned right". The first version had lists of such words.
Three reviews each found more of them, and 19 of 26 new phrasings that we then made up also read worse
than main. So the step now holds the opposite lists: what is safe to hear before the clause and after
the move. One word that is not on them keeps main's name.

**Before the clause,** from the start of the story, only street names, where and when ("at the light",
"last night at 8:30"), what the speaker did ("I was crossing", "I had to stop") and joining words ("and",
"but", "when", "because") can stand. Anyone else there can be the one who turned. A full stop does not
start afresh: it can be part of "Chastain Rd." or "5 p.m.", or a pause in speech. "As" is not on the
list: "in the same lane as a cyclist" and "crossing as a cyclist" do not start a clause.

**After the move,** the step takes out the street names and the turn's own corrections, with the repair
words that lead to them ("no, wait, left"). All words that remain must be one of these whole phrases:

| Phrases                              | Examples                                                          |
| ------------------------------------ | ----------------------------------------------------------------- |
| What it did to the speaker or others | "almost hit me", "cut me off", "could have killed me"             |
| What the road user did not do        | "didn't signal", "never looked", "without stopping"               |
| How it went                          | "kept going", "sped off", "ran the red light", "it was too close" |
| Where and when                       | "in front of me", "in the crosswalk", "this morning", "at 8:30"   |
| What the speaker did                 | "I was crossing", "I had the light", "I had to stop short"        |
| Another road user with the same word | "A second car coming the other way turned left"                   |
| Small words                          | "from", "onto", "and", "then", "when", "I", "he", "they"          |

- A phrase is listed as a whole. "The cyclist went straight", "he did not" and "I did" are made of
  ordinary words, and each one takes the move back, so none of them can be put together from the list.
- "The cyclist" counts as "he" when the cyclist is the one this step would name.
- A second road user with the same word has the same name, so it changes nothing that this step can
  change. With another word ("another car did", after a cyclist), main's name stays.
- Words that only fit a driver ("drove off", "honked", "without a blinker") are not on the list: the road
  user this step would name can be on foot.
- A word that names any other road user is never on the list. That covers the set-aside vehicle when it
  comes again ("the truck did"), and words such as "the driver" and "the one in front".

One more rule is about the correction that main used. Only street names, words such as "from" and "onto",
and repair words can stand between the turn and that correction. Otherwise the turn that main saved can
be a later road user's, so the first clause's subject must not be named with it. This is #141's false
"cyclist, LEFT", and it holds for a move the parser cannot read ("then the truck went right, sorry,
left").

The price is that many harmless stories read as on main, because they hold a word that the list does
not ("there was no light", "my coffee went everywhere"). Main's name there is wrong, but not worse than
before. To widen the list, add a whole phrase and run the sweeps.

### 3. The reply

A vehicle word that the frame sets aside is not a second vehicle in the reply. "A car next to a parked
truck turned right" says "A car", where main says "A vehicle". If the step gives no answer, the reply
is main's.

## How each parked story reads

Main's readings were run on 2026-12-19 at 2b97e48. "Same" means main's reading in every field and in
the reply. Each new reading is a test.

| Story                                                                                                | Main         | New                | Why                                                               |
| ---------------------------------------------------------------------------------------------------- | ------------ | ------------------ | ----------------------------------------------------------------- |
| #141 A: "I was following a car and turned right ... A second car ... turned right, sorry, left"      | car, LEFT    | Same               | The saved move's clause does not fit.                             |
| #141 B: "A car ran the red light, passed another car and turned right, sorry, left"                  | car, LEFT    | Same               | Main already names the subject.                                   |
| #141 C: "A cyclist next to a parked car turned right ... A car behind him turned right, sorry, left" | car, LEFT    | Same               | Main's correction came after a later move.                        |
| #141 D: first car right, second car straight, "The first car turned right, sorry, left"              | car, LEFT    | Same               | No place phrase.                                                  |
| #141 E: "The first car turned right ..., sorry, left. The second car went straight, sorry, left too" | car, LEFT    | Same               | No place phrase.                                                  |
| #141 F: "A cyclist next to a parked truck turned right from Chastain"                                | truck, RIGHT | **cyclist, RIGHT** | It fits. The model check still accepts Chastain, as on main.      |
| Round 2: "A car next to a parked truck turned right ... A second car ... turned right, sorry, left"  | truck, RIGHT | **car, RIGHT**     | It fits, and main applied no correction. The reply says "A car".  |
| Round 4: "The first car turned right ... The second car turned right, sorry, left"                   | car, LEFT    | Same               | No place phrase. The second car's turn is the one that hit a car. |
| The same, with the second car "next to a parked truck"                                               | car, RIGHT   | Same               | The saved move is the first car's, and its clause has no place.   |
| "A cyclist who was behind a parked truck turned right"                                               | truck, RIGHT | **cyclist, RIGHT** | "Who was" and a place phrase fit.                                 |
| #143 group A: "I was in my car behind a Penske truck rental turned left"                             | truck, LEFT  | Same               | "Was" with a finished verb.                                       |
| #143 group B: "I was in my car behind her car stop turned left"                                      | car, LEFT    | Same               | "Was" with a finished verb.                                       |
| #143 group C: "My car next to the car wash was hit by a BMW turning left"                            | car, LEFT    | Same               | "Was hit by" does not fit.                                        |
| #143 group D: "A man leaving the car wash turned left"                                               | car, LEFT    | Same               | "Man" is not a listed road user.                                  |
| #143's target: "A cyclist near another bus stop turned right"                                        | bus, RIGHT   | **cyclist, RIGHT** | "Another bus stop" is a place.                                    |
| Unnamed mover: "I was walking past the car dealership and a BMW turned right"                        | car, RIGHT   | Same               | The clause does not fit.                                          |
| Unnamed mover: "A BMW coming out of the car lot turned right"                                        | car, RIGHT   | Same               | "BMW" is not a listed road user.                                  |
| Review: "A cyclist who was behind a stopped bus turned right. Scratch that, the bus did."            | bus, RIGHT   | Same               | "Scratch that" and "the bus did" are not on the list.             |
| Review: "A cyclist was waiting at the light. A BMW cut her off as it turned right"                   | none, RIGHT  | Same               | "It" is not a listed road user.                                   |
| Review: "... turned right ... then the truck went right sorry left and hit him"                      | pickup, LEFT | Same               | Other words stand between the turn and the correction.            |
| Review: "The car in the same lane as a cyclist next to a parked car turned right"                    | car, RIGHT   | Same               | "The car in the same lane as" is not on the list.                 |
| Review: "The truck that nearly hit, but just missed, a cyclist beside a stopped truck turned right"  | truck, RIGHT | Same               | "The truck that nearly hit" is not on the list.                   |
| Review: "I think the whole line but the cyclist beside the stopped car turned right"                 | car, RIGHT   | Same               | "I think the whole line" is not on the list.                      |
| Own check: "The truck that passed on Chastain Rd. a cyclist next to a parked truck turned right"     | truck, RIGHT | Same               | The full stop does not start afresh.                              |
| Review: "... I take that back the one in front turned the cyclist stayed put"                        | bus, RIGHT   | Same               | "I take that back" is not on the list.                            |
| Review: "A cyclist next to a parked truck turned right. It was someone else."                        | truck, RIGHT | Same               | "Someone else" is not on the list.                                |
| Review: "The cab next to a parked van turned right ... and the rest of the tractor trailer followed" | van, RIGHT   | Same               | "Cab" can be a truck's.                                           |
| Review: "The cyclist who was driving past a parked car turned right ... with his bike on the roof"   | car, RIGHT   | Same               | A cyclist is not "driving" in the frame.                          |

## What stays wrong on purpose

Each of these keeps main's name, and that name is wrong. The sweeps hold most of them as controls.

- "A cyclist next to a parked truck turned right. He turned right, sorry, left." Names the truck.
- "I next to a parked car turned right." Reads as the car's turn.
- "I saw a cyclist next to a parked truck turn right." Names the truck.
- "A cyclist passing a broken-down bus next to a parked truck turned right." Names the truck.
- "A woman driving around a parked truck turned right." Names the truck. The kind is right.
- "I was crossing as a cyclist next to a parked truck turned right." Names the truck, because "as" can
  also compare. "When" and "while" name the cyclist.
- "A taxi cab next to a parked van turned right." Names the van.
- "A cyclist next to a parked truck turned right. There was no light." Names the truck, as for any
  ending with a word that the list does not hold.
- "The light was red but a cyclist next to a parked truck turned right." Names the truck, as for any
  opening with a word that the list does not hold.
- "It happened fast. A cyclist next to a parked truck turned right." Names the truck, for the same reason.

## How it is checked

1. **Story tests** (`convex/parse/roadUsers.test.ts`, `convex/parse/reviewStories.test.ts`). The stories
   above, the 23 stories from #143's last round with the readings of main that the round recorded, the
   review tests of #141 that pass on main, every phrasing that the reviews and we made up to take a name
   back or to put another road user first, and the three acceptance tests: "who was" and round 2 as
   written, and "the first, second and other car" with main's LEFT as the wanted reading.
2. **Four sweeps against main.** Corrections (55,616 stories), parked vehicles (253,692), places
   (542,562), and a parked vehicle beside the first road user with each kind of second mention
   (59,346). The bar is 0 stories worse than main and 0 controls changed.
3. **Saved readings.** The 1,126 readings (set B, set B2, the speech rows and the parser's test
   sentences) are the same as on main in every field.
4. **The promise.** In the fourth sweep, every field in the "never changes" column is compared with main
   on every story.
5. **Streaming.** For each prefix of a story, the draft arrow with the parked truck is the same as the
   draft arrow without it.
6. **Planted faults.** Each rule and each part of the frame is removed in turn, and a test fails.
7. **Set B2's fingerprint** covers `roadUsers.ts`, so a change there asks for a new scoring.

When a sweep or a review finds a story that reads worse than main, remove the phrase or the frame
part that let it in. Its stories then read as on main. #141 had no part that could be removed alone.

On production, the rule works (read on 2026-12-20 at 15:23 UTC). Asked about "A cyclist next to a
parked truck turned left from Roosevelt onto Halsted and almost hit me.", the live site answered "A
cyclist was turning left". The same sentence with "A car" gave "A car was turning left". Without the
rule, both answers say "A vehicle". `e2e-live/reading.spec.ts` asks both on each deploy and each day,
through `accounts.reading`, the public query whose lines the phone apps show before a save. It saves
nothing.

This page first said that only a saved story and the text line's reply carry the name. That was wrong:
this query does too. The kind in a saved row on production is still NOT VERIFIED. The save takes it
from the same parser (`addAccount` in `convex/accounts.ts`), and a local test saves both sentences and
reads the kinds back (`convex/accounts.test.ts`).

## The later design: who caused it

Not part of this work. The product records the movement that caused the near miss. Main saves the
first move that is not the speaker's, which is often the same movement, but not always. A later design
must decide which movement caused it, and then which road user made it. Its named cases:

| Story                                                                                                        | Main                   | Wanted                                  |
| ------------------------------------------------------------------------------------------------------------ | ---------------------- | --------------------------------------- |
| C: "A cyclist next to a parked car turned right. A car behind him turned right, sorry, left, and hit him."   | car, LEFT              | car, LEFT. Main is right by luck.       |
| C without the parked car: "A cyclist turned right. A car behind him turned right, sorry, left, and hit him." | cyclist, RIGHT         | car, LEFT                               |
| "I was walking past the car dealership and a BMW turned right"                                               | car, RIGHT             | a vehicle, RIGHT                        |
| **Must fix:** "A cyclist next to a parked truck turned right. He turned right, sorry, left."                 | the parked truck, LEFT | cyclist, LEFT                           |
| "I was walking and a BMW turned right"                                                                       | the speaker, RIGHT     | a vehicle, RIGHT                        |
| "The first car turned right. The second car turned right, sorry, left, and hit the first car."               | car, LEFT              | car, LEFT, as the second car's own turn |

Stories that the review of this page's first version found. A design that links mentions must read
each one as main does:

- "A car turned right from Chastain onto Frey. I went straight. The car turned right, sorry, left into a
  driveway a block later." RIGHT. The same car's later turn is not this turn.
- "A cyclist turned right from Chastain onto Frey. I went straight. My sister was waiting on Frey. She
  turned right, sorry, left onto Chastain." The cyclist, RIGHT.
- "The first car turned right from Chastain. The second car went straight. The other car turned right,
  sorry, left. I only saw those two." LEFT. "The other car" can be the first car.

## Follow-ups

- A pickup's cab that does not open the words, a sentence or a clause after a comma reads
  "A taxi", as on main: "I saw a crew cab turn right from Chastain onto Frey". #144 counts the
  pickup's word ("crew", "extended", "quad" and the rest in `PICKUP_CAB_BEFORE`,
  `convex/photonText.ts`) only at those openings. Anywhere else the same words can end another
  phrase ("When I left the quad cabs were turning right", "Me and my crew cabs kept turning
  right"), or the cab can be one a real taxi passed ("A taxi passed a crew cab and turned
  right"). A wider rule took "A taxi" from those real taxis, which is worse than main. The root
  fix should tell a pickup's cab from a taxi by the road user the parser saved, not by the words
  before "cab".
- A place's vehicle word is still saved as the road user when the words before the move do not fit
  the frame above: "A woman near another bus stop turned right" saves the bus. #143 tried a wider place frame (a road user's word, a place word, a
  determiner, then a noun such as stop, wash, lot or dealership) and is parked after four
  review rounds. Its last round found 23 stories that read worse than main, in four groups:
  - a truck rental after a vehicle the speaker sits in ("I was in my car behind a Penske truck
    rental turned left" read the speaker as the mover);
  - a dropped "-ed" after "his", "her" or "this" ("behind her car stop turned left");
  - a road user before the place that did not move ("My car next to the car wash was hit by a
    BMW turning left" read the speaker as the mover; "A cyclist next to the car wash was hit"
    named the cyclist);
  - a person leaving a place people drive out of ("A man leaving the car wash turned left" read
    a driver as walking).

  The last two come from the frame itself, for every noun, so no smaller frame passes. Which
  road user a place describes depends on who did what in the sentence. The root fix needs it:
  the subject of the verb that moved, not the words around the place. #143's sweeps (542,562
  stories, 188,898 controls), its tests and the 23 stories are inputs.

- A road user that the parser has no word for (a BMW, a Kia, a moped, "it", "one") cannot be the
  party. Where a place or a waiting vehicle holds the only vehicle word, main names that vehicle
  ("walking past the car dealership and a BMW turned right" saves the car). The root fix should
  save an unnamed mover as "a vehicle" rather than borrow another word.

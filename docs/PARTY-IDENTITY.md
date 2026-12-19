# Party identity

Which road user a story saves as the other party, and which road user a spoken correction
("right, sorry, left") belongs to.

Status: design. No parser code has changed. Two narrow fixes were tried first and are parked: #141
(a parked vehicle beside the road user) and #143 (a place with a vehicle word in its name). Each
review round found new stories that they read worse than main, because both guessed from the words
near the verb. This design replaces the guess.

## The problem in one picture

> A cyclist next to a parked truck turned right from Chastain onto Frey.

Main looks back from "turned right", finds the nearest road user word, "truck", and saves a truck.
The cyclist turned.

Corrections have the same fault. Main compares two words, not two road users:

> The first car turned right from Chastain onto Frey. The second car turned right, sorry, left.

Both words are "car", so main gives the second car's correction to the first car and saves LEFT.

## The safety rule

The new step answers only when it understands the clause in full. If one word is left over, it
gives no answer, and the story reads exactly as on main.

```mermaid
flowchart TD
  A[Story] --> B{Is there a correction word?}
  B -- no --> C{Is the clause of the saved move understood?}
  B -- yes --> D{Are all clauses with a move understood, and is each correction tied to one move?}
  C -- yes --> E[Take the road user from that clause]
  C -- no --> M[Read as on main]
  D -- yes --> F{Does each mention point to one known road user?}
  D -- no --> M
  F -- yes --> G[Take the road user, and only that road user's corrections]
  F -- no --> M
```

A story with a correction is all or nothing. #141 changed the road user but let main's words pick
the correction, and saved a cyclist turning LEFT, which no one in the story did.

Three things can change, and nothing else:

1. the saved road user (`otherParty`) and so the kind that the reply names;
2. whether a correction applies to the saved move, and the streets that follow from it;
3. the streets that the model check accepts for that move (`approachStreetsFor`).

Who moved (the speaker or someone else) never changes. A test asserts this on each sweep story.

## The data model

| Record     | What it holds                                                                                |
| ---------- | -------------------------------------------------------------------------------------------- |
| Road user  | An id. The speaker has one id. Each other road user has one id for the whole story.          |
| Mention    | Where the words are, the road user word, the words before it ("a", "the first"), and the id. |
| Clause     | Where it starts and ends, the mention that is its subject, and its moves.                    |
| Move       | What `findManeuvers` returns today, plus its clause. Its road user is the clause's subject.  |
| Correction | What `correctionsIn` returns today, plus the one move it comes right after.                  |

A vehicle in a place phrase ("next to a parked truck") is a mention too. It gets an id, but it is
never the subject. A place ("another bus stop") is not a mention.

The records live in a new file, `convex/parse/roadUsers.ts`. `parseFinal` and `approachStreetsFor`
both ask it, so they cannot disagree.

## The rules

### 1. When a clause is understood

A clause starts at the start of the story, after a sentence end or a comma, or after "when",
"while", "as", "but", "because", "so" or "then". These are main's own clause breaks.

All words from the start of the clause to the move must fit this frame, in this order:

1. **Subject.** "I" or "we", "my car", "my bike", a pronoun ("he", "she", "they", "it"), or a
   determiner, at most two listed describing words ("white", "delivery"), and a road user word.
   The road user words are the vehicle words main has, cyclist, bicyclist, pedestrian, jogger and
   runner. "Man", "woman", "kid", "person", "biker" and "someone" are not listed, because they can be
   driving.
2. **Place phrases,** none or more, only after a named road user. "Who was" or "that was" can come
   first. Each is a listed place word ("next to", "near", "behind") and one of:
   - a marked vehicle: "a parked truck", "the stopped bus", "a broken-down van";
   - a real place name with a vehicle word: "bus stop", "taxi stand", "truck stop", "car wash", "car
     park", "car lot", "car dealership", with "a", "an", "the" or "another" before it;
   - "me", "us", "him", "her", "them" or "it".
3. **Direction,** none or one: "coming the other way".
4. **The verb.** A finished verb ("turned", "went", "ran"), or "was", "were", "is" or "are" right
   before an "-ing" verb. "Just" and "suddenly" can come before it.

A second move after "and" in the same clause has the same subject ("another car ran the red light
and turned right").

These do not fit, so they read as on main:

- another verb before the move: "was hit by", "passed another car and", "pulled out and";
- "was" with a finished verb: "I was in my car behind a truck turned left" is two sentences run
  together;
- an "-ing" verb with no "was": "a cyclist next to a parked truck turning right" can be either;
- "I saw a cyclist ... turn right";
- a street between the subject and the move: "next to a parked truck on Frey" does not say who was on
  Frey;
- "his", "her", "this" or "that" before a place: "behind her car stop" can be "her car stopped";
- a vehicle beside the subject with no mark: "a cyclist next to a truck turned right".

### 2. Which road user a mention is

Read the mentions from left to right. Compare only mentions with the same road user word.

| Words                                              | Road user                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------- |
| "I", "we", "my car"                                | The speaker.                                                                      |
| "A car", and no car before it                      | New.                                                                              |
| "A second car", "another car", "a different car"   | New.                                                                              |
| "The car", and one car before it                   | That car.                                                                         |
| "The first car", "the second car", "the other car" | The car with the same mark. New if each car before it has another of these marks. |
| "He", "she", "they", "it"                          | The one other road user named so far.                                             |
| Anything else                                      | Not settled. The story reads as on main.                                          |

"Anything else" includes "a car" after "a car" (a second car, or the speaker starting again), "the
second car" after a plain "a car", "the car" after two cars, "he" after a cyclist and a parked truck,
and "the car" after "a driver".

### 3. Which correction belongs to which move

1. A correction belongs to the move right before it. Only commas, spaces and the move's own street
   words ("from Chastain onto Frey") can stand between.
2. The saved move is main's choice: the first move that is not the speaker's, or else the first move.
3. The last correction that belongs to the same road user as the saved move applies. All others are
   ignored.
4. If a correction word ("no", "wait", "sorry", "actually") belongs to no move, the story reads as on
   main. "No wait, the truck did" corrects the road user, not the turn.

## How each parked story reads

"Same" means main's reading, word for word. Main's readings were run on 2026-12-19 at 2b97e48. The
new readings are predictions until the code exists; each one becomes a test.

| Story                                                                                                | Main         | New                | Why                                                            |
| ---------------------------------------------------------------------------------------------------- | ------------ | ------------------ | -------------------------------------------------------------- |
| #141 A: "I was following a car and turned right ... A second car ... turned right, sorry, left"      | car, LEFT    | Same               | "Was following a car and" does not fit.                        |
| #141 B: "A car ran the red light, passed another car and turned right, sorry, left"                  | car, LEFT    | Same               | "Passed another car and" does not fit.                         |
| #141 C: "A cyclist next to a parked car turned right ... A car behind him turned right, sorry, left" | car, LEFT    | **cyclist, RIGHT** | Two road users. See below.                                     |
| #141 D: first car right, second car straight, "The first car turned right, sorry, left"              | car, LEFT    | Same               | The correction is the first car's own.                         |
| #141 E: "The first car turned right ..., sorry, left. The second car went straight, sorry, left too" | car, LEFT    | Same               | Each car has its own correction.                               |
| #141 F: "A cyclist next to a parked truck turned right from Chastain"                                | truck, RIGHT | **cyclist, RIGHT** | The model check also gives Chastain to the cyclist.            |
| Round 2: "A car next to a parked truck turned right ... A second car ... turned right, sorry, left"  | truck, RIGHT | **car, RIGHT**     | The correction is the second car's.                            |
| Round 4: "The first car turned right ... The second car turned right, sorry, left"                   | car, LEFT    | **car, RIGHT**     | The correction is the second car's.                            |
| "A cyclist who was behind a parked truck turned right"                                               | truck, RIGHT | **cyclist, RIGHT** | "Who was" and a place phrase fit.                              |
| #143 group A: "I was in my car behind a Penske truck rental turned left"                             | truck, LEFT  | Same               | "Was" with a finished verb.                                    |
| #143 group B: "I was in my car behind her car stop turned left"                                      | car, LEFT    | Same               | "Was" with a finished verb, and "her car stop" is not a place. |
| #143 group C: "My car next to the car wash was hit by a BMW turning left"                            | car, LEFT    | Same               | "Was hit by" does not fit.                                     |
| #143 group D: "A man leaving the car wash turned left"                                               | car, LEFT    | Same               | "Man" is not a listed road user.                               |
| #143's target: "A cyclist near another bus stop turned right"                                        | bus, RIGHT   | **cyclist, RIGHT** | "Another bus stop" is a place.                                 |
| Unnamed mover: "I was walking past the car dealership and a BMW turned right"                        | car, RIGHT   | Same               | "And a BMW" does not fit. See below.                           |
| Unnamed mover: "A BMW coming out of the car lot turned right"                                        | car, RIGHT   | Same               | "BMW" is not a listed road user.                               |

### Story C is a choice

The order for this work was that A to E read as on main. C does not. Main saves the car behind the
cyclist, LEFT. The new reading saves the cyclist, RIGHT. Both road users did what is saved. The reason
to change: take "next to a parked car" out of the story, and main itself saves the cyclist, RIGHT. A
parked car must not change whose story it is. Every sweep uses that same test for the right reading.

To keep main's reading here instead, remove "him", "her" and "them" from the place phrases. Then C
does not fit, but "A cyclist next to a parked car turned right. A second car turned right, sorry,
left" still changes in the same way.

### Unnamed movers stay as on main

"A BMW", "a Kia" and "a moped" are not road user words. Main borrows a word from a place or a waiting
vehicle near them. The right reading is "a vehicle". But main reads "I was walking and a BMW turned
right" as the speaker turning, so a fix must change who moved, which this design promises never to
do. It would also change sweep controls on purpose. It needs its own design after this one.

## What stays wrong on purpose

Each of these reads as on main, and main is wrong. The sweeps hold most of them as controls.

- "A car turned right. A second car, coming the other way, turned right, sorry, left." The commas
  split the subject from its verb. Reads LEFT.
- "A car turned right. The second car turned right, sorry, left." Reads LEFT.
- "I next to a parked car turned right." Reads as the car's turn.
- "I saw a cyclist next to a parked truck turn right." Reads truck.
- "A cyclist passing a broken-down bus next to a parked truck turned right." Reads truck.
- "A woman driving around a parked truck turned right." Reads truck. The kind is right.

## How it will be checked

1. **Story tests.** Each row of the table above, the 23 stories from #143's last round, the 8 review
   tests that pass on main, and the 3 acceptance tests that fail on main today: a second car's
   correction, "who was", and the first, second and other car.
2. **Four sweeps against main.** Corrections (55,616 stories), parked vehicles (253,692), places
   (542,562), and a new one with a parked vehicle beside the first road user and each kind of second
   mention. The bar is 0 stories worse than main and 0 controls changed.
3. **Saved readings.** The 1,126 readings in the evals stay the same, or each change is listed with its
   reason.
4. **The promise.** On each sweep story: who moved is the same as on main, and a story that the new step
   does not answer is the same as on main in every field.
5. **Planted faults.** Remove each rule and each list entry kind in turn. A test must fail.

If a sweep finds one story worse than main, remove the list entry or the frame part that let it in.
Its stories then read as on main. #141 had no part that could be removed alone. This design is made
only of such parts.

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
- A place's vehicle word is still saved as the road user when a different road user is named
  before the place: "A cyclist near another bus stop turned right" saves the bus, and some
  replies name it. #143 tried a wider place frame (a road user's word, a place word, a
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

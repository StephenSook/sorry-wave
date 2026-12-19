# Party identity

Which road user a story saves as the other party, and what kind the reply names. The root fix
(one party per road user, the same from its first mention to the reply) will be planned here.
Until then, this page lists the known gaps that a narrow fix left at main's reading on purpose.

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

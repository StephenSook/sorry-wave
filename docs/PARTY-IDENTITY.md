# Party identity: which road user each clause is about

Design note, written for PR #141 on 2026-12-19. Status: PR #141 is parked, not merged. Review round five found stories it reads worse than main, and no single part can be dropped to fix them all (below).

## The problem

The parser finds the other party for each move from the words before the move in its own clause (`lastSubject` in `convex/parse/grammar.ts`). It keeps no list of the road users in a story. So it cannot know when two mentions are one road user and when they are two.

Today it decides from the words, and only to find who owns a spoken correction ("right, sorry, left"):

- The same party word twice ("a driver ... the driver") is one road user.
- "A second car", "another car", "a different car" or "a third car" brings in a new one (`ANOTHER_ONE`).
- "The first car", "the second car", "the third car" and "the other car" are different cars when both mentions have one of these words and the words differ (`WHICH_ONE`).
- One mention that makes two moves ("another car ran the red light and turned right") is one road user. This fails when a second road user of the same kind is named between the two moves (round five, B).
- Who owns a correction is read without the parked-vehicle rule, as on main. This was meant to stop a parked vehicle from splitting one road user in two. It does not always: it can also join two road users into one (round five, C).
- Neither new-car rule applies when the first move's party stands beside the speaker ("I next to a car turned right", `SPEAKER_BESIDE`). That move is likely the speaker's own. Only a few wordings match this rule; "I was following a car" and "I was on my bike next to a parked car" do not (round five, A).

## Known gaps

Main reads each of these the same way. None is a change for the worse from PR #141.

1. "A car turned right from Chastain onto Frey. A second car, coming the other way, turned right, sorry, left." The commas hide the second car, so its correction goes to the first car. Reads LEFT; the first car turned RIGHT.
2. "I next to a parked car turned right." The speaker's turn is read as the car's. When a second car's correction follows, the result is right only by chance.
3. "A cyclist passing a broken-down bus next to a parked truck turned right." The cyclist turned, but the parser reads a vehicle. The reply says "A vehicle", never the bus.
4. Labels that name the parked vehicle, not the road user who moved. The kind and the reply ("A vehicle") are right:
   - "I was going straight on Frey and saw a BMW next to a parked truck turn right" gives "truck". "BMW" is not a vehicle word.
   - "A woman driving around a parked truck turned right" gives "truck".
   - "A biker riding past a parked van turned right ... with his motorcycle" gives "van".
5. A plain "a car" again: "A car turned right. A car turned right, sorry, left." This can be a second car or the speaker starting the sentence again. It is read as one car.
6. A car with no ordinal, then one with an ordinal: "The car turned right. The second car turned right, sorry, left." It is read as one car.

Sweep counts at PR #141's head, the same as main: 8,808 of 55,616 generated correction stories and 57,420 of 253,692 generated parked-vehicle stories still read wrong.

## Round five: why PR #141 is parked

The fifth review round found these stories, which PR #141's head (8a1541d) reads worse than main. Each one was run again on main and on the head before it was written here.

- A. The speaker's own turn is stored as the other party's, and a later car's correction is lost. "I was following a car and turned right from Chastain onto Frey. A second car coming the other way turned right, sorry, left, and hit me." Main: LEFT, corrected. Head: RIGHT. The new-car rules apply, and `SPEAKER_BESIDE` does not match these words.
- B. One car makes two moves, and another car is named between them. "A car ran the red light, passed another car and turned right, sorry, left onto Frey." Main: LEFT, corrected. Head: STRAIGHT. The turn's party is the nearest party word, the passed car, so the new-car rules refuse the correction.
- C. A cyclist beside a parked car gets a later car's correction. "A cyclist next to a parked car turned right from Chastain onto Frey. A car behind him turned right, sorry, left, and hit him." Main: a car, LEFT, corrected. Head: the cyclist, LEFT, corrected, which is true of no one. The parked rule makes the first move the cyclist's, but the correction's owner is read without that rule, so "car" and "car" read as one road user.
- D. "The first car turned right from Chastain onto Frey. The second car went straight. The first car turned right, sorry, left." Main: LEFT, corrected. Head: RIGHT. A move by a different car between them blocks the correction.
- E. "The first car turned right from Chastain onto Frey, sorry, left. The second car went straight, sorry, left too." Main: LEFT. Head: RIGHT. Only the last correction is checked, and it belongs to the second car.
- F, low. For "A cyclist next to a parked truck turned right from Chastain onto Frey.", `approachStreetsFor` returns no street, so the model check refuses a right model proposal that main accepts (`NOT_THE_MOVERS_STREET`). The saved reading is the same, because the grammar's answer is used.

The stop rule allowed one part to be dropped if that left 0 stories worse than main. Neither drop does:

- Drop the new-car rules (`ANOTHER_ONE`, `WHICH_ONE`, `SPEAKER_BESIDE`): A, B, D and E read as on main, but C still gives the cyclist LEFT.
- Also read correction owners with the parked rule: C reads right (the cyclist, RIGHT), but the round-two story ("A car next to a parked truck turned right ... A second car coming the other way turned right, sorry, left") and the round-four story read LEFT where main reads RIGHT.

So the parked-vehicle rule and the correction rules cannot be fixed apart. The parked rule changes which road user a move belongs to, and every word rule for corrections then guesses again. The root fix below removes the guess.

Why the earlier sweeps missed these: the correction sweep put a parked vehicle only after the second mention, never beside the first, and it judged only the mover, the turn and the correction flag. The parked sweep's only later road user was "a second car".

Counts from the reviewer's own generated stories (not run again here): A in 2,571 of 3,780 first-person stories, B in 60,800 two-move stories, C in 28,532 of 363,236 sampled stories, D in 17,280 settled stories.

## The root fix

Track which road user each clause is about:

1. Find each mention of a road user and give it an id.
2. Link a mention to an earlier one when it points back: "the car", "it", "he", or "the second car" after "a second car".
3. Give a new id for "a", "another", an ordinal not used before, or a new kind of road user.
4. Give each move, and each spoken correction, the id of its clause's subject.
5. Apply a correction only to a move with the same id.

This replaces the word rules above. The parked-vehicle rule then only decides which mention a move's clause is about. Test it on the same two sweeps, the round-five stories and a sweep with a parked vehicle beside the first mention, against main: 0 stories may read worse.

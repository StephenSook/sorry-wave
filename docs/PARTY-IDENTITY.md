# Party identity: which road user each clause is about

Design note, written for PR #141 on 2026-12-19. Status: open.

## The problem

The parser finds the other party for each move from the words before the move in its own clause (`lastSubject` in `convex/parse/grammar.ts`). It keeps no list of the road users in a story. So it cannot know when two mentions are one road user and when they are two.

Today it decides from the words, and only to find who owns a spoken correction ("right, sorry, left"):

- The same party word twice ("a driver ... the driver") is one road user.
- "A second car", "another car", "a different car" or "a third car" brings in a new one (`ANOTHER_ONE`).
- "The first car", "the second car", "the third car" and "the other car" are different cars when both mentions have one of these words and the words differ (`WHICH_ONE`).
- One mention that makes two moves ("another car ran the red light and turned right") is one road user.
- Who made each move is read without the parked-vehicle rule, so a parked vehicle never splits one road user in two.
- Neither new-car rule applies when the first move's party stands beside the speaker ("I next to a car turned right", `SPEAKER_BESIDE`). That move is likely the speaker's own.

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

## The root fix

Track which road user each clause is about:

1. Find each mention of a road user and give it an id.
2. Link a mention to an earlier one when it points back: "the car", "it", "he", or "the second car" after "a second car".
3. Give a new id for "a", "another", an ordinal not used before, or a new kind of road user.
4. Give each move, and each spoken correction, the id of its clause's subject.
5. Apply a correction only to a move with the same id.

This replaces the word rules above. Test it on the same two sweeps against main: 0 stories may read worse.

# Backlog

Known defects held back on purpose. Each says where it is, what happens, and why it waits.

## A YES beside a link counts as a bare YES

- Where: `convex/photonText.ts:198` (`scrubThread`) and `convex/photonText.ts:463` (`decide`).
- What happens: the text line scrubs a link out of a message before reading it. A message
  `YES www.example.com`, or `YES` and a link sent together, becomes a bare YES and saves the
  waiting reading. The TAKE BACK command is already guarded against this; YES is not.
- Why it waits: it needs a waiting reading that the person already saw and confirmed, so it
  saves what they were asked about. No wrong reading is saved.
- Found in the #122 review.

## A corner leg id without a compass suffix throws on a text YES

- Where: `src/kernel/place.ts:47` throws; `data/record-checks.mjs:244` checks that leg ids are
  distinct and non-empty, but not that they end in a compass suffix.
- What happens: a corner file with a leg id like `chastain-east` would make the text line's
  YES re-read throw before the save's error handling runs, so the person gets no reply.
- Why it waits: none of the four committed corner files has such a leg id, so nothing reaches
  it today. The fix is one more record check.
- Found in the #122 review.

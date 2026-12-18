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

## A failed retry of an older Deploy run for one commit hides behind a newer success

- Where: `scripts/last-deploy.mjs:31` (`lastAttempt`) takes the newest attempt that ran the
  deploy step, in the newest run that has one. Runs come newest first, by when they were made.
- What happens: a CI re-run on main makes a second Deploy run for the same commit. If the newer
  run deploys and the older run is then retried and fails after pushing the backend,
  `lastAttempt` reports the newer run's success, and the next docs-only merge skips its deploy.
- Why it waits: both runs deploy the same commit, so the failed retry pushes the same backend
  that the live `status.json` names, and Convex pushes it in one step. Runs for different
  commits cannot be out of order: the deploy workflow deploys only main's tip
  (`.github/workflows/deploy.yml:66`, "Not deploying ... main is now at"), and main only moves
  forward. The fix, if wanted: compare the deploy step's `started_at` across runs and deploy
  when two are equal or one is missing. It costs up to 30 more API calls for each decision.
- Found in the #126 review.

## The corner clerk stays in the WorkOS staging (test) environment

- Where: the clerk's WorkOS organization, blueprint, permissions and audit log
  (`convex/clerk.ts`), and the WorkOS settings of Sorry Wave's production deployment.
- What happens: the clerk mints, validates and revokes its agent tokens and records its audit
  events in the WorkOS staging (test) environment. /proof, the README, SECURITY.md,
  docs/data-flow.md and hackathon.md say so.
- Why it waits: outside staging, WorkOS bills Audit Logs: $99 a month for 1 to 1 million events
  stored at month-end, with no free tier (WorkOS, by email, 2026-12-18). Moving with audit
  logging off would drop the clerk's audit trail. Moving waits on paying for Audit Logs.
- Decided 2026-12-18.

## A full swap of a near-limit corner's records passes the write limit by one

- Where: `convex/seed.ts` (`finishRecords`).
- What happens: finishing a snapshot writes each removed and each newly shown record, the
  corner, and the corner's stored tally (`convex/tallies.ts`). A corner of 7,999 records swapped
  for 8,000 entirely new ones needs 16,001 writes, one past Convex's 16,000 per transaction, so
  the seed fails and nothing is written.
- Why it waits: the same limit was already reachable before the tally write (8,192 removals plus
  8,192 new records), and the largest corner holds 674 records. The fix is to check the write
  count before staging, or to publish a staged snapshot through one pointer change.
- Found in the usage-cut-2 review (2026-12-18).

## The logo is cached for a year at a path without a hash

- Where: `public/brand/sorry-wave-mark.svg`, served with `cache-control: public, max-age=31536000`
  (measured on the live site, 2026-12-18).
- What happens: a browser that loaded the logo once keeps that copy for a year. If the file
  changes, returning visitors see the old logo.
- Why it waits: the logo has not changed. Fix it when it does: a hashed path, or a short max-age.
- Found while measuring the site's data egress (2026-12-18).

## The time view's Years picture changed by a few shades across one release

- Where: the Years view of the corner stage (`data-testid="stage"`), drawn by WebGL.
- What happens: screenshots of all four corners at c11915b and at a3d79e1 (#130), at
  1280 x 900 with the clock fixed, match exactly in the Now view. In the Years view 42 to 497
  pixels differ, by at most 12 of 255 in any colour channel, and no pixel by 32 or more. The two
  Georgia corners change the same way, though #130 did not change how Georgia is drawn.
- Why it waits: it cannot be seen, and it is not the clock (two fixed-clock shots 15 minutes
  apart match exactly). A dot turning into an arrow, or a mark moving, changes pixels by far more
  than 32. The likely cause is GPU raster noise between builds; it is not confirmed.
  `data/pile-drawing.test.ts` checks the drawing exactly: every committed Chicago and New York
  record gets the same arrow or dot by the old rule and the new one. Across #131 (a3d79e1 to
  88f849f) all eight views match exactly. Look again only if the change grows.
- Found while checking the map after #130 (2026-12-18).

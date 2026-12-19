# Crash records refresh: design

Status: design, written before any code. It covers what the refresh adds, where each count gets its date, and how each rule in the order is met.

## What it does

- Once a day, a job reads the city's open crash data for the two Socrata corners (Chicago and New York) and adds each crash record that is not on file yet. It never changes or removes a record on file.
- The two Georgia corners are not read by the job. Their records stay as baked from the GDOT export.
- Every place that shows a crash count also shows the date that count is on file as of.

## The rules this design must meet

1. Claims parity first, in the same PR: every surface says "on file as of <date>", and the facts check fails on a count with no date.
2. The docs say the manifest sha256 fingerprints the bake, not the live table.
3. Freshness wording. Fresh: "Crash records through <windowEnd>. Checked <date>." Stale: "Not updated since <date>." The reason is added only when the error says what it is.
4. Inserts only, an indexed lookup per key (corner and source key), no full re-read.
5. Each run reports to Sentry as check-ins on the monitor `corner-records-refresh`, in the clerk sweep's pattern.
6. Georgia is monitor-only. No automated GDOT download of any kind.
7. No Socrata app token and no account. If throttling stops a run, it is reported, not worked around.

## Data model

Records (`records` table):

- No new index. The job asks "is this key on file at this corner?" with one lookup per key on the existing index `by_source_key` (`["source", "sourceKey"]`), then checks the record's `cornerId`. That index already holds each key once per source (`seed:upsertRecords` reads it with `.unique()`), each source the job reads has exactly one corner, and a key found at another corner is refused. A second index on `["cornerId", "sourceKey"]` would answer the same question and add a write to every insert. The job never reads a corner's records in full.
- A new optional field `addedAt` (ISO time) on each record the job inserts. Baked records do not have it.

Corners (`corners` table), a new optional field `refresh`:

- `added`: how many records the job inserted since the corner's last seed.
- `checkedAt`: the time of the last run that read the corner's source in full and finished with no error.
- `failure`: the last failed run after `checkedAt`, as `{ at, reason? }`. `reason` is set only for an error class the job knows (see "Failures").

What does not change:

- `snapshotSha256`, `rowCount` and `keysSha256` stay the bake's values. They fingerprint the file the seed read, not the live table. A tally stays stamped with the bake's sha256.
- The shown count becomes `rowCount + refresh.added`. The stored-tally check in `convex/tallies.ts` (`countsCurrent`) compares the tally total to that sum, not to `rowCount` alone.
- A manual re-seed must not lose the job's records silently. `seed:upsertCorner`, the first call of every seed, refuses a corner whose `refresh.added` is above 0 unless the call passes `discardRefresh: true`, so nothing is staged. `seed:finishRecords` checks the same, in case the corner changed between the calls. The seed scripts pass it only with `--discard-refresh`.
- With that flag, `seed:finishRecords` clears `refresh` in the same transaction, as it already rewrites the corner and its tally. The bake's key list decides what shows, as today: a record the job added that is not in that bake is hidden. Because the job only inserts, it does not show that record again. A newer bake that holds it shows it.
- Why not the other guard: resetting `windowEnd` so the next run adds the records back does not work here. The job reads the full circle each run, not from `windowEnd`, and the hidden records are still on file, so the index finds them and the job skips them. Showing them again would be an update, which the order rules out.

## The job

- A daily cron in `convex/crons.ts` runs the internal action `refresh:run`.
- It skips a corner that is staging or has a pending snapshot, and it never reads a Georgia corner.
- For each Socrata corner, in this order:
  1. Read the crash rows in the 60 m server circle, with the same select, filter and order as the bake. This is one small request. The full circle is read because a late report can carry an old crash date.
  2. Parse each row as the bake does (the port below). Keep the rows within 40 m and dated before the run.
  3. Ask Convex which of these keys are on file at the corner (an internal query, one `by_source_key` lookup per key, with the keys sent in chunks).
  4. For the new keys only, read their vehicle rows, in the bake's chunk size, and place each vehicle on a leg.
  5. Insert the new records with `seed:refreshRecords`, at most 500 a call. The mutation refuses a key already on file at the corner, a corner that is staging or pending, and a corner whose `snapshotSha256` changed after step 3. In the same transaction it adds to `refresh.added`, moves `windowEnd` to the latest record date, and adds the records to the stored tally (`tallies.ts`, counts and, on the judge-door corner, its points).
  6. Set `checkedAt` in a last call, also when no record was new.
- `seed.ts` stays the only module that writes records, and `tallies.ts` the only module that writes tallies. The guard tests that say so stay unchanged.
- Pace: one request every 9 s to a city site, as in the bake (`GOV_PACE_S`). A quiet day costs one request a city.

## Failures

- A run that fails for one corner records `failure` on that corner and goes on to the next corner.
- Known reasons, the only ones ever shown:
  - HTTP 429, or 403 with a throttling body: "The city's data site asked us to slow down."
  - HTTP 5xx after one retry: "The city's data site did not answer."
  - A required column is missing from the dataset: "The city changed its data columns."
- Any other error records `failure` with no reason.
- Throttling is reported, never retried around with a token, an account or a faster pace.

## Sentry

- The job runs inside `withCheckIns` on the monitor `corner-records-refresh`: `in_progress`, then `ok` when every Socrata corner checked with no error, or `error` when any corner failed.
- `sendCheckIn` in `convex/sentryCron.ts` takes the monitor's config as an argument, so the clerk sweep and this job each send their own schedule. The clerk sweep's check-ins stay byte-identical (a test pins them).
- Georgia sends nothing and is never read. "Monitor-only" here means its age shows on the site and goes stale. If the order meant a check of GDOT's published date, that is a request to GDOT and needs its own decision.

## Dates on every surface

The date a count is on file as of:

- Live: `refresh.checkedAt` when set, else the bake's `retrieved_at`.
- Docs and images: the bake's `retrieved_at` date, 2026-12-16 for all four corners.

Wording:

- The corner page count line: "384 crashes on file as of Dec 19, 2026, within 40 m, Sep 2017 to Dec 2026."
- The two screen-reader labels carry the same date.
- The Proof page, per corner, decided in the browser from the as-of time and the browser's clock:
  - Fresh, checked in the last 48 hours: "Crash records through <windowEnd>. Checked <date>."
  - Stale: "Not updated since <date>." plus the reason when `failure.reason` is set.
  - The 48-hour rule applies only to the sources the job checks (Chicago and New York).
  - Georgia is never checked, so it never gets the stale wording. It reads, from the bake's own dates: "Georgia DOT crash data through <window end>, downloaded <retrieved date>. Updated by hand." The README uses the same wording.
- README lines 9, 13, 51 and 63, and the captions in `docs/images/writeup/captions.json`: "<n> crash records on file as of 2026-12-16".
- `numbers.webp` is rebuilt by `tools/writeup/build.py` from `docs/facts.json`.
- `screen-corner.webp`, `screens.webp` and `screen-proof.webp` are captures of the deployed site, so their pixels can show the new wording only after it deploys. Their captions carry the date in this PR. They are captured again from the deployed site in the next PR, right after this one deploys.

## The facts check

- Each crash-count fact in `docs/facts.json` gets `asOf`, the date of the bake it was counted from.
- A count is a number followed within three words by "crash", "crashes" or "records", or a number whose value belongs only to crash-count facts.
- Each count must have "as of <date>" in the same sentence, and the date must be its fact's `asOf`. A count with no date, or with another date, fails the check.
- Surfaces checked: `README.md`, `hackathon.md` above "## Log", the rendered Proof page, and `docs/images/writeup/captions.json`.
- A planted count with no date, and one with a wrong date, prove the rule red in its own test.

## The parse port

- `convex/refresh/parse.ts` ports, framework-free: `local_xy`, `geodesic_m`, the bearing and tenths arithmetic, `place_leg`, and each city's `parse_crash`, `parse_unit`, `ped_bike` and maneuver map.
- Python's `round(x, 2)` rounds half to even, and JavaScript's `toFixed` rounds half up, so the port rounds with Python's rule.
- A test runs the committed raw pulls in `data/raw/<slug>/` through the port and requires every record to equal the committed `data/snapshots/<slug>/records.json`, value for value, for both cities.

## Tests

- The port: both cities equal the committed records.
- `seed:refreshRecords`: inserts; refuses a key on file, a staging or pending corner and a changed snapshot; the stored tally stays current and equals a full recount; the judge-door points stay current.
- The re-seed guard: `upsertCorner` and `finishRecords` refuse a corner with `refresh.added` above 0, and with `discardRefresh: true` the seed clears `refresh`. The seed script refuses without `--discard-refresh`.
- The job, with fetch replaced: new rows are inserted once, a second run inserts none, a 429 records the throttling reason, and the check-ins go to `corner-records-refresh` with `ok` or `error`.
- The wording: fresh, stale, and stale with a reason.
- The facts check: no date fails, a wrong date fails, the right date passes.

## Rollback

- Remove the cron line to stop the job. A manual re-seed with `--discard-refresh` hides every record the job added and clears `refresh`.

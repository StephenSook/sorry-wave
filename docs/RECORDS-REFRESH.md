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

- A daily cron in `convex/crons.ts` runs the internal action `recordsRefresh:run` at 10:37 UTC.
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
- Each query and mutation returns Convex's own counters for its transaction (`ctx.meta.getTransactionMetrics()`), and the job logs their sum per corner as `recordsRefresh: <json>`.

## Failures

- A run that fails for one corner records `failure` on that corner and goes on to the next corner.
- Known reasons, the only ones ever shown:
  - HTTP 429, or 403 with a throttling body: "The city's data site asked us to slow down."
  - HTTP 5xx after one retry: "The city's data site did not answer."
  - HTTP 400 whose body says a column does not exist: "The city changed its data columns."
- Any other error records `failure` with no reason.
- Throttling is reported, never retried around with a token, an account or a faster pace.

## Sentry

- The job runs inside `withCheckIns` on the monitor `corner-records-refresh`: `in_progress`, then `ok` when every Socrata corner checked with no error, or `error` when any corner failed.
- `sendCheckIn` in `convex/sentryCron.ts` takes the monitor's config as an argument, so the clerk sweep and this job each send their own schedule. The clerk sweep's check-ins stay byte-identical (a test pins them).
- Georgia sends nothing and is never read. "Monitor-only" here means the site shows the bake's own Georgia dates and says it is updated by hand. A check of GDOT's published date would be a request to GDOT and needs its own decision.

## Dates on every surface

The time a count is on file as of (`src/components/freshness.ts` `countAsOf`):

- Live: the later of `refresh.checkedAt` and the bake's `retrievedAt`. A count holds until the next check or seed, so the later one dates it.
- A total across corners: the latest of its corners' days, for the same reason.
- Docs and images: the bake's `retrieved_at` day in UTC, 2026-12-16 for all four corners (`asOf` in `docs/facts.json`).

Wording:

- The corner page count line: "384 crashes on file as of Dec 19, 2026, within 40 m, Sep 2017 to Dec 2026."
- The two screen-reader labels (the stage and the record drawing) carry the same day.
- The Proof page uses ISO days, as its other dates do: "384 crashes within 40 m, on file as of 2026-12-16", and the scorecard "crash records at 4 corners as of 2026-12-16".
- The Proof page, per corner, a freshness line decided in the browser from the stored times and the page's load time:
  - Fresh, checked in the last 48 hours: "Crash records through <windowEnd>. Checked <day>."
  - Stale: "Not updated since <day>." plus the reason when `failure.reason` is set.
  - The 48-hour rule applies only to the sources the job checks (Chicago and New York).
  - Georgia is never checked, so it never gets the stale wording. It reads, from the bake's own dates: "Georgia DOT crash data through <window end>, downloaded <retrieved day>. Updated by hand." The README uses the same wording. A test fails if any unchecked source is not Georgia's.
- README lines 9, 13, 51 and 63, and the captions in `docs/images/writeup/captions.json`: "<n> crash records on file as of 2026-12-16". `tools/writeup/boards.py` writes the same captions and board text from `asOf`.
- Not dated: the MATCH line "Same way as N on file". It counts the live records the moment an arrow lands and sits under the dated count line, and the product rule is few words on the main path.
- Images: `numbers.webp`, `years.webp`, `screens.webp`, `screen-corner.webp` and `screen-proof.webp` come from one `tools/writeup/build.py` run, which also captures the deployed site. Their pixels can show the new wording only after it deploys, so their captions carry the date in this PR and the images are built again in the next PR, right after this one deploys.

## The facts check

- Each crash-count fact in `docs/facts.json` has `asOf`, the UTC day of the bake it was counted from (`scripts/facts.mjs`).
- A count is a number followed within three words by "crash", "crashes", "record" or "records" with no other number between, or a number whose value only crash-count facts hold. "One for each crash record" is a rate, not a count: "each", "every" and "per" end the match.
- Each count must have "as of <day>" in the same sentence, and the day must be its fact's `asOf`. A count with no day, another day, or no dated fact fails (`undatedCounts` in `scripts/check-facts.mjs`).
- Surfaces checked: `README.md`, `hackathon.md` above "## Log", the rendered Proof page, and `docs/images/writeup/captions.json`. The check fails if it reads fewer counts than surfaces.
- The e2e scan of the live Proof page (`e2e/proof.spec.mjs`) runs the same rule with `live`: a later check day passes, an earlier one or none fails.
- Planted counts with no day, a wrong day and no dated fact prove the rule red in `data/facts.test.mjs`.

## The parse port

- `convex/socrataParse.ts` ports, framework-free: `local_xy`, `geodesic_m`, the bearing and tenths arithmetic, `place_leg`, and each city's `parse_crash`, `parse_unit`, `ped_bike` and maneuver map.
- Python's `round(x, 2)` rounds half to even, and JavaScript's `toFixed` rounds half up, so the port rounds with Python's rule.
- A test runs the committed raw pulls in `data/raw/<slug>/` through the port and requires every record to equal the committed `data/snapshots/<slug>/records.json`, value for value, for both cities.

## Tests

- The port: both cities equal the committed records.
- `seed:refreshRecords`: inserts; refuses a key on file, a staging or pending corner and a changed snapshot; the stored tally stays current and equals a full recount; the judge-door points stay current.
- The re-seed guard: `upsertCorner` and `finishRecords` refuse a corner with `refresh.added` above 0, before any write, and with `discardRefresh: true` the seed hides the job's records and clears `refresh`. The seed scripts send `discardRefresh` only with `--discard-refresh`.
- The job, with fetch replaced: new rows are inserted once, a second run inserts none, a 429 records the throttling reason, and the check-ins go to `corner-records-refresh` with `ok` or `error`.
- The wording: fresh, stale, and stale with a reason.
- The facts check: no date fails, a wrong date fails, the right date passes.

## Measured cost

One real run, measured 2026-12-19 on a local Convex backend (`convex dev`, anonymous) seeded from the committed snapshots, reading the live Chicago and New York data. Numbers are Convex's own transaction counters.

| Run               | Corner                                              | Keys within 40 m | New | City requests | Documents read | Bytes read | Bytes written |
| ----------------- | --------------------------------------------------- | ---------------- | --- | ------------- | -------------- | ---------- | ------------- |
| Quiet day         | chi-halsted-roosevelt                               | 384              | 0   | 1             | 386            | 179,612    | 0             |
| Quiet day         | nyc-atlantic-flatbush                               | 674              | 0   | 1             | 676            | 222,304    | 0             |
| Insert, 3 records | nyc-atlantic-flatbush (`seed:refreshRecords` alone) |                  | 3   |               | 9              | 5,700      | 2,498         |

- Both cities returned exactly the bake's keys within 40 m, so the live data and the port agree.
- A quiet day reads about 402 KB. The insert path adds about 1.9 KB read and 0.8 KB written per record, tally included (5,700 and 2,498 bytes for 3).
- New records are rare: 384 Chicago records span Sep 2017 to Dec 2026, about one every nine days.

Monthly projection against the Free plan (limits from `node_modules/convex/docs/production/state/limits.mdx`, Convex 1.51.2):

| Resource       | Free plan           | This job, 30 days                                           | Share       |
| -------------- | ------------------- | ----------------------------------------------------------- | ----------- |
| Database I/O   | 1 GB a month        | about 12.1 MB, plus about 1 MB even at 10 new records a day | about 1.3%  |
| Function calls | 1,000,000 a month   | about 8 a day, 240 a month                                  | 0.02%       |
| Action compute | 20 GB-hours a month | 64 MiB for about 10 s a day                                 | about 0.03% |
| Data egress    | 1 GB a month        | none: it covers files and backups, and the job uses neither | 0%          |

- This is well under 5% of the Free plan, so the job keeps reading the full circle and needs no `windowEnd` query.
- After deploy, the first full day's production usage is compared with this projection. The job's 0.4 MB is small next to production's daily I/O, so the comparison needs the usage page's per-function view (`seed:refreshOnFile`, `seed:refreshRecords`, `seed:refreshChecked`), not the daily total.

## Rollback

- Remove the cron line to stop the job. A manual re-seed with `--discard-refresh` hides every record the job added and clears `refresh`.

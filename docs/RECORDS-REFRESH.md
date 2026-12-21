# Crash records refresh: design

Status: built as written here. The design came before the code and is kept in step with it. It covers what the refresh adds, where each count gets its date, and how each rule in the order is met.

## What it does

- Once a day, a job reads the city's open crash data for the two Socrata corners (Chicago and New York) and adds each crash record that is not on file yet. It never changes or removes a record on file.
- The two Georgia corners are not read by the job. Their records stay as baked from the GDOT export.
- Every place that shows a crash count also shows the date that count is on file as of.

## The rules this design must meet

1. Claims parity first, in the same PR: every surface says "on file as of <date>", and the facts check fails on a count with no date.
2. The docs say the manifest sha256 fingerprints the bake, not the live table.
3. Freshness wording. Fresh: "Crash records through <windowEnd>. Checked <date>." Stale: "Not updated since <date>." The reason is added only when the error says what it is.
4. Inserts only, an indexed lookup per key (corner and source key), no full re-read.
5. Each run reports to Sentry as check-ins on the monitor `corner-records-refresh`, in the clerk sweep's pattern. Sent, but not recorded: that monitor is disabled (see "Who notices a missed run").
6. Georgia is monitor-only. No automated GDOT download of any kind.
7. No Socrata app token and no account. If throttling stops a run, it is reported, not worked around.

## Data model

Records (`records` table):

- No new index. The job asks "is this key on file at this corner?" with one lookup per key on the existing index `by_source_key` (`["source", "sourceKey"]`), then checks the record's `cornerId`. That index already holds each key once per source (`seed:upsertRecords` reads it with `.unique()`), each source the job reads has exactly one corner, and a key found at another corner is refused. A second index on `["cornerId", "sourceKey"]` would answer the same question and add a write to every insert. The job never reads a corner's records in full.
- A new optional field `addedAt` (ISO time) on each record the job inserts. Baked records do not have it.
- A new optional field `unpublished: true` on each record `seed:upsertRecords` inserts hidden for a snapshot being seeded. `seed:finishRecords` drops it when the record shows. When that snapshot is replaced (`seed:upsertCorner`) or another one finishes without it (`seed:finishRecords`), the record is deleted: it was never public, and left hidden its key would read as on file, so the job would never add that crash.

Corners (`corners` table), a new optional field `refresh`:

- `added`: how many records the job inserted since the corner's last seed.
- `checkedAt`: the time of the last run that read the corner's source in full and finished with no error.
- `changedAt`: the time of the last run that inserted records, written in the same transaction as them, so a count that changed is dated even when the run stopped before `checkedAt` was written.
- `failure`: the last failed run after `checkedAt`, as `{ at, reason? }`. `reason` is set only for an error class the job knows (see "Failures").

Corners, a new optional field `bakeWindow`: the bake's `windowStart` and `windowEnd`, kept the first time the job widens the window. The page never reads it (`convex/corners.ts` keeps it on the server).

What does not change:

- `snapshotSha256`, `rowCount` and `keysSha256` stay the bake's values. They fingerprint the file the seed read, not the live table. A tally stays stamped with the bake's sha256.
- The shown count becomes `rowCount + refresh.added` (`shownCount` in `convex/tallies.ts`). The stored-tally check (`countsCurrent`) and the deploy's tally backfill (`seed:backfillCornerTally`) both compare the tally total to that sum, not to `rowCount` alone.
- A manual re-seed must not lose the job's records silently. `seed:upsertCorner`, the first call of every seed, refuses a corner whose `refresh.added` is above 0 unless the call passes `discardRefresh: true`, so nothing is staged. `seed:finishRecords` checks the same, in case the corner changed between the calls. The seed scripts pass it only with `--discard-refresh`.
- With that flag, `seed:finishRecords` clears `refresh` in the same transaction, as it already rewrites the corner and its tally, and puts `bakeWindow` back as the window. A widened window also differs from the bake's, so `seed:upsertCorner` stages the same snapshot again and finishing it restores the bake's fields; `bakeWindow` covers the case where the job widened the window after `seed:upsertCorner` found the corner unchanged. The bake's key list decides what shows, as today: a record the job added that is not in that bake is deleted, not hidden. A hidden one would stay on file for good, and the job, which only inserts, could never show it again. Deleted, it goes back in on the next daily run if the city still lists it.
- `--corner <slug>` sends one corner only; every file is still checked first. A Georgia update uses it, so it never meets the guard on Chicago or New York, and never drops their added records.

## The job

- A daily cron in `convex/crons.ts` runs the internal action `recordsRefresh:run` at 10:37 UTC.
- On a local backend (`CONVEX_CLOUD_URL` on 127.0.0.1 or localhost: `npm run dev:backend`, the e2e and CI runs) the cron reads nothing, so those runs never ask the city sites and their counts stay the bake's. `npx convex run recordsRefresh:run '{"local": true}'` runs it there by hand, as the measurement below did.
- A corner that is staging or has a pending snapshot is refused, and that corner's check is recorded as failed. The job never reads a Georgia corner.
- For each Socrata corner, in this order:
  1. Read the crash rows in the 60 m server circle, with the same select, filter and order as the bake. This is one small request. The full circle is read because a late report can carry an old crash date. A pull stops after 10 pages of 5,000 rows, or when a page starts with the same row as the page before (a site that ignores `$offset`).
  2. Parse each row as the bake does (the port below). Keep the rows within 40 m and dated before the run. As the bake refuses an empty snapshot, a pull with no usable crash within 40 m is a failure, never a good check.
  3. Ask Convex which of these keys are on file at the corner (an internal query, one `by_source_key` lookup per key, with the keys sent in chunks).
  4. A pull that lists fewer than half of the records the corner shows is a failure: the city answered with part of its table. Nothing is inserted from it.
  5. For the new keys only, read their vehicle rows, in the bake's chunk size, and place each vehicle on a leg. The crash and vehicle tables update apart, so a new crash with no vehicle on it yet waits for a later run (the run logs it as `waiting`): a record is never changed once inserted. A pedestrian's row is not a vehicle, so a crash with only that one waits too. Every record of both bakes has a vehicle (384 of 384 and 674 of 674). A crash with only some of its vehicles filed goes in with those and stays that way until a new bake. Whether either city files one crash's vehicles in parts is not known.
  6. Insert the new records with `seed:refreshRecords`, at most 500 a call. The mutation refuses a key already on file at the corner, a corner that is staging or pending, and a corner whose `snapshotSha256` changed after step 3. In the same transaction it adds to `refresh.added`, sets `refresh.changedAt`, moves `windowStart` and `windowEnd` out to the record dates (keeping `bakeWindow` the first time), and adds the records to the stored tally (`tallies.ts`, counts and, on the judge-door corner, its points).
  7. Set `checkedAt` in a last call, also when no record was new. If the corner moved to another snapshot during the run, nothing is written and the run reports an error.
- `seed.ts` stays the only module that writes records, and `tallies.ts` the only module that writes tallies. The guard tests that say so stay unchanged.
- Pace: one request every 9 s to a city site, as in the bake (`GOV_PACE_S`). A quiet day costs one request a city. Each request has 60 s to answer, its body included, so a silent city fails its own corner and the next one is still read.
- Each query and mutation returns Convex's own counters for its transaction (`ctx.meta.getTransactionMetrics()`), and the job logs their sum per corner as `recordsRefresh: <json>`.

## Failures

- A run that fails for one corner records `failure` on that corner and goes on to the next corner.
- Known reasons, the only ones ever shown:
  - HTTP 429, or 403 with a throttling body: "The city's data site asked us to slow down."
  - HTTP 5xx after one retry, or no full answer within 60 s: "The city's data site did not answer."
  - HTTP 400 whose body says a column does not exist: "The city changed its data columns."
- Any other error records `failure` with no reason.
- A record the source lists that is on file but hidden (a later bake left it out, then the city listed it again) fails the corner's check, after the new records go in. The job only inserts, so it cannot show the record; a new bake does.
- Throttling is reported, never retried around with a token, an account or a faster pace.

## Who notices a missed run

- The daily live suite (`.github/workflows/live.yml`) does. `e2e-live/refresh.spec.ts` reads the freshness line on the Proof page for Chicago and New York, and fails when either no longer says "Checked <day>.", which is 48 hours after its last good check. The failure prints the line, with the city's reason when there is one. One missed day does not fail it; two do. It runs daily only, so a city site that is down never stops a deploy.
- Proven red on 2026-12-20: with the browser's clock one second past 48 hours, both corners failed with "Not updated since 2026-12-20."
- Sentry does not. The job sends the check-ins below, but the monitor `corner-records-refresh` is disabled in Sentry and records none of them. Sentry's plans include one cron monitor, the clerk sweep uses it, and a second one needs a paid budget. This page, the README and `docs/monitors.md` said otherwise until 2026-12-20. If the monitor is ever enabled, the code needs no change.

## Sentry check-ins

- The job runs inside `withCheckIns` on the monitor `corner-records-refresh`: `in_progress`, then `ok` when every Socrata corner checked with no error, or `error` when any corner failed.
- `sendCheckIn` in `convex/sentryCron.ts` takes the monitor's config as an argument, so the clerk sweep and this job each send their own schedule. Both jobs send the same body: one random id a run, the status, and the schedule on the first check-in (tests pin it).
- Georgia sends nothing and is never read. "Monitor-only" here means the site shows the bake's own Georgia dates and says it is updated by hand. A check of GDOT's published date would be a request to GDOT and needs its own decision.

## Dates on every surface

The time a count is on file as of (`src/components/freshness.ts` `countAsOf`):

- Live: the latest of the bake's `retrievedAt`, `refresh.checkedAt` and `refresh.changedAt`. An insert sets `changedAt`, and so does a re-seed that changes which records show. A count holds until the next check, insert or seed, so the latest one dates it.
- A total across corners (`totalAsOf`): the oldest of its corners' times, so no corner in it is older than the day beside it. The latest would date Georgia's records, updated by hand, or a city whose check is failing, by another city's check. The total can hold a record added after that day. On the Proof page it links to the section where each corner has its own day.
- Docs and images: the bake's `retrieved_at` day in UTC, 2026-12-16 for all four corners (`asOf` in `docs/facts.json`).

Wording:

- The corner page count line: "384 crashes on file as of Dec 19, 2026, within 40 m, Aug 2015 to Dec 2026."
- The two screen-reader labels (the stage and the record drawing) carry the same day.
- The Proof page uses ISO days, as its other dates do: "384 crashes within 40 m, on file as of 2026-12-16", and the scorecard "crash records at 4 corners as of 2026-12-16".
- The Proof page, per corner, a freshness line decided in the browser from the stored times and the page's load time:
  - Fresh, checked in the last 48 hours: "Crash records through <windowEnd>. Checked <day>."
  - Stale: "Not updated since <day>." plus the reason when `failure.reason` is set.
  - The 48-hour rule applies only to the sources the job checks (Chicago and New York).
  - Georgia is never checked, so it never gets the stale wording. It reads, from the bake's own dates: "Georgia DOT crash data through <window end>, downloaded <retrieved day>. Updated by hand." The README uses the same wording. A test fails if any unchecked source is not Georgia's.
- README lines 9, 13, 51 and 63, and the captions in `docs/images/writeup/captions.json`: "<n> crash records on file as of 2026-12-16". `tools/writeup/boards.py` writes the same captions and board text from `asOf`.
- The public API: `/api/corners/<corner>/counts` adds `as_of` (the same time), and `/api/stats` adds `as_of` (the oldest of the corners'). The live suite checks Georgia's.
- The crash report (`/stats/report.html`, built by `stats/render.R`): one line at its top dates every count in it by the day the snapshots were taken, and says the daily refresh does not change it. The build stops if the four snapshots have different days.
- The Proof page labels each corner's hash "Snapshot sha256": it is the hash of the seeded file, and added records are not in that file.
- Not dated: the MATCH line "Same way as N on file". It counts the live records the moment an arrow lands and sits under the dated count line, and the product rule is few words on the main path.
- Images: `numbers.webp`, `years.webp`, `screens.webp`, `screen-corner.webp` and `screen-proof.webp` come from one `tools/writeup/build.py` run, which also captures the deployed site. They were built again on 2026-12-20, after the dated count lines went live and before the first daily run.
  - A capture takes its count and day from the public API at that moment, and the page must show both. The build stops if the site shows less than the bake, or if a Georgia count or its day differs (`live_counts` in `tools/writeup/capture.py`).
  - After Chicago or New York grows, a new build writes the live count and day into `captions.json`. `npm run check:facts` then refuses that caption, because only the bake's counts have an `asOf`. So build the images again only together with a new bake, or teach the check about live captions first.
- The iOS app (from build 5) and the Android app (from versionCode 3): the count line carries the day ("384 crashes on file as of Dec 16, 2026, within 40 m, ..."), and a small line under it is the site's freshness line, by the same rules: Georgia's "Updated by hand." label, and the 48-hour rule only for Chicago and New York (`Corner.countLine` and `freshnessLine` in `ios/SorryWave/Corners.swift` and `android/.../Geometry.kt`).
  - Both lines come from the dates in the corner reply the apps already subscribe to (`retrievedAt` and `refresh` in `corners.pile`), so there is no second request. `as_of` in the public API is the same time, but it has neither the last good check nor the reason a check failed, and the second line needs both.
  - `convex/nativeFreshness.test.ts` writes ten corners and the two lines the site's own functions say for each to `data/native-contract/freshness.json`. Each app's tests must build the same words from the same corners.
  - iOS build 4 and Android versionCode 2 stay as they are: they show the live count, which is current, so nothing on them is false; they only do not say the day.

## The facts check

- Each crash-count fact in `docs/facts.json` has `asOf`, the UTC day of the bake it was counted from (`scripts/facts.mjs`). The total across corners has its oldest corner's day (`cornersTotal`), the same rule as `totalAsOf`, and a test holds the two together.
- A count is a number followed within three words by "crash", "crashes", "record" or "records" with no other number between, or a number whose value only crash-count facts hold. "One for each crash record" is a rate, not a count: "each", "every" and "per" end the match.
- A number inside a written day (2026-12-16, Dec 16, 2026) is never a count.
- Each count's day is the first "as of <day>" after it and before the sentence's next count. A day that opens a clause ("As of <day>, ...", ", and as of <day> ...") dates the next count after it instead, and only that one. So one count's day never stands in for another's. A day in brackets with a number of its own ("(with 228 takes as of <day>)") is that number's, and a sentence ends at its stop even when a closing quote, bracket or bold mark follows it. The day must be the count's fact's `asOf`. A count with no day, another day, or no dated fact fails (`undatedCounts` in `scripts/check-facts.mjs`).
- Surfaces checked: `README.md`, `hackathon.md`, `docs/BUILD-LOG.md` above "## Log", the rendered Proof page, and `docs/images/writeup/captions.json`. The check fails if it reads fewer counts than surfaces.
- The e2e scan of the live Proof page (`e2e/proof.spec.mjs`) runs the same rule with `live`: a later check day passes, an earlier one or none fails.
- The crash report must hold its "on file as of <day>" line, with the facts' day.
- Planted counts with no day, a wrong day and no dated fact prove the rule red in `data/facts.test.mjs`.

## The parse port

- `convex/socrataParse.ts` ports, framework-free: `local_xy`, `geodesic_m`, the bearing and tenths arithmetic, `place_leg`, and each city's `parse_crash`, `parse_unit`, `ped_bike` and maneuver map.
- Python's `round(x, 2)` rounds half to even, and JavaScript's `toFixed` rounds half up, so the port rounds with Python's rule.
- A test runs the committed raw pulls in `data/raw/<slug>/` through the port and requires every record to equal the committed `data/snapshots/<slug>/records.json`, value for value, for both cities.

## Tests

- The port: both cities equal the committed records.
- `seed:refreshRecords`: inserts; refuses a key on file, a staging or pending corner and a changed snapshot; the stored tally stays current and equals a full recount; the judge-door points stay current.
- The re-seed guard: `upsertCorner` and `finishRecords` refuse a corner with `refresh.added` above 0, before any write, and with `discardRefresh: true` the seed deletes the job's records, the next run adds them back, and the seed sets `refresh.added` to 0 and dates the change in `changedAt`. The seed scripts send `discardRefresh` only with `--discard-refresh`.
- The job, with fetch replaced: new rows are inserted once, a second run inserts none, a 429 records the throttling reason, and the check-ins go to `corner-records-refresh` with `ok` or `error`.
- The wording: fresh, stale, and stale with a reason.
- The facts check: no date fails, a wrong date fails, the right date passes, one count's day never dates another, and a day's digits are never a count.
- The edges: a crash waits for its vehicle rows, and while only a pedestrian's row is filed, then goes in with them; a listed record that is hidden on file fails the check; a discard dates its own corner's count; a total is dated by its oldest corner; a city that never answers, or stops halfway, fails alone; a pull with under half of the records on file fails; a corner that moved to a new bake is not marked; every public reply carries the check's and the insert's dates; a count is dated by its insert even before the check is written; a pull with no usable crash fails and keeps the last good check; a repeated or endless page stops the pull; a late report moves `windowStart`; a discarding re-seed puts the bake's window back; the tally backfill works after inserts; an abandoned seed's hidden records are deleted, so the job adds them; a local backend reads nothing unless asked.

## Measured cost

One real run, measured 2026-12-19 on a local Convex backend (`convex dev`, anonymous) seeded from the committed snapshots, reading the live Chicago and New York data. Numbers are Convex's own transaction counters.

| Run               | Corner                                              | Keys within 40 m | New | City requests | Documents read | Bytes read | Bytes written |
| ----------------- | --------------------------------------------------- | ---------------- | --- | ------------- | -------------- | ---------- | ------------- |
| Quiet day         | chi-halsted-roosevelt                               | 384              | 0   | 1             | 386            | 179,612    | 0             |
| Quiet day         | nyc-atlantic-flatbush                               | 674              | 0   | 1             | 676            | 222,304    | 0             |
| Insert, 3 records | nyc-atlantic-flatbush (`seed:refreshRecords` alone) |                  | 3   |               | 9              | 5,700      | 2,498         |

- Both cities returned exactly the bake's keys within 40 m, so the live data and the port agree.
- Measured before review round 1 added `refresh.changedAt` and `bakeWindow`: each insert call now also writes those two short fields on the corner, a few dozen bytes.
- A quiet day reads about 402 KB. The insert path adds about 1.9 KB read and 0.8 KB written per record, tally included (5,700 and 2,498 bytes for 3).
- New records are rare: 384 Chicago records span 2015-08-29 to 2026-11-18, about one every eleven days.

Monthly projection against the Free plan (limits from `node_modules/convex/docs/production/state/limits.mdx`, Convex 1.51.2):

| Resource       | Free plan           | This job, 30 days                                           | Share       |
| -------------- | ------------------- | ----------------------------------------------------------- | ----------- |
| Database I/O   | 1 GB a month        | about 12.1 MB, plus about 1 MB even at 10 new records a day | about 1.3%  |
| Function calls | 1,000,000 a month   | about 8 a day, 240 a month                                  | 0.02%       |
| Action compute | 20 GB-hours a month | 64 MiB for about 10 s a day                                 | about 0.03% |
| Data egress    | 1 GB a month        | none: it covers files and backups, and the job uses neither | 0%          |

- This is well under 5% of the Free plan, so the job keeps reading the full circle and needs no `windowEnd` query.
- After deploy, the first full day's production usage is compared with this projection. The job's 0.4 MB is small next to production's daily I/O, so the comparison needs the usage page's per-function view (`seed:refreshOnFile`, `seed:refreshRecords`, `seed:refreshChecked`), not the daily total.

## First production run

Read on 2026-12-20, 15 to 20 minutes after the run, from the public API and the rendered pages.

| Corner                | Before, as of 2026-12-16 | After                                            |
| --------------------- | ------------------------ | ------------------------------------------------ |
| chi-halsted-roosevelt | 384                      | 384, as of 2026-12-20T10:37:38Z                  |
| nyc-atlantic-flatbush | 674                      | 674, as of 2026-12-20T10:37:38Z                  |
| ga-chastain-frey      | 226                      | 226, as of 2026-12-16T16:17:00Z                  |
| ga-frey-skipspann     | 98                       | 98, as of 2026-12-16T16:17:00Z                   |
| All four              | 1,382                    | 1,382, as of the oldest corner's day, 2026-12-16 |

- Both cities passed, and neither count changed.
- The Proof page read "Checked 2026-12-20." for Chicago and New York, and "Updated by hand." for both Georgia corners. The two city pages read "on file as of Dec 20, 2026".
- Sentry recorded nothing, which is how the disabled monitor was found.
- What the run read and wrote on production is NOT VERIFIED here: no API reads it, only the dashboard.

## Rollback

- Remove the cron line to stop the job. A manual re-seed with `--discard-refresh` deletes every record the job added and sets `refresh.added` to 0.

# Crash snapshots and corner legs

This folder holds dated crash snapshots for four street corners and the approach legs of
each corner. The app reads them. Scripts in `scripts/data/` make every file here. They use
the Python standard library only.

## What is here

| Path                                         | What it is                                                         |
| -------------------------------------------- | ------------------------------------------------------------------ |
| `snapshots/<slug>/manifest.json`             | Source, query, centre, radius, window, counts, sha256              |
| `snapshots/<slug>/records.json`              | The crash records (NYC and Chicago only, see Georgia below)        |
| `snapshots/<slug>/verification.json`         | Georgia only: proof the private records match the manifest         |
| `corners/<slug>.json`                        | Centre, legs with bearings, road lines in local metres, OSM credit |
| `raw/<slug>/{crashes,vehicles,capture}.json` | The exact NYC and Chicago pulls the records were built from        |
| `raw/osm/<slug>.json`                        | The exact Overpass reply each corner file was built from           |
| `attribution.ts`                             | Credit lines, and the Chicago disclaimer word for word             |
| `snapshots.test.ts`                          | Checks on all of the above, run by `npm test`                      |

## The four corners

All counts use a 40 m radius around the centre.

| Slug                    | Source               | Records | Window                   | Vehicles placed on a leg |
| ----------------------- | -------------------- | ------- | ------------------------ | ------------------------ |
| `ga-chastain-frey`      | GDOT Crash Data Dash | 226     | 2021-01-13 to 2025-12-20 | none (dots only)         |
| `ga-frey-skipspann`     | GDOT Crash Data Dash | 98      | 2021-02-04 to 2025-12-18 | none (dots only)         |
| `nyc-atlantic-flatbush` | NYC Open Data, NYPD  | 674     | 2012-07-03 to 2026-12-04 | 707 of 1338 (52.8%)      |
| `chi-halsted-roosevelt` | City of Chicago, CPD | 384     | 2015-08-29 to 2026-11-18 | 725 of 780 (92.9%)       |

Since 2021-01-01 only: NYC has 143 crashes with 243 of 273 vehicles placed (89.0%), and
Chicago has 208 crashes with 390 of 424 vehicles placed (92.0%).

NYC vehicle rows before 2016 have no travel direction, so none of them can be placed on a
leg. That is why the NYC full-history share is low. Many of them do have a pre-crash action:
of the 538 vehicle rows of the 270 crashes before 2016, 0 have a travel direction and 245
have a pre-crash action. The first travel direction is on a crash of 2016-03-16; pre-crash
actions start on a crash of 2014-05-18. Method: `raw/nyc-atlantic-flatbush/vehicles.json`
joined to the snapshot on `collision_id`, split on the crash's local date, a field counted
when it is not blank. `nyc-era.test.ts` recounts all of this. Chicago notes that citywide
data starts in September 2017 (see `CHICAGO_DATASET_NOTE` in `attribution.ts`).

No row at any of the four corners was dated after its retrieval time or lacked a time of
day, so every `flagged_count` is 0. Tests prove the flag rules on synthetic rows dated year
3202, dated after retrieval, and with no time.

## Coordinates

A crash row whose latitude and longitude are both absent, null or blank
has no position. The bake counts it in the manifest's `missing_coords_count` and never
places it. Any other bad position stops the bake and writes nothing: text that is not a
number (such as `unknown`), NaN or infinity, a latitude past 90 or a longitude past 180,
or one coordinate without the other. `missing_coords_count` is 0 at all four corners. For
NYC and Chicago it can only count rows that came back from the server's 60 m circle
query; that query matches on the row's location, so a crash with no location anywhere in
the city never reaches the pull. For Georgia it counts rows in the whole saved export.

## Georgia rows stay out of this repo

The source is GDOT's public Crash Data Dashboard
(https://gdot.aashtowaresafety.net/crash-data-dashboard), the portal GDOT's Crash Reporting
Unit named on 2026-12-16 when asked about reuse. Its answer: GeoPI, the map layer the first
Georgia snapshots came from, "is not intended as a crash data interface", and "you will need
to credit GDOT for the data". The export is the dashboard's Raw Data tab (the Collisions
Dataset) downloaded as CSV with the county filter set to Cobb and the date filter removed:
127,856 rows, 2021-01-01 to 2025-12-31. The dashboard holds about the last five years, so
these snapshots stop at 2025.

Two notes on the dashboard itself apply to every Georgia dot:

- It says it is "not designed to provide specific details (precise location, detailed crash
  reports, or specific crash statistics) for an individual crash". The credit says the
  locations are approximate.
- It carries the federal notice that, under 23 U.S.C. 407, these records may not be used as
  evidence in a court case for damages arising at a location they name.

GDOT's answer on reuse (2026-12-18, paraphrased): asked whether these crashes could appear as
dots on a free public site, with the date, crash type and an approximate location, credited to
GDOT and keeping the 23 U.S.C. 407 notice, GDOT's crash data team answered by email that this
is fine as long as the data is not used in a paid app. No separate data agreement was asked for.
So Sorry Wave stays free wherever Georgia dots show: no paid tier and no in-app purchase, on
the web, iOS or Android.

The rows are never committed, and the site shows as little of them as it can:

1. `bake_gdot.py` writes Georgia `records.json` outside the repo, to
   `research/data/baked/<slug>/records.json`, and refuses any folder inside the repo. The
   export and its capture record stay outside the repo too.
2. Only the manifest and `verification.json` are committed.
3. `verify_private.py` re-reads the private records and checks them: sha256, count, fields,
   no vehicles, 40 m, dates, each record against its export row, and the known answers (226
   and 98, from a separate count of the same export with pyproj's geodesic). Only then does
   it write `verification.json`. It is never part of `npm test`. Run it by hand after every
   Georgia bake.
4. Georgia records are dots only: `vehicles` is always empty and `pedBike` is `null`. Only
   Date, Time, Latitude, Longitude and Manner of Collision reach a record. Injury, driver,
   agency and every other column stay in the private export.
5. The export has no crash ID. A record's `sourceKey` is `gdd-` and the first 20 hex digits
   of a SHA-256 over every cell of its row, in file column order, each cell's UTF-8 bytes
   preceded by their length as 4 big-endian bytes. Two rows with every cell equal cannot be
   told apart: the export has 223 such groups across Cobb County, none within 40 m of either
   corner. They are listed in the private `gdot-flags.json`, and one inside a corner's radius
   stops the bake.
6. Date and Time are Georgia local time. The bake converts them to UTC with the
   America/New_York zone, so a crash late in the evening has the next day's UTC date.
7. The time the export was downloaded is saved beside it, outside the repo, in
   `<export stem>.capture.json` with the export's sha256. The first bake of an export needs
   `--retrieved-at` and writes that record. Every later bake, `recount.py` and
   `verify_private.py` read the time from the record, never from the file's modified time,
   which a copy or a touch can move. A bake stops if `--retrieved-at` disagrees with the
   record, or if the export changed and no new time is given. NYC and Chicago keep their time
   in `raw/<slug>/capture.json`.
8. Production gets the rows from the private copy, never from the repo:
   `npm run seed:prod -- --deployment NAME`, with that deployment's production deploy key in
   `CONVEX_DEPLOY_KEY` (set in the shell, never in a file). `scripts/seed-prod.mjs` refuses
   before any call when a private file is missing, when the number of records files under
   `<private-dir>/baked` differs from the number of Georgia manifests, or when any sha256,
   row count or row check fails. It prints counts only. Run it with `--dry-run` first: that
   checks everything and sends nothing.
9. Georgia rows leave the server only while the deployment's `SW_GDOT_PUBLIC` env var is
   exactly `1` (`npx convex env set SW_GDOT_PUBLIC 1`). Any other value, or none, keeps them
   there: `corners.pile` leaves them out and sets `rowsHidden`, and `corners.live` still
   counts them. A shown row carries its point and its date, and nothing else. Its
   `collisionType` key is always null, for the installed Android apps
   (`convex/nativeContract.test.ts`); GDOT's own collision type stays on the server.
10. Every place that shows the dots must show the credit
    `Source: Georgia DOT Crash Data Dashboard, downloaded 2026-12-16. Locations are approximate.`
    The seed puts it in the corner's `attribution`. Its date is the UTC day of the manifest's
    `retrieved_at` (`gdotCredit` in `attribution.ts`), never typed by hand.

The dashboard and the earlier GeoPI layer are the same GDOT records. Over the window both
cover at Chastain x Frey (2023-12-18 to 2025-12-31), 80 of GeoPI's 89 crashes match a
dashboard crash to the minute with the same collision type, a median 3.1 m apart; the rest
sit near the 40 m edge. Switching dropped GeoPI's 2026 rows (24 and 14), which the dashboard
does not yet hold.

## Rebuild

```sh
python3 scripts/data/bake_osm.py --all             # fetch OSM via Overpass, write corners
python3 scripts/data/bake_osm.py --all --from-raw  # rebuild corners from raw/osm, no network
python3 scripts/data/bake_nyc.py                   # pull NYC (9 s between requests), build
python3 scripts/data/bake_chicago.py               # pull Chicago (9 s between requests), build
python3 scripts/data/bake_nyc.py --from-raw        # rebuild NYC from raw/, no network
python3 scripts/data/bake_chicago.py --from-raw    # rebuild Chicago from raw/, no network
python3 scripts/data/bake_gdot.py                  # Georgia, from the private GDOT export
python3 scripts/data/verify_private.py             # Georgia, local check, writes verification.json
python3 -I scripts/data/test_bake_gdot.py          # Georgia bake tests, synthetic rows only
python3 scripts/data/recount.py --all              # independent recount of every slug
```

Every script checks its input before it writes anything. A missing or malformed input
stops the script with a non-zero exit and leaves the old outputs as they were. Writes go to
a temp file first and then replace the target. SODA replies must be a JSON list; an
Overpass reply must be a JSON object with an `elements` list; an HTML page is refused.
Every vehicle row must carry its own id (NYC `unique_id`, Chicago `crash_unit_id`), and the
bake stops if an id is missing or appears twice, so one vehicle can never be counted twice.

`recount.py` shares no code with the bake scripts. From the raw pull alone it rebuilds what
each records file should hold, then compares the two record by record. It checks:

- which crashes are in: the exact set of (`sourceKey`, `date`) pairs, picked with a second
  distance method (straight-line distance between earth-centred WGS84 points) and its own
  date parsing, so a crash swapped for another at the same time is caught;
- each record's `x` and `y` (to 0.006 m), `collisionType` and `pedBike`;
- NYC and Chicago: each record's vehicles, joined from the raw vehicle pull by its own code,
  in order, with each vehicle's `leg` (its own leg rule, worked in whole tenths of a degree),
  `maneuver` and `onRed`;
- each manifest's count, window, sha256, `retrieved_at` (against the raw capture) and
  `missing_coords_count`;
- Georgia: each row's key, typed again from rule 5 under Georgia above, and its local time
  converted to UTC by its own code.

It refuses a raw pull with a repeated crash key, a repeated or missing vehicle id, or a
malformed coordinate. It prints `slug count window sha256 missing=N` and exits non-zero on
any difference. For Georgia its messages give counts only, never a row's date or type.

What it does not prove: the heading and maneuver tables in it are typed again from the
table below, so it checks the bakes' code, not that table. It uses the corner files' leg
bearings as given; `bake_osm.py --from-raw` is what rebuilds those.

## Distance

A crash is in a snapshot when its WGS84 geodesic distance to the centre is 40 m or less.
`x` and `y` are drawing coordinates in local metres: `x = dLon * cos(lat0) * 111320` and
`y = dLat * 110540`. That flat formula reads a little short at these latitudes, so every
point drawn is within 40 m of the centre.

The flat formula is not used to pick crashes, because it would let points a few
centimetres past 40 m in. The Georgia geodesic counts (226 and 98) match a separate count of
the same export with pyproj's WGS84 geodesic.

## Legs

A leg is one road leaving the corner. The legs come from OpenStreetMap through Overpass:

1. Take every named road way within 150 m of the corner (link roads and busways left out).
2. Cut each way of a corner's streets with a 45 m circle around the centre. Each crossing
   counts once. A point that sits exactly on the circle is a cut only when the road is
   inside on one side of it and outside on the other, and its direction is the part outside
   the circle. A road that only touches the circle is not cut. No point of a cut street at
   the four corners sits exactly on the circle (the nearest is about 0.09 m off, at Chicago),
   so this rule changes no leg.
3. At each cut, record two bearings, both in degrees clockwise from north:
   - `carriagewayBearings`: where the cut is, seen from the centre.
   - `carriagewayAzimuths`: which way the road runs at the cut, pointing away from the centre.
4. Cuts of the same street whose positions are within 25 degrees are one leg. A divided
   road has two carriageways, so its leg often has two cuts.
5. The leg's `bearingDeg` is the mean of its azimuths. Vehicle placement uses it, because a
   vehicle's heading is a direction of travel, not a position beside a median.

For NYC and Chicago the centre is the centroid of the OSM nodes the two streets share. For
the two Georgia corners the centre is the fixed point the research first used for its GDOT
queries.

| Corner              | Leg                | bearingDeg | Cut positions | Azimuths     |
| ------------------- | ------------------ | ---------- | ------------- | ------------ |
| Atlantic x Flatbush | `atlantic-se`      | 117.0      | 117.0         | 117.0        |
|                     | `flatbush-se`      | 151.2      | 139.0, 156.2  | 151.1, 151.3 |
|                     | `atlantic-nw`      | 296.8      | 296.6         | 296.8        |
|                     | `flatbush-nw`      | 332.8      | 321.1, 340.0  | 332.8, 332.9 |
| Halsted x Roosevelt | `roosevelt-e`      | 89.1       | 82.3, 95.8    | 88.9, 89.2   |
|                     | `halsted-s`        | 178.8      | 178.8         | 178.8        |
|                     | `roosevelt-w`      | 268.8      | 262.4, 275.3  | 268.7, 268.9 |
|                     | `halsted-n`        | 359.1      | 359.2         | 359.1        |
| Chastain x Frey     | `chastain-e`       | 68.2       | 66.0, 89.7    | 67.1, 69.3   |
|                     | `barrett-lakes-se` | 149.3      | 142.7         | 149.3        |
|                     | `chastain-sw`      | 234.8      | 212.1, 234.8  | 233.6, 236.0 |
|                     | `frey-nw`          | 319.2      | 327.3         | 319.2        |
| Frey x Skip Spann   | `frey-n`           | 1.6        | 3.8, 345.8    | 1.5, 1.6     |
|                     | `skip-spann-e`     | 83.1       | 73.4, 88.2    | 83.0, 83.1   |
|                     | `frey-sw`          | 205.4      | 202.4, 220.6  | 204.2, 206.6 |

The research gave known answers in two forms, and the tests check each in its own form:

- Chastain x Frey (Frey 327, Barrett Lakes 143, Chastain east 66 and 90, Chastain west 212
  and 235) are cut positions. All are within 1 degree.
- Atlantic x Flatbush (118 and 295 for Atlantic, 149 and 334 for Flatbush) match the leg
  azimuths within 3 degrees. The mean cut position of `flatbush-nw` is 330.5, which is 3.5
  degrees from 334, because the two carriageways sit either side of the median.

4th Avenue is not a leg of Atlantic x Flatbush at 40 m. Its nearest OSM way is 76.2 m from
the centre, so it never enters the 40 m circle (or the 45 m one).

All four corners were fetched from overpass-api.de on 2026-12-16 (`raw/osm/*.capture.json`
records when). Earlier tries that day got HTTP 502 from overpass-api.de, and an HTML page
with HTTP 200 from overpass.kumi.systems; the script refused both. No leg was entered by
hand.

## Placing a vehicle on a leg

A vehicle approaches from the leg whose outward bearing is nearest its heading plus 180
degrees. The vehicle is left unplaced (`leg: null`) when that leg is more than 45 degrees
off, or beats the next leg by less than 15 degrees.

Headings come from the compass words in the source:

| NYC `travel_direction` | Chicago `travel_direction` | Heading |
| ---------------------- | -------------------------- | ------- |
| North                  | N                          | 0       |
| Northeast              | NE                         | 45      |
| East                   | E                          | 90      |
| Southeast              | SE                         | 135     |
| South                  | S                          | 180     |
| Southwest              | SW                         | 225     |
| West                   | W                          | 270     |
| Northwest              | NW                         | 315     |

Any other value (Unknown, blank) gives no heading, so the vehicle is unplaced.

Maneuvers:

| Maneuver      | NYC `pre_crash`                             | Chicago `maneuver`                            |
| ------------- | ------------------------------------------- | --------------------------------------------- |
| `STRAIGHT`    | Going Straight Ahead                        | STRAIGHT AHEAD                                |
| `LEFT`        | Making Left Turn, Making Left Turn on Red   | TURNING LEFT, SLOW/STOP - LEFT TURN           |
| `RIGHT`       | Making Right Turn, Making Right Turn on Red | TURNING RIGHT, SLOW/STOP - RIGHT TURN         |
| `U_TURN`      | Making U Turn                               | U-TURN                                        |
| `STOPPED`     | Stopped in Traffic, Slowing or Stopping     | SLOW/STOP IN TRAFFIC, SLOW/STOP - LOAD/UNLOAD |
| `LANE_CHANGE` | Changing Lanes, Merging                     | CHANGING LANES, MERGING                       |
| `BACKING`     | Backing                                     | BACKING                                       |
| `PARKED`      | Parked                                      | PARKED, PARKED IN TRAFFIC LANE                |
| `OTHER`       | anything else                               | anything else, including TURNING ON RED       |

`onRed: true` is set for the "on Red" NYC values and for Chicago TURNING ON RED (which does
not say which way the vehicle turned). NYC files no collision type, so its `collisionType`
is `null`. Chicago's is `first_crash_type`; Georgia's is the dashboard's Manner of Collision.

`pedBike` means a different thing in each city, because the two sources file different
things:

- NYC: the crash hurt or killed a walker or cyclist. It comes from the crash row's four
  counts (`number_of_pedestrians_injured`, `number_of_pedestrians_killed`,
  `number_of_cyclist_injured`, `number_of_cyclist_killed`) and nothing else. A bicycle in
  the vehicle table with no one hurt leaves it `false`. NYC files a walker only when the
  walker is hurt, so a "walker or cyclist involved" flag could not be built for NYC.
- Chicago: a walker or cyclist was involved, hurt or not. It is true when the first crash
  type is PEDESTRIAN or PEDALCYCLIST, or any unit is a PEDESTRIAN, BICYCLE or NON-MOTOR
  VEHICLE.

A Chicago pedestrian unit is not a vehicle, so it is left out of `vehicles`; bicycles stay
in, as they do in NYC's vehicle table.

## Lidar

`lidar/<slug>.bin` holds real USGS 3DEP lidar points in a 60 m square around each corner
centre. `lidar/<slug>.json` is its manifest: the resource, the `ept.json` url, counts, the
class histogram, the ground height, the `.bin` sha256, every octree node read (with its
sha256), when they were read, and the command. `scripts/data/bake_lidar.py` writes both.

- Source: the public USGS Entwine Point Tiles on AWS, bucket `usgs-lidar-public`. The bake
  uses the newest resource whose footprint in the USGS boundary list contains the centre.
- `x` and `y` use the corner files' local metres (the formula under Distance). `z` is metres
  above the median height of the box's ground (class 2) points.
- Noise (classes 7 and 18) is dropped. Other class codes stay as the source stores them.
- Each point is 12 bytes, little-endian: int16 `x_dm`, `y_dm`, `z_dm` (decimetres), uint8
  class, r, g, b, then uint16 intensity. No corner has colour in its points (the NYC schema
  has RGB fields, all 0), so r, g, b are 0.
- Over 120,000 points, the bake keeps one point per 0.25 m voxel, then an even stride. The
  manifest's `decimation` says whether that happened.

Not verified: the acquisition dates (`ept.json` states none; the manifest gives what the
points' GPS times suggest), the vertical datum of `ground_z`, and what class 17 means in the
NYC data (there it covers ground and roofs alike).

Licence: USGS 3DEP data is public domain.

Rebuild. It needs the network and saves nothing it fetches:

```sh
python3.13 -m venv ../lidar-venv   # any folder outside the repo
../lidar-venv/bin/python -m pip install -r scripts/data/requirements-lidar.txt
../lidar-venv/bin/python -I scripts/data/bake_lidar.py --all
../lidar-venv/bin/python -I scripts/data/test_bake_lidar.py
```

## Credits and licences

- NYC: NYC Open Data, NYPD. The datasets state no licence; nyc.gov terms of use apply.
- Chicago: City of Chicago Data Portal. Any app built on it must show the disclaimer in
  `attribution.ts` (`CHICAGO_DISCLAIMER`).
- Georgia: Georgia Department of Transportation, Crash Data Dashboard. GDOT asks for credit
  and gives no set wording; it states no licence. Show `gdotCredit` from `attribution.ts`
  wherever Georgia dots appear. The 23 U.S.C. 407 notice above applies. GDOT confirmed by
  email on 2026-12-18 that showing it in a free app is fine and that it must not be used in a
  paid app (see the Georgia section above).
- Corner files are derived from OpenStreetMap data, (c) OpenStreetMap contributors, under
  the Open Database License 1.0 (https://www.openstreetmap.org/copyright). The derived
  corner files are shared under the same licence.

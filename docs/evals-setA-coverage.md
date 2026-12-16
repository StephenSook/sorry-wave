# Set A coverage for NHTSA CISS

Set A dropped: 0 usable narratives, under the 100 needed.

The 2024 and 2025 annual files contain investigator codes for vehicle movements.
Neither release includes the crash narrative field, `CRASH.SUMMARY`. The zero counts
below mean the files supply no narratives. They do not mean investigators wrote none.

## Counts

Each count is unweighted. The turn and straight columns count crashes before the
text requirement. The last two columns require both the movement and the text.

| Year  | Crashes | Vehicle rows | One turn | Single straight | Nonempty narratives | Narrative + turn | Narrative + straight |
| ----- | ------: | -----------: | -------: | --------------: | ------------------: | ---------------: | -------------------: |
| 2024  |   5,290 |        9,212 |    1,375 |           1,368 |                   0 |                0 |                    0 |
| 2025  |   5,560 |        9,713 |    1,460 |           1,492 |                   0 |                0 |                    0 |
| Total |  10,850 |       18,925 |    2,835 |           2,860 |                   0 |                0 |                    0 |

The check covered all 56 CSV tables in 2024 and 72 in 2025, plus their SAS counterparts.
`CRASH.csv` had 31 columns in 2024 and 49 in 2025. Its longest values were 17 and
50 characters, respectively. No CSV header or SAS field supplied a crash summary.
The SAS label "EDR SUMMARY NUMBER" belongs to `EDRSUMMNO`, a recorder record number.
The 2025 `PREMOVETEXT` values are code labels. Neither supplies a narrative.

## Usable rule

This rule uses only the published data. No parser output informed selection.

1. Join `CRASH.csv` and `GV.csv` by `CASEID` within each year. Count each crash once.
   Identify vehicles by `VEHNO` within a case. All vehicle rows matched a crash.
   Each crash's `VEHICLES` count matched the number of rows with `TRANSTAT = 1`.
2. Require a published narrative with at least one non-whitespace character.
   Exclude a narrative with identifying details in full. No text reached this step,
   so privacy exclusions were zero.
3. For a turn, require exactly one vehicle with `PREMOVE` in `{10, 11, 12}`.
   Use that vehicle's number and movement, even if another vehicle went straight.
4. For straight, require exactly one vehicle with `PREMOVE = 1`. Every other vehicle
   must be stopped or disabled/parked (`PREMOVE = 5` or `7`) or out of transport
   (`TRANSTAT = 2`). An unknown movement does not establish that a vehicle was stationary.
5. Score only that vehicle's movement. Leave `fromLeg` null. Do not infer a street
   from a compass direction. The threshold failed before sampling or scoring.

## Field evidence

The NHTSA CISS change log entry for May 29, 2024 names the "SUMMARY text field"
in `CRASH.CSV` for **2017 and 2018**. Those years are outside this count.
Both annual SAS files label `GV.PREMOVE` "PRE-EVENT MOVEMENT" and
`GV.TRANSTAT` "TRANSPORT STATUS". The following entries come directly from the
two release codebooks. Line numbers refer to the files inside the SAS ZIPs.

| Field    | Published entry                         | Use                 | FORMAT24.sas line | FORMAT25.sas line |
| -------- | --------------------------------------- | ------------------- | ----------------: | ----------------: |
| PREMOVE  | `1='Going straight'`                    | `straight`          |              6031 |              7586 |
| PREMOVE  | `10='Turning right'`                    | `right`             |              6040 |              7587 |
| PREMOVE  | `11='Turning left'`                     | `left`              |              6041 |              7588 |
| PREMOVE  | `12='Making a U-turn'`                  | `uturn`             |              6042 |              7589 |
| PREMOVE  | `5='Stopped in road'`                   | Stationary          |              6035 |              7598 |
| PREMOVE  | `7='Disabled or parked in travel lane'` | Stationary          |              6037 |              7600 |
| TRANSTAT | `1='In-Transport'`                      | Vehicle count check |              7035 |              8672 |
| TRANSTAT | `2='Not in-Transport'`                  | Outside traffic     |              7036 |              8673 |

NHTSA lists its analytical and coding manuals on Crash Stats, outside the permitted
download hosts. Manual page numbers remain unverified. The codebooks have no page
numbers. The count covers only the annual bulk files. The separate Case Viewer
returned HTTP 403 and contributes no evidence about narrative availability.

## Source files

Downloaded from NHTSA on 2026-12-16. The complete index and the December 15, 2026
change log entry identify 2025 as the latest release. Each ZIP matched the index
size, passed a ZIP integrity check and contained the expected crash and vehicle tables.

| Download                                                                               |      Bytes | SHA-256                                                            |
| -------------------------------------------------------------------------------------- | ---------: | ------------------------------------------------------------------ |
| [CISS index](https://static.nhtsa.gov/?prefix=nhtsa/downloads/CISS/)                   |     44,959 | `94a6280b93ca10fe96dc59d85c20f19a3e77410749856654c1e47d6c6c28784b` |
| [Change log](https://static.nhtsa.gov/nhtsa/downloads/CISS/Change_log.html)            |     76,478 | `92d83275014b7669bf05166e186edc632ebcb2a968c3184d96038c5c2f0b1eb7` |
| [2024 CSV](https://static.nhtsa.gov/nhtsa/downloads/CISS/2024/CISS_2024_CSV_files.zip) | 18,497,017 | `adb602e31742fbab4782abf1df0bbc2eaab5e771bfef72ed3f0c8f202446a9de` |
| [2024 SAS](https://static.nhtsa.gov/nhtsa/downloads/CISS/2024/CISS_2024_SAS_files.zip) | 26,129,298 | `c7a6eceb4d5dddf5084e7a3cf0534d7bebb6029ee90ad417fc5e0bf288ff8a31` |
| [2025 CSV](https://static.nhtsa.gov/nhtsa/downloads/CISS/2025/CISS_2025_CSV_files.zip) | 25,997,796 | `2be1fbaeb2a1e09de042dc06fe2f609eb22ca52c52079fb46e2adee3b2871f01` |
| [2025 SAS](https://static.nhtsa.gov/nhtsa/downloads/CISS/2025/CISS_2025_SAS_files.zip) | 31,472,785 | `64c4b701bcb3dcc98e63669216ee0162e87fa79986718251c6f09a18b905eb33` |

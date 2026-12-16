# How long was the crossing clear?

**Across all six drone takes, 2 of 125 retained track pairs had gaps below 2 seconds. Both tracked car occupants.** The method labelled both 0.0-second gaps critical. No pair received the "near miss" label. Neither frame establishes a pedestrian close call.

These are staged scenes at the Universidad de Murcia. They cannot tell us how often close calls happen at a Sorry Wave corner.

## Results by take

Each take links to its report. The setup shows the first decoded frame with the crop in teal and the crossing in yellow. All six takes had a marked crossing.

| Take                                                                                                 | Pairs | Excluded | Shortest absolute PET | Near misses | Critical |    Wilson 95% | Wall time |
| ---------------------------------------------------------------------------------------------------- | ----: | -------: | --------------------: | ----------: | -------: | ------------: | --------: |
| [1 no_fall](out/scenario1_drone.json) ([setup](out/scenario1_drone-setup.png))                       |    13 |        2 |                 6.2 s |           0 |        0 | 0.0% to 22.8% |  332.85 s |
| [1 with_fall](out/scenario1_drone_with_fall.json) ([setup](out/scenario1_drone_with_fall-setup.png)) |     6 |        0 |                 2.6 s |           0 |        0 | 0.0% to 39.0% |  306.03 s |
| [2 no_fall](out/scenario2_drone_no_fall.json) ([setup](out/scenario2_drone_no_fall-setup.png))       |    20 |        0 |                 0.0 s |           0 |        1 | 0.9% to 23.6% |  390.73 s |
| [2 with_fall](out/scenario2_drone_with_fall.json) ([setup](out/scenario2_drone_with_fall-setup.png)) |    20 |        0 |                 0.0 s |           0 |        1 | 0.9% to 23.6% |  330.32 s |
| [3 no_fall](out/scenario3_drone_no_fall.json) ([setup](out/scenario3_drone_no_fall-setup.png))       |    28 |        0 |                 5.4 s |           0 |        0 | 0.0% to 12.1% |  327.81 s |
| [3 with_fall](out/scenario3_drone_with_fall.json) ([setup](out/scenario3_drone_with_fall-setup.png)) |    38 |        0 |                 2.9 s |           0 |        0 |  0.0% to 9.2% |  318.13 s |

[Download the summary](out/summary.json). Pairs count retained person and car track IDs. Post-encroachment time (PET) measures the gap between visits to the same square. Critical means an absolute gap below 1.0 second. Near miss means 1.0 to less than 2.0 seconds. The Wilson interval covers the share below 2 seconds, including both labels. Pairs can share tracks, so the independence assumption may fail.

**Why both zeroes remain.** In Scenario 2, the person box moved with the car in both takes. One tracked point left the square on the same sample that the other entered it. The frozen review rule excludes only boxes following motorcycles or bicycles. We kept both car occupants in the counts.

- [No fall, frame 5725](out/scenario2_drone_no_fall-conflict.webp). Person 39 left cell (39, 12) as car 9 entered it at tick 955.
- [With fall, frame 5767](out/scenario2_drone_with_fall-conflict.webp). Car 14 left cell (46, 7) as person 34 entered it at tick 962.

The six CPU times sum to **2,005.87 seconds**. Some runs overlapped. The five new times cover file verification through pair calculation with cached weights. They exclude downloads, visual review and WebP export. The first row retains the original time including evidence export. A separate 288.95-second rerun matched the entire original JSON.

## Scenario 1 no-fall example

| Before the gap                                                                             | After the gap                                                                |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [![Pedestrian 24 in the crossing and car 8 approaching](out/tracked.png)](out/tracked.png) | [![Car 8 enters the highlighted square](out/conflict.png)](out/conflict.png) |
| Frame 2338 is the last sample with pedestrian 24 in cell (30, 12).                         | Frame 2716 is the first sample with car 8 in that cell.                      |

[Full raw view with credit](out/raw.png) · [Track pairs and source frames](out/scenario1_drone.json)

The pedestrian first appears outside the square at frame 2344, sample 391. The car enters at sample 453. The gap is (453 - 391) / 10 = +6.2 seconds. This was the shortest gap in this take.

### What this take counted

- The original CPU run took 332.85 seconds with the model cached. It sampled 1,153 frames and assigned 91 person IDs and 36 car IDs in the crop. IDs can break or change when people walk together. These counts include tracks outside the crossing.
- The first pass found 15 candidate pairs. We checked their boxes against the footage. The person detections at frames 6792 and 6828 followed a motorcycle and rider. The JSON keeps both in `excluded` with their original gaps of -4.7 and -4.9 seconds. The review in `takes.py` matches the entry frame and cell for this clip only. It does not change detection or tracking.

## Reproduce the run

Start at the repository root with uv installed. The first run needs network access to Zenodo, PyPI and Hugging Face.

```sh
cd cv
export UV_CACHE_DIR="$PWD/.cache/uv" HF_HOME="$PWD/.cache/huggingface"
export MPLCONFIGDIR="$PWD/.cache/mpl" XDG_CACHE_HOME="$PWD/.cache" HF_HUB_DISABLE_XET=1
uv sync --locked --python 3.12
uv run python clip.py
/usr/bin/time -p uv run python run.py
uv run pytest -q
```

Keep at least 20 GiB free before downloading. The loader reads ZIP ranges for each missing MP4. It checks the ZIP CRC on extraction and verifies size and SHA-256 against [the lock](data.lock.json). It refuses altered files. The videos and per-sample boxes in `data/<take>.jsonl` stay local. The first line is tick 0.

The runner stages six reports and setup images, one conflict WebP per take below 2 seconds and the summary. It keeps the original Scenario 1 PNGs. If the baseline measurement changes, it saves `data/scenario1_drone-rerun.json` and stops before replacing reports. To match repository formatting, run `npx --yes prettier@3.10.3 --write 'out/*.json'` from this directory.

## How we measured the gap

The frozen method comes from commit `f4a4b24f7343775016551802e3692e100431ca0b`. Before detection, we used frame 0 to set the crop and trace the marked crossing nearest the image center. [The scene list](takes.py) records both in 1280 by 720 coordinates. Scenario 2 uses the full frame because the stripes reach its lower edge.

1. Decode the full video in order. Use the first frame at or after each tenth of a second. Frame numbers start at 0. Resize to 1280 by 720.
2. Run RT-DETR on the fixed crop for that take. Use PyTorch MPS when available, otherwise CPU. Keep person and car detections above 0.1. Track each class separately at 10 Hz with ByteTrack. The high-confidence and activation thresholds are both 0.3.
3. Use the bottom center of the person box to estimate foot position and the center of the car box to estimate car position. Divide each coordinate by 20 and round down. Each cell is 20 by 20 pixels, with the grid origin at the top left. The detail pictures enlarge part of this image four times.
4. Count a visit from the first sample inside until the first sample outside. Require a directly observed transition at both ends. Never fill a missing detection. Only pair tracks seen together in at least one sample. Ignore overlapping visits to the same cell. Keep the smallest absolute gap per pair across shared cells. In a tie, use the earliest second entry, then cell order.
5. Calculate signed post-encroachment time (PET) from [Schachner et al. (2024), equations 1 and 2](https://arxiv.org/pdf/2402.02533#page=3). Pedestrian first gives vehicle entry minus pedestrian exit. Vehicle first gives vehicle exit minus pedestrian entry. That value is negative for a nonzero gap.
6. Label |PET| below 1.0 second "critical", from Archer (2000). Label the rest below 2.0 seconds "near miss", from Tang and Kuwahara (2011). Both count toward the under-2-second share. All other gaps get "other". These are our labels for thresholds reported by [Kondyli, Schrock and Tousif (2023), PDF page 16](https://rosap.ntl.bts.gov/view/dot/72547). The thresholds alone cannot establish danger.
7. Review candidate person boxes against nearby frames. Keep motorcycle and bicycle riders in `excluded` with a reason. Only the two original Scenario 1 no-fall pairs met that rule.

## Sources and licences

**Staged crossing, Universidad de Murcia, CC BY 4.0. Not our corner.**

[Multi-perspective Traffic Video Recording](https://doi.org/10.5281/zenodo.18375218), Zenodo, 2026. Ramon Sanchez-Iborra, Rodrigo Asensio-Garriga, Gonzalo Alarcon-Hellin, Luis Bernal-Escobedo, Stylianos Trevlakis, Theodoros Tsiftsis and Antonio Skarmeta. Universidad de Murcia and InnoCube IKE. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We resized the frames and added credits. The detail views also include crops and annotations. The lock lists the six source paths and byte counts.

The [RT-DETR weights card](https://huggingface.co/PekingU/rtdetr_r50vd_coco_o365/blob/457857cec8ac28ddede40ecee9eed2beca321af8/README.md) lists Apache-2.0. [Transformers](https://pypi.org/project/transformers/4.57.3/) uses Apache-2.0. [Supervision 0.33.4](https://pypi.org/project/supervision/0.33.4/) (MIT) provides detections and polygon zones. Roboflow [moved ByteTrack out of Supervision](https://supervision.roboflow.com/how_to/track_objects/). We use its replacement, `ByteTrackTracker` from [trackers 2.7.1](https://pypi.org/project/trackers/2.7.1/) (Apache-2.0).

## CANNOT VERIFY

- Pixel-to-metre scale, camera calibration and correction for drone movement. A fixed square can drift relative to the paint. A box point does not measure when the whole car clears the crossing.
- Unique pedestrian counts, uninterrupted identities, detection accuracy and true clearance times. The 0.1-second sampling step is the time resolution. It is not an accuracy guarantee.
- A real near miss, a collision, a local risk rate or performance at any Sorry Wave corner.
- Identical results on MPS. Different hardware may change boxes or IDs. Recheck the frames and exclusions if the run changes.

# How long was the crossing clear?

**6.2 seconds** was the shortest gap we measured between a pedestrian and a car using the same square. This video shows that we can time a crossing. **No measured pedestrian-car gap met the near-miss threshold.**

These are staged scenes with an actor, not real collisions, and not our corner. We used the no-fall take. The clip cannot tell us how often close calls happen at a Sorry Wave corner.

| Before the gap                                                                             | After the gap                                                                |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [![Pedestrian 24 in the crossing and car 8 approaching](out/tracked.png)](out/tracked.png) | [![Car 8 enters the highlighted square](out/conflict.png)](out/conflict.png) |
| Frame 2338 is the last sample with pedestrian 24 in cell (30, 12).                         | Frame 2716 is the first sample with car 8 in that cell.                      |

[Full raw view with credit](out/raw.png) · [Track pairs and source frames](out/scenario1_drone.json)

The pedestrian first appears outside the square at frame 2344, sample 391. The car enters at sample 453. The gap is (453 - 391) / 10 = +6.2 seconds. The highlighted frame shows the closest measured pair. It does not show a critical event.

## What the run counted

- The final CPU run took 332.85 seconds with the model cached. It sampled 1,153 frames and assigned 91 person IDs and 36 car IDs in the crop. IDs can break or change when people walk together. These counts include tracks outside the crossing.
- The first pass found 15 candidate pairs. We checked their boxes against the footage. The person detections at frames 6792 and 6828 followed a motorcycle and rider. The JSON keeps both in `excluded` with their original gaps of -4.7 and -4.9 seconds. The review in `run.py` matches the entry frame and cell for this clip only. It does not change detection or tracking.
- Of 13 remaining track pairs, 0 had |PET| below 2 seconds. The nominal Wilson 95% interval is 0% to 22.8% (z = 1.96). Pairs share cars and may repeat people. This descriptive interval assumes independent trials, which this staged sample cannot establish.
- Signed gaps in JSON order, in seconds, were +7.9, +8.8, +8.5, +15.7, +8.7, +6.2, +9.1, +8.5, -7.1, +24.7, +19.2, +19.4 and +17.7.

## Reproduce the run

Start at the repository root with uv installed. The first run needs network access to Zenodo, PyPI and Hugging Face.

```sh
cd cv
export UV_CACHE_DIR="$PWD/.cache/uv" HF_HOME="$PWD/.cache/huggingface"
export MPLCONFIGDIR="$PWD/.cache/mpl" XDG_CACHE_HOME="$PWD/.cache" HF_HUB_DISABLE_XET=1
uv sync --locked --python 3.12
uv run pytest -q
uv run python clip.py
/usr/bin/time -p uv run python run.py
```

The loader requests ZIP ranges for the directory and the named member. It checks the ZIP CRC on extraction and verifies the MP4 size and SHA-256 against [the lock](data.lock.json). It refuses an altered file. The original clip and per-sample boxes in `data/observations.jsonl` stay local. Each JSONL line corresponds to one sample, starting at tick 0. The pipeline writes the report and three PNGs under `out/`. To match the repository's JSON whitespace, run `npx --yes prettier@3.10.3 --write out/scenario1_drone.json` from this directory.

## How we measured the gap

1. Decode the full video in order. Use the first frame at or after each tenth of a second. Frame numbers start at 0. Resize to 1280 by 720. The drone looks at the roundabout at an angle.
2. Run RT-DETR on the 256 by 256 crop from (464, 112) to (720, 368). Use PyTorch MPS when available, otherwise CPU. Keep person and car detections above 0.1. Track each class separately at 10 Hz with ByteTrack. The high-confidence and activation thresholds are both 0.3.
3. Use the marked crossing above the sculpture. The JSON gives the polygon in full resized image coordinates. Use the bottom center of the person box to estimate foot position and the center of the car box to estimate car position. Divide each coordinate by 20 and round down. Each cell is 20 by 20 pixels, with the grid origin at the top left. The detail pictures enlarge part of this image four times.
4. Count a visit from the first sample inside until the first sample outside. Require a directly observed transition at both ends. Never fill a missing detection. Only pair tracks seen together in at least one sample. Ignore overlapping visits to the same cell. Keep the smallest absolute gap per pair across shared cells. In a tie, use the earliest second entry, then cell order.
5. Calculate signed post-encroachment time (PET) from [Schachner et al. (2024), equations 1 and 2](https://arxiv.org/pdf/2402.02533#page=3). Pedestrian first gives vehicle entry minus pedestrian exit. Vehicle first gives vehicle exit minus pedestrian entry. That value is negative for a nonzero gap.
6. Label |PET| below 1.0 second "critical", from Archer (2000). Label the rest below 2.0 seconds "near miss", from Tang and Kuwahara (2011). Both count toward the under-2-second share. All other gaps get "other". These are our labels for thresholds reported by [Kondyli, Schrock and Tousif (2023), PDF page 16](https://rosap.ntl.bts.gov/view/dot/72547). The thresholds alone cannot establish danger.

## Sources and licences

**Staged crossing, Universidad de Murcia, CC BY 4.0. Not our corner.**

[Multi-perspective Traffic Video Recording](https://doi.org/10.5281/zenodo.18375218), Zenodo, 2026. Ramon Sanchez-Iborra, Rodrigo Asensio-Garriga, Gonzalo Alarcon-Hellin, Luis Bernal-Escobedo, Stylianos Trevlakis, Theodoros Tsiftsis and Antonio Skarmeta. Universidad de Murcia and InnoCube IKE. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We resized the frames and added credits. The detail views also include crops and annotations. The source file is `Scenario 1/Drone/Drone_1_no_fall.MP4` (867,730,380 bytes).

The [RT-DETR weights card](https://huggingface.co/PekingU/rtdetr_r50vd_coco_o365/blob/457857cec8ac28ddede40ecee9eed2beca321af8/README.md) lists Apache-2.0. [Transformers](https://pypi.org/project/transformers/4.57.3/) uses Apache-2.0. [Supervision 0.33.4](https://pypi.org/project/supervision/0.33.4/) (MIT) provides detections and polygon zones. Roboflow [moved ByteTrack out of Supervision](https://supervision.roboflow.com/how_to/track_objects/). We use its replacement, `ByteTrackTracker` from [trackers 2.7.1](https://pypi.org/project/trackers/2.7.1/) (Apache-2.0).

## NOT VERIFIED

- Pixel-to-metre scale, camera calibration and correction for drone movement. A fixed square can drift relative to the paint. A box point does not measure when the whole car clears the crossing.
- Unique pedestrian counts, uninterrupted identities, detection accuracy and true clearance times. The 0.1-second sampling step is the time resolution. It is not an accuracy guarantee.
- A real near miss, a collision, a local risk rate or performance at any Sorry Wave corner.
- Identical results on MPS. Different hardware may change boxes or IDs. Recheck the frames and exclusions if the run changes.

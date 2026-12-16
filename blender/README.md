# Blender renders and table-top models

Rendered with Blender from the same data files the site uses.

These stills show the idea of the site's time machine as hero images. The floor is the corner as USGS lidar saw it. Each crash record on file rises from its spot to the height of its date: old records sit low, new records sit high. Nothing in them is drawn from anywhere but the files in `data/`.

## Table-top models for AR

Each `public/models/<slug>.glb` uses metres at **1:200**. The origin is the corner centre at ground level. +X points east, +Y points up and -Z points north. The 60 m lidar square measures 30 cm on a table. The 82 m time axis measures 41 cm.

The ground is one flat plane with a 512 x 512 PNG baked from street-level lidar intensity. This keeps the paint detail with just two triangles. Nearby returns share pixels and gaps stay dark. Thin grey ribbons follow OpenStreetMap centre lines out to 50 m from the centre. The ribbons show direction only.

Chicago and Brooklyn share the stills' spot and local date rules below. Each crash adds one instance of a small yellow sphere (`#FFD21F`). Older records sit lower. Records at the same spot on the same day overlap. Both Kennesaw models contain only roads and ground because the Georgia crash rows are outside this repo.

| File                        |   Bytes | Markers | Khronos errors |
| --------------------------- | ------: | ------: | -------------: |
| `chi-halsted-roosevelt.glb` | 296,028 |     384 |              0 |
| `ga-chastain-frey.glb`      | 190,220 |       0 |              0 |
| `ga-frey-skipspann.glb`     | 184,828 |       0 |              0 |
| `nyc-atlantic-flatbush.glb` | 197,108 |     674 |              0 |

### Export a corner

Run from the repo root with Blender 5.3 and Node.js 22.14 or later. Keep `npx` on the path.

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender
"$B" -b --python-exit-code 1 -P blender/export_gltf.py -- --slug chi-halsted-roosevelt
"$B" -b --python-exit-code 1 -P blender/export_gltf.py -- --slug ga-chastain-frey
"$B" -b --python-exit-code 1 -P blender/export_gltf.py -- --slug ga-frey-skipspann
"$B" -b --python-exit-code 1 -P blender/export_gltf.py -- --slug nyc-atlantic-flatbush
```

The exporter runs `npx -y gltfpack@1.3.0` with meshopt compression, 16-bit position and texture quantization, and GPU instancing. The viewer needs `EXT_meshopt_compression` and `KHR_mesh_quantization`, plus `EXT_mesh_gpu_instancing` for Chicago and Brooklyn. Use `KHR_materials_unlit` to preserve the colours.

The Khronos package has no command-line executable. The exporter runs its `validateBytes` API through `npx` on the packed file. Khronos reports compression and instancing as unsupported, so the checker also decodes the meshopt buffers and checks the instance counts. To check a file separately, pass its expected marker count as the last argument.

```sh
npx -y --package=gltf-validator@2.0.0-dev.3.10 --package=meshoptimizer@1.3.0 node blender/validate.cjs public/models/chi-halsted-roosevelt.glb 384
```

A missing corner stops the export before any output. Only a validated file of at most 1,500,000 bytes replaces the model. The exporter never writes stills. Run the file safety tests without Blender with `python3 -B -m unittest discover -s blender`.

### Export for phone viewers

Add `--ar` after the slug to export only the phone files. Keep `usdchecker` on the path.

```sh
"$B" -b --python-exit-code 1 -P blender/export_gltf.py -- --slug chi-halsted-roosevelt --ar
npx -y --package=gltf-validator@2.0.0-dev.3.10 node blender/validate.cjs public/models/chi-halsted-roosevelt-ar.glb 384 --plain
usdchecker public/models/chi-halsted-roosevelt.usdz
```

Scene Viewer uses `<slug>-ar.glb` without extensions. Quick Look uses `<slug>.usdz`. Both use the same 1:200 geometry and a single mesh for all markers where present. The exporter checks both files and the 3,000,000 byte limit per file before replacing either.

## The images

- `docs/images/render-chi-halsted-roosevelt.png` (2400x1350): Halsted St x Roosevelt Rd, Chicago. 384 records at 27 spots, record window 2015-08-29 to 2026-11-18. The painted crosswalks show as bright ladder stripes across all four legs (lidar return intensity).
- `docs/images/render-nyc-atlantic-flatbush.png` (2400x1350): Atlantic Ave x Flatbush Ave, Brooklyn. 674 records at 9 spots, record window 2012-07-03 to 2026-12-04. 655 of the records sit at three positions less than half a metre apart, 2.5 to 2.9 m south-east of the centre, so they stand as one column. Why so many records share a position is not checked here.
- `docs/images/render-ga-chastain-frey.png` (2400x1350): Chastain Rd x Frey Rd, Kennesaw, GA. Roads and lidar only. The Georgia crash rows are not in this repo, so this image has no crash marks.
- `docs/images/card-chi-halsted-roosevelt.png` (1200x630): the Chicago scene as a social card.
- `docs/images/card-nyc-atlantic-flatbush.png` (1200x630): the Brooklyn scene as a social card.

## Make them again

Blender 5.3 or later. From the repo root:

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender
$B -b -P blender/scene.py -- --slug chi-halsted-roosevelt --out docs/images/render-chi-halsted-roosevelt.png --size 2400x1350
$B -b -P blender/scene.py -- --slug nyc-atlantic-flatbush --out docs/images/render-nyc-atlantic-flatbush.png --size 2400x1350
$B -b -P blender/scene.py -- --slug ga-chastain-frey --out docs/images/render-ga-chastain-frey.png --size 2400x1350
$B -b -P blender/scene.py -- --slug chi-halsted-roosevelt --out docs/images/card-chi-halsted-roosevelt.png --size 1200x630
$B -b -P blender/scene.py -- --slug nyc-atlantic-flatbush --out docs/images/card-nyc-atlantic-flatbush.png --size 1200x630
```

Each render takes about 12 s (2400x1350) or 3 s (1200x630) with Cycles on an Apple M5 Pro GPU. Two runs give the same picture but not the same bytes, because GPU sampling and the denoiser are not bit-exact.

Options: `--engine EEVEE` if Cycles fails, `--samples` (default 96), `--lens` (default 35 mm), `--azimuth` (default -20, degrees the camera swings west from due south), `--fill` (default 0.9), `--time-height` (default 82 m), `--no-crashes`.

Before it draws, the script checks `data/lidar/<slug>.bin` against the byte count and sha256 in `data/lidar/<slug>.json`, and `records.json` against the row count and sha256 in its manifest. It stops on any mismatch.

## What is data and what is styling

- Height is time. The record window runs from 0 m (`window_start` in the manifest) to 82 m (the day after `window_end`), the same 82 m over a 40 m disc the site's time machine uses. The site ends the axis at the later of now and that day; the renders use that day so they do not change over time.
- A record's date is its local calendar day in the corner's time zone, by the rule in `convex/localDate.ts`.
- Records share a spot by the 2D drawing's rule (`groupSpots` in `src/corner/geometry.ts`, merge distance 2.56 m on a phone). Every record of a spot is drawn at the spot's busiest exact position. A faint yellow thread runs from the floor to the spot's newest record.
- Lidar: one dot per point, sized from the point spacing. Street level is grey by return intensity, scaled by the class 2 ground points: class 2, plus points of other non-vegetation classes within 0.5 m of the ground height, because the NYC tiles file street points under class 17. Vegetation (classes 3, 4, 5) is dim green, brighter with height. Everything else is dim blue-grey, brighter with height. In Brooklyn this includes a flat layer of points about 19 m up, north-east of the centre, likely a roof.
- Road lines are the OpenStreetMap centre lines in `data/corners/<slug>.json`, faded out between 40 m and 50 m from the centre. Their width is not the road width.
- The dashed circle is 40 m, the distance the crash records are kept within.
- The camera is a 35 mm perspective camera tilted 58 degrees from straight overhead, from the south swung 20 degrees west, framed to fit everything above. The site uses an orthographic camera at the same tilt.
- Colours: crash marks `#FFD21F`, background `#06080D`, Standard view transform, a soft bloom in the compositor.

## Limits

- The lidar and the crash records are from different years. The GPS times in the points suggest April to May 2017 (Chicago), April 2014 (Brooklyn) and April 2019 (Kennesaw). These dates are inferred, not verified; see `acquisition_evidence` in each `data/lidar/<slug>.json`. The street may look different today.
- The road lines are today's map. Their match to the paint in the lidar was checked by eye only.
- Heights are metres above the median ground of each 60 m lidar box. The vertical datum is not verified.
- No corner's lidar has colour, so the greys and greens are drawn from intensity, class and height.
- What class 17 means in the NYC data is not verified.

## Sources and licences

When sharing a still or model outside this repo, put its credits beside it.

- Lidar: USGS 3D Elevation Program (3DEP), public domain. Resources `USGS_LPC_IL_4County_Cook_2017_LAS_2019` (Chicago), `NY_NewYorkCity` (Brooklyn), `GA_Statewide_B2_2018` (Kennesaw), as named in `data/lidar/<slug>.json`.
- Road lines: © OpenStreetMap contributors, ODbL. https://www.openstreetmap.org/copyright
- Brooklyn: Crash data: NYC Open Data, Motor Vehicle Collisions (Crashes h9gi-nx95, Vehicles bm4k-52h4), Police Department (NYPD).
- Chicago: Crash data: City of Chicago Data Portal, Traffic Crashes (Crashes 85ca-t3if, Vehicles 68nd-jvt3), Chicago Police Department.
- Chicago disclaimer, as the City of Chicago requires: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one’s own risk."
- Kennesaw: no crash data is drawn.

The credit lines are the ones in `data/attribution.ts`.

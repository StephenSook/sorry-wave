# Sorry Wave crash report

Open [the offline report](../public/stats/report.html) or serve it at `/stats/report.html`.
The same R run writes [the numbers for the proof page](out/summary.json). No server or private data is needed.

## Rebuild from the repository root

Use R 4.6.2 and Pandoc. Install only the three direct packages and their required dependencies.
[R-PACKAGES.txt](R-PACKAGES.txt) pins all versions used for this build.

```sh
mkdir -p stats/.Rlib
export R_LIBS_USER="$PWD/stats/.Rlib"
Rscript -e 'install.packages(c("rmarkdown", "knitr", "jsonlite"), repos="https://cloud.r-project.org", lib=Sys.getenv("R_LIBS_USER"))'
Rscript stats/tests/test_wilson.R
Rscript stats/tests/test_parity.R
Rscript stats/tests/test_models.R
Rscript stats/parity.R
Rscript stats/render.R
npm run -s check:text
```

The render uses base R graphics with Cairo. It runs the repository's Prettier if available.
To compare the installed packages with the pins, run

```sh
Rscript -e 'p <- installed.packages(lib.loc=Sys.getenv("R_LIBS_USER")); stopifnot(all(readLines("stats/R-PACKAGES.txt") %in% paste(p[,"Package"],p[,"Version"],sep="==")))'
```

## What parity checks

- R checks each public snapshot's SHA-256, dates and radius, then compares the count with its manifest and `docs/facts.json`.
- The fact sheet has no movement counts. Those comparisons read `Unpublished` in the report and `null` in JSON. No missing count becomes zero.
- The test independently flattens the vehicle lists, keeps the first qualifying vehicle per crash and checks each key, including empty groups. It also tests a complete set of temporary movement facts named `<slug> <leg>:<turn>` and `<slug> unassigned`, then changes one count to prove rejection.
- Georgia totals come only from the fact sheet. R cannot verify them without the private rows.

**Failure proof.** `test_parity.R` ran the real command against the original file (exit 0). It raised the expected NYC total from 674 to 675 in a temporary copy. `Rscript stats/parity.R <copy>` reported the NYC mismatch and exited 1. The test restored the copy from the original, verified exit 0 and removed the copy. The tracked fact sheet stayed unchanged.

## How to read the numbers

- A movement is the first placed vehicle going straight, turning left or right, or making a U-turn. This follows `movementKeyOf` in `convex/seed.ts`. Fisher's test needs each crash in one group, so the report keeps that rule. The site's match line counts a crash under every way its vehicles moved (`movementFieldsOf` in `src/kernel/movements.ts`), so its number can be higher. Each movement share uses all in-radius records, including unassigned crashes. Wilson bounds and shares in JSON are fractions.
- Leg IDs come from `data/corners/`. The manifests supply the date windows. R groups timestamps by the city's local year and keeps full years, including zero counts. The Poisson rate ratio is the exponent of the year coefficient. Its interval uses the model standard error on the log scale.
- Chicago's full window includes years with limited district coverage. The second estimate starts with the first full year after citywide reporting began, per `data/attribution.ts`.
- The NYC comparison excludes both change years and divides the later rate by the earlier rate. It uses an exact Poisson interval with years as exposure. [The date excerpt](nyc-eras.txt) is from lines 10 and 11 of `src/machine/a11y.tsx` at `c9c06474a3bb670eb366b66d2c8228adaa6865f9` on `cx-machine`. R reads the source directly when present. The excerpt keeps this branch independent.
- Fisher's exact test compares flagged and unflagged crashes across observed movements within each city. It needs at least two movements and both outcomes. See [the data definitions](../data/README.md) for the difference between NYC injuries and Chicago involvement.

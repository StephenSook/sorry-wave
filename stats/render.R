# Run from the repository root. Formatting is optional for an offline R build.
.libPaths(c("stats/.Rlib", .libPaths()))
dir.create("public/stats", recursive = TRUE, showWarnings = FALSE)
rmarkdown::render("stats/report.Rmd", output_file = "../public/stats/report.html",
                  quiet = TRUE)
outputs <- c("public/stats/report.html", "stats/out/summary.json")
stopifnot(all(file.size(outputs) > 0))

prettier <- "node_modules/.bin/prettier"
if (!file.exists(prettier)) prettier <- Sys.which("prettier")
if (nzchar(prettier)) {
  stopifnot(system2(prettier, c("--write", outputs)) == 0L)
} else {
  message("Report ready. Run the repository's Prettier on both outputs before committing.")
}

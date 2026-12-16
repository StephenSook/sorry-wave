source("stats/counts.R")
args <- commandArgs(trailingOnly = TRUE)
if (length(args) > 1) stop("Usage: Rscript stats/parity.R [facts.json]")
data <- if (length(args)) recount(args[1]) else recount()
for (x in data$corners) {
  cat(x$slug, "\n")
  print(x$parity, row.names = FALSE, na.print = "unpublished")
}
cat("Private rows, published totals only:\n")
print(data$georgia, row.names = FALSE)
require_match(data)
cat("Totals match. Unpublished movements have no fact-sheet comparison.\n")

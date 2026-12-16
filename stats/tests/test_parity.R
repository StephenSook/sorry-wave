source("stats/counts.R")

# Exercise the CLI with a temporary copy. Never rewrite the site's fact sheet.
check_cli <- function(path, expected, pattern) {
  output <- suppressWarnings(system2(file.path(R.home("bin"), "Rscript"),
                    c("stats/parity.R", shQuote(path)), stdout = TRUE, stderr = TRUE))
  status <- attr(output, "status")
  if (is.null(status)) status <- 0L
  if (status != expected || !any(grepl(pattern, output, fixed = TRUE))) {
    stop(paste(output, collapse = "\n"))
  }
  cat(pattern, "exit", status, "\n")
}

test_parity <- function() {
  original <- "docs/facts.json"
  tmp <- tempfile(fileext = ".json")
  on.exit(unlink(tmp))
  check_cli(original, 0, "Totals match")
  facts <- jsonlite::read_json(original)
  target <- paste(slugs[1], "crash records")
  i <- match(target, vapply(facts, `[[`, "", "name"))
  facts[[i]]$value <- facts[[i]]$value + 1L
  jsonlite::write_json(facts, tmp, auto_unbox = TRUE)
  check_cli(tmp, 1, paste("Mismatch:", target))
  stopifnot(file.copy(original, tmp, overwrite = TRUE))
  check_cli(tmp, 0, "Totals match")

  # Check every movement independently, by flattening vehicles in file order.
  for (slug in slugs) {
    corner <- read_corner(slug)
    records <- jsonlite::read_json(file.path("data/snapshots", slug, "records.json"),
                                   simplifyVector = TRUE)
    vehicles <- do.call(rbind, lapply(Filter(NROW, records$vehicles), function(v) {
      v[c("leg", "maneuver")]
    }))
    vehicles$id <- rep(seq_len(nrow(records)), vapply(records$vehicles, NROW, 0L))
    valid <- subset(vehicles, !is.na(leg) & maneuver %in% c("LEFT", "RIGHT", "STRAIGHT", "U_TURN"))
    first <- valid[!duplicated(valid$id), ]
    expected <- rep("unassigned", nrow(records))
    expected[first$id] <- paste(first$leg, first$maneuver, sep = ":")
    stopifnot(identical(expected, corner$rows$key),
              sum(corner$counts) == nrow(records),
              length(corner$counts) == 4 * length(corner$legs) + 1)
    for (key in names(corner$counts)) {
      stopifnot(corner$counts[[key]] == sum(expected == key))
    }
    # Exercise the comparison path even when the site publishes only totals.
    with_keys <- read_facts(original)
    for (key in names(corner$counts)) {
      with_keys[[paste(slug, key)]] <- list(value = sum(expected == key))
    }
    stopifnot(all(compare_counts(corner, with_keys)$match))
    with_keys[[paste(slug, key)]]$value <- sum(expected == key) + 1
    corner$parity <- compare_counts(corner, with_keys)
    failure <- tryCatch(require_match(list(corners = list(corner))), error = identity)
    stopifnot(inherits(failure, "error"), grepl(paste(slug, key), conditionMessage(failure)))
    cat(slug, "all movement keys agree\n")
  }
}
test_parity()

# Run from the repository root. Only the two public snapshots supply rows.
.libPaths(c("stats/.Rlib", .libPaths()))
slugs <- c("nyc-atlantic-flatbush", "chi-halsted-roosevelt")
turns <- c("STRAIGHT", "LEFT", "RIGHT", "U_TURN")

# Same rule as movementKeyOf in convex/seed.ts. Vehicle order matters.
movement <- function(vehicles) {
  for (v in vehicles) {
    if (!is.null(v$leg) && v$maneuver %in% turns) return(paste(v$leg, v$maneuver, sep = ":"))
  }
  "unassigned"
}

read_corner <- function(slug) {
  stopifnot(slug %in% slugs)
  corner <- jsonlite::read_json(file.path("data/corners", paste0(slug, ".json")))
  legs <- vapply(corner$legs, `[[`, "", "legId")
  folder <- file.path("data/snapshots", slug)
  m <- jsonlite::read_json(file.path(folder, "manifest.json"))
  path <- file.path(folder, "records.json")
  stopifnot(corner$slug == slug, length(legs) > 0, !anyDuplicated(legs),
            isTRUE(m$records_in_repo), m$radius_m == corner$radius_m, m$radius_m > 0,
            identical(unname(tools::sha256sum(path)), m$sha256))

  records <- jsonlite::read_json(path)
  in_radius <- vapply(records, function(r) sqrt(r$x^2 + r$y^2) <= m$radius_m, TRUE)
  stopifnot(!anyNA(in_radius), sum(in_radius) == m$row_count)
  records <- records[in_radius]
  dates <- vapply(records, `[[`, "", "date")
  stopifnot(identical(range(substr(dates, 1, 10)), c(m$window_start, m$window_end)),
            !anyDuplicated(vapply(records, `[[`, "", "sourceKey")))
  tz <- switch(corner$source, nyc = "America/New_York", chicago = "America/Chicago")
  time <- as.POSIXct(dates, format = "%Y-%m-%dT%H:%M:%SZ", tz = "UTC")
  rows <- data.frame(year = as.integer(format(time, "%Y", tz = tz)),
                     key = vapply(records, function(r) movement(r$vehicles), ""),
                     pedBike = vapply(records, `[[`, TRUE, "pedBike"))
  keys <- c(as.vector(outer(legs, turns, paste, sep = ":")), "unassigned")
  stopifnot(!anyNA(rows), all(rows$key %in% keys))
  counts <- setNames(tabulate(match(rows$key, keys), nbins = length(keys)), keys)
  stopifnot(sum(counts) == nrow(rows))
  list(slug = slug, manifest = m, legs = legs, rows = rows, counts = counts)
}

read_facts <- function(path) {
  facts <- jsonlite::read_json(path)
  names(facts) <- vapply(facts, `[[`, "", "name")
  stopifnot(!anyDuplicated(names(facts)))
  facts
}

published <- function(facts, name) {
  value <- facts[[name]]$value
  if (!is.numeric(value) || length(value) != 1 || !is.finite(value) ||
      value < 0 || value != floor(value)) stop("Invalid or missing count: ", name)
  value
}

compare_counts <- function(corner, facts) {
  slug <- corner$slug
  actual <- c(total = nrow(corner$rows), corner$counts)
  labels <- paste(slug, c("crash records", names(corner$counts)))
  # No movement entries in the original fact sheet. Never treat absence as zero.
  candidates <- names(facts)[startsWith(names(facts), paste0(slug, " "))]
  candidates <- candidates[grepl("movement|:|unassigned", candidates, ignore.case = TRUE)]
  if (length(candidates) && !setequal(candidates, labels[-1])) {
    stop("Incomplete or unfamiliar movement facts for ", slug)
  }
  expected <- vapply(labels, function(name) {
    if (name != labels[1] && !length(candidates)) return(NA_real_)
    published(facts, name)
  }, 0.0)
  data.frame(key = names(actual), count = unname(actual), published = unname(expected),
             match = unname(actual == expected), row.names = NULL)
}

recount <- function(path = "docs/facts.json") {
  facts <- read_facts(path)
  corners <- lapply(setNames(slugs, slugs), function(slug) {
    x <- read_corner(slug)
    x$parity <- compare_counts(x, facts)
    x
  })
  ga <- grep("^ga-.* crash records$", names(facts), value = TRUE)
  stopifnot(length(ga) > 0)
  georgia <- data.frame(slug = sub(" crash records$", "", ga),
                        published = vapply(ga, function(n) published(facts, n), 0.0),
                        row.names = NULL)
  list(corners = corners, georgia = georgia)
}

require_match <- function(data) {
  for (x in data$corners) {
    p <- x$parity
    for (i in which(!p$match)) {
      label <- if (p$key[i] == "total") "crash records" else p$key[i]
      stop(sprintf("Mismatch: %s %s (R %d, published %d)",
                   x$slug, label, p$count[i], p$published[i]))
    }
  }
}

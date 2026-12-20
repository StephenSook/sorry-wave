wilson <- function(k, n) {
  stopifnot(length(n) == 1, length(k) == 1, is.finite(n), is.finite(k),
            n == floor(n), k == floor(k), n > 0, k >= 0, k <= n)
  z <- qnorm(0.975)
  p <- k / n
  center <- (k + z^2 / 2) / (n + z^2)
  half <- z * sqrt(k * (1 - p) + z^2 / 4) / (n + z^2)
  c(lower = if (k == 0) 0 else center - half,
    upper = if (k == n) 1 else center + half)
}

annual_counts <- function(year, manifest) {
  start <- manifest$window_start
  end <- manifest$window_end
  years <- seq.int(as.integer(substr(start, 1, 4)), as.integer(substr(end, 1, 4)))
  full <- years[paste0(years, "-01-01") >= start & paste0(years, "-12-31") <= end]
  data.frame(year = full, count = tabulate(match(year, full), nbins = length(full)))
}

trend <- function(annual) {
  # Center the years to keep the intercept near the observed counts.
  fit <- glm(count ~ I(year - min(year)), family = poisson(), data = annual)
  stopifnot(fit$converged)
  slope <- coef(fit)[[2]]
  margin <- qnorm(0.975) * sqrt(vcov(fit)[2, 2])
  list(ratio = exp(slope), lower = exp(slope - margin), upper = exp(slope + margin))
}

before_after <- function(annual, changes) {
  period <- function(use) {
    n <- sum(annual$count[use])
    stopifnot(any(use))
    list(years = annual$year[use], count = n, rate = n / sum(use))
  }
  before <- period(annual$year < min(changes))
  after <- period(annual$year > max(changes))
  result <- poisson.test(c(after$count, before$count),
                         c(length(after$years), length(before$years)))
  list(before = before, after = after, ratio = unname(result$estimate),
       lower = result$conf.int[1], upper = result$conf.int[2])
}

# One two-sided test per corner across observed movements, no simulation.
exact_test <- function(count, flagged) {
  cells <- cbind(flagged, count - flagged)[count > 0, , drop = FALSE]
  if (nrow(cells) < 2 || any(colSums(cells) == 0)) return(NA_real_)
  fisher.test(cells, workspace = 3e7)$p.value
}

analyze <- function(x) {
  m <- x$manifest
  rows <- x$rows
  annual <- annual_counts(rows$year, m)
  movements <- x$parity[-1, ]
  bounds <- t(vapply(movements$count, wilson, numeric(2), n = nrow(rows)))
  movements$share <- movements$count / nrow(rows)
  movements$lower <- bounds[, 1]
  movements$upper <- bounds[, 2]
  movements$pedBike <- tabulate(match(rows$key[rows$pedBike], movements$key),
                               nbins = nrow(movements))
  placed <- movements$key != "unassigned"
  list(name = m$center_name, start = m$window_start, end = m$window_end,
       sha256 = m$sha256, radius = m$radius_m, total = nrow(rows),
       published = x$parity$published[1], match = x$parity$match[1],
       assigned = sum(movements$count[placed]), movements = movements,
       pedBike = sum(rows$pedBike), assignedPedBike = sum(movements$pedBike[placed]),
       fisherP = exact_test(movements$count[placed], movements$pedBike[placed]),
       partial = setdiff(range(rows$year), annual$year),
       annual = annual, trend = trend(annual))
}

# The pinned excerpt also works on branches without the time view.
era_notes <- function() {
  path <- "src/machine/a11y.tsx"
  lines <- readLines(if (file.exists(path)) path else "stats/nyc-eras.txt")
  events <- grep("Rubber island|Refuge islands", lines, value = TRUE)
  stopifnot(length(events) == 2)
  fields <- do.call(rbind, strsplit(events, '"', fixed = TRUE))
  data.frame(date = fields[, 2], year = as.integer(substr(fields[, 4], 1, 4)),
             event = fields[, 6])
}

credit <- function(id) {
  lines <- readLines("data/attribution.ts")
  prefix <- paste0("export const ", id, " =")
  i <- which(startsWith(lines, prefix))
  stopifnot(length(i) == 1)
  value <- trimws(substring(lines[i], nchar(prefix) + 1))
  if (!nzchar(value)) value <- trimws(lines[i + 1])
  jsonlite::fromJSON(sub(";$", "", value))
}

# The one day all four snapshots were retrieved. Two days would need two dates in the report.
snapshot_day <- function() {
  files <- Sys.glob("data/snapshots/*/manifest.json")
  days <- vapply(files, function(f) substr(jsonlite::read_json(f)$retrieved_at, 1, 10), "")
  stopifnot(length(files) == 4, grepl("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", days),
            length(unique(days)) == 1)
  unname(days[1])
}

report_data <- function() {
  data <- recount()
  require_match(data)
  corners <- lapply(data$corners, analyze)
  eras <- era_notes()
  nyc <- corners[["nyc-atlantic-flatbush"]]
  chi <- corners[["chi-halsted-roosevelt"]]
  note <- credit("CHICAGO_DATASET_NOTE")
  coverage <- as.integer(sub(".*until [A-Za-z]+ ([0-9]{4})\\.", "\\1", note))
  stopifnot(is.finite(coverage))
  complete <- chi$annual[chi$annual$year > coverage, ]
  list(asOf = snapshot_day(), corners = corners, georgia = data$georgia, eras = eras,
       nycChanges = before_after(nyc$annual, eras$year),
       chicagoCitywide = c(list(years = complete$year), trend(complete)))
}

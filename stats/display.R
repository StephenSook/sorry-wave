span <- function(years) paste(range(years), collapse = " to ")
percent <- function(x) sprintf("%.1f%%", 100 * x)
ratio <- function(x) sprintf("%.3f (95%% interval %.3f to %.3f)", x$ratio, x$lower, x$upper)
match_text <- function(x) ifelse(is.na(x), "Unpublished", ifelse(x, "Yes", "No"))

movement_label <- function(key) {
  if (key == "unassigned") return("Unassigned")
  parts <- strsplit(key, "[-:]")[[1]]
  turn <- switch(parts[3], STRAIGHT = "straight", RIGHT = "right",
                 LEFT = "left", U_TURN = "U-turn")
  paste(tools::toTitleCase(parts[1]), toupper(parts[2]), turn)
}

leading <- function(x) {
  d <- subset(x$movements, key != "unassigned")
  top <- d[which.max(d$count), ]
  sprintf("%s, %d of %d (%s)", movement_label(top$key), top$count, x$total, percent(top$share))
}

show_table <- function(data) {
  cat("\n\n", knitr::kable(data, format = "html", row.names = FALSE,
                          align = c("l", rep("r", ncol(data) - 1))), "\n\n")
}

show_movements <- function(x) {
  d <- x$movements
  d <- d[order(d$key == "unassigned", -d$count, d$key), ]
  table <- data.frame(
    "From / move" = vapply(d$key, movement_label, ""),
    "R count" = d$count,
    "Share" = percent(d$share),
    "Wilson 95%" = paste(percent(d$lower), "to", percent(d$upper)),
    "Flagged" = ifelse(d$count > 0, paste(d$pedBike, "of", d$count), "too few records"),
    check.names = FALSE
  )
  # Compare with the fact sheet only when it publishes movement counts.
  if (any(!is.na(d$published))) {
    table[["Facts"]] <- ifelse(is.na(d$published), "n/a", d$published)
    table[["Match"]] <- match_text(d$match)
  }
  show_table(table)
}

show_test <- function(x) {
  p <- if (is.na(x$fisherP)) "too few records" else {
    paste("p =", format(x$fisherP, digits = 3, scientific = FALSE))
  }
  sprintf("%d of %d assigned crashes were flagged. Fisher's exact test across movements gave %s.",
          x$assignedPedBike, x$assigned, p)
}

# Both charts share the same axes. Leave uncovered years blank.
annual_plot <- function(x, corners, color) {
  years <- range(unlist(lapply(corners, function(c) c$annual$year)))
  ticks <- pretty(c(0, unlist(lapply(corners, function(c) c$annual$count))), n = 4)
  a <- x$annual
  par(mar = c(2, 2.1, 0.8, 0.5), bg = "#10131c", fg = "#c7cad1",
      col.axis = "#c7cad1", las = 1, mgp = c(1, 0.45, 0), family = "sans")
  plot(a$year, a$count, type = "n", axes = FALSE, ann = FALSE,
       xlim = years + c(-0.6, 0.6), ylim = range(ticks), xaxs = "i", yaxs = "i")
  abline(h = ticks, col = "#353b49")
  axis(2, at = ticks, tick = FALSE)
  axis(1, at = seq(years[1], years[2], 2), tick = FALSE)
  rect(a$year - 0.34, 0, a$year + 0.34, a$count, col = color, border = NA)
  text(a$year, a$count, labels = a$count, pos = 3, offset = 0.3, col = "white", cex = 0.94)
}

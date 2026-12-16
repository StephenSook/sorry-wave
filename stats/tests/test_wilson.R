source("stats/models.R")

bounds <- wilson(8, 10)
stopifnot(
  max(abs(bounds - c(0.490, 0.943))) < 0.001,
  isTRUE(all.equal(unname(wilson(2, 10)), 1 - rev(unname(bounds)))),
  wilson(0, 10)[1] == 0, wilson(10, 10)[2] == 1,
  wilson(0, 10)[2] > 0, wilson(10, 10)[1] < 1
)
for (bad in list(c(0, 0), c(3, 2), c(-1, 10), c(NA, 1), c(1.5, 2))) {
  stopifnot(inherits(try(wilson(bad[1], bad[2]), silent = TRUE), "try-error"))
}
cat("Wilson interval, boundaries and invalid counts passed.\n")

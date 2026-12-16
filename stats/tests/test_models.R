source("stats/counts.R")
source("stats/models.R")

# Keep a year with no events. A window ending on Dec 31 includes that year.
m <- list(window_start = "2018-07-01", window_end = "2021-12-31")
a <- annual_counts(c(2018, 2019, 2021, 2021), m)
stopifnot(identical(a$year, 2019:2021), identical(a$count, c(1L, 0L, 2L)))
flat <- trend(data.frame(year = 2019:2021, count = c(3, 3, 3)))
stopifnot(abs(flat$ratio - 1) < 1e-8, flat$lower < 1, flat$upper > 1)
comparison <- before_after(data.frame(year = 2010:2014, count = c(4, 99, 99, 2, 2)),
                           c(2011, 2012))
stopifnot(comparison$before$rate == 4, comparison$after$rate == 2,
          comparison$ratio == 0.5, comparison$lower < 0.5, comparison$upper > 0.5)
stopifnot(is.na(exact_test(c(1, 2), c(0, 0))), is.na(exact_test(3, 1)),
          isTRUE(all.equal(exact_test(c(3, 3, 0), c(3, 0, 0)), 2 / choose(6, 3))))
cat("Year boundaries, Poisson models and Fisher test passed.\n")

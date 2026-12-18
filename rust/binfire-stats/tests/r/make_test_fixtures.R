# Reference results from R for tests/tests_against_r.rs (classical tests, multiple testing).
# Run from the crate folder:  Rscript tests/r/make_test_fixtures.R
out <- "tests/fixtures/htest"
dir.create(out, showWarnings = FALSE, recursive = TRUE)
write_matrix <- function(x, name) {
  x <- as.matrix(x)
  con <- file(file.path(out, name), "w")
  writeLines(paste(nrow(x), ncol(x)), con)
  write.table(format(x, digits = 17, scientific = TRUE), con, quote = FALSE, row.names = FALSE, col.names = FALSE)
  close(con)
}
num <- function(v) if (is.null(v)) NA else unname(as.numeric(v))[1]
# statistic, df, df2, p, estimate, lower, upper
row <- function(h, estimate = NA, ci = c(NA, NA)) {
  df <- unname(as.numeric(h$parameter))
  c(num(h$statistic), if (length(df) >= 1) df[1] else NA, if (length(df) >= 2) df[2] else NA, h$p.value, estimate, ci)
}
levene <- function(y, g) {   # Brown-Forsythe, as car::leveneTest(center = median)
  dev <- abs(y - ave(y, g, FUN = median))
  oneway.test(dev ~ g, var.equal = TRUE)
}

set.seed(21)
cases <- list(
  normal = list(rnorm(12, 0), rnorm(15, 0.8), rnorm(9, 0.2, 3)),
  equal = list(rnorm(30), rnorm(30), rnorm(30)),
  ties = list(as.numeric(rpois(14, 2)), as.numeric(rpois(11, 4)), as.numeric(rpois(16, 3))),
  zeros = list(rbinom(20, 1, 0.5) * rexp(20), rbinom(25, 1, 0.3) * rexp(25), rbinom(18, 1, 0.7) * rexp(18)),
  tiny = list(c(1.1, 2.4, 3.9), c(2.2, 5.1, 6.3, 7.7), c(0.5, 0.9)),
  large = list(rnorm(80, 10, 2), rnorm(60, 10.5, 2), rnorm(70, 9.8, 4))
)
for (name in names(cases)) {
  g <- cases[[name]]; x <- g[[1]]; y <- g[[2]]
  values <- unlist(g); f <- factor(rep(seq_along(g), lengths(g)))
  write_matrix(cbind(values, as.integer(f) - 1), paste0(name, "_data.txt"))
  w <- t.test(x, y); s <- t.test(x, y, var.equal = TRUE); o <- t.test(x, mu = 0.3)
  wr <- suppressWarnings(wilcox.test(x, y)); wn <- suppressWarnings(wilcox.test(x, y, exact = FALSE))
  m <- min(length(x), length(y)); px <- x[1:m]; py <- y[1:m]
  pt <- t.test(px, py, paired = TRUE)
  sr <- suppressWarnings(wilcox.test(px, py, paired = TRUE)); sn <- suppressWarnings(wilcox.test(px, py, paired = TRUE, exact = FALSE))
  a <- oneway.test(values ~ f, var.equal = TRUE); aw <- oneway.test(values ~ f)
  ss <- summary(aov(values ~ f))[[1]][["Sum Sq"]]
  kw <- kruskal.test(values, f)
  write_matrix(rbind(
    row(w, w$estimate[1] - w$estimate[2], w$conf.int), row(s, s$estimate[1] - s$estimate[2], s$conf.int), row(o, o$estimate, o$conf.int),
    row(pt, pt$estimate, pt$conf.int), row(wr), row(wn), row(sr), row(sn),
    row(a, ss[1] / sum(ss)), row(aw), row(kw, kw$statistic / (length(values) - 1)),
    row(bartlett.test(values, f)), row(levene(values, f)), row(fligner.test(values, f))
  ), paste0(name, "_tests.txt"))
}

# Friedman: subjects x treatments, with and without ties
fr <- list(plain = matrix(rnorm(40), 10, 4) + rep(c(0, 0.5, 1, 0.2), each = 10), ties = matrix(as.numeric(rpois(36, 3)), 12, 3))
for (name in names(fr)) { write_matrix(fr[[name]], paste0("friedman_", name, ".txt")); write_matrix(rbind(row(friedman.test(fr[[name]]))), paste0("friedman_", name, "_result.txt")) }

# Tables
tables <- list(a = matrix(c(12, 5, 7, 9), 2), b = matrix(c(3, 1, 1, 8), 2), c = matrix(c(30, 12, 8, 15, 22, 9, 4, 11, 25), 3), d = matrix(c(10, 20, 30, 15, 15, 40), 2), e = matrix(c(1, 9, 11, 3), 2), f = matrix(c(50, 0, 3, 40), 2))
for (name in names(tables)) {
  t <- tables[[name]]; write_matrix(t, paste0("table_", name, ".txt"))
  plain <- suppressWarnings(chisq.test(t, correct = FALSE)); yates <- suppressWarnings(chisq.test(t))
  v <- sqrt(plain$statistic / (sum(t) * (min(dim(t)) - 1)))
  res <- rbind(row(plain, v), row(yates, v))
  if (all(dim(t) == 2)) { fi <- fisher.test(t); res <- rbind(res, row(fi, fi$estimate), row(mcnemar.test(t)), row(mcnemar.test(t, correct = FALSE))) }
  write_matrix(res, paste0("table_", name, "_result.txt"))
}
gof <- chisq.test(c(18, 30, 12, 40), p = c(0.2, 0.3, 0.1, 0.4))
write_matrix(rbind(row(gof)), "gof_result.txt")

# Multiple testing
set.seed(5)
p <- c(runif(15)^3, 0.04, 0.04, 1, 1e-12)
write_matrix(rbind(p, p.adjust(p, "bonferroni"), p.adjust(p, "holm"), p.adjust(p, "hochberg"), p.adjust(p, "BH"), p.adjust(p, "BY")), "padjust.txt")

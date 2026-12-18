# Reference results from base R for tests/base_against_r.rs (distributions, describing data, correlation).
# Run from the crate folder:  Rscript tests/r/make_base_fixtures.R
out <- "tests/fixtures/base"
dir.create(out, showWarnings = FALSE, recursive = TRUE)
write_matrix <- function(x, name) {
  x <- as.matrix(x)
  con <- file(file.path(out, name), "w")
  writeLines(paste(nrow(x), ncol(x)), con)
  write.table(format(x, digits = 17, scientific = TRUE), con, quote = FALSE, row.names = FALSE, col.names = FALSE)
  close(con)
}
# One row per (parameters, x): a, b, c, x, density, cdf, upper tail. Unused parameters are 0.
grid <- function(params, xs, d, p) {
  rows <- list()
  for (i in seq_len(nrow(params))) for (x in xs(params[i, ])) {
    a <- as.list(unname(params[i, ]))
    rows[[length(rows) + 1]] <- c(unlist(a), rep(0, 3 - length(a)), x, do.call(d, c(list(x), a)),
                                  do.call(p, c(list(x), a)), do.call(p, c(list(x), a, lower.tail = FALSE)))
  }
  do.call(rbind, rows)
}
# One row per (parameters, probability): a, b, c, p, quantile
qgrid <- function(params, q, probs = c(1e-10, 1e-4, 0.01, 0.2, 0.5, 0.7, 0.975, 0.9999)) {
  rows <- list()
  for (i in seq_len(nrow(params))) for (p in probs) {
    a <- as.list(unname(params[i, ]))
    rows[[length(rows) + 1]] <- c(unlist(a), rep(0, 3 - length(a)), p, do.call(q, c(list(p), a)))
  }
  do.call(rbind, rows)
}
both <- function(name, params, xs, d, p, q) {
  params <- as.matrix(params)
  write_matrix(grid(params, xs, d, p), paste0(name, ".txt"))
  write_matrix(qgrid(params, q), paste0(name, "_quantile.txt"))
}

both("normal", rbind(c(0, 1), c(3, 0.5), c(-10, 25)), function(a) a[1] + a[2] * c(-12, -6, -2.5, -1, 0, 0.3, 1.7, 4, 9, 15), dnorm, pnorm, qnorm)
both("t", cbind(c(1, 2, 3.5, 10, 30, 200, 5000)), function(a) c(-40, -5, -1.2, 0, 0.4, 2, 3.3, 12, 100), dt, pt, qt)
both("chi2", cbind(c(0.5, 1, 2, 3, 10, 50, 400)), function(a) a[1] * c(0.001, 0.1, 0.5, 1, 1.5, 3, 8) + 0.01, dchisq, pchisq, qchisq)
both("f", rbind(c(1, 1), c(1, 20), c(2, 7), c(5, 5), c(3, 100), c(12, 300), c(40, 2.5)), function(a) c(0.001, 0.2, 0.9, 1, 2.5, 6, 30, 200), df, pf, qf)
both("beta", rbind(c(1, 1), c(0.5, 0.5), c(2, 5), c(30, 4), c(0.2, 9), c(100, 150)), function(a) c(1e-6, 0.01, 0.2, 0.4, 0.5, 0.75, 0.95, 0.9999), dbeta, pbeta, qbeta)
both("gamma", rbind(c(0.3, 1), c(1, 2), c(4.5, 0.1), c(60, 3), c(500, 1)), function(a) a[1] / a[2] * c(0.001, 0.2, 0.7, 1, 1.4, 3, 10), dgamma, pgamma, qgamma)
both("binomial", rbind(c(1, 0.5), c(10, 0.1), c(25, 0.5), c(40, 0.93), c(1000, 0.003), c(5000, 0.4)), function(a) unique(round(a[1] * c(0, 0.01, 0.1, 0.4, 0.5, 0.9, 1))), dbinom, pbinom, qbinom)
both("poisson", cbind(c(0.01, 0.7, 3, 25, 400, 10000)), function(a) unique(round(a[1] * c(0, 0.5, 0.9, 1, 1.2, 2) + c(0, 0, 0, 0, 1, 3))), dpois, ppois, qpois)
both("negative_binomial", rbind(c(1, 0.5), c(0.3, 0.1), c(4.5, 0.8), c(20, 0.02), c(100, 0.5)), function(a) unique(round(a[1] * (1 - a[2]) / a[2] * c(0, 0.2, 1, 1.5, 4) + c(0, 0, 0, 1, 2))), dnbinom, pnbinom, qnbinom)
both("hypergeometric", rbind(c(5, 5, 4), c(30, 70, 20), c(8, 200, 50), c(500, 300, 250), c(3, 2, 5)), function(a) unique(pmax(0, round(a[3] * a[1] / (a[1] + a[2]) + c(-30, -6, -2, -1, 0, 1, 3, 9, 40)))), dhyper, phyper, qhyper)

sp <- c(0.01, 0.5, 1, 1.5, 2, 3.7, 10, 55.5, 171, 1000, 1e5)
write_matrix(cbind(sp, lgamma(sp)), "lgamma.txt")

# Describing data and correlation, on data with and without ties.
set.seed(7)
datasets <- list(
  normal = cbind(rnorm(40), rnorm(40)),
  related = { x <- rnorm(60); cbind(x, 0.5 * x + rnorm(60)) },
  ties = cbind(rpois(35, 2), rpois(35, 3)),
  zeros = cbind(rbinom(50, 1, 0.4) * rexp(50), rbinom(50, 1, 0.6) * rexp(50)),
  small = cbind(c(1, 5, 2, 9, 4, 7), c(2, 3, 1, 8, 6, 5)),
  negative = { x <- runif(25); cbind(x, -x^3 + rnorm(25, sd = 0.05)) }
)
probs <- c(0, 0.05, 0.25, 0.5, 0.613, 0.75, 0.99, 1)
for (name in names(datasets)) {
  d <- datasets[[name]]; x <- d[, 1]; y <- d[, 2]
  write_matrix(d, paste0("data_", name, ".txt"))
  write_matrix(matrix(c(mean(x), var(x), sd(x), median(x), IQR(x), mad(x), quantile(x, probs, names = FALSE)), nrow = 1), paste0("describe_", name, ".txt"))
  write_matrix(rbind(rank(x, ties.method = "average"), rank(x, ties.method = "min"), rank(x, ties.method = "max"),
                     rank(x, ties.method = "first"), as.integer(factor(x))), paste0("rank_", name, ".txt"))
  p <- cor.test(x, y)
  s <- suppressWarnings(cor.test(x, y, method = "spearman", exact = FALSE))
  k <- suppressWarnings(cor.test(x, y, method = "kendall", exact = FALSE))
  write_matrix(rbind(c(p$estimate, p$statistic, p$p.value), c(s$estimate, NA, s$p.value), c(k$estimate, k$statistic, k$p.value)), paste0("cor_", name, ".txt"))
}

# Linear algebra
set.seed(11)
for (case in list(list("tall", 12, 5), list("square", 7, 7), list("wide", 4, 9))) {
  a <- matrix(rnorm(case[[2]] * case[[3]]), case[[2]], case[[3]])
  write_matrix(a, paste0("la_", case[[1]], ".txt"))
  write_matrix(matrix(svd(a)$d, nrow = 1), paste0("la_", case[[1]], "_svd.txt"))
}
x <- cbind(1, matrix(rnorm(40 * 4), 40, 4)); x <- cbind(x, x[, 2] - 2 * x[, 3])   # last column is dependent
y <- rnorm(40)
fit <- lm.fit(x, y)
write_matrix(x, "la_design.txt"); write_matrix(matrix(y, nrow = 1), "la_y.txt")
write_matrix(rbind(fit$coefficients), "la_coefficients.txt")
write_matrix(rbind(fit$residuals), "la_residuals.txt")
write_matrix(matrix(c(fit$rank, fit$qr$pivot), nrow = 1), "la_rank.txt")
s <- crossprod(matrix(rnorm(60), 10, 6))
write_matrix(s, "la_spd.txt"); write_matrix(t(chol(s)), "la_chol.txt"); write_matrix(solve(s), "la_inverse.txt")
write_matrix(matrix(det(s)), "la_det.txt")
e <- eigen(s + t(s) - 12 * diag(6), symmetric = TRUE)
write_matrix(s + t(s) - 12 * diag(6), "la_sym.txt"); write_matrix(rbind(e$values), "la_eigenvalues.txt"); write_matrix(e$vectors, "la_eigenvectors.txt")

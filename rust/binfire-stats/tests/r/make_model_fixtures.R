# Reference results from R for tests/models_against_r.rs (lm, glm, MASS::glm.nb).
# Run from the crate folder:  Rscript tests/r/make_model_fixtures.R
suppressPackageStartupMessages(library(MASS))
out <- "tests/fixtures/models"
dir.create(out, showWarnings = FALSE, recursive = TRUE)
write_matrix <- function(x, name) {
  x <- as.matrix(x)
  con <- file(file.path(out, name), "w")
  writeLines(paste(nrow(x), ncol(x)), con)
  write.table(format(x, digits = 17, scientific = TRUE), con, quote = FALSE, row.names = FALSE, col.names = FALSE)
  close(con)
}
glm_summary <- function(m) c(deviance(m), m$null.deviance, m$df.residual, m$df.null, as.numeric(logLik(m)), AIC(m))
tight <- glm.control(epsilon = 1e-13, maxit = 100)   # R stops early by default; this makes it iterate to the last digits
lrt <- function(small, large) { a <- anova(small, large, test = "Chisq"); c(a$Deviance[2], a$Df[2], a$`Pr(>Chi)`[2]) }

make_case <- function(name, n, seed) {
  set.seed(seed)
  x1 <- rnorm(n); g <- factor(sample(0:2, n, replace = TRUE)); x2 <- 0.4 * x1 + rnorm(n)
  w <- runif(n, 0.2, 3); depth <- log(runif(n, 500, 5000))
  y <- 1 + 0.8 * x1 + c(0, 0.5, -0.7)[g] + 0.3 * x2 + rnorm(n)
  ybin <- rbinom(n, 1, plogis(-0.3 + 0.9 * x1 + c(0, 0.8, -0.5)[g]))
  ycount <- rpois(n, exp(depth - 6 + 0.4 * x1 + c(0, 0.3, -0.4)[g]))
  ynb <- rnbinom(n, mu = exp(1.5 + 0.5 * x1 + c(0, 0.6, -0.3)[g] + 0.2 * x2), size = 1.7)
  write_matrix(cbind(x1, as.integer(g) - 1, x2, y, ybin, ycount, ynb, depth, w), paste0(name, "_data.txt"))

  full <- lm(y ~ x1 + g + x2); s <- summary(full)
  write_matrix(coef(s), paste0(name, "_lm_coef.txt"))
  write_matrix(matrix(c(s$sigma, s$r.squared, s$adj.r.squared, s$fstatistic, pf(s$fstatistic[1], s$fstatistic[2], s$fstatistic[3], lower.tail = FALSE), deviance(full)), nrow = 1), paste0(name, "_lm_summary.txt"))
  a <- anova(lm(y ~ x1), full)
  no_x2 <- lm(y ~ x1 + g); b <- anova(no_x2, full)
  partial_cor <- cor(resid(no_x2), resid(lm(x2 ~ x1 + g)))
  no_g <- anova(lm(y ~ x1 + x2), full)
  write_matrix(rbind(c(a$F[2], a$Df[2], a$Res.Df[2], a$`Pr(>F)`[2], NA, NA),
                     c(b$F[2], b$Df[2], b$Res.Df[2], b$`Pr(>F)`[2], coef(full)["x2"], partial_cor),
                     c(no_g$F[2], no_g$Df[2], no_g$Res.Df[2], no_g$`Pr(>F)`[2], NA, NA)), paste0(name, "_lm_anova.txt"))
  write_matrix(coef(summary(lm(y ~ x1 + g + x2, weights = w))), paste0(name, "_lm_weighted.txt"))
  x3 <- 2 * x1 - 1
  write_matrix(rbind(coef(lm(y ~ x1 + g + x3 + x2))), paste0(name, "_lm_aliased.txt"))

  bin <- glm(ybin ~ x1 + g + x2, family = binomial, control = tight)
  write_matrix(coef(summary(bin)), paste0(name, "_binomial_coef.txt"))
  write_matrix(rbind(glm_summary(bin), c(lrt(glm(ybin ~ x1 + x2, family = binomial, control = tight), bin), NA, NA, NA)), paste0(name, "_binomial_summary.txt"))

  poi <- glm(ycount ~ x1 + g + x2 + offset(depth), family = poisson, control = tight)
  write_matrix(coef(summary(poi)), paste0(name, "_poisson_coef.txt"))
  write_matrix(rbind(glm_summary(poi), c(lrt(glm(ycount ~ x1 + x2 + offset(depth), family = poisson, control = tight), poi), NA, NA, NA)), paste0(name, "_poisson_summary.txt"))

  nb <- glm.nb(ynb ~ x1 + g + x2, control = glm.control(epsilon = 1e-13, maxit = 200))
  write_matrix(coef(summary(nb)), paste0(name, "_nb_coef.txt"))
  write_matrix(matrix(c(glm_summary(nb), nb$theta), nrow = 1), paste0(name, "_nb_summary.txt"))
}
make_case("small", 60, 31)
make_case("large", 400, 32)

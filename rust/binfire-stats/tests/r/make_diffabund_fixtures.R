# Reference results from R for tests/diffabund_against_r.rs: every taxon tested with base R
# (wilcox.test, kruskal.test, cor.test, lm, glm) and corrected with p.adjust.
# Run from the crate folder, after make_fixtures.R:  Rscript tests/r/make_diffabund_fixtures.R
out <- "tests/fixtures"; dir.create(file.path(out, "da"), showWarnings = FALSE)
write_matrix <- function(x, name) {
  x <- as.matrix(x)
  con <- file(file.path(out, "da", name), "w")
  writeLines(paste(nrow(x), ncol(x)), con)
  write.table(format(x, digits = 17, scientific = TRUE), con, quote = FALSE, row.names = FALSE, col.names = FALSE)
  close(con)
}
tight <- glm.control(epsilon = 1e-13, maxit = 100)

for (name in c("effect3", "null2", "weak4", "uneven")) {
  counts <- as.matrix(read.table(file.path(out, paste0(name, "_counts.txt")), skip = 1))   # taxa x samples
  meta <- as.matrix(read.table(file.path(out, paste0(name, "_meta.txt")), skip = 1))
  g <- factor(as.integer(read.table(file.path(out, paste0(name, "_groups.txt")), skip = 1)))
  x <- meta[, 1]; z <- meta[, 2]; batch <- factor(meta[, 3])
  n <- ncol(counts); two <- nlevels(g) == 2

  logged <- log(ifelse(counts > 0, counts, min(counts[counts > 0]) / 2))
  clr <- sweep(logged, 2, colMeans(logged))
  rel <- 100 * sweep(counts, 2, colSums(counts), "/")
  log2rel <- t(apply(rel, 1, function(v) log2(ifelse(v > 0, v, min(v[v > 0]) / 2))))
  present <- (counts > 0) * 1
  keep <- rowMeans(counts > 0) >= 0.1

  one <- function(y, method, variable, adjusted) {
    numeric <- variable == "x"
    v <- if (numeric) x else g
    ranked <- method %in% c("clr-rank", "rel-rank")
    if (ranked && !adjusted) {
      if (numeric) { if (sd(y) == 0) return(rep(NA, 3)); h <- suppressWarnings(cor.test(v, y, method = "spearman", exact = FALSE)); return(c(h$estimate, h$p.value, h$estimate)) }
      if (two) { a <- y[v == levels(v)[1]]; b <- y[v == levels(v)[2]]; h <- suppressWarnings(wilcox.test(a, b)); return(c(h$statistic, h$p.value, median(b) - median(a))) }
      h <- kruskal.test(y, v); return(c(h$statistic, h$p.value, NA))
    }
    r <- if (ranked) rank else identity
    d <- data.frame(y = r(y), v = if (numeric) r(v) else v, z = r(z), batch = batch)
    if (method == "presence") {
      if (sum(y) < 5 || sum(1 - y) < 5) return(rep(NA, 3))
      small <- suppressWarnings(glm(if (adjusted) y ~ z + batch else y ~ 1, binomial, d, control = tight))
      large <- suppressWarnings(glm(if (adjusted) y ~ z + batch + v else y ~ v, binomial, d, control = tight))
      stat <- deviance(small) - deviance(large)
      effect <- if (numeric) coef(large)["v"] * sd(x) else if (two) coef(large)[length(coef(large))] else NA
      return(c(stat, pchisq(stat, small$df.residual - large$df.residual, lower.tail = FALSE), effect))
    }
    small <- lm(if (adjusted) y ~ z + batch else y ~ 1, d)
    large <- lm(if (adjusted) y ~ z + batch + v else y ~ v, d)
    a <- anova(small, large)
    effect <- if (numeric) cor(resid(small), resid(lm(if (adjusted) v ~ z + batch else v ~ 1, d))) else if (two) coef(large)[length(coef(large))] else NA
    c(a$F[2], a$`Pr(>F)`[2], effect)
  }

  for (method in c("clr-rank", "rel-rank", "clr-lm", "rel-lm", "presence")) {
    Y <- switch(method, "clr-rank" = clr, "clr-lm" = clr, "rel-rank" = rel, "rel-lm" = log2rel, "presence" = present)
    for (variable in c("g", "x")) for (adjusted in c(FALSE, TRUE)) {
      res <- t(sapply(seq_len(nrow(Y)), function(t) if (keep[t]) one(Y[t, ], method, variable, adjusted) else rep(NA, 3)))
      q <- rep(NA, nrow(res)); ok <- !is.na(res[, 2]); q[ok] <- p.adjust(res[ok, 2], "BH")
      write_matrix(cbind(res[, 1], res[, 2], q, res[, 3]), paste0(name, "_", method, "_", variable, "_", if (adjusted) "adjusted" else "plain", ".txt"))
    }
  }

  # Pairwise tests for more than two groups (rank test on CLR): groups 1 vs 2, FDR over taxa.
  if (!two) {
    pair <- t(sapply(seq_len(nrow(clr)), function(t) {
      if (!keep[t]) return(rep(NA, 3))
      a <- clr[t, g == levels(g)[1]]; b <- clr[t, g == levels(g)[2]]
      h <- suppressWarnings(wilcox.test(a, b)); c(h$statistic, h$p.value, median(b) - median(a))
    }))
    q <- rep(NA, nrow(pair)); ok <- !is.na(pair[, 2]); q[ok] <- p.adjust(pair[ok, 2], "BH")
    write_matrix(cbind(pair[, 1], pair[, 2], q, pair[, 3]), paste0(name, "_pair01.txt"))
  }
}

# ── Associations between metadata variables, and the screen of all variables with missing values ──
suppressPackageStartupMessages(library(vegan))
cramer_corrected <- function(tab) {   # Bergsma (2013)
  n <- sum(tab); r <- nrow(tab); k <- ncol(tab)
  chi2 <- suppressWarnings(chisq.test(tab, correct = FALSE)$statistic)
  phi2 <- max(0, chi2 / n - (r - 1) * (k - 1) / (n - 1))
  sqrt(phi2 / (min(r - (r - 1)^2 / (n - 1), k - (k - 1)^2 / (n - 1)) - 1))
}
for (name in c("effect3", "null2", "weak4", "uneven")) {
  meta <- as.matrix(read.table(file.path(out, paste0(name, "_meta.txt")), skip = 1))
  g <- factor(as.integer(read.table(file.path(out, paste0(name, "_groups.txt")), skip = 1)))
  x <- meta[, 1]; z <- meta[, 2]; batch <- factor(meta[, 3]); noise <- meta[, 4]
  n <- length(x)
  set.seed(77)
  sparse <- factor(sample(0:4, n, replace = TRUE, prob = c(0.4, 0.3, 0.15, 0.1, 0.05)))
  write_matrix(matrix(as.integer(sparse) - 1, nrow = 1), paste0(name, "_sparse.txt"))

  # statistic, p, strength; rows: g x batch, g x sparse (permutation), x ~ g, x ~ z
  t1 <- table(g, batch); c1 <- suppressWarnings(chisq.test(t1, correct = FALSE))
  small <- min(rowSums(t1)) * min(colSums(t1)) / n < 5
  r1 <- if (small && all(dim(t1) == 2)) c(fisher.test(t1)$estimate, fisher.test(t1)$p.value, cramer_corrected(t1), 1)
        else if (small) { set.seed(1); c(c1$statistic, chisq.test(t1, simulate.p.value = TRUE, B = 9999)$p.value, cramer_corrected(t1), 2) }
        else c(c1$statistic, c1$p.value, cramer_corrected(t1), 0)
  t2 <- table(g, droplevels(sparse)); c2 <- suppressWarnings(chisq.test(t2, correct = FALSE))
  set.seed(1); r2 <- c(c2$statistic, chisq.test(t2, simulate.p.value = TRUE, B = 9999)$p.value, cramer_corrected(t2), 2)
  kw <- kruskal.test(x, g); k <- nlevels(g)
  strength <- sqrt(min(1, max(0, (kw$statistic - k + 1) / (n - k))))
  r3 <- if (k == 2) { w <- suppressWarnings(wilcox.test(x[g == levels(g)[1]], x[g == levels(g)[2]])); c(w$statistic, w$p.value, strength, 3) } else c(kw$statistic, kw$p.value, strength, 4)
  sp <- suppressWarnings(cor.test(x, z, method = "spearman", exact = FALSE))
  write_matrix(rbind(r1, r2, r3, c(sp$estimate, sp$p.value, abs(sp$estimate), 5)), paste0(name, "_association.txt"))

  # Screen: variables g, x, z, batch, noise with some values missing; everything adjusted for z.
  set.seed(78)
  xm <- x; xm[sample(n, 3)] <- NA
  bm <- as.integer(batch) - 1; bm[sample(n, 4)] <- NA
  write_matrix(rbind(xm, bm), paste0(name, "_screen_missing.txt"))
  counts <- as.matrix(read.table(file.path(out, paste0(name, "_counts.txt")), skip = 1))
  D <- as.matrix(vegdist(t(sweep(counts, 2, colSums(counts), "/")), "bray"))
  vars <- list(g = g, x = xm, z = z, batch = factor(bm), noise = noise)
  res <- t(sapply(names(vars), function(v) {
    d <- data.frame(v = vars[[v]], z = z)
    ok <- complete.cases(d); d <- d[ok, , drop = FALSE]; Ds <- as.dist(D[ok, ok])
    set.seed(1)
    a <- if (v == "z") adonis2(Ds ~ v, data = d, permutations = 9999) else adonis2(Ds ~ z + v, data = d, by = "margin", permutations = 9999)
    i <- if (v == "z") 1 else 2
    disp <- c(NA, NA)
    if (is.factor(d$v)) { keep <- d$v %in% names(which(table(d$v) >= 3)); b <- anova(betadisper(as.dist(as.matrix(Ds)[keep, keep]), droplevels(d$v[keep]), type = "centroid", bias.adjust = TRUE)); disp <- c(b$`F value`[1], b$`Pr(>F)`[1]) }
    c(sum(ok), a$Df[i], a$R2[i], a$F[i], a$`Pr(>F)`[i], disp)
  }))
  write_matrix(res, paste0(name, "_screen.txt"))
}

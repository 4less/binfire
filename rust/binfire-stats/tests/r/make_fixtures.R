# Reference results from R for the tests in tests/against_r.rs.
# Run from the crate folder:  Rscript tests/r/make_fixtures.R
# Needs: vegan, ape. The data are synthetic.
suppressPackageStartupMessages({ library(vegan); library(ape) })

out <- "tests/fixtures"
write_matrix <- function(x, name) {
  x <- as.matrix(x)
  con <- file(file.path(out, name), "w")
  writeLines(paste(nrow(x), ncol(x)), con)
  write.table(format(x, digits = 17, scientific = TRUE), con, quote = FALSE, row.names = FALSE, col.names = FALSE)
  close(con)
}

make_case <- function(name, n, p, k, effect, zeros, seed) {
  set.seed(seed)
  group <- rep(seq_len(k), length.out = n)
  # counts[taxon, sample]; the first taxa differ between groups
  mu <- matrix(rgamma(p, 2, 0.05), p, n)
  shift <- seq_len(p) <= p / 4
  for (s in seq_len(n)) mu[shift, s] <- mu[shift, s] * (1 + effect * (group[s] - 1))
  counts <- matrix(rnbinom(p * n, mu = mu, size = 0.8), p, n)
  counts[matrix(runif(p * n) < zeros, p, n)] <- 0
  stopifnot(all(colSums(counts) > 0))

  rel <- sweep(counts, 2, colSums(counts), "/")
  bray <- vegdist(t(rel), method = "bray")
  jaccard <- vegdist(t(counts), method = "jaccard", binary = TRUE)
  # CLR as binfire defines it: zeros become half the smallest non-zero value of the table
  logged <- log(ifelse(counts > 0, counts, min(counts[counts > 0]) / 2))
  clr <- sweep(logged, 2, colMeans(logged))
  aitchison <- dist(t(clr))

  write_matrix(counts, paste0(name, "_counts.txt"))
  write_matrix(matrix(group - 1, nrow = 1), paste0(name, "_groups.txt"))
  write_matrix(rel, paste0(name, "_relative.txt"))
  write_matrix(clr, paste0(name, "_clr.txt"))
  write_matrix(as.matrix(bray), paste0(name, "_bray.txt"))
  write_matrix(as.matrix(jaccard), paste0(name, "_jaccard.txt"))
  write_matrix(as.matrix(aitchison), paste0(name, "_aitchison.txt"))

  for (d in list(list("bray", bray), list("jaccard", jaccard), list("aitchison", aitchison))) {
    # PCoA: eigenvalues and coordinates (stats::cmdscale), relative eigenvalues (ape::pcoa)
    cmd <- suppressWarnings(cmdscale(d[[2]], k = 3, eig = TRUE))
    rel_eig <- ape::pcoa(d[[2]])$values$Relative_eig[1:3]
    write_matrix(rbind(cmd$eig[1:3], rel_eig), paste0(name, "_", d[[1]], "_pcoa_eigen.txt"))
    write_matrix(cmd$points, paste0(name, "_", d[[1]], "_pcoa_points.txt"))
    # PERMANOVA: vegan::adonis2
    set.seed(1)
    a <- adonis2(d[[2]] ~ factor(group), permutations = 9999)
    write_matrix(matrix(c(a$F[1], a$R2[1], a$SumOfSqs[1], a$SumOfSqs[2], a$SumOfSqs[3], a$Df[1], a$Df[2], a$`Pr(>F)`[1]), nrow = 1),
                 paste0(name, "_", d[[1]], "_adonis.txt"))
  }

  # ── Metadata for the model-based methods: a numeric variable tied to the groups (x), one tied to the
  #    second PCoA axis (z), a batch factor and pure noise.
  set.seed(seed + 100)
  g <- factor(group)
  x <- group + rnorm(n, sd = 0.7)
  z <- as.numeric(scale(cmdscale(bray, k = 2)[, 2])) + rnorm(n, sd = 0.6)
  batch <- factor(sample(rep(0:2, length.out = n)))
  noise <- rnorm(n)
  write_matrix(cbind(x, z, as.integer(batch) - 1, noise), paste0(name, "_meta.txt"))
  meta <- data.frame(g, x, z, batch, noise)
  rows <- function(a) cbind(a$Df, a$SumOfSqs, a$R2, a$F, a$`Pr(>F)`)

  for (d in list(list("bray", bray), list("jaccard", jaccard), list("aitchison", aitchison))) {
    D <- d[[2]]; tag <- paste0(name, "_", d[[1]])
    set.seed(1); write_matrix(rows(adonis2(D ~ x, permutations = 9999)), paste0(tag, "_numeric.txt"))
    set.seed(1); write_matrix(rows(adonis2(D ~ z + batch + g, data = meta, by = "margin", permutations = 9999)), paste0(tag, "_margin.txt"))
    set.seed(1); write_matrix(rows(adonis2(D ~ g + x + batch, data = meta, by = "terms", permutations = 9999)), paste0(tag, "_terms.txt"))
    set.seed(1); write_matrix(rows(adonis2(D ~ g, data = meta, strata = batch, permutations = 9999)), paste0(tag, "_strata.txt"))

    for (adj in c(TRUE, FALSE)) {
      b <- betadisper(D, g, type = "centroid", bias.adjust = adj); a <- anova(b)
      set.seed(1); pp <- permutest(b, permutations = 9999)$tab$`Pr(>F)`[1]
      write_matrix(matrix(b$distances, nrow = 1), paste0(tag, "_disp_", adj, "_distances.txt"))
      write_matrix(matrix(c(a$`F value`[1], a$Df, a$`Pr(>F)`[1], pp), nrow = 1), paste0(tag, "_disp_", adj, ".txt"))
    }

    # Adjusted PCoA, and dbRDA with constraints. Coordinates are unit eigenvectors times sqrt(eigenvalue).
    m1 <- dbrda(D ~ Condition(z + batch), data = meta)
    # For distances above 4 vegan reports variation divided by n - 1 ("mean squared distance");
    # multiplying by adjust^2 gives the sums of squares that adonis2 and cmdscale use.
    k1 <- m1$adjust^2
    write_matrix(matrix(c(m1$tot.chi, m1$pCCA$tot.chi, m1$CA$eig[1:3]) * k1, nrow = 1), paste0(tag, "_partial_eigen.txt"))
    write_matrix(m1$CA$u[, 1:3] %*% diag(sqrt(m1$CA$eig[1:3] * k1)), paste0(tag, "_partial_points.txt"))
    m2 <- dbrda(D ~ g + x + Condition(z), data = meta)
    kc <- min(2, length(m2$CCA$eig))
    write_matrix(matrix(c(m2$tot.chi, m2$pCCA$tot.chi, m2$CCA$tot.chi, m2$CCA$eig[1:kc], m2$CA$eig[1:3]) * k1, nrow = 1), paste0(tag, "_dbrda_eigen.txt"))
    write_matrix(m2$CCA$u[, 1:kc] %*% diag(sqrt(m2$CCA$eig[1:kc] * k1), kc), paste0(tag, "_dbrda_points.txt"))
    # Where the samples themselves lie (wa), and the direction of the numeric constraint x.
    write_matrix(m2$CCA$wa[, 1:kc] %*% diag(sqrt(m2$CCA$eig[1:kc] * k1), kc), paste0(tag, "_dbrda_wa.txt"))
    write_matrix(m2$CCA$biplot["x", 1:kc, drop = FALSE], paste0(tag, "_dbrda_biplot.txt"))

    # Forward selection. Candidates in this order: g, x, z, batch, noise (numbered from 0 in the output).
    set.seed(1)
    sel <- ordiR2step(dbrda(D ~ 1, data = meta), scope = formula(dbrda(D ~ g + x + z + batch + noise, data = meta)), permutations = 999, trace = FALSE)
    an <- sel$anova
    full <- RsquareAdj(dbrda(D ~ g + x + z + batch + noise, data = meta))$adj.r.squared
    if (is.null(an)) {
      write_matrix(matrix(c(-1, full, NA, NA), nrow = 1), paste0(tag, "_selection.txt"))
    } else {
      chosen <- sub("^\\+ ", "", rownames(an)); chosen <- chosen[chosen != "<All variables>"]
      k <- length(chosen)
      write_matrix(cbind(match(chosen, c("g", "x", "z", "batch", "noise")) - 1, full, an$R2.adj[1:k], an$`Pr(>F)`[1:k]), paste0(tag, "_selection.txt"))
    }
  }
}

make_case("effect3", n = 30, p = 40, k = 3, effect = 0.6, zeros = 0.3, seed = 1)
make_case("null2", n = 24, p = 25, k = 2, effect = 0, zeros = 0.5, seed = 2)
make_case("weak4", n = 60, p = 80, k = 4, effect = 0.15, zeros = 0.4, seed = 3)
make_case("uneven", n = 41, p = 30, k = 3, effect = 0.3, zeros = 0.2, seed = 4)

writeLines(c(paste("R", getRversion()), paste("vegan", packageVersion("vegan")), paste("ape", packageVersion("ape"))), file.path(out, "VERSIONS.txt"))

# ── SIMPER, alpha diversity, further distances and transformations (run for the same four datasets) ──
more <- function(name) {
  counts <- as.matrix(read.table(file.path(out, paste0(name, "_counts.txt")), skip = 1))
  group <- as.integer(read.table(file.path(out, paste0(name, "_groups.txt")), skip = 1)) + 1
  x <- t(counts)   # samples in rows, as vegan expects
  colnames(x) <- paste0("t", seq_len(ncol(x)))

  s <- simper(x, factor(group), permutations = 0)[[1]]   # groups 1 and 2
  write_matrix(cbind(s$average, s$sd, s$ratio, s$ava, s$avb), paste0(name, "_simper.txt"))
  write_matrix(matrix(s$overall), paste0(name, "_simper_overall.txt"))
  # Permutation p-values, with the data cut down to groups 1 and 2 (vegan shuffles every sample it gets).
  two <- group %in% c(1, 2)
  set.seed(7)
  sp <- simper(x[two, ], factor(group[two]), permutations = 999)[[1]]
  write_matrix(matrix(sp$p, nrow = 1), paste0(name, "_simper_p.txt"))

  est <- estimateR(x)
  write_matrix(rbind(specnumber(x), diversity(x, "shannon"), diversity(x, "simpson"), diversity(x, "invsimpson"),
                     diversity(x, "shannon") / log(specnumber(x)), est["S.chao1", ], est["se.chao1", ], est["S.ACE", ],
                     fisher.alpha(x), rarefy(x, min(rowSums(x)))), paste0(name, "_alpha.txt"))

  rel <- x / rowSums(x)
  jsd <- function(p, q) { m <- (p + q) / 2; kl <- function(a, b) sum(ifelse(a > 0, a * log(a / b), 0)); 0.5 * kl(p, m) + 0.5 * kl(q, m) }
  n <- nrow(x); J <- matrix(0, n, n)
  for (i in seq_len(n)) for (j in seq_len(n)) J[i, j] <- jsd(rel[i, ], rel[j, ])
  write_matrix(as.matrix(vegdist(x, "manhattan")), paste0(name, "_manhattan.txt"))
  write_matrix(as.matrix(vegdist(x, "canberra")), paste0(name, "_canberra.txt"))
  write_matrix(as.matrix(vegdist(x, "bray", binary = TRUE)), paste0(name, "_sorensen.txt"))
  write_matrix(J, paste0(name, "_jsd.txt"))
  write_matrix(as.matrix(vegdist(x, "hellinger")), paste0(name, "_hellinger_dist.txt"))
  # Robust CLR with zeros kept at zero (vegan up to 2.6, mia). vegan 2.7 marks zeros as missing and by default
  # fills them in by matrix completion (OptSpace), which binfire-stats does not do.
  rc <- decostand(x, "rclr", impute = FALSE); rc[is.na(rc)] <- 0
  write_matrix(as.matrix(dist(rc)), paste0(name, "_robust_aitchison.txt"))
  # Transformations, written taxa x samples like the counts
  write_matrix(t(decostand(x, "hellinger")), paste0(name, "_hellinger.txt"))
  write_matrix(t(rc), paste0(name, "_rclr.txt"))
  write_matrix(t(decostand(x, "clr", pseudocount = 0.5)), paste0(name, "_clr_half.txt"))
  write_matrix(t(decostand(x, "alr", pseudocount = 1, reference = 3)), paste0(name, "_alr.txt"))
}
for (name in c("effect3", "null2", "weak4", "uneven")) more(name)

# ── envfit: variables fitted onto the first three PCoA axes of the Bray-Curtis distances ──
fit_onto <- function(name) {
  points <- as.matrix(read.table(file.path(out, paste0(name, "_bray_pcoa_points.txt")), skip = 1))
  meta <- as.matrix(read.table(file.path(out, paste0(name, "_meta.txt")), skip = 1))
  group <- as.integer(read.table(file.path(out, paste0(name, "_groups.txt")), skip = 1))
  d <- data.frame(x = meta[, 1], z = meta[, 2], noise = meta[, 4], g = factor(group), batch = factor(meta[, 3]))
  set.seed(1)
  e <- envfit(points, d, permutations = 9999, choices = 1:3)   # the default would use two axes only
  write_matrix(cbind(e$vectors$arrows, e$vectors$r, e$vectors$pvals), paste0(name, "_envfit_vectors.txt"))   # rows x, z, noise
  write_matrix(e$factors$centroids, paste0(name, "_envfit_centroids.txt"))                                   # g levels, then batch levels
  write_matrix(cbind(e$factors$r, e$factors$pvals), paste0(name, "_envfit_factors.txt"))                     # rows g, batch
}
for (name in c("effect3", "null2", "weak4", "uneven")) fit_onto(name)

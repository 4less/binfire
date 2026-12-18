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
}

make_case("effect3", n = 30, p = 40, k = 3, effect = 0.6, zeros = 0.3, seed = 1)
make_case("null2", n = 24, p = 25, k = 2, effect = 0, zeros = 0.5, seed = 2)
make_case("weak4", n = 60, p = 80, k = 4, effect = 0.15, zeros = 0.4, seed = 3)
make_case("uneven", n = 41, p = 30, k = 3, effect = 0.3, zeros = 0.2, seed = 4)

writeLines(c(paste("R", getRversion()), paste("vegan", packageVersion("vegan")), paste("ape", packageVersion("ape"))), file.path(out, "VERSIONS.txt"))

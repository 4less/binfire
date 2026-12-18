# Reference results from R for tests/cluster_against_r.rs (stats::hclust, cutree).
# Run from the crate folder:  Rscript tests/r/make_cluster_fixtures.R
out <- "tests/fixtures/cluster"
dir.create(out, showWarnings = FALSE, recursive = TRUE)
write_matrix <- function(m, file) {
  m <- as.matrix(m)
  con <- file(file.path(out, file), "w")
  writeLines(paste(nrow(m), ncol(m)), con)
  write.table(format(m, digits = 17, scientific = TRUE), con, quote = FALSE, row.names = FALSE, col.names = FALSE)
  close(con)
}
for (case in list(list("small", 12, 1), list("medium", 40, 2), list("clustered", 30, 3))) {
  set.seed(case[[3]])
  n <- case[[2]]
  x <- matrix(rnorm(n * 4), n)
  if (case[[1]] == "clustered") x <- x + rep(c(0, 4, 8), length.out = n)
  d <- dist(x)
  write_matrix(as.matrix(d), paste0(case[[1]], "_dist.txt"))
  for (method in c("average", "complete", "single")) {
    h <- hclust(d, method)
    write_matrix(cbind(h$merge, h$height), paste0(case[[1]], "_", method, "_merge.txt"))
    write_matrix(matrix(h$order - 1, nrow = 1), paste0(case[[1]], "_", method, "_order.txt"))
    write_matrix(matrix(cutree(h, h = median(h$height)) - 1, nrow = 1), paste0(case[[1]], "_", method, "_cut.txt"))
  }
}

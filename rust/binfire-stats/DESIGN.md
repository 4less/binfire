# binfire-stats: design

A portable statistics library in Rust: general statistics plus the methods of
microbiome analysis. It runs in the browser (WebAssembly), natively, and later
from Python and R. Every method is tested against the R package the field uses.

## 1. Goals

1. **Correct first.** A method is finished only when it reproduces its R reference.
2. **Portable.** Pure Rust, no C or BLAS, no dependencies in the core. Builds for
   `wasm32-unknown-unknown` and every native target.
3. **Parallel by construction.** Heavy methods are made of independent pieces of work.
4. **Deterministic.** Same input and seed give the same output on every machine and
   with any number of threads.
5. **Usable outside binfire.** No knowledge of the app, its files or its user interface.

Not goals: plotting, file formats (except Newick trees, needed for UniFrac), data frames.

## 2. Rules for every function

- **Input:** plain slices of `f64` and small option structs. Tables are passed as
  `Table { values, n_samples, n_taxa }` (taxa-major, as in the app) or as a full
  distance matrix. No hidden global state.
- **Output:** a struct with named fields, holding the statistic, degrees of freedom,
  p-value and effect size, so that a caller never has to recompute anything.
- **Errors:** `Result<T, StatError>`; a function never panics on data. `StatError`
  says why in plain words (too few samples, constant variable, singular design).
- **Missing values:** never guessed. Functions take complete data; `missing::` has
  the helpers that drop or report incomplete rows, and each result says how many were used.
- **Randomness:** always an explicit seed. Piece `i` of a calculation uses
  `Rng::stream(seed, i)`, which is what makes results independent of threads.
- **Parallel work:** a heavy method exposes (a) the piece function, e.g.
  `permanova::permute(range)`, and (b) a convenience function that runs the pieces
  with `par::map`. Native code uses (b). The browser calls (a) from several workers.
- **Documentation:** each public function names its reference (paper and R function)
  and states where it deliberately differs.

## 3. Layers and modules

Lower layers never depend on higher ones.

### Layer 0: foundations
| Module | Content |
|---|---|
| `rng` | seeded generator, independent streams, shuffle, sampling without replacement |
| `par` | ordered parallel map, balanced ranges |
| `special` | log-gamma, incomplete gamma and beta, error function, log-sum-exp |
| `linalg` | QR (Householder), Cholesky, symmetric eigen (full: tridiagonal QL; top-k: Lanczos), SVD, least squares, projections |
| `missing` | complete-case selection and counts |

### Layer 1: distributions
`dist::{normal, t, chi2, f, beta, gamma, binomial, poisson, negative_binomial, hypergeometric}`,
each with density, cumulative, survival and quantile functions. Reference: R `stats` (`pnorm`, `qt`, ...).

### Layer 2: describing data
`describe`: mean, variance, standard deviation, median, quantiles (R types 1 to 9, default 7),
MAD, IQR, ranks with all tie rules, standardization.
`cor`: Pearson, Spearman, Kendall (tau-b), partial correlation, with tests.

### Layer 3: classical tests
| Group | Methods | R reference |
|---|---|---|
| Two groups | Student and Welch t-test, paired t-test, Wilcoxon rank-sum (exact and normal, tie-corrected), Wilcoxon signed-rank | `t.test`, `wilcox.test`, `coin` |
| Several groups | one-way ANOVA, Welch ANOVA, Kruskal-Wallis, Friedman | `aov`, `oneway.test`, `kruskal.test`, `friedman.test` |
| After several groups | Tukey HSD, Dunn, pairwise Wilcoxon | `TukeyHSD`, `FSA::dunnTest`, `pairwise.wilcox.test` |
| Counts and tables | chi-square (with and without continuity correction), Fisher exact (2 x 2 and r x c), McNemar, Cramér's V | `chisq.test`, `fisher.test`, `mcnemar.test` |
| Spread and shape | Levene, Fligner-Killeen, Bartlett, Shapiro-Wilk, Kolmogorov-Smirnov | `car::leveneTest`, `fligner.test`, `shapiro.test`, `ks.test` |
| Many tests | Bonferroni, Holm, Hochberg, Benjamini-Hochberg, Benjamini-Yekutieli | `p.adjust` |
| Effect sizes | Cohen's d, Hedges' g, rank-biserial, eta² and epsilon², odds ratio with interval | `effectsize` |

### Layer 4: models
| Module | Content | R reference |
|---|---|---|
| `design` | factors, dummy and contrast coding, interactions, orthonormal bases, rank checks | `model.matrix` |
| `lm` | linear model by QR: coefficients, standard errors, t and F tests, nested model comparison, residuals | `lm`, `anova` |
| `glm` | logistic, Poisson and negative binomial by IRLS; Wald and likelihood-ratio tests; separation detection | `glm`, `MASS::glm.nb` |
| `mixed` | random-intercept linear model (later) | `lme4::lmer` |
| `permute` | permutation engine: free, within blocks (strata), of residuals (Freedman-Lane); early stopping (Besag-Clifford) | `permute`, `vegan` |

### Layer 5: microbiome and ecology
| Module | Content | R reference |
|---|---|---|
| `transform` | relative abundance, CLR, ALR, robust CLR, Hellinger, log, presence/absence, rarefaction, CSS; zero replacement (pseudocount, multiplicative) | `vegan::decostand`, `compositions`, `zCompositions`, `metagenomeSeq` |
| `table` | aggregation to a rank, prevalence and abundance filters, core taxa | `phyloseq::tax_glom`, `microbiome` |
| `alpha` | observed richness, Shannon, Simpson, inverse Simpson, Pielou evenness, Chao1, ACE, Fisher's alpha, Good's coverage, Faith's PD; rarefaction curves | `vegan::diversity`, `estimateR`, `picante::pd` |
| `distance` | Bray-Curtis, Jaccard, Sørensen, Euclidean, Manhattan, Canberra, Hellinger, Aitchison, robust Aitchison, Jensen-Shannon, weighted and unweighted UniFrac | `vegan::vegdist`, `phyloseq::distance`, `GUniFrac` |
| `tree` | Newick reading, branch sums for Faith's PD and UniFrac | `ape` |
| `ordination` | PCoA (with negative-eigenvalue corrections), PCA, NMDS, RDA, dbRDA (also partial), CCA; fitting variables onto an ordination; Procrustes | `cmdscale`, `ape::pcoa`, `vegan::metaMDS`, `rda`, `dbrda`, `envfit`, `protest` |
| `permanova` | one term, several terms (sequential and marginal), covariates, numeric variables, strata; pairwise PERMANOVA | `vegan::adonis2` |
| `dispersion` | PERMDISP: distances to centroid or spatial median, ANOVA and permutation test | `vegan::betadisper`, `permutest` |
| `community_tests` | ANOSIM, Mantel and partial Mantel, MRPP | `vegan::anosim`, `mantel`, `mrpp` |
| `selection` | forward selection by adjusted R² with stopping rules; variance partitioning | `vegan::ordiR2step`, `varpart` |
| `simper` | similarity percentages | `vegan::simper` |
| `diffabund` | per-taxon framework (filtering, test, FDR, effect) with these methods: rank tests on relative abundance or CLR; linear model on log or CLR abundance; logistic model of presence; ALDEx2; ANCOM-BC2; LinDA | `stats`, `Maaslin2`, `ALDEx2`, `ANCOMBC`, `MicrobiomeStat` |
| `screen` | every metadata variable against composition: explained variance, dispersion, associated taxa | built from the modules above |
| `confounding` | association between metadata variables (chi-square, Fisher, Kruskal-Wallis, Spearman) | `stats` |

### Interfaces (thin, no statistics inside)
- `wasm`: C-style exports for the browser; the page gives pieces of work to its workers.
- Later, behind feature flags: `python` (PyO3) and `r` (extendr), plus a command-line tool.

## 4. Testing

A method is merged only with all of these.

1. **Unit tests** with values that can be checked by hand, and identities
   (PERMANOVA on a line equals ANOVA; a distance matrix is symmetric).
2. **Reference tests against R.** `tests/r/*.R` writes inputs and R's results to
   `tests/fixtures/`; `tests/against_r.rs` compares. R and package versions are
   recorded. Several datasets per method: strong effect, no effect, many zeros,
   unequal groups, ties, tiny samples.
3. **Edge cases:** constant variables, a group of one, all-zero samples, perfect
   separation, singular designs. Each must return a clear error or a defined value.
4. **Thread invariance:** results with 1, 2 and many threads are bit-identical.
5. **Parity with the TypeScript version** during the move, on the public test dataset.
6. **Speed benchmarks** at 1,700 samples, kept in `examples/` to catch slowdowns.

Tolerances: exact formulas 1e-12; iterative methods 1e-8; permutation p-values
within four standard errors of R's p-value (they are random on both sides).
Where R packages disagree with each other, the chosen reference is stated.

## 5. Status

| Area | State |
|---|---|
| `rng`, `par` | done |
| `special`, `dist` (10 distributions) | done, matches R to 11 digits or better |
| `describe`, `cor` (Pearson, Spearman, Kendall) | done, matches R |
| `linalg`: QR, Cholesky, LU, symmetric eigen (full and largest few), SVD | done, matches R |
| `htest`: t-tests, Wilcoxon rank-sum and signed-rank, ANOVA, Welch ANOVA, Kruskal-Wallis, Friedman, Bartlett, Levene, Fligner-Killeen, chi-square, Fisher 2 x 2, McNemar; effect sizes | done, matches R |
| `multiple`: Bonferroni, Holm, Hochberg, BH, BY | done, matches `p.adjust` |
| `design`: factors, model matrices, interactions, partial designs | done, matches `model.matrix` / `anova` |
| `lm`: least squares, weights, redundant columns, nested comparison | done, matches `lm` to 10 digits |
| `glm`: logistic, Poisson (with offset), negative binomial with estimated theta; likelihood-ratio tests; separation flag | done, matches `glm` to 9 digits and `MASS::glm.nb` to 6 |
| `permute`: free and within-block permutations, early stopping, threaded driver | done |
| Still open in layer 4: mixed models | not started |
| Still open in layer 3: Tukey HSD, Dunn, pairwise tests, Fisher r x c, Shapiro-Wilk, Kolmogorov-Smirnov, intervals for rank tests and odds ratios | not started |
| `transform`: relative, CLR (three variants), robust CLR, ALR, Hellinger, log, presence/absence, rarefaction | done, matches vegan |
| `distance`: Bray-Curtis, Jaccard, Sørensen, Euclidean/Aitchison, robust Aitchison, Manhattan, Canberra, Hellinger, Jensen-Shannon | done, matches `vegdist` |
| `alpha`: observed, Shannon, Simpson, inverse Simpson, Pielou, Chao1 with standard error, ACE, Fisher's alpha, Good's coverage, expected richness | done, matches vegan |
| `ordination`: PCoA, adjusted PCoA, dbRDA with constraints | done, matches `cmdscale`, `ape::pcoa`, `dbrda` |
| `ordination`: forward selection by adjusted R² | done, matches `ordiR2step` |
| `permanova`: one factor (fast path), numeric variables, covariates (margin), several terms in order, strata | done, matches `adonis2` |
| `dispersion`: PERMDISP to centroids, F and permutation test | done, matches `betadisper`, `permutest` |
| `simper` | done, matches `vegan::simper` |
| `envfit`: arrows for numeric variables, centroids for groups, r² and permutation p | done, matches `vegan::envfit` |
| Still open in layer 5: UniFrac, Faith's PD and trees, NMDS, PCA/RDA/CCA on raw tables, ANOSIM, Mantel, MRPP, variance partitioning, PERMDISP to spatial medians, CSS, robust CLR with matrix completion, pairwise PERMANOVA | not started |
| `diffabund`: five methods, grouping or numeric variable, covariates, pairwise tests, FDR | done, 3,500 taxon results match base R |
| `association`: tests and strength between two metadata variables, separability | done, matches R |
| `screen`: PERMANOVA and PERMDISP for every variable, with missing values | done, matches `adonis2` and `betadisper` |
| `missing`: complete cases, subsets | done |
| Still open in differential abundance: ALDEx2, ANCOM-BC2, LinDA | not started (step 7) |

Every statistic binfire calculates today has a tested Rust version.

### Step 6: the app on Rust

| Part | State |
|---|---|
| 6a. Browser interface (`src/wasm.rs`), loader and input preparation in the app (`src/lib/stats/`), compute worker switched over: normalization, alpha diversity, distances, PCoA, adjusted PCoA, PERMANOVA per variable, Variable Screen, differential abundance, SIMPER | done; old and new code agree on the public PRJEB15371 dataset (see below) |
| 6b. Several workers at once, each with its own copy of the library (`src/lib/stats/pool.ts`): PERMANOVA per variable with its permutations in pieces, spread checks, associated taxa per variable, the permutation tests of the forward selection, differential abundance per method | done; results do not depend on the number of workers |
| 6b, open: distances and PCoA still use one core; differential abundance is split by method, not by taxon | not started |
| 6c. Move the checks between metadata variables (`association`) and the custom-plot transformations to Rust; delete the TypeScript statistics | not started |

The module is built with `just wasm` and kept in the repository as
`src/lib/stats/binfire_stats.wasm`, so that building the app does not need Rust.

Agreement of the old TypeScript code with the Rust code on PRJEB15371 (122 samples) with made-up
metadata: statistics, R², F, effects, p- and q-values of the model-based tests to 1e-9 or better;
permutation p-values within 0.04; the same variables in the same order from the forward selection;
the same counts of associated taxa. Intended differences:

Speed in the browser (Chrome, 12 cores, 8 pool workers) on a synthetic dataset of 1,700 samples,
1,000 taxa and 40 metadata variables: Variable Screen 23.1 s with the old TypeScript, 25.0 s with
Rust on one pool worker, 7.7 s with the pool; differential abundance (5 methods, 2 ranks) 13.4 s,
4.8 s and 3.8 s. Permutation tests do several permutations per pass over the distance matrix
(`permanova::quadratic_forms`): the matrix is far larger than the cache, and workers that each
stream it once per permutation wait on memory instead of computing.

- PCoA: the old power iteration was accurate to about 4 digits; axes can come out mirrored.
- Two-group rank tests give the exact p-value for groups below 50 samples without ties, as R does.
- Rarefaction is seeded and draws without replacement, as `vegan::rrarefy`.
- SIMPER uses every pair of samples (the old code took a random subset above 250,000 pairs).
- Chao1 is the bias-corrected form of `vegan::estimateR`.

## 6. Order of work

| Step | Content | Why this order |
|---|---|---|
| 1 | `special`, `dist`, `linalg`, `describe`, `cor` | everything else needs them |
| 2 | classical tests and multiple testing | small, and used by differential abundance |
| 3 | `design`, `lm`, `glm`, `permute` | needed for adjustment |
| 4 | rest of `transform`, `alpha`, `distance`; PERMANOVA with covariates; PERMDISP; partial dbRDA; selection; SIMPER | completes what binfire shows for beta and alpha diversity |
| 5 | `diffabund` with the five current methods, `screen`, `confounding` | completes what binfire shows |
| 6 | connect binfire to the library through several workers; remove the TypeScript statistics | from here the app runs on Rust only |
| 7 | beyond binfire today: UniFrac and trees, NMDS, ANOSIM, Mantel, ALDEx2, ANCOM-BC2, LinDA, mixed models | new features |
| 8 | Python and R interfaces, command-line tool | use outside the browser |

Steps 1 to 6 replace the current TypeScript statistics. Steps 7 and 8 make it a general library.

//! Differential abundance: which taxa are associated with a variable?
//!
//! Every taxon is tested on its own, by one of several methods, and the p-values are corrected
//! for the number of taxa. The variable can be a grouping or numeric, and the test can be adjusted
//! for covariates. All methods are standard tests on transformed abundances; none is a dedicated
//! count model (ALDEx2, ANCOM-BC, DESeq2).

use crate::describe::{median, rank, Ties};
use crate::design::{model_matrix, PartialDesign, Term};
use crate::error::{Result, StatError};
use crate::glm::{self, Family};
use crate::htest::{self, Exactness};
use crate::linalg::Matrix;
use crate::{cor, missing, multiple, par, transform};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Method {
    /// Rank test on centred log-ratio values.
    ClrRank,
    /// Rank test on relative abundance (per cent).
    RelRank,
    /// Linear model on centred log-ratio values.
    ClrLinear,
    /// Linear model on log2 relative abundance; zeros become half the taxon's smallest non-zero value.
    RelLinear,
    /// Logistic model of presence / absence.
    Presence,
}

/// Which test a method turned into for the data at hand.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TestKind {
    Wilcoxon,
    KruskalWallis,
    Spearman,
    /// Linear model on ranks (rank test adjusted for covariates).
    RankModel,
    LinearModel,
    Logistic,
}

/// What the effect size measures.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum EffectKind {
    /// Median of the second group minus median of the first, on the scale tested.
    MedianDifference,
    /// Coefficient of the second group against the first (difference of adjusted means; a log2 fold change for `RelLinear`).
    MeanDifference,
    SpearmanRho,
    Correlation,
    PartialCorrelation,
    /// Log odds ratio of presence; for numeric variables per standard deviation.
    LogOddsRatio,
    /// More than two groups: no single effect.
    None,
}

pub struct Options {
    pub method: Method,
    /// Only test taxa present in at least this share (0 to 1) of the samples.
    pub min_prevalence: f64,
    /// p-values of the two-group rank test: as R (`Auto`) or always the normal approximation.
    pub exactness: Exactness,
    /// With more than two groups, also test every pair of groups.
    pub pairwise: bool,
    /// A presence model needs this many samples with and without the taxon.
    pub min_presence_cases: usize,
    pub correction: multiple::Method,
    pub threads: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { method: Method::ClrRank, min_prevalence: 0.1, exactness: Exactness::Auto, pairwise: true, min_presence_cases: 5, correction: multiple::Method::BenjaminiHochberg, threads: 1 }
    }
}

#[derive(Clone, Debug)]
pub struct Tested {
    pub statistic: f64,
    pub p: f64,
    /// p corrected over the tested taxa.
    pub q: f64,
    pub effect: f64,
    /// The second group is higher, or the taxon rises with the variable.
    pub rises: bool,
}

pub struct TaxonResult {
    /// Index of the taxon in the table.
    pub taxon: usize,
    pub prevalence: f64,
    pub result: Tested,
    /// Per group: the median on the tested scale (the share of samples with the taxon for `Presence`). Empty for numeric variables.
    pub group_summary: Vec<f64>,
    /// One entry per pair in `Outcome::pairs`; None where the pair could not be tested.
    pub pairwise: Vec<Option<Tested>>,
}

pub struct Outcome {
    pub test: TestKind,
    pub effect: EffectKind,
    /// Taxa that were tested, in table order.
    pub taxa: Vec<TaxonResult>,
    /// Taxa left out as too rare.
    pub n_rare: usize,
    /// Group codes, in the order used for effects ("second relative to first").
    pub groups: Vec<u32>,
    /// Pairs of positions in `groups` that were tested separately.
    pub pairs: Vec<(usize, usize)>,
}

struct Raw {
    statistic: f64,
    p: f64,
    effect: f64,
    rises: bool,
}

enum Tester {
    Spearman { x: Vec<f64> },
    Wilcoxon { first: Vec<usize>, second: Vec<usize>, exactness: Exactness },
    Kruskal { members: Vec<Vec<usize>> },
    Linear { design: PartialDesign, ranked: bool, numeric: bool },
    Logistic { base: Matrix, full: Matrix, per_unit: f64, single: bool, min_cases: usize },
}

fn ranks(x: &[f64]) -> Vec<f64> {
    rank(x, Ties::Average).ranks
}

fn standard_deviation(x: &[f64]) -> f64 {
    crate::describe::sd(x)
}

/// Sets up a method for one set of samples.
fn tester(method: Method, variable: &Term, covariates: &[Term], options: &Options) -> Result<(Tester, TestKind, EffectKind)> {
    let ranked = matches!(method, Method::ClrRank | Method::RelRank);
    let numeric = matches!(variable, Term::Numeric(_));
    let adjusted = !covariates.is_empty();
    if ranked && !adjusted {
        return Ok(match variable {
            Term::Numeric(x) => (Tester::Spearman { x: x.clone() }, TestKind::Spearman, EffectKind::SpearmanRho),
            Term::Factor(codes) => {
                let mut levels = codes.clone();
                levels.sort_unstable();
                levels.dedup();
                let members: Vec<Vec<usize>> = levels.iter().map(|l| (0..codes.len()).filter(|i| codes[*i] == *l).collect()).collect();
                if members.len() == 2 {
                    (Tester::Wilcoxon { first: members[0].clone(), second: members[1].clone(), exactness: options.exactness }, TestKind::Wilcoxon, EffectKind::MedianDifference)
                } else {
                    (Tester::Kruskal { members }, TestKind::KruskalWallis, EffectKind::None)
                }
            }
        });
    }
    // Rank methods with covariates: a linear model on ranks, with numeric variables ranked as well.
    let prepare = |t: &Term| match t {
        Term::Numeric(v) if ranked => Term::Numeric(ranks(v)),
        other => other.clone(),
    };
    let tested_term = prepare(variable);
    let base = model_matrix(&covariates.iter().map(prepare).collect::<Vec<_>>(), true)?.x;
    let base = if covariates.is_empty() { Matrix::from_columns(&[vec![1.0; variable.len()]]) } else { base };
    let tested = Matrix::from_columns(&tested_term.columns());
    let single = tested.cols == 1;
    if method == Method::Presence {
        // Checks that the variable can be told apart from the covariates.
        PartialDesign::new(&base, &tested)?;
        let mut columns: Vec<Vec<f64>> = (0..base.cols).map(|j| base.column(j)).collect();
        columns.extend((0..tested.cols).map(|j| tested.column(j)));
        let per_unit = match variable {
            Term::Numeric(x) => standard_deviation(x),
            Term::Factor(_) => 1.0,
        };
        let kind = if single { EffectKind::LogOddsRatio } else { EffectKind::None };
        return Ok((Tester::Logistic { base, full: Matrix::from_columns(&columns), per_unit, single, min_cases: options.min_presence_cases }, TestKind::Logistic, kind));
    }
    let design = PartialDesign::new(&base, &tested)?;
    let effect = if numeric {
        if adjusted { EffectKind::PartialCorrelation } else { EffectKind::Correlation }
    } else if single {
        EffectKind::MeanDifference
    } else {
        EffectKind::None
    };
    Ok((Tester::Linear { design, ranked, numeric }, if ranked { TestKind::RankModel } else { TestKind::LinearModel }, effect))
}

impl Tester {
    /// Tests one taxon; None where the method cannot test it.
    fn test(&self, y: &[f64]) -> Option<Raw> {
        match self {
            Tester::Spearman { x } => {
                let c = cor::spearman(x, y);
                if c.estimate.is_nan() {
                    return None;
                }
                Some(Raw { statistic: c.estimate, p: c.p, effect: c.estimate, rises: c.estimate >= 0.0 })
            }
            Tester::Wilcoxon { first, second, exactness } => {
                let a: Vec<f64> = first.iter().map(|i| y[*i]).collect();
                let b: Vec<f64> = second.iter().map(|i| y[*i]).collect();
                let t = htest::wilcoxon_rank_sum(&a, &b, *exactness).ok()?;
                let effect = median(&b) - median(&a);
                // Sparse taxa often have equal medians; the ranks still tell which group is higher.
                let rises = if effect != 0.0 { effect > 0.0 } else { t.statistic < (a.len() * b.len()) as f64 / 2.0 };
                Some(Raw { statistic: t.statistic, p: t.p, effect, rises })
            }
            Tester::Kruskal { members } => {
                let groups: Vec<Vec<f64>> = members.iter().map(|m| m.iter().map(|i| y[*i]).collect()).collect();
                let t = htest::kruskal_wallis(&groups.iter().map(|g| g.as_slice()).collect::<Vec<_>>()).ok()?;
                Some(Raw { statistic: t.statistic, p: t.p, effect: f64::NAN, rises: false })
            }
            Tester::Linear { design, ranked, numeric } => {
                let fit = if *ranked { design.test(&ranks(y)) } else { design.test(y) };
                if fit.f.is_nan() {
                    return None;
                }
                let effect = if *numeric { fit.partial_correlation } else { fit.coefficient };
                Some(Raw { statistic: fit.f, p: fit.p, effect, rises: effect >= 0.0 })
            }
            Tester::Logistic { base, full, per_unit, single, min_cases } => {
                let present = y.iter().filter(|v| **v > 0.0).count();
                if present < *min_cases || y.len() - present < *min_cases {
                    return None;
                }
                let options = glm::Options::default();
                let large = glm::fit(full, y, Family::Binomial, &options).ok()?;
                let lr = if base.cols == 1 {
                    // Without covariates the smaller model is the null model, which the fit already knows.
                    let (statistic, df) = (large.null_deviance - large.deviance, large.df_null - large.df_residual);
                    if df <= 0.0 {
                        return None;
                    }
                    glm::LikelihoodRatio { statistic, df, p: crate::dist::chi2::sf(statistic.max(0.0), df) }
                } else {
                    glm::compare(&glm::fit(base, y, Family::Binomial, &options).ok()?, &large).ok()?
                };
                let effect = if *single { large.coefficients[full.cols - 1] * per_unit } else { f64::NAN };
                Some(Raw { statistic: lr.statistic, p: lr.p, effect, rises: effect >= 0.0 })
            }
        }
    }
}

/// The values each method analyses for the samples `samples`, taxa-major (`out[taxon * samples.len() + k]`).
/// Transformations that look at a whole sample (CLR, relative abundance) use the full table, so the values
/// of a sample do not depend on which other samples are tested.
pub fn response(values: &[f64], n: usize, p: usize, samples: &[usize], method: Method) -> Vec<f64> {
    let full = match method {
        Method::ClrRank | Method::ClrLinear => transform::clr(values, n, p),
        Method::RelRank | Method::RelLinear => transform::relative(values, n, p).iter().map(|v| 100.0 * v).collect(),
        Method::Presence => transform::presence_absence(values),
    };
    let m = samples.len();
    let mut out = Vec::with_capacity(p * m);
    for t in 0..p {
        out.extend(samples.iter().map(|s| full[t * n + s]));
    }
    if method == Method::RelLinear {
        for t in 0..p {
            let row = &mut out[t * m..(t + 1) * m];
            let min = row.iter().copied().filter(|v| *v > 0.0).fold(f64::INFINITY, f64::min);
            for v in row.iter_mut() {
                *v = (if *v > 0.0 { *v } else { min / 2.0 }).log2();
            }
        }
    }
    out
}

fn run_tester(tester: &Tester, y: &[f64], n: usize, taxa: &[usize], positions: Option<&[usize]>, options: &Options) -> Vec<Option<Tested>> {
    let raw: Vec<Option<Raw>> = par::map(taxa.len(), options.threads, |k| {
        let row = &y[taxa[k] * n..(taxa[k] + 1) * n];
        match positions {
            Some(index) => tester.test(&index.iter().map(|i| row[*i]).collect::<Vec<f64>>()),
            None => tester.test(row),
        }
    });
    let p: Vec<f64> = raw.iter().map(|r| r.as_ref().map_or(f64::NAN, |r| r.p)).collect();
    let q = multiple::adjust(&p, options.correction);
    raw.into_iter().zip(q).map(|(r, q)| r.map(|r| Tested { statistic: r.statistic, p: r.p, q, effect: r.effect, rises: r.rises })).collect()
}

/// Tests every taxon of a table against `variable`. `values` holds the abundances of the samples to test,
/// taxa-major (`values[taxon * n + sample]`); variable and covariates must be complete (see `missing`).
pub fn run(values: &[f64], n: usize, p: usize, variable: &Term, covariates: &[Term], options: &Options) -> Result<Outcome> {
    run_on(values, n, p, &(0..n).collect::<Vec<_>>(), variable, covariates, options)
}

/// As `run`, for some samples of a larger table: `variable` and `covariates` hold one value per entry of `samples`.
pub fn run_on(values: &[f64], full_n: usize, p: usize, samples: &[usize], variable: &Term, covariates: &[Term], options: &Options) -> Result<Outcome> {
    let n = samples.len();
    if values.len() != full_n * p || variable.len() != n || covariates.iter().any(|c| c.len() != n) || samples.iter().any(|s| *s >= full_n) {
        return Err(StatError::SizeMismatch("The table, the variable and the covariates need the same samples.".into()));
    }
    if missing::complete_cases(&std::iter::once(variable).chain(covariates.iter()).collect::<Vec<_>>()).len() < n {
        return Err(StatError::Invalid("The variable or a covariate has missing values; leave those samples out first.".into()));
    }
    if missing::distinct(variable) < 2 {
        return Err(StatError::Constant("The variable has the same value in every sample.".into()));
    }
    let groups: Vec<u32> = match variable {
        Term::Numeric(_) => Vec::new(),
        Term::Factor(codes) => {
            let mut levels = codes.clone();
            levels.sort_unstable();
            levels.dedup();
            levels
        }
    };
    let (main, test, effect) = tester(options.method, variable, covariates, options)?;

    let prevalence: Vec<f64> = (0..p).map(|t| samples.iter().filter(|i| values[t * full_n + **i] > 0.0).count() as f64 / n as f64).collect();
    let taxa: Vec<usize> = (0..p).filter(|t| prevalence[*t] > 0.0 && prevalence[*t] >= options.min_prevalence).collect();
    let y = response(values, full_n, p, samples, options.method);
    let overall = run_tester(&main, &y, n, &taxa, None, options);

    // Every pair of groups on its own, when there are more than two.
    let mut pairs = Vec::new();
    let mut contrasts: Vec<Vec<Option<Tested>>> = Vec::new();
    if let Term::Factor(codes) = variable {
        if groups.len() > 2 && options.pairwise {
            for a in 0..groups.len() {
                for b in (a + 1)..groups.len() {
                    // First group first, so that effects read "second relative to first".
                    let mut positions: Vec<usize> = (0..n).filter(|i| codes[*i] == groups[a]).collect();
                    positions.extend((0..n).filter(|i| codes[*i] == groups[b]));
                    let sub: Vec<Term> = covariates.iter().map(|c| missing::subset(c, &positions)).collect();
                    let result = match tester(options.method, &missing::subset(variable, &positions), &sub, options) {
                        Ok((t, _, _)) => run_tester(&t, &y, n, &taxa, Some(&positions), options),
                        Err(_) => vec![None; taxa.len()],
                    };
                    pairs.push((a, b));
                    contrasts.push(result);
                }
            }
        }
    }

    let mut out = Vec::new();
    for (k, t) in taxa.iter().enumerate() {
        let Some(result) = overall[k].clone() else { continue };
        let row = &y[t * n..(t + 1) * n];
        let group_summary = match variable {
            Term::Numeric(_) => Vec::new(),
            Term::Factor(codes) => groups
                .iter()
                .map(|g| {
                    let v: Vec<f64> = (0..n).filter(|i| codes[*i] == *g).map(|i| row[i]).collect();
                    if options.method == Method::Presence { v.iter().sum::<f64>() / v.len() as f64 } else { median(&v) }
                })
                .collect(),
        };
        out.push(TaxonResult { taxon: *t, prevalence: prevalence[*t], result, group_summary, pairwise: contrasts.iter().map(|c| c[k].clone()).collect() });
    }
    Ok(Outcome { test, effect, taxa: out, n_rare: p - taxa.len(), groups, pairs })
}

/// How many taxa of an outcome are significant at `alpha` after correction, and how many were tested.
pub fn count_significant(outcome: &Outcome, alpha: f64) -> (usize, usize) {
    (outcome.taxa.iter().filter(|t| t.result.q <= alpha).count(), outcome.taxa.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::Rng;

    fn table(n: usize, p: usize) -> Vec<f64> {
        let mut rng = Rng::new(5);
        let mut v: Vec<f64> = (0..n * p).map(|_| if rng.uniform() < 0.3 { 0.0 } else { (rng.uniform() * 50.0).floor() + 1.0 }).collect();
        // Taxon 0 is much higher in the second half of the samples.
        for s in n / 2..n {
            v[s] += 500.0;
        }
        v
    }

    #[test]
    fn finds_the_planted_taxon_with_every_method() {
        let (n, p) = (40, 12);
        let v = table(n, p);
        let groups = Term::Factor((0..n).map(|s| (s >= n / 2) as u32).collect());
        for method in [Method::ClrRank, Method::RelRank, Method::ClrLinear, Method::RelLinear] {
            for threads in [1, 4] {
                let o = run(&v, n, p, &groups, &[], &Options { method, threads, ..Options::default() }).unwrap();
                let best = o.taxa.iter().min_by(|a, b| a.result.p.total_cmp(&b.result.p)).unwrap();
                assert_eq!(best.taxon, 0, "{method:?}");
                assert!(best.result.q < 0.01 && best.result.rises);
                assert!(o.pairs.is_empty());
            }
        }
    }

    #[test]
    fn three_groups_give_pairwise_tests() {
        let (n, p) = (45, 8);
        let v = table(n, p);
        let groups = Term::Factor((0..n).map(|s| (s % 3) as u32 * 2).collect());
        let o = run(&v, n, p, &groups, &[], &Options::default()).unwrap();
        assert_eq!((o.test, o.effect), (TestKind::KruskalWallis, EffectKind::None));
        assert_eq!(o.groups, vec![0, 2, 4]);
        assert_eq!(o.pairs, vec![(0, 1), (0, 2), (1, 2)]);
        assert!(o.taxa.iter().all(|t| t.pairwise.len() == 3 && t.group_summary.len() == 3));
    }

    #[test]
    fn unusable_input_is_an_error() {
        let v = table(10, 3);
        assert!(run(&v, 10, 3, &Term::Factor(vec![1; 10]), &[], &Options::default()).is_err());
        assert!(run(&v, 10, 3, &Term::Numeric(vec![f64::NAN; 10]), &[], &Options::default()).is_err());
        assert!(run(&v, 10, 4, &Term::Factor(vec![0, 1, 0, 1, 0, 1, 0, 1, 0, 1]), &[], &Options::default()).is_err());
        // A covariate that determines the variable cannot be adjusted for.
        let g = Term::Factor(vec![0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
        assert!(run(&v, 10, 3, &g, std::slice::from_ref(&g), &Options { method: Method::ClrLinear, ..Options::default() }).is_err());
    }
}

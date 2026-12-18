//! How strongly are two metadata variables tied to each other?
//! Variables tied to the one being tested can confound a result, and variables that overlap with it
//! completely cannot be adjusted for.

use crate::design::{model_matrix, PartialDesign, Term};
use crate::error::{Result, StatError};
use crate::linalg::Matrix;
use crate::permute::{self, Permuter, Scheme};
use crate::{cor, dist, htest, missing};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    ChiSquare,
    FisherExact,
    /// Chi-square statistic with a permutation p-value, for tables with small expected counts
    /// (`chisq.test(simulate.p.value = TRUE)`).
    ChiSquarePermutation,
    Wilcoxon,
    KruskalWallis,
    Spearman,
}

pub struct Association {
    pub test: Kind,
    pub statistic: f64,
    pub p: f64,
    /// 0 (unrelated) to 1 (one determines the other), comparable between the tests: Cramér's V corrected
    /// for the number of levels, the rank-based share of variation between groups, or |Spearman's rho|.
    pub strength: f64,
    /// False when the variables overlap so much that one cannot be adjusted for the other.
    pub separable: bool,
    pub n: usize,
}

pub struct Options {
    /// Expected counts below this make the chi-square approximation unreliable.
    pub min_expected: f64,
    pub permutations: usize,
    pub seed: u32,
    pub threads: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { min_expected: 5.0, permutations: 1999, seed: 20240611, threads: 1 }
    }
}

fn dense(codes: &[u32]) -> (Vec<usize>, usize) {
    let mut levels = codes.to_vec();
    levels.sort_unstable();
    levels.dedup();
    (codes.iter().map(|c| levels.binary_search(c).unwrap()).collect(), levels.len())
}

/// Whether `b` can be tested in a model that already holds `a` (with at least three residual degrees of freedom).
pub fn separable(a: &Term, b: &Term) -> bool {
    let Ok(base) = model_matrix(std::slice::from_ref(a), true) else { return false };
    PartialDesign::new(&base.x, &Matrix::from_columns(&b.columns())).is_ok_and(|d| d.df_residual >= 3)
}

/// Tests two complete variables of the same length against each other.
pub fn between(a: &Term, b: &Term, options: &Options) -> Result<Association> {
    let n = a.len();
    if b.len() != n {
        return Err(StatError::SizeMismatch("Both variables need the same samples.".into()));
    }
    if missing::complete_cases(&[a, b]).len() < n {
        return Err(StatError::Invalid("A variable has missing values; leave those samples out first.".into()));
    }
    if missing::distinct(a) < 2 || missing::distinct(b) < 2 {
        return Err(StatError::Constant("A variable has only one distinct value in these samples.".into()));
    }
    let separable = separable(a, b);
    match (a, b) {
        (Term::Numeric(x), Term::Numeric(y)) => {
            let c = cor::spearman(x, y);
            Ok(Association { test: Kind::Spearman, statistic: c.estimate, p: c.p, strength: c.estimate.abs(), separable, n })
        }
        (Term::Numeric(x), Term::Factor(g)) | (Term::Factor(g), Term::Numeric(x)) => {
            let (codes, k) = dense(g);
            let groups: Vec<Vec<f64>> = (0..k).map(|l| (0..n).filter(|i| codes[*i] == l).map(|i| x[i]).collect()).collect();
            let slices: Vec<&[f64]> = groups.iter().map(|v| v.as_slice()).collect();
            let kw = htest::kruskal_wallis(&slices)?;
            // Share of rank variance between groups, corrected for their number, on the scale of a correlation.
            let strength = if n > k { ((kw.statistic - k as f64 + 1.0) / (n - k) as f64).clamp(0.0, 1.0).sqrt() } else { 0.0 };
            if k == 2 {
                let w = htest::wilcoxon_rank_sum(slices[0], slices[1], htest::Exactness::Auto)?;
                Ok(Association { test: Kind::Wilcoxon, statistic: w.statistic, p: w.p, strength, separable, n })
            } else {
                Ok(Association { test: Kind::KruskalWallis, statistic: kw.statistic, p: kw.p, strength, separable, n })
            }
        }
        (Term::Factor(ga), Term::Factor(gb)) => {
            let ((ca, r), (cb, c)) = (dense(ga), dense(gb));
            let mut rows = vec![0.0; r];
            let mut cols = vec![0.0; c];
            let mut table = vec![0.0; r * c];
            for i in 0..n {
                rows[ca[i]] += 1.0;
                cols[cb[i]] += 1.0;
                table[ca[i] * c + cb[i]] += 1.0;
            }
            let nf = n as f64;
            let statistic_of = |t: &[f64]| {
                let mut s = 0.0;
                for i in 0..r {
                    for j in 0..c {
                        s += t[i * c + j] * t[i * c + j] / (rows[i] * cols[j]);
                    }
                }
                nf * (s - 1.0)
            };
            let chi2 = statistic_of(&table).max(0.0);
            // Cramér's V with the correction of Bergsma (2013): many small levels otherwise look strong by chance.
            let (rf, cf) = (r as f64, c as f64);
            let phi2 = (chi2 / nf - (rf - 1.0) * (cf - 1.0) / (nf - 1.0)).max(0.0);
            let size = (rf - (rf - 1.0).powi(2) / (nf - 1.0)).min(cf - (cf - 1.0).powi(2) / (nf - 1.0)) - 1.0;
            let strength = if size > 0.0 { (phi2 / size).sqrt().min(1.0) } else { 0.0 };
            let smallest = rows.iter().fold(f64::INFINITY, |m, v| m.min(*v)) * cols.iter().fold(f64::INFINITY, |m, v| m.min(*v)) / nf;
            if smallest >= options.min_expected {
                let df = (rf - 1.0) * (cf - 1.0);
                return Ok(Association { test: Kind::ChiSquare, statistic: chi2, p: dist::chi2::sf(chi2, df), strength, separable, n });
            }
            if r == 2 && c == 2 {
                let t = htest::fisher_exact(table[0] as u64, table[1] as u64, table[2] as u64, table[3] as u64)?;
                return Ok(Association { test: Kind::FisherExact, statistic: t.estimate, p: t.p, strength, separable, n });
            }
            let permuter = Permuter::new(n, &Scheme::Free, options.seed)?;
            let (p, _) = permute::run(options.permutations, None, options.threads, |k| {
                let order = permuter.permutation(k);
                let mut t = vec![0.0; r * c];
                for i in 0..n {
                    t[ca[i] * c + cb[order[i]]] += 1.0;
                }
                statistic_of(&t) >= chi2 - 1e-9 * chi2.max(1.0)
            });
            Ok(Association { test: Kind::ChiSquarePermutation, statistic: chi2, p, strength, separable, n })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_groupings_are_not_separable() {
        let a = Term::Factor(vec![0, 0, 0, 1, 1, 1, 2, 2, 2, 0, 1, 2]);
        let renamed = Term::Factor(vec![5, 5, 5, 7, 7, 7, 9, 9, 9, 5, 7, 9]);
        let r = between(&a, &renamed, &Options::default()).unwrap();
        assert!(!r.separable && r.strength > 0.99);
        let other = Term::Factor(vec![0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
        assert!(between(&a, &other, &Options::default()).unwrap().separable);
        assert!(between(&a, &Term::Factor(vec![1; 12]), &Options::default()).is_err());
    }
}

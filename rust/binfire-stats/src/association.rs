//! How strongly are two metadata variables tied to each other?
//! Variables tied to the one being tested can confound a result, and variables that overlap with it
//! completely cannot be adjusted for.

use crate::design::Term;
use crate::error::{Result, StatError};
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
    pub n: usize,
}

pub struct Options {
    /// Expected counts below this make the chi-square approximation unreliable.
    pub min_expected: f64,
    pub permutations: usize,
    /// Stop permuting after this many tables at least as extreme as the observed one: clearly unrelated
    /// variables then need few permutations.
    pub stop_after: Option<usize>,
    pub seed: u32,
    pub threads: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { min_expected: 5.0, permutations: 1999, stop_after: None, seed: 20240611, threads: 1 }
    }
}

fn dense(codes: &[u32]) -> (Vec<usize>, usize) {
    let mut levels = codes.to_vec();
    levels.sort_unstable();
    levels.dedup();
    (codes.iter().map(|c| levels.binary_search(c).unwrap()).collect(), levels.len())
}

/// Whether `b` can be tested in a model that already holds `a` (with at least three residual degrees of freedom).
///
/// The answer is that of fitting the model, but it is read from the variables directly, in the time
/// of one pass over the samples: a model matrix for groupings with hundreds of levels is costly.
pub fn separable(a: &Term, b: &Term) -> bool {
    let n = a.len();
    // Rank of the model with only `a`, and of the model with both.
    let (base, full) = match (a, b) {
        (Term::Numeric(x), Term::Numeric(y)) => (2, if collinear(x, y) { 2 } else { 3 }),
        (Term::Factor(g), Term::Numeric(x)) => {
            let (codes, levels) = dense(g);
            (levels, levels + varies_within(&codes, levels, x) as usize)
        }
        (Term::Numeric(x), Term::Factor(g)) => {
            let (codes, levels) = dense(g);
            (2, levels + varies_within(&codes, levels, x) as usize)
        }
        (Term::Factor(ga), Term::Factor(gb)) => {
            let ((ca, la), (cb, lb)) = (dense(ga), dense(gb));
            (la, la + lb - linked_parts(&ca, la, &cb, lb))
        }
    };
    // Every column of `b` has to add something: a model with redundant columns cannot test it.
    let columns = match b {
        Term::Numeric(_) => 1,
        Term::Factor(g) => dense(g).1 - 1,
    };
    full == base + columns && n >= full + 3
}

/// Whether y is a straight-line function of x, to the tolerance a model fit uses for redundant columns.
fn collinear(x: &[f64], y: &[f64]) -> bool {
    let n = x.len() as f64;
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let (mut sxx, mut sxy, mut syy) = (0.0, 0.0, 0.0);
    for (u, v) in x.iter().zip(y) {
        sxx += (u - mx) * (u - mx);
        sxy += (u - mx) * (v - my);
        syy += (v - my) * (v - my);
    }
    sxx == 0.0 || syy - sxy * sxy / sxx <= 1e-14 * syy
}

/// Whether the numbers differ inside at least one group.
fn varies_within(codes: &[usize], levels: usize, x: &[f64]) -> bool {
    let mut first = vec![f64::NAN; levels];
    codes.iter().zip(x).any(|(c, v)| {
        if first[*c].is_nan() {
            first[*c] = *v;
        }
        first[*c] != *v
    })
}

/// Two groupings as a network (levels of one linked to levels of the other where a sample has both):
/// the number of unconnected parts. The model with both has that many redundant columns.
fn linked_parts(ca: &[usize], la: usize, cb: &[usize], lb: usize) -> usize {
    let mut parent: Vec<usize> = (0..la + lb).collect();
    fn find(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    let mut parts = la + lb;
    for (x, y) in ca.iter().zip(cb) {
        let (r, c) = (find(&mut parent, *x), find(&mut parent, la + *y));
        if r != c {
            parent[r] = c;
            parts -= 1;
        }
    }
    parts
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
    match (a, b) {
        (Term::Numeric(x), Term::Numeric(y)) => {
            let c = cor::spearman(x, y);
            Ok(Association { test: Kind::Spearman, statistic: c.estimate, p: c.p, strength: c.estimate.abs(), n })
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
                Ok(Association { test: Kind::Wilcoxon, statistic: w.statistic, p: w.p, strength, n })
            } else {
                Ok(Association { test: Kind::KruskalWallis, statistic: kw.statistic, p: kw.p, strength, n })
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
                return Ok(Association { test: Kind::ChiSquare, statistic: chi2, p: dist::chi2::sf(chi2, df), strength, n });
            }
            if r == 2 && c == 2 {
                let t = htest::fisher_exact(table[0] as u64, table[1] as u64, table[2] as u64, table[3] as u64)?;
                return Ok(Association { test: Kind::FisherExact, statistic: t.estimate, p: t.p, strength, n });
            }
            let permuter = Permuter::new(n, &Scheme::Free, options.seed)?;
            let (p, _) = permute::run(options.permutations, options.stop_after, options.threads, |k| {
                // Only the cells that hold samples count, and there are at most n of them: with
                // hundreds of levels the whole table would be far larger.
                let order = permuter.permutation(k);
                let mut cells: Vec<usize> = (0..n).map(|i| ca[i] * c + cb[order[i]]).collect();
                cells.sort_unstable();
                let (mut s, mut start) = (0.0, 0);
                for i in 1..=n {
                    if i == n || cells[i] != cells[start] {
                        let count = (i - start) as f64;
                        s += count * count / (rows[cells[start] / c] * cols[cells[start] % c]);
                        start = i;
                    }
                }
                nf * (s - 1.0) >= chi2 - 1e-9 * chi2.max(1.0)
            });
            Ok(Association { test: Kind::ChiSquarePermutation, statistic: chi2, p, strength, n })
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
        assert!(!separable(&a, &renamed) && r.strength > 0.99);
        let other = Term::Factor(vec![0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
        assert!(separable(&a, &other));
        assert!(between(&a, &Term::Factor(vec![1; 12]), &Options::default()).is_err());
    }

    /// The model fit that `separable` stands in for.
    fn separable_by_model(a: &Term, b: &Term) -> bool {
        use crate::design::{model_matrix, PartialDesign};
        use crate::linalg::Matrix;
        let Ok(base) = model_matrix(std::slice::from_ref(a), true) else { return false };
        PartialDesign::new(&base.x, &Matrix::from_columns(&b.columns())).is_ok_and(|d| d.df_residual >= 3)
    }

    #[test]
    fn separable_agrees_with_fitting_the_model() {
        let mut rng = crate::rng::Rng::new(41);
        let mut both = [0usize; 2];
        for case in 0..600 {
            let n = 6 + (rng.uniform() * 30.0) as usize;
            let make = |rng: &mut crate::rng::Rng| -> Term {
                let levels = 2 + (rng.uniform() * 6.0) as u32;
                match (rng.uniform() * 4.0) as u32 {
                    0 => Term::Numeric((0..n).map(|_| (rng.uniform() * 4.0).floor()).collect()),
                    1 => Term::Numeric((0..n).map(|_| rng.uniform()).collect()),
                    _ => Term::Factor((0..n).map(|_| (rng.uniform() * levels as f64) as u32).collect()),
                }
            };
            let a = make(&mut rng);
            // Often derived from `a`, so that overlap is common.
            let b = match (rng.uniform() * 5.0) as u32 {
                0 => match &a {
                    Term::Numeric(x) => Term::Numeric(x.iter().map(|v| 3.0 - 2.0 * v).collect()),
                    Term::Factor(g) => Term::Factor(g.iter().map(|v| v / 2).collect()),
                },
                1 => match &a {
                    Term::Numeric(x) => Term::Factor(x.iter().map(|v| (v * 2.0) as u32).collect()),
                    Term::Factor(g) => Term::Numeric(g.iter().map(|v| *v as f64).collect()),
                },
                _ => make(&mut rng),
            };
            if missing::distinct(&a) < 2 || missing::distinct(&b) < 2 {
                continue;
            }
            let expected = separable_by_model(&a, &b);
            assert_eq!(separable(&a, &b), expected, "case {case}: {a:?} {b:?}");
            both[expected as usize] += 1;
        }
        assert!(both[0] > 50 && both[1] > 50, "{both:?}");
    }
}

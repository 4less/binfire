//! PERMANOVA for one grouping variable (Anderson 2001), as `vegan::adonis2(dist ~ group)`.

use crate::design::{orthonormal_addition, PartialDesign};
use crate::error::{Result, StatError};
use crate::linalg::Matrix;
use crate::permute::Permuter;
use crate::{par, permute, rng::Rng};

pub struct Permanova {
    pub f: f64,
    /// Share of the total variation between the groups.
    pub r2: f64,
    pub ss_between: f64,
    pub ss_within: f64,
    pub ss_total: f64,
    pub df_between: usize,
    pub df_within: usize,
    pub p: f64,
    /// Permutations that were needed.
    pub permutations: usize,
}

/// Squared distances.
pub fn squared(dist: &[f64]) -> Vec<f64> {
    dist.iter().map(|d| d * d).collect()
}

pub fn total_ss(d2: &[f64], m: usize) -> f64 {
    let mut s = 0.0;
    for a in 0..m {
        for b in (a + 1)..m {
            s += d2[a * m + b];
        }
    }
    s / m as f64
}

/// Sum of squares within the groups given by `codes` (0 .. sizes.len()).
pub fn within_ss(d2: &[f64], m: usize, codes: &[u32], sizes: &[usize]) -> f64 {
    // List the members of each group, so that only pairs within a group are visited.
    let mut at = Vec::with_capacity(sizes.len());
    let mut start = 0;
    for size in sizes {
        at.push(start);
        start += size;
    }
    let mut members = vec![0usize; m];
    for (a, code) in codes.iter().enumerate() {
        members[at[*code as usize]] = a;
        at[*code as usize] += 1;
    }
    let mut ss = 0.0;
    let mut start = 0;
    for size in sizes {
        let group = &members[start..start + size];
        let mut s = 0.0;
        for (i, a) in group.iter().enumerate() {
            let row = &d2[a * m..(a + 1) * m];
            for b in &group[i + 1..] {
                s += row[*b];
            }
        }
        if *size > 0 {
            ss += s / *size as f64;
        }
        start += size;
    }
    ss
}

pub fn group_sizes(codes: &[u32]) -> Vec<usize> {
    let k = codes.iter().max().map_or(0, |c| *c as usize + 1);
    let mut sizes = vec![0; k];
    for c in codes {
        sizes[*c as usize] += 1;
    }
    sizes
}

fn pseudo_f(ss_total: f64, ss_within: f64, m: usize, k: usize) -> f64 {
    ((ss_total - ss_within) / (k as f64 - 1.0)) / (ss_within / (m as f64 - k as f64))
}

/// Whether permutation `index` of the group labels gives an F at least as large as the observed one.
#[allow(clippy::too_many_arguments)]
fn is_extreme(d2: &[f64], m: usize, codes: &[u32], sizes: &[usize], ss_total: f64, observed_f: f64, seed: u32, index: usize, shuffled: &mut [u32]) -> bool {
    shuffled.copy_from_slice(codes);
    Rng::stream(seed, index as u32).shuffle(shuffled);
    // The tolerance keeps a permutation that reproduces the observed grouping "as extreme" (as vegan does).
    pseudo_f(ss_total, within_ss(d2, m, shuffled, sizes), m, sizes.len()) >= observed_f * (1.0 - 1e-12)
}

/// One piece of work: permutations `range` of the group labels. For each, whether
/// its F is at least the observed one. Permutation `i` has a random stream of its
/// own, so the answer does not depend on how the permutations are split up.
pub fn permute(d2: &[f64], m: usize, codes: &[u32], observed_f: f64, seed: u32, range: std::ops::Range<usize>) -> Vec<bool> {
    let sizes = group_sizes(codes);
    let ss_total = total_ss(d2, m);
    let mut shuffled = codes.to_vec();
    range.map(|i| is_extreme(d2, m, codes, &sizes, ss_total, observed_f, seed, i, &mut shuffled)).collect()
}

pub use crate::permute::p_value;

/// The observed statistics, without a p-value.
pub fn statistics(d2: &[f64], m: usize, codes: &[u32]) -> Permanova {
    let sizes = group_sizes(codes);
    let k = sizes.len();
    let ss_total = total_ss(d2, m);
    let ss_within = within_ss(d2, m, codes, &sizes);
    Permanova {
        f: pseudo_f(ss_total, ss_within, m, k),
        r2: if ss_total > 0.0 { 1.0 - ss_within / ss_total } else { 0.0 },
        ss_between: ss_total - ss_within,
        ss_within,
        ss_total,
        df_between: k - 1,
        df_within: m - k,
        p: f64::NAN,
        permutations: 0,
    }
}

/// PERMANOVA of a full m x m distance matrix for the groups in `codes`.
pub fn test(dist: &[f64], m: usize, codes: &[u32], permutations: usize, stop_after: Option<usize>, seed: u32, threads: usize) -> Permanova {
    let d2 = squared(dist);
    let mut result = statistics(&d2, m, codes);
    let observed = result.f;
    let sizes = group_sizes(codes);
    let ss_total = result.ss_total;
    let (p, used) = permute::run(permutations, stop_after, threads, |i| is_extreme(&d2, m, codes, &sizes, ss_total, observed, seed, i, &mut codes.to_vec()));
    result.p = p;
    result.permutations = used;
    result
}

// ─── Models with numeric variables, covariates and several terms ──────────────

/// Gower's centred matrix of a distance matrix, the starting point of the model-based tests below.
pub struct Gower {
    pub m: usize,
    /// m x m, centred -d²/2
    pub values: Vec<f64>,
    /// Total sum of squares (the trace).
    pub total: f64,
}

impl Gower {
    pub fn from_distances(dist: &[f64], m: usize) -> Result<Gower> {
        if dist.len() != m * m {
            return Err(StatError::SizeMismatch(format!("A distance matrix for {m} samples needs {} values, got {}.", m * m, dist.len())));
        }
        let values = crate::pcoa::gower(dist, m);
        let total = (0..m).map(|i| values[i * m + i]).sum();
        Ok(Gower { m, values, total })
    }

    /// q' G q
    pub fn quadratic_form(&self, q: &[f64]) -> f64 {
        quadratic_form(&self.values, self.m, q)
    }
}

/// q' R q for a symmetric m x m matrix.
pub fn quadratic_form(r: &[f64], m: usize, q: &[f64]) -> f64 {
    let mut out = 0.0;
    for a in 0..m {
        if q[a] == 0.0 {
            continue;
        }
        let row = &r[a * m..(a + 1) * m];
        let mut inner = 0.0;
        for b in (a + 1)..m {
            inner += row[b] * q[b];
        }
        out += q[a] * (2.0 * inner + row[a] * q[a]);
    }
    out
}

/// Dot product with four running sums: the additions do not wait for each other.
fn dot4(a: &[f64], b: &[f64]) -> f64 {
    let (mut s0, mut s1, mut s2, mut s3) = (0.0, 0.0, 0.0, 0.0);
    let ((ca, ra), (cb, rb)) = (a.as_chunks::<4>(), b.as_chunks::<4>());
    for (x, y) in ca.iter().zip(cb) {
        s0 += x[0] * y[0];
        s1 += x[1] * y[1];
        s2 += x[2] * y[2];
        s3 += x[3] * y[3];
    }
    let tail: f64 = ra.iter().zip(rb).map(|(x, y)| x * y).sum();
    (s0 + s1) + (s2 + s3) + tail
}

/// q' R q for several vectors in one pass over the symmetric m x m matrix. The matrix is far larger than
/// the processor's cache while a row and a handful of vectors fit, so one pass for many vectors costs
/// little more than one pass for a single vector.
pub fn quadratic_forms(r: &[f64], m: usize, vectors: &[Vec<f64>]) -> Vec<f64> {
    let mut out = vec![0.0; vectors.len()];
    for a in 0..m {
        let above = &r[a * m + a + 1..(a + 1) * m];
        let diagonal = r[a * m + a];
        for (k, q) in vectors.iter().enumerate() {
            out[k] += q[a] * (2.0 * dot4(above, &q[a + 1..]) + diagonal * q[a]);
        }
    }
    out
}

/// A symmetric matrix with the orthonormal columns `basis` projected out on both sides.
pub fn project_out(matrix: &[f64], m: usize, basis: &[Vec<f64>]) -> Vec<f64> {
    let mut r = matrix.to_vec();
    for q in basis {
        let rq: Vec<f64> = (0..m).map(|a| crate::linalg::dot(&r[a * m..(a + 1) * m], q)).collect();
        let qrq = crate::linalg::dot(&rq, q);
        for a in 0..m {
            for b in 0..m {
                r[a * m + b] += qrq * q[a] * q[b] - rq[a] * q[b] - q[a] * rq[b];
            }
        }
    }
    r
}

fn permuted(q: &[f64], order: &[usize]) -> Vec<f64> {
    order.iter().map(|i| q[*i]).collect()
}

fn is_constant(q: &[f64]) -> bool {
    q.iter().all(|v| (v - q[0]).abs() <= 1e-12 * q[0].abs().max(1e-300))
}

/// One term of a model.
#[derive(Clone, Debug)]
pub struct TermResult {
    pub df: usize,
    pub ss: f64,
    /// Share of the total variation.
    pub r2: f64,
    pub f: f64,
    pub p: f64,
    pub permutations: usize,
}

pub struct ModelResult {
    pub terms: Vec<TermResult>,
    pub ss_residual: f64,
    pub df_residual: usize,
    pub ss_total: f64,
}

/// Settings of the permutations.
pub struct Permutations<'a> {
    pub count: usize,
    /// Stop a test early once this many permutations were at least as extreme (only `partial`).
    pub stop_after: Option<usize>,
    pub permuter: &'a Permuter,
    pub threads: usize,
}

/// Vectors handled in one pass over the matrix: together they should stay within the processor's cache.
const VECTORS_PER_PASS: usize = 24;

/// A variable's test after adjusting for others, set up once so that its permutations can be done in pieces
/// (on several threads, or by several workers that each set it up for themselves).
pub struct PartialTest<'a> {
    design: &'a PartialDesign,
    /// The Gower matrix with the covariates removed.
    r: Vec<f64>,
    covariates: Vec<Vec<f64>>,
    m: usize,
    total: f64,
    pub trace: f64,
    pub ss: f64,
    pub f: f64,
}

impl<'a> PartialTest<'a> {
    pub fn new(g: &Gower, design: &'a PartialDesign) -> Result<PartialTest<'a>> {
        let m = g.m;
        if design.n != m {
            return Err(StatError::SizeMismatch("The design and the distance matrix have different numbers of samples.".into()));
        }
        let covariates: Vec<Vec<f64>> = design.base.iter().filter(|q| !is_constant(q)).cloned().collect();
        let r = if covariates.is_empty() { g.values.clone() } else { project_out(&g.values, m, &covariates) };
        let trace: f64 = (0..m).map(|i| r[i * m + i]).sum();
        let ss: f64 = quadratic_forms(&r, m, &design.tested).iter().sum();
        if trace <= 0.0 {
            return Err(StatError::Constant("All distances are zero after the adjustment.".into()));
        }
        let mut test = PartialTest { design, r, covariates, m, total: g.total, trace, ss, f: 0.0 };
        test.f = test.f_of(ss, 0.0);
        Ok(test)
    }

    fn f_of(&self, explained: f64, covariate: f64) -> f64 {
        (explained / self.design.tested.len() as f64) / ((self.trace - covariate - explained) / self.design.df_residual as f64)
    }

    /// For each permutation of `range`: does it give a statistic at least as large as the observed one?
    /// Several permutations share each pass over the matrix (see `quadratic_forms`); the outcome of a
    /// permutation does not depend on which others it is grouped with.
    pub fn extreme(&self, permuter: &Permuter, range: std::ops::Range<usize>) -> Vec<bool> {
        let (k, c) = (self.design.tested.len(), self.covariates.len());
        let together = (VECTORS_PER_PASS / (k + c)).max(1);
        let mut out = Vec::with_capacity(range.len());
        let mut from = range.start;
        while from < range.end {
            let to = (from + together).min(range.end);
            let mut vectors = Vec::with_capacity((to - from) * (k + c));
            for i in from..to {
                let order = permuter.permutation(i);
                vectors.extend(self.design.tested.iter().chain(&self.covariates).map(|q| permuted(q, &order)));
            }
            let forms = quadratic_forms(&self.r, self.m, &vectors);
            for one in forms.chunks(k + c) {
                // Permuted residuals correlate with the covariates again by chance; that part is removed as in the model fit.
                out.push(self.f_of(one[..k].iter().sum(), one[k..].iter().sum()) >= self.f * (1.0 - 1e-10));
            }
            from = to;
        }
        out
    }

    /// Whether permutation `i` gives a statistic at least as large as the observed one.
    pub fn is_extreme(&self, permuter: &Permuter, i: usize) -> bool {
        self.extreme(permuter, i..i + 1)[0]
    }

    pub fn result(&self, p: f64, permutations: usize) -> ModelResult {
        let k = self.design.tested.len();
        ModelResult {
            terms: vec![TermResult { df: k, ss: self.ss, r2: self.ss / self.total, f: self.f, p, permutations }],
            ss_residual: self.trace - self.ss,
            df_residual: self.design.df_residual,
            ss_total: self.trace,
        }
    }
}

/// Tests a variable after adjusting for others: `adonis2(d ~ covariates + variable, by = "margin")`
/// for the variable. The residuals of the model without the variable are permuted (Freedman-Lane),
/// as vegan does. `design.base` holds the intercept and the covariates. Works for numeric variables
/// and groups alike; without covariates it is the plain one-variable PERMANOVA.
///
/// The result has one term (the variable). `ss_total` is the variation left after the covariates.
pub fn partial(g: &Gower, design: &PartialDesign, permutations: &Permutations) -> Result<ModelResult> {
    let test = PartialTest::new(g, design)?;
    let (p, used) = permute::run_ranges(permutations.count, permutations.stop_after, permutations.threads, |range| test.extreme(permutations.permuter, range));
    Ok(test.result(p, used))
}

/// Tests the terms of a model in the order given, each after the ones before it:
/// `adonis2(d ~ a + b + c, by = "terms")`. Each term is a matrix of its columns (see `design::Term::columns`).
/// The sample labels are permuted, and every term is tested against the residual of the full model, as in vegan.
pub fn sequential(g: &Gower, terms: &[Matrix], permutations: &Permutations) -> Result<ModelResult> {
    let m = g.m;
    let mut basis = vec![crate::design::intercept(m)];
    let mut blocks: Vec<std::ops::Range<usize>> = Vec::new();
    for (k, term) in terms.iter().enumerate() {
        if term.rows != m {
            return Err(StatError::SizeMismatch("A term and the distance matrix have different numbers of samples.".into()));
        }
        let columns: Vec<Vec<f64>> = (0..term.cols).map(|j| term.column(j)).collect();
        let added = orthonormal_addition(&columns, &basis);
        if added.is_empty() {
            return Err(StatError::Singular(format!("Term {} adds nothing to the terms before it.", k + 1)));
        }
        blocks.push(basis.len() - 1..basis.len() - 1 + added.len());
        basis.extend(added);
    }
    let columns = &basis[1..];
    let df_model = columns.len();
    if m <= df_model + 1 {
        return Err(StatError::TooFewObservations { needed: df_model + 2, got: m });
    }
    let df_residual = m - 1 - df_model;
    let f_values = |ss: &[f64]| -> Vec<f64> {
        let residual = g.total - ss.iter().sum::<f64>();
        blocks.iter().map(|b| (ss[b.clone()].iter().sum::<f64>() / b.len() as f64) / (residual / df_residual as f64)).collect()
    };
    let observed_ss: Vec<f64> = columns.iter().map(|q| g.quadratic_form(q)).collect();
    let observed = f_values(&observed_ss);
    let pieces = par::ranges(permutations.count, permutations.threads.max(1) * 4);
    let counts = par::map(pieces.len(), permutations.threads, |piece| {
        let mut extreme = vec![0usize; blocks.len()];
        for i in pieces[piece].clone() {
            let order = permutations.permuter.permutation(i);
            let ss: Vec<f64> = columns.iter().map(|q| g.quadratic_form(&permuted(q, &order))).collect();
            for (t, f) in f_values(&ss).iter().enumerate() {
                extreme[t] += (*f >= observed[t] * (1.0 - 1e-10)) as usize;
            }
        }
        extreme
    });
    let terms = blocks
        .iter()
        .enumerate()
        .map(|(t, b)| {
            let ss: f64 = observed_ss[b.clone()].iter().sum();
            let extreme: usize = counts.iter().map(|c| c[t]).sum();
            TermResult { df: b.len(), ss, r2: ss / g.total, f: observed[t], p: (extreme as f64 + 1.0) / (permutations.count as f64 + 1.0), permutations: permutations.count }
        })
        .collect();
    Ok(ModelResult { terms, ss_residual: g.total - observed_ss.iter().sum::<f64>(), df_residual, ss_total: g.total })
}

/// Adjusted R² of a model that explains `ss` of `total` with `df` columns on `m` samples.
pub fn adjusted_r2(ss: f64, total: f64, df: usize, m: usize) -> f64 {
    if m <= df + 1 {
        return f64::NAN;
    }
    1.0 - ((total - ss) / (m - 1 - df) as f64) / (total / (m - 1) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(points: &[f64]) -> Vec<f64> {
        let m = points.len();
        (0..m * m).map(|k| (points[k / m] - points[k % m]).abs()).collect()
    }

    #[test]
    fn matches_univariate_anova_on_a_line() {
        // With Euclidean distances on one variable, PERMANOVA is classical ANOVA.
        let x = [1.0, 2.0, 3.0, 6.0, 7.0, 9.0, 4.0, 4.5];
        let codes = [0, 0, 0, 1, 1, 1, 2, 2];
        let r = statistics(&squared(&line(&x)), 8, &codes);
        let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len() as f64;
        let ss = |v: &[f64]| { let m = mean(v); v.iter().map(|a| (a - m).powi(2)).sum::<f64>() };
        let within = ss(&x[0..3]) + ss(&x[3..6]) + ss(&x[6..8]);
        let total = ss(&x);
        assert!((r.ss_within - within).abs() < 1e-12);
        assert!((r.ss_total - total).abs() < 1e-12);
        assert!((r.f - ((total - within) / 2.0) / (within / 5.0)).abs() < 1e-12);
        assert_eq!((r.df_between, r.df_within), (2, 5));
    }

    #[test]
    fn same_result_with_any_number_of_threads() {
        let mut rng = Rng::new(11);
        let x: Vec<f64> = (0..90).map(|i| rng.uniform() + if i % 3 == 0 { 0.15 } else { 0.0 }).collect();
        let codes: Vec<u32> = (0..90).map(|i| i % 3).collect();
        let dist = line(&x);
        for stop in [None, Some(10)] {
            let a = test(&dist, 90, &codes, 999, stop, 1, 1);
            for threads in [2, 5, 12] {
                let b = test(&dist, 90, &codes, 999, stop, 1, threads);
                assert_eq!((a.p, a.permutations, a.f), (b.p, b.permutations, b.f));
            }
        }
    }

    #[test]
    fn clear_difference_is_significant_and_none_is_not() {
        let codes: Vec<u32> = (0..40).map(|i| i % 2).collect();
        let apart: Vec<f64> = (0..40).map(|i| (i % 2) as f64 * 10.0 + (i as f64) * 0.01).collect();
        assert!(test(&line(&apart), 40, &codes, 999, None, 1, 2).p <= 0.001);
        let mut rng = Rng::new(4);
        let noise: Vec<f64> = (0..40).map(|_| rng.uniform()).collect();
        assert!(test(&line(&noise), 40, &codes, 999, None, 1, 2).p > 0.05);
    }
}

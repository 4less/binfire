//! Screening all metadata variables against community composition: for each variable a PERMANOVA
//! (adjusted for chosen covariates) and, for groupings, a check whether the groups differ in spread.
//! Every variable is tested on the samples that have a value for it and for the covariates.

use crate::design::{model_matrix, PartialDesign, Term};
use crate::dispersion;
use crate::error::{Result, StatError};
use crate::linalg::Matrix;
use crate::permanova::{partial, Gower, Permutations};
use crate::permute::{Permuter, Scheme};
use crate::{missing, multiple};

pub struct Options {
    pub permutations: usize,
    /// Stop a test early once this many permutations were at least as extreme.
    pub stop_after: Option<usize>,
    /// Groups need this many samples for their spread to mean anything; smaller ones are left out of that check.
    pub min_spread_group: usize,
    pub seed: u32,
    pub threads: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { permutations: 999, stop_after: None, min_spread_group: 3, seed: 20240611, threads: 1 }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Skipped {
    TooFewSamples,
    OneValue,
    /// A grouping in which every sample is its own group.
    AllUnique,
    /// Cannot be told apart from the covariates.
    Inseparable,
    /// All distances between its samples are zero.
    NoVariation,
}

pub struct Spread {
    pub f: f64,
    pub p: f64,
    pub q: f64,
}

pub struct Row {
    /// Index into the variables.
    pub variable: usize,
    /// Samples in the test.
    pub n: usize,
    pub df: usize,
    /// Share of the variation between these samples that the variable explains (after the covariates).
    pub r2: f64,
    /// What the variable adds to the adjusted R² of the covariates alone; comparable between variables.
    pub adjusted_r2: f64,
    pub f: f64,
    pub p: f64,
    pub q: f64,
    pub permutations: usize,
    /// PERMDISP; None for numeric variables and when fewer than two groups are large enough.
    pub spread: Option<Spread>,
}

pub struct Screen {
    /// Strongest first (by adjusted R²).
    pub rows: Vec<Row>,
    pub skipped: Vec<(usize, Skipped)>,
}

/// A variable's test, set up: its samples, their distances and the design.
struct Prepared {
    m: usize,
    g: Gower,
    design: PartialDesign,
}

fn prepare(dist: &[f64], n: usize, variable: &Term, adjust: &[&Term]) -> std::result::Result<Prepared, Skipped> {
    let index = missing::complete_cases(&std::iter::once(variable).chain(adjust.iter().copied()).collect::<Vec<_>>());
    let m = index.len();
    if m < 3 {
        return Err(Skipped::TooFewSamples);
    }
    let term = missing::subset(variable, &index);
    let distinct = missing::distinct(&term);
    if distinct < 2 {
        return Err(Skipped::OneValue);
    }
    if matches!(term, Term::Factor(_)) && distinct >= m {
        return Err(Skipped::AllUnique);
    }
    let g = if m == n { Gower::from_distances(dist, m) } else { Gower::from_distances(&missing::submatrix(dist, n, &index), m) }.map_err(|_| Skipped::NoVariation)?;
    if g.total <= 0.0 {
        return Err(Skipped::NoVariation);
    }
    let base = if adjust.is_empty() {
        Matrix::from_columns(&[vec![1.0; m]])
    } else {
        model_matrix(&adjust.iter().map(|c| missing::subset(c, &index)).collect::<Vec<_>>(), true).map_err(|_| Skipped::Inseparable)?.x
    };
    let design = match PartialDesign::new(&base, &Matrix::from_columns(&term.columns())) {
        Ok(d) if d.df_residual >= 1 => d,
        Ok(_) | Err(StatError::TooFewObservations { .. }) => return Err(Skipped::TooFewSamples),
        Err(_) => return Err(Skipped::Inseparable),
    };
    Ok(Prepared { m, g, design })
}

fn row_of(test: &crate::permanova::ModelResult, total: f64, m: usize) -> Row {
    let t = &test.terms[0];
    let (res, dfr) = (test.ss_residual, test.df_residual as f64);
    let adjusted_r2 = ((res + t.ss) / (dfr + t.df as f64) - res / dfr) / (total / (m as f64 - 1.0));
    Row { variable: 0, n: m, df: t.df, r2: t.r2, adjusted_r2, f: t.f, p: t.p, q: f64::NAN, permutations: t.permutations, spread: None }
}

/// PERMANOVA of one variable on the samples that have a value for it and for everything in `adjust`.
/// `dist` is the full n x n distance matrix; missing values are NaN or `missing::MISSING`.
/// The row has `variable` 0, no q-value and no spread.
pub fn test_variable(dist: &[f64], n: usize, variable: &Term, adjust: &[&Term], options: &Options, seed: u32) -> std::result::Result<Row, Skipped> {
    let p = prepare(dist, n, variable, adjust)?;
    let permuter = Permuter::new(p.m, &Scheme::Free, seed).map_err(|_| Skipped::TooFewSamples)?;
    let perms = Permutations { count: options.permutations, stop_after: options.stop_after, permuter: &permuter, threads: options.threads };
    let test = partial(&p.g, &p.design, &perms).map_err(|_| Skipped::NoVariation)?;
    Ok(row_of(&test, p.g.total, p.m))
}

/// The same test with only the permutations `range` done: the row (with p = NaN) and, per permutation,
/// whether it was at least as extreme as the data. For spreading one test over several workers;
/// `permute::p_value` turns the outcomes of all pieces, in order, into the p-value.
pub fn test_variable_piece(dist: &[f64], n: usize, variable: &Term, adjust: &[&Term], seed: u32, range: std::ops::Range<usize>) -> std::result::Result<(Row, Vec<bool>), Skipped> {
    let p = prepare(dist, n, variable, adjust)?;
    let permuter = Permuter::new(p.m, &Scheme::Free, seed).map_err(|_| Skipped::TooFewSamples)?;
    let test = crate::permanova::PartialTest::new(&p.g, &p.design).map_err(|_| Skipped::NoVariation)?;
    let flags = test.extreme(&permuter, range);
    Ok((row_of(&test.result(f64::NAN, 0), p.g.total, p.m), flags))
}

/// Do the groups of a variable differ in spread (PERMDISP)? On the samples with a value, leaving out groups
/// below `min_group` samples. None when fewer than two groups are left or the spread cannot be compared.
pub fn spread(dist: &[f64], n: usize, variable: &Term, min_group: usize) -> Option<Spread> {
    let Term::Factor(all) = variable else { return None };
    let mut sizes = std::collections::BTreeMap::new();
    for c in all.iter().filter(|c| **c != missing::MISSING) {
        *sizes.entry(*c).or_insert(0usize) += 1;
    }
    let large: Vec<u32> = sizes.iter().filter(|(_, s)| **s >= min_group.max(2)).map(|(c, _)| *c).collect();
    if large.len() < 2 {
        return None;
    }
    let keep: Vec<usize> = (0..n).filter(|i| large.contains(&all[*i])).collect();
    let dense: Vec<u32> = keep.iter().map(|i| large.iter().position(|c| *c == all[*i]).unwrap() as u32).collect();
    let d = dispersion::betadisper(&missing::submatrix(dist, n, &keep), keep.len(), &dense, true).ok()?;
    (d.f.is_finite()).then_some(Spread { f: d.f, p: d.p, q: f64::NAN })
}

/// Tests every variable. `covariates` are indices into `variables` (a covariate is not adjusted for itself).
/// The spread check uses the same samples as the PERMANOVA of its variable.
pub fn screen(dist: &[f64], n: usize, variables: &[Term], covariates: &[usize], options: &Options) -> Result<Screen> {
    if dist.len() != n * n || variables.iter().any(|v| v.len() != n) {
        return Err(StatError::SizeMismatch("The distance matrix and every variable need the same samples.".into()));
    }
    let mut rows = Vec::new();
    let mut skipped = Vec::new();
    for (v, variable) in variables.iter().enumerate() {
        let adjust: Vec<&Term> = covariates.iter().filter(|c| **c != v).map(|c| &variables[*c]).collect();
        match test_variable(dist, n, variable, &adjust, options, options.seed.wrapping_add(v as u32)) {
            Err(reason) => skipped.push((v, reason)),
            Ok(mut row) => {
                row.variable = v;
                // Samples without a covariate are left out of the spread check as well.
                let mut tested = variable.clone();
                if let Term::Factor(codes) = &mut tested {
                    for i in 0..n {
                        if adjust.iter().any(|c| missing::is_missing(c, i)) {
                            codes[i] = missing::MISSING;
                        }
                    }
                }
                row.spread = spread(dist, n, &tested, options.min_spread_group);
                rows.push(row);
            }
        }
    }
    let q = multiple::adjust(&rows.iter().map(|r| r.p).collect::<Vec<_>>(), multiple::Method::BenjaminiHochberg);
    let spread_q = multiple::adjust(&rows.iter().map(|r| r.spread.as_ref().map_or(f64::NAN, |s| s.p)).collect::<Vec<_>>(), multiple::Method::BenjaminiHochberg);
    for (k, row) in rows.iter_mut().enumerate() {
        row.q = q[k];
        if let Some(s) = row.spread.as_mut() {
            s.q = spread_q[k];
        }
    }
    rows.sort_by(|a, b| b.adjusted_r2.total_cmp(&a.adjusted_r2).then(a.variable.cmp(&b.variable)));
    Ok(Screen { rows, skipped })
}

/// The samples a forward selection can use: all that are complete in the covariates, then narrowed by each
/// candidate in turn (strongest first) unless that would leave fewer than `min_complete` (0 to 1) of them.
/// Returns (samples, candidates kept, candidates left out with the number of samples each would have cost).
pub fn selection_samples(variables: &[Term], candidates: &[usize], covariates: &[usize], min_complete: f64) -> (Vec<usize>, Vec<usize>, Vec<(usize, usize)>) {
    let mut index = missing::complete_cases(&covariates.iter().map(|c| &variables[*c]).collect::<Vec<_>>());
    if covariates.is_empty() {
        index = (0..variables.first().map_or(0, |v| v.len())).collect();
    }
    let needed = (min_complete * index.len() as f64).max(5.0);
    let (mut used, mut incomplete) = (Vec::new(), Vec::new());
    for c in candidates {
        let complete: Vec<usize> = index.iter().copied().filter(|i| !missing::is_missing(&variables[*c], *i)).collect();
        if (complete.len() as f64) < needed {
            incomplete.push((*c, index.len() - complete.len()));
        } else {
            index = complete;
            used.push(*c);
        }
    }
    (index, used, incomplete)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::missing::MISSING;

    #[test]
    fn unusable_variables_are_skipped_with_a_reason() {
        let n = 12;
        let x: Vec<f64> = (0..n).map(|i| ((i * 7) % 12) as f64 + if i < 6 { 0.0 } else { 20.0 }).collect();
        let dist: Vec<f64> = (0..n * n).map(|k| (x[k / n] - x[k % n]).abs()).collect();
        let variables = vec![
            Term::Factor((0..n).map(|i| (i >= 6) as u32).collect()),
            Term::Factor(vec![4; n]),
            Term::Factor((0..n as u32).collect()),
            Term::Numeric((0..n).map(|i| if i < 10 { f64::NAN } else { i as f64 }).collect()),
            Term::Factor((0..n).map(|i| if i == 0 { MISSING } else { (i >= 6) as u32 + 3 }).collect()),
        ];
        let s = screen(&dist, n, &variables, &[0], &Options::default()).unwrap();
        assert_eq!(s.rows.len(), 1);
        assert_eq!(s.rows[0].variable, 0);
        assert!(s.rows[0].p <= 0.01 && s.rows[0].spread.is_some());
        assert_eq!(s.skipped, vec![(1, Skipped::OneValue), (2, Skipped::AllUnique), (3, Skipped::TooFewSamples), (4, Skipped::Inseparable)]);
    }

    #[test]
    fn selection_keeps_enough_samples() {
        let variables = vec![
            Term::Numeric(vec![1.0, 2.0, f64::NAN, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]),
            Term::Numeric(vec![f64::NAN, f64::NAN, f64::NAN, f64::NAN, f64::NAN, f64::NAN, 1.0, 2.0, 3.0, 4.0]),
        ];
        let (index, used, incomplete) = selection_samples(&variables, &[0, 1], &[], 0.8);
        assert_eq!(index.len(), 9);
        assert_eq!(used, vec![0]);
        assert_eq!(incomplete, vec![(1, 5)]);
    }
}

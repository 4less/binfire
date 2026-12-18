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

/// `dist` is the full n x n distance matrix; `covariates` are indices into `variables`
/// (a covariate is not adjusted for itself). Missing values are NaN or `missing::MISSING`.
pub fn screen(dist: &[f64], n: usize, variables: &[Term], covariates: &[usize], options: &Options) -> Result<Screen> {
    if dist.len() != n * n || variables.iter().any(|v| v.len() != n) {
        return Err(StatError::SizeMismatch("The distance matrix and every variable need the same samples.".into()));
    }
    let mut rows = Vec::new();
    let mut skipped = Vec::new();
    for (v, variable) in variables.iter().enumerate() {
        let adjust: Vec<&Term> = covariates.iter().filter(|c| **c != v).map(|c| &variables[*c]).collect();
        let index = missing::complete_cases(&std::iter::once(variable).chain(adjust.iter().copied()).collect::<Vec<_>>());
        let m = index.len();
        if m < 3 {
            skipped.push((v, Skipped::TooFewSamples));
            continue;
        }
        let term = missing::subset(variable, &index);
        let distinct = missing::distinct(&term);
        if distinct < 2 {
            skipped.push((v, Skipped::OneValue));
            continue;
        }
        if matches!(term, Term::Factor(_)) && distinct >= m {
            skipped.push((v, Skipped::AllUnique));
            continue;
        }
        let sub = if m == n { dist.to_vec() } else { missing::submatrix(dist, n, &index) };
        let g = Gower::from_distances(&sub, m)?;
        if g.total <= 0.0 {
            skipped.push((v, Skipped::NoVariation));
            continue;
        }
        let base = if adjust.is_empty() {
            Matrix::from_columns(&[vec![1.0; m]])
        } else {
            model_matrix(&adjust.iter().map(|c| missing::subset(c, &index)).collect::<Vec<_>>(), true)?.x
        };
        let design = match PartialDesign::new(&base, &Matrix::from_columns(&term.columns())) {
            Ok(d) if d.df_residual >= 1 => d,
            Ok(_) => {
                skipped.push((v, Skipped::TooFewSamples));
                continue;
            }
            Err(StatError::TooFewObservations { .. }) => {
                skipped.push((v, Skipped::TooFewSamples));
                continue;
            }
            Err(_) => {
                skipped.push((v, Skipped::Inseparable));
                continue;
            }
        };
        let permuter = Permuter::new(m, &Scheme::Free, options.seed.wrapping_add(v as u32))?;
        let perms = Permutations { count: options.permutations, stop_after: options.stop_after, permuter: &permuter, threads: options.threads };
        let test = match partial(&g, &design, &perms) {
            Ok(t) => t,
            Err(_) => {
                skipped.push((v, Skipped::NoVariation));
                continue;
            }
        };
        let t = &test.terms[0];
        let (res, dfr) = (test.ss_residual, test.df_residual as f64);
        let adjusted_r2 = ((res + t.ss) / (dfr + t.df as f64) - res / dfr) / (g.total / (m as f64 - 1.0));

        // Spread of the groups, on the groups that are large enough.
        let spread = match &term {
            Term::Numeric(_) => None,
            Term::Factor(codes) => {
                let mut sizes = std::collections::BTreeMap::new();
                for c in codes {
                    *sizes.entry(*c).or_insert(0usize) += 1;
                }
                let large: Vec<u32> = sizes.iter().filter(|(_, s)| **s >= options.min_spread_group.max(2)).map(|(c, _)| *c).collect();
                let keep: Vec<usize> = (0..m).filter(|i| large.contains(&codes[*i])).collect();
                if large.len() < 2 {
                    None
                } else {
                    let dense: Vec<u32> = keep.iter().map(|i| large.iter().position(|c| *c == codes[*i]).unwrap() as u32).collect();
                    dispersion::betadisper(&missing::submatrix(&sub, m, &keep), keep.len(), &dense, true).ok().map(|d| Spread { f: d.f, p: d.p, q: f64::NAN })
                }
            }
        };
        rows.push(Row { variable: v, n: m, df: t.df, r2: t.r2, adjusted_r2, f: t.f, p: t.p, q: f64::NAN, permutations: t.permutations, spread });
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

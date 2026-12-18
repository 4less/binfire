//! Fitting metadata variables onto an ordination (`vegan::envfit`): how strongly does each
//! variable line up with the axes shown, and in which direction?
//!
//! A numeric variable becomes an arrow, a grouping becomes one centroid per group. r² says how much of
//! the variable (or of the spread of the points) the axes account for; the p-value comes from permutations.
//! The ordination itself is not changed by the variables, so the plot stays unbiased.

use crate::error::{Result, StatError};
use crate::linalg::{self, dot, Matrix};
use crate::permute::{self, Permuter};

/// Settings of the permutations.
pub struct Fit<'a> {
    pub permutations: usize,
    pub permuter: &'a Permuter,
    pub threads: usize,
}

pub struct VectorFit {
    /// Direction of the arrow: one value per axis, length 1. Draw it scaled by √r².
    pub direction: Vec<f64>,
    /// Squared correlation between the variable and its projection onto the axes.
    pub r2: f64,
    pub p: f64,
}

fn check(scores: &Matrix, n: usize) -> Result<()> {
    if scores.rows != n {
        return Err(StatError::SizeMismatch("Needs one value per sample of the ordination.".into()));
    }
    if n < scores.cols + 2 {
        return Err(StatError::TooFewObservations { needed: scores.cols + 2, got: n });
    }
    Ok(())
}

fn centred_columns(scores: &Matrix) -> Vec<Vec<f64>> {
    (0..scores.cols)
        .map(|j| {
            let c = scores.column(j);
            let mean = c.iter().sum::<f64>() / c.len() as f64;
            c.iter().map(|v| v - mean).collect()
        })
        .collect()
}

/// Fits a numeric variable: `scores` has one row per sample and one column per axis
/// (`envfit(ord ~ x)`, vectors).
pub fn vector(scores: &Matrix, values: &[f64], fit: &Fit) -> Result<VectorFit> {
    check(scores, values.len())?;
    let n = values.len();
    let mean = values.iter().sum::<f64>() / n as f64;
    let y: Vec<f64> = values.iter().map(|v| v - mean).collect();
    let yy = dot(&y, &y);
    if yy == 0.0 {
        return Err(StatError::Constant("The variable has only one distinct value.".into()));
    }
    let x = Matrix::from_columns(&centred_columns(scores));
    let d = linalg::qr(&x);
    if d.rank < x.cols {
        return Err(StatError::Singular("The axes of the ordination are redundant.".into()));
    }
    let coefficients = d.solve(&y);
    let length = linalg::norm(&coefficients);
    let q = d.q_columns();
    let r2_of = |y: &[f64]| q.iter().map(|c| dot(c, y).powi(2)).sum::<f64>() / yy;
    let r2 = r2_of(&y);
    let (p, _) = permute::run(fit.permutations, None, fit.threads, |i| {
        let order = fit.permuter.permutation(i);
        let shuffled: Vec<f64> = order.iter().map(|j| y[*j]).collect();
        r2_of(&shuffled) >= r2 * (1.0 - 1e-10)
    });
    Ok(VectorFit { direction: coefficients.iter().map(|c| if length > 0.0 { c / length } else { 0.0 }).collect(), r2, p })
}

pub struct FactorFit {
    /// `centroids[group * n_axes + axis]`: the mean position of each group, by group code.
    pub centroids: Vec<f64>,
    pub n_axes: usize,
    /// Share of the spread of the points that lies between the groups.
    pub r2: f64,
    pub p: f64,
}

/// Fits a grouping: one code per sample (`envfit(ord ~ g)`, factors).
pub fn factor(scores: &Matrix, codes: &[u32], fit: &Fit) -> Result<FactorFit> {
    check(scores, codes.len())?;
    let (n, k) = (codes.len(), scores.cols);
    let groups = codes.iter().max().map_or(0, |c| *c as usize + 1);
    let mut sizes = vec![0.0; groups];
    for c in codes {
        sizes[*c as usize] += 1.0;
    }
    if sizes.iter().filter(|s| **s > 0.0).count() < 2 {
        return Err(StatError::Constant("The variable has only one group.".into()));
    }
    let columns = centred_columns(scores);
    let total: f64 = columns.iter().map(|c| dot(c, c)).sum();
    if total == 0.0 {
        return Err(StatError::Constant("All points of the ordination coincide.".into()));
    }
    // Spread between the groups: Σ over axes and groups of (group sum)² / group size.
    let between = |codes: &[u32]| -> f64 {
        let mut ss = 0.0;
        for column in &columns {
            let mut sums = vec![0.0; groups];
            for (v, c) in column.iter().zip(codes) {
                sums[*c as usize] += v;
            }
            ss += (0..groups).filter(|g| sizes[*g] > 0.0).map(|g| sums[g] * sums[g] / sizes[g]).sum::<f64>();
        }
        ss
    };
    let observed = between(codes);
    let (p, _) = permute::run(fit.permutations, None, fit.threads, |i| {
        let order = fit.permuter.permutation(i);
        let shuffled: Vec<u32> = order.iter().map(|j| codes[*j]).collect();
        between(&shuffled) >= observed * (1.0 - 1e-10)
    });
    let mut centroids = vec![f64::NAN; groups * k];
    for g in (0..groups).filter(|g| sizes[*g] > 0.0) {
        for axis in 0..k {
            centroids[g * k + axis] = (0..n).filter(|i| codes[*i] as usize == g).map(|i| scores.at(i, axis)).sum::<f64>() / sizes[g];
        }
    }
    Ok(FactorFit { centroids, n_axes: k, r2: observed / total, p })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::permute::Scheme;

    #[test]
    fn a_variable_that_is_an_axis_fits_perfectly() {
        let scores = Matrix::from_columns(&[vec![1.0, 2.0, 4.0, 7.0, 3.0, 9.0], vec![2.0, -1.0, 0.5, 3.0, -2.0, 1.0]]);
        let permuter = Permuter::new(6, &Scheme::Free, 1).unwrap();
        let fit = Fit { permutations: 199, permuter: &permuter, threads: 1 };
        let v = vector(&scores, &scores.column(0), &fit).unwrap();
        assert!((v.r2 - 1.0).abs() < 1e-12);
        assert!((v.direction[0] - 1.0).abs() < 1e-10 && v.direction[1].abs() < 1e-10);
        let f = factor(&scores, &[0, 0, 0, 1, 1, 1], &fit).unwrap();
        assert!((f.centroids[0] - 7.0 / 3.0).abs() < 1e-12 && f.r2 > 0.0 && f.r2 < 1.0);
        assert!(vector(&scores, &[1.0; 6], &fit).is_err());
        assert!(factor(&scores, &[0; 6], &fit).is_err());
    }
}

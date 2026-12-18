//! PERMDISP: do groups differ in how spread out their samples are? (Anderson 2006; `vegan::betadisper`)
//! PERMANOVA can mistake a difference in spread for a difference in composition, so this is its companion test.

use crate::dist;
use crate::error::{Result, StatError};
use crate::permute::{self, Permuter};

pub struct Dispersion {
    /// Distance of each sample to the centroid of its group.
    pub distances: Vec<f64>,
    /// Mean distance per group, by group code.
    pub group_means: Vec<f64>,
    pub group_sizes: Vec<usize>,
    /// ANOVA of the distances between groups.
    pub f: f64,
    pub df: (f64, f64),
    /// From the F distribution (`anova(betadisper(...))`).
    pub p: f64,
    codes: Vec<u32>,
}

/// Distances to group centroids in the space of the distance matrix, and their ANOVA
/// (`betadisper(d, group, type = "centroid", bias.adjust = bias_adjust)`).
/// `bias_adjust` corrects for small groups (multiplies by √(n / (n - 1))). Every group needs two samples.
pub fn betadisper(dist: &[f64], m: usize, codes: &[u32], bias_adjust: bool) -> Result<Dispersion> {
    if dist.len() != m * m || codes.len() != m {
        return Err(StatError::SizeMismatch("Needs an m x m distance matrix and one group per sample.".into()));
    }
    let k = codes.iter().max().map_or(0, |c| *c as usize + 1);
    let mut members: Vec<Vec<usize>> = vec![Vec::new(); k];
    for (i, c) in codes.iter().enumerate() {
        members[*c as usize].push(i);
    }
    let filled = members.iter().filter(|g| !g.is_empty()).count();
    if filled < 2 {
        return Err(StatError::Invalid("Needs at least two groups.".into()));
    }
    if let Some(small) = members.iter().find(|g| g.len() == 1) {
        return Err(StatError::TooFewObservations { needed: 2, got: small.len() });
    }
    let mut distances = vec![0.0; m];
    for group in members.iter().filter(|g| !g.is_empty()) {
        let n = group.len() as f64;
        // Squared distance to the centroid: mean squared distance to the group, minus the group's mean within-squared distance.
        let sums: Vec<f64> = group.iter().map(|i| group.iter().map(|j| dist[i * m + j].powi(2)).sum()).collect();
        let within: f64 = sums.iter().sum::<f64>() / 2.0;
        for (i, s) in group.iter().zip(&sums) {
            // The absolute value handles distances that are not Euclidean, as vegan does.
            let d2 = (s / n - within / (n * n)).abs();
            distances[*i] = (d2 * if bias_adjust { n / (n - 1.0) } else { 1.0 }).sqrt();
        }
    }
    let group_sizes: Vec<usize> = members.iter().map(|g| g.len()).collect();
    let group_means: Vec<f64> = members.iter().map(|g| g.iter().map(|i| distances[*i]).sum::<f64>() / g.len() as f64).collect();
    let (f, df) = anova_f(&distances, codes, k).ok_or_else(|| StatError::Constant("All samples are equally far from their group centroid.".into()))?;
    Ok(Dispersion { distances, group_means, group_sizes, f, df, p: dist::f::sf(f, df.0, df.1), codes: codes.to_vec() })
}

/// F of a one-way ANOVA of `values` by `codes`.
fn anova_f(values: &[f64], codes: &[u32], k: usize) -> Option<(f64, (f64, f64))> {
    let mut sums = vec![0.0; k];
    let mut sizes = vec![0.0; k];
    for (v, c) in values.iter().zip(codes) {
        sums[*c as usize] += v;
        sizes[*c as usize] += 1.0;
    }
    let n = values.len() as f64;
    let filled = sizes.iter().filter(|s| **s > 0.0).count() as f64;
    let grand = values.iter().sum::<f64>() / n;
    let between: f64 = (0..k).filter(|g| sizes[*g] > 0.0).map(|g| sizes[g] * (sums[g] / sizes[g] - grand).powi(2)).sum();
    let within: f64 = values.iter().zip(codes).map(|(v, c)| (v - sums[*c as usize] / sizes[*c as usize]).powi(2)).sum();
    if within <= 0.0 {
        return None;
    }
    let df = (filled - 1.0, n - filled);
    Some(((between / df.0) / (within / df.1), df))
}

impl Dispersion {
    /// Permutation p-value: the residuals of the ANOVA are permuted (`permutest(betadisper(...))`).
    /// Returns (p, permutations used).
    pub fn permutation_p(&self, permutations: usize, permuter: &Permuter, threads: usize) -> (f64, usize) {
        let k = self.group_means.len();
        let residuals: Vec<f64> = self.distances.iter().zip(&self.codes).map(|(d, c)| d - self.group_means[*c as usize]).collect();
        permute::run(permutations, None, threads, |i| {
            let order = permuter.permutation(i);
            let shuffled: Vec<f64> = order.iter().map(|j| residuals[*j]).collect();
            anova_f(&shuffled, &self.codes, k).is_some_and(|(f, _)| f >= self.f * (1.0 - 1e-10))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distances_to_centroid_on_a_line() {
        // Group 0 at 0, 2, 4 (centroid 2); group 1 at 10, 11 (centroid 10.5).
        let x = [0.0f64, 2.0, 4.0, 10.0, 11.0];
        let dist: Vec<f64> = (0..25).map(|k| (x[k / 5] - x[k % 5]).abs()).collect();
        let d = betadisper(&dist, 5, &[0, 0, 0, 1, 1], false).unwrap();
        for (got, want) in d.distances.iter().zip([2.0, 0.0, 2.0, 0.5, 0.5]) {
            assert!((got - want).abs() < 1e-12);
        }
        assert!(betadisper(&dist, 5, &[0, 0, 0, 0, 1], false).is_err());
    }
}

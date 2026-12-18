//! Distances between samples.

use crate::{par, transform};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Metric {
    /// Bray-Curtis dissimilarity: sum |a - b| / sum (a + b)
    BrayCurtis,
    /// Jaccard distance on presence / absence
    Jaccard,
    /// Euclidean distance; on CLR values this is the Aitchison distance
    Euclidean,
    /// Sum of absolute differences
    Manhattan,
    /// Canberra distance as in vegan: mean of |a - b| / (a + b) over the taxa present in either sample
    Canberra,
    /// Sørensen (Dice) dissimilarity: Bray-Curtis on presence / absence
    Sorensen,
    /// Jensen-Shannon divergence between the two compositions (natural logarithm; its square root is a metric)
    JensenShannon,
}

impl Metric {
    pub fn from_code(code: u32) -> Metric {
        match code {
            1 => Metric::Jaccard,
            2 => Metric::Euclidean,
            3 => Metric::Manhattan,
            4 => Metric::Canberra,
            5 => Metric::Sorensen,
            6 => Metric::JensenShannon,
            _ => Metric::BrayCurtis,
        }
    }
}

pub fn pair(metric: Metric, a: &[f64], b: &[f64]) -> f64 {
    match metric {
        Metric::BrayCurtis => {
            let (mut num, mut denom) = (0.0, 0.0);
            for i in 0..a.len() {
                num += (a[i] - b[i]).abs();
                denom += a[i] + b[i];
            }
            if denom == 0.0 { 0.0 } else { num / denom }
        }
        Metric::Jaccard => {
            let (mut both, mut either) = (0u32, 0u32);
            for i in 0..a.len() {
                let (x, y) = (a[i] > 0.0, b[i] > 0.0);
                both += (x && y) as u32;
                either += (x || y) as u32;
            }
            if either == 0 { 0.0 } else { 1.0 - both as f64 / either as f64 }
        }
        Metric::Euclidean => {
            let mut sum = 0.0;
            for i in 0..a.len() {
                let d = a[i] - b[i];
                sum += d * d;
            }
            sum.sqrt()
        }
        Metric::Manhattan => {
            let mut sum = 0.0;
            for i in 0..a.len() {
                sum += (a[i] - b[i]).abs();
            }
            sum
        }
        Metric::Canberra => {
            let (mut sum, mut present) = (0.0, 0u32);
            for i in 0..a.len() {
                let denominator = a[i] + b[i];
                if denominator > 0.0 {
                    sum += (a[i] - b[i]).abs() / denominator;
                    present += 1;
                }
            }
            if present == 0 { 0.0 } else { sum / present as f64 }
        }
        Metric::Sorensen => {
            let (mut both, mut sum) = (0u32, 0u32);
            for i in 0..a.len() {
                let (x, y) = (a[i] > 0.0, b[i] > 0.0);
                both += (x && y) as u32;
                sum += x as u32 + y as u32;
            }
            if sum == 0 { 0.0 } else { 1.0 - 2.0 * both as f64 / sum as f64 }
        }
        Metric::JensenShannon => {
            let (ta, tb): (f64, f64) = (a.iter().sum(), b.iter().sum());
            if ta <= 0.0 || tb <= 0.0 {
                return if ta == tb { 0.0 } else { std::f64::consts::LN_2 };
            }
            let mut sum = 0.0;
            for i in 0..a.len() {
                let (p, q) = (a[i] / ta, b[i] / tb);
                let mid = 0.5 * (p + q);
                if p > 0.0 {
                    sum += 0.5 * p * (p / mid).ln();
                }
                if q > 0.0 {
                    sum += 0.5 * q * (q / mid).ln();
                }
            }
            sum.max(0.0)
        }
    }
}

/// One piece of work: the distances from sample `i` to all later samples
/// (`i + 1 .. n`). `samples` has one row per sample (see `transform::by_sample`).
pub fn row(metric: Metric, samples: &[f64], n: usize, p: usize, i: usize) -> Vec<f64> {
    let a = &samples[i * p..(i + 1) * p];
    ((i + 1)..n).map(|j| pair(metric, a, &samples[j * p..(j + 1) * p])).collect()
}

/// Puts the rows of `row` into a full symmetric n x n matrix.
pub fn assemble(rows: &[Vec<f64>], n: usize) -> Vec<f64> {
    let mut dist = vec![0.0; n * n];
    for (i, row) in rows.iter().enumerate() {
        for (k, d) in row.iter().enumerate() {
            let j = i + 1 + k;
            dist[i * n + j] = *d;
            dist[j * n + i] = *d;
        }
    }
    dist
}

/// All distances between the samples of a taxa-major matrix, as a full n x n matrix.
pub fn matrix(metric: Metric, values: &[f64], n: usize, p: usize, threads: usize) -> Vec<f64> {
    let samples = transform::by_sample(values, n, p);
    let rows = par::map(n, threads, |i| row(metric, &samples, n, p, i));
    assemble(&rows, n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_values() {
        let (a, b) = ([1.0, 0.0, 3.0], [0.0, 2.0, 3.0]);
        assert!((pair(Metric::BrayCurtis, &a, &b) - 3.0 / 9.0).abs() < 1e-15);
        assert!((pair(Metric::Jaccard, &a, &b) - (1.0 - 1.0 / 3.0)).abs() < 1e-15);
        assert!((pair(Metric::Euclidean, &a, &b) - 5.0f64.sqrt()).abs() < 1e-15);
    }

    #[test]
    fn empty_samples_have_distance_zero() {
        let z = [0.0, 0.0];
        assert_eq!(pair(Metric::BrayCurtis, &z, &z), 0.0);
        assert_eq!(pair(Metric::Jaccard, &z, &z), 0.0);
    }

    #[test]
    fn symmetric_with_zero_diagonal_and_independent_of_threads() {
        let (n, p) = (17, 9);
        let mut rng = crate::rng::Rng::new(5);
        let values: Vec<f64> = (0..n * p).map(|_| (rng.uniform() * 6.0).floor()).collect();
        for metric in [Metric::BrayCurtis, Metric::Jaccard, Metric::Euclidean, Metric::Manhattan, Metric::Canberra, Metric::Sorensen, Metric::JensenShannon] {
            let one = matrix(metric, &values, n, p, 1);
            for i in 0..n {
                assert_eq!(one[i * n + i], 0.0);
                for j in 0..n {
                    assert_eq!(one[i * n + j], one[j * n + i]);
                }
            }
            assert_eq!(one, matrix(metric, &values, n, p, 5));
        }
    }
}

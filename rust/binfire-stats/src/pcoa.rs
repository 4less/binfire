//! Principal coordinates analysis (classical multidimensional scaling).

use crate::error::{Result, StatError};
use crate::linalg::{self, Matrix};

pub struct Pcoa {
    /// `coordinates[sample * n_axes + axis]`
    pub coordinates: Vec<f64>,
    pub n_axes: usize,
    /// One per axis, largest first.
    pub eigenvalues: Vec<f64>,
    /// Sum of all eigenvalues, negative ones included (as `ape::pcoa` uses for its relative eigenvalues).
    pub trace: f64,
}

/// Gower's double-centred matrix of -d²/2.
pub fn gower(dist: &[f64], n: usize) -> Vec<f64> {
    let mut b: Vec<f64> = dist.iter().map(|d| -(d * d) / 2.0).collect();
    let mut row_mean = vec![0.0; n];
    let mut col_mean = vec![0.0; n];
    for i in 0..n {
        for j in 0..n {
            row_mean[i] += b[i * n + j];
            col_mean[j] += b[i * n + j];
        }
        row_mean[i] /= n as f64;
    }
    let mut grand = 0.0;
    for mean in col_mean.iter_mut() {
        *mean /= n as f64;
        grand += *mean;
    }
    grand /= n as f64;
    for i in 0..n {
        for j in 0..n {
            b[i * n + j] = b[i * n + j] - row_mean[i] - col_mean[j] + grand;
        }
    }
    b
}

/// The largest `n_axes` axes of a distance matrix (as `cmdscale` and `ape::pcoa`).
/// Each axis points so that its largest coordinate is positive, so axes do not flip between runs.
pub fn pcoa(dist: &[f64], n: usize, n_axes: usize, threads: usize) -> Result<Pcoa> {
    if dist.len() != n * n {
        return Err(StatError::SizeMismatch(format!("A distance matrix for {n} samples needs {} values, got {}.", n * n, dist.len())));
    }
    let b = Matrix::from_rows(n, n, gower(dist, n));
    let trace: f64 = (0..n).map(|i| b.at(i, i)).sum();
    let axes = n_axes.min(n.saturating_sub(1));
    let eigen = linalg::eigen_largest(&b, axes, threads)?;
    let mut coordinates = vec![0.0; n * axes];
    for k in 0..axes {
        let scale = eigen.values[k].max(0.0).sqrt();
        for i in 0..n {
            coordinates[i * axes + k] = scale * eigen.vectors.at(i, k);
        }
    }
    Ok(Pcoa { coordinates, n_axes: axes, eigenvalues: eigen.values, trace })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_points_on_a_line() {
        // Points at 0, 1, 3 on a line: one axis holds everything.
        let x = [0.0f64, 1.0, 3.0];
        let dist: Vec<f64> = (0..9).map(|k| (x[k / 3] - x[k % 3]).abs()).collect();
        let r = pcoa(&dist, 3, 2, 1).unwrap();
        let mean = 4.0 / 3.0;
        let ss: f64 = x.iter().map(|v| (v - mean).powi(2)).sum();
        assert!((r.eigenvalues[0] - ss).abs() < 1e-9);
        assert!(r.eigenvalues[1].abs() < 1e-9);
        assert!((r.trace - ss).abs() < 1e-9);
        // distances between the coordinates are the input distances
        for i in 0..3 {
            for j in 0..3 {
                let d = (r.coordinates[i * 2] - r.coordinates[j * 2]).abs();
                assert!((d - dist[i * 3 + j]).abs() < 1e-6);
            }
        }
    }

    #[test]
    fn same_result_with_any_number_of_threads() {
        let n = 300;
        let mut rng = crate::rng::Rng::new(9);
        let pts: Vec<f64> = (0..n * 4).map(|_| rng.uniform()).collect();
        let mut dist = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                dist[i * n + j] = (0..4).map(|d| (pts[i * 4 + d] - pts[j * 4 + d]).powi(2)).sum::<f64>().sqrt();
            }
        }
        let (a, b) = (pcoa(&dist, n, 3, 1).unwrap(), pcoa(&dist, n, 3, 6).unwrap());
        assert_eq!(a.eigenvalues, b.eigenvalues);
        assert_eq!(a.coordinates, b.coordinates);
    }
}

//! Principal coordinates analysis (classical multidimensional scaling).

use crate::{par, rng::Rng};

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

/// `matrix * vec` for a symmetric n x n matrix; the rows are shared out over the threads.
fn multiply(matrix: &[f64], n: usize, vec: &[f64], threads: usize) -> Vec<f64> {
    let row = |i: usize| {
        let r = &matrix[i * n..(i + 1) * n];
        let mut s = 0.0;
        for j in 0..n {
            s += r[j] * vec[j];
        }
        s
    };
    if threads <= 1 || n < 256 {
        return (0..n).map(row).collect();
    }
    let ranges = par::ranges(n, threads);
    par::map(ranges.len(), threads, |k| ranges[k].clone().map(row).collect::<Vec<f64>>()).concat()
}

/// The largest `n_axes` axes of a distance matrix, by power iteration with deflation.
/// Seeded, so that the axes do not flip from one run to the next.
pub fn pcoa(dist: &[f64], n: usize, n_axes: usize, threads: usize) -> Pcoa {
    let mut b = gower(dist, n);
    let trace: f64 = (0..n).map(|i| b[i * n + i]).sum();
    let axes = n_axes.min(n.saturating_sub(1));
    let mut rng = Rng::new(20240611);
    let mut eigenvalues = Vec::with_capacity(axes);
    let mut coordinates = vec![0.0; n * axes];
    for k in 0..axes {
        let mut vec: Vec<f64> = (0..n).map(|_| rng.uniform() - 0.5).collect();
        for _ in 0..2000 {
            let next = multiply(&b, n, &vec, threads);
            let norm = next.iter().map(|v| v * v).sum::<f64>().sqrt();
            if norm < 1e-12 {
                break;
            }
            let mut change: f64 = 0.0;
            for i in 0..n {
                let v = next[i] / norm;
                change = change.max((v - vec[i]).abs());
                vec[i] = v;
            }
            if change < 1e-12 {
                break;
            }
        }
        let bv = multiply(&b, n, &vec, threads);
        let lambda: f64 = (0..n).map(|i| vec[i] * bv[i]).sum();
        for i in 0..n {
            for j in 0..n {
                b[i * n + j] -= lambda * vec[i] * vec[j];
            }
        }
        let scale = lambda.max(0.0).sqrt();
        for i in 0..n {
            coordinates[i * axes + k] = scale * vec[i];
        }
        eigenvalues.push(lambda);
    }
    Pcoa { coordinates, n_axes: axes, eigenvalues, trace }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_points_on_a_line() {
        // Points at 0, 1, 3 on a line: one axis holds everything.
        let x = [0.0f64, 1.0, 3.0];
        let dist: Vec<f64> = (0..9).map(|k| (x[k / 3] - x[k % 3]).abs()).collect();
        let r = pcoa(&dist, 3, 2, 1);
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
        let mut rng = Rng::new(9);
        let pts: Vec<f64> = (0..n * 4).map(|_| rng.uniform()).collect();
        let mut dist = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                dist[i * n + j] = (0..4).map(|d| (pts[i * 4 + d] - pts[j * 4 + d]).powi(2)).sum::<f64>().sqrt();
            }
        }
        let (a, b) = (pcoa(&dist, n, 3, 1), pcoa(&dist, n, 3, 6));
        assert_eq!(a.eigenvalues, b.eigenvalues);
        assert_eq!(a.coordinates, b.coordinates);
    }
}

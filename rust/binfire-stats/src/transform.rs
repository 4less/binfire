//! Normalizations of an abundance matrix (taxa-major: `matrix[taxon * n + sample]`).

/// Each sample divided by its total. A sample without counts stays zero.
pub fn relative(matrix: &[f64], n: usize, p: usize) -> Vec<f64> {
    let mut out = vec![0.0; n * p];
    for s in 0..n {
        let mut total = 0.0;
        for t in 0..p {
            total += matrix[t * n + s];
        }
        if total == 0.0 {
            continue;
        }
        for t in 0..p {
            out[t * n + s] = matrix[t * n + s] / total;
        }
    }
    out
}

/// Centred log-ratio. Zeros are replaced by half the smallest non-zero value of the whole table.
pub fn clr(matrix: &[f64], n: usize, p: usize) -> Vec<f64> {
    let min = matrix.iter().copied().filter(|v| *v > 0.0).fold(f64::INFINITY, f64::min);
    let zero = if min.is_finite() { min / 2.0 } else { 1e-6 };
    let mut out: Vec<f64> = matrix.iter().map(|v| if *v > 0.0 { v.ln() } else { zero.ln() }).collect();
    for s in 0..n {
        let mut sum = 0.0;
        for t in 0..p {
            sum += out[t * n + s];
        }
        let mean = sum / p as f64;
        for t in 0..p {
            out[t * n + s] -= mean;
        }
    }
    out
}

/// The same values with one row per sample (`out[sample * p + taxon]`), which is what distances read.
pub fn by_sample(matrix: &[f64], n: usize, p: usize) -> Vec<f64> {
    let mut out = vec![0.0; n * p];
    for t in 0..p {
        for s in 0..n {
            out[s * p + t] = matrix[t * n + s];
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_sums_to_one_and_keeps_empty_samples() {
        // 2 taxa x 3 samples; the last sample is empty
        let m = [1.0, 2.0, 0.0, 3.0, 2.0, 0.0];
        let r = relative(&m, 3, 2);
        assert_eq!(r, vec![0.25, 0.5, 0.0, 0.75, 0.5, 0.0]);
    }

    #[test]
    fn clr_is_centred_per_sample() {
        let m = [4.0, 0.0, 1.0, 2.0, 8.0, 2.0];
        let c = clr(&m, 2, 3);
        for s in 0..2 {
            let sum: f64 = (0..3).map(|t| c[t * 2 + s]).sum();
            assert!(sum.abs() < 1e-12);
        }
        // zero became half the smallest non-zero value (0.5)
        assert!((c[1] - c[3] - (0.5f64.ln() - 2.0f64.ln())).abs() < 1e-12);
    }
}

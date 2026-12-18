//! Normalizations of an abundance matrix (taxa-major: `matrix[taxon * n + sample]`).

use crate::error::{Result, StatError};
use crate::rng::Rng;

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

/// 1 where a taxon is present, 0 where it is not.
pub fn presence_absence(matrix: &[f64]) -> Vec<f64> {
    matrix.iter().map(|v| (*v > 0.0) as u8 as f64).collect()
}

/// Hellinger transformation: square root of the relative abundance (`decostand(x, "hellinger")`).
/// Euclidean distances of the result are Hellinger distances.
pub fn hellinger(matrix: &[f64], n: usize, p: usize) -> Vec<f64> {
    relative(matrix, n, p).iter().map(|v| v.sqrt()).collect()
}

/// log(x + pseudocount), natural logarithm.
pub fn log(matrix: &[f64], pseudocount: f64) -> Vec<f64> {
    matrix.iter().map(|v| (v + pseudocount).ln()).collect()
}

/// Centred log-ratio after adding `pseudocount` to every value (`decostand(x, "clr", pseudocount = ...)`).
pub fn clr_pseudocount(matrix: &[f64], n: usize, p: usize, pseudocount: f64) -> Vec<f64> {
    let mut out: Vec<f64> = matrix.iter().map(|v| (v + pseudocount).ln()).collect();
    for s in 0..n {
        let mean = (0..p).map(|t| out[t * n + s]).sum::<f64>() / p as f64;
        for t in 0..p {
            out[t * n + s] -= mean;
        }
    }
    out
}

/// Robust centred log-ratio: the logarithm of each non-zero value minus the mean logarithm of the
/// sample's non-zero values; zeros stay zero (as vegan up to 2.6 and mia).
/// vegan 2.7 instead treats zeros as missing and fills them in by matrix completion, which is not done here.
pub fn rclr(matrix: &[f64], n: usize, p: usize) -> Vec<f64> {
    let mut out = vec![0.0; n * p];
    for s in 0..n {
        let (mut sum, mut count) = (0.0, 0.0);
        for t in 0..p {
            let v = matrix[t * n + s];
            if v > 0.0 {
                sum += v.ln();
                count += 1.0;
            }
        }
        for t in 0..p {
            let v = matrix[t * n + s];
            if v > 0.0 {
                out[t * n + s] = v.ln() - sum / count;
            }
        }
    }
    out
}

/// Additive log-ratio against a reference taxon: ln((x + pseudocount) / (reference + pseudocount)).
/// The result has one taxon fewer (the reference is left out).
pub fn alr(matrix: &[f64], n: usize, p: usize, reference: usize, pseudocount: f64) -> Result<Vec<f64>> {
    if reference >= p {
        return Err(StatError::Invalid("The reference taxon does not exist.".into()));
    }
    let base: Vec<f64> = (0..n).map(|s| (matrix[reference * n + s] + pseudocount).ln()).collect();
    if base.iter().any(|v| !v.is_finite()) {
        return Err(StatError::Invalid("The reference taxon is zero in a sample; use a pseudocount.".into()));
    }
    let mut out = Vec::with_capacity(n * (p - 1));
    for t in (0..p).filter(|t| *t != reference) {
        for s in 0..n {
            out.push((matrix[t * n + s] + pseudocount).ln() - base[s]);
        }
    }
    Ok(out)
}

/// Rarefaction: every sample is cut down to `depth` reads, drawn at random without replacement.
/// Samples with fewer reads are an error; leave them out first. Counts must be whole numbers.
/// Each sample has a random stream of its own, so the result does not depend on the number of threads.
pub fn rarefy(matrix: &[f64], n: usize, p: usize, depth: u64, seed: u32, threads: usize) -> Result<Vec<f64>> {
    if matrix.iter().any(|v| *v < 0.0 || v.fract() != 0.0) {
        return Err(StatError::Invalid("Rarefaction needs counts (whole numbers).".into()));
    }
    let columns = crate::par::map(n, threads, |s| {
        let total: f64 = (0..p).map(|t| matrix[t * n + s]).sum();
        if total < depth as f64 {
            return None;
        }
        // Go through the taxa once; each gets a hypergeometric share of the reads still to be drawn.
        let mut rng = Rng::stream(seed, s as u32);
        let mut left = total as u64;
        let mut wanted = depth;
        let mut out = vec![0.0; p];
        for t in 0..p {
            let count = matrix[t * n + s] as u64;
            if wanted == 0 || count == 0 {
                left -= count;
                continue;
            }
            let taken = draw_hypergeometric(&mut rng, count, left - count, wanted);
            out[t] = taken as f64;
            wanted -= taken;
            left -= count;
        }
        Some(out)
    });
    let mut out = vec![0.0; n * p];
    for (s, column) in columns.iter().enumerate() {
        let Some(column) = column else {
            return Err(StatError::Invalid(format!("Sample {} has fewer than {depth} reads.", s + 1)));
        };
        for t in 0..p {
            out[t * n + s] = column[t];
        }
    }
    Ok(out)
}

/// How many of `draws` reads, taken without replacement from `white + black` reads, are white.
fn draw_hypergeometric(rng: &mut Rng, white: u64, black: u64, draws: u64) -> u64 {
    let total = white + black;
    if draws >= total {
        return white;
    }
    // Few reads: one by one. Many: by inverting the distribution from its mode outwards.
    if draws <= 64 {
        let (mut w, mut left, mut taken) = (white, total, 0);
        for _ in 0..draws {
            if rng.uniform() * (left as f64) < w as f64 {
                w -= 1;
                taken += 1;
            }
            left -= 1;
        }
        return taken;
    }
    let (lo, hi) = crate::dist::hypergeometric::support(white, black, draws);
    let mode = (((draws + 1) as f64 * (white + 1) as f64) / (total + 2) as f64).floor().clamp(lo as f64, hi as f64) as u64;
    let pmf = |k: u64| crate::dist::hypergeometric::pmf(k, white, black, draws);
    let mut u = rng.uniform();
    let (mut down, mut up) = (mode, mode + 1);
    loop {
        let mut moved = false;
        if down >= lo && down != u64::MAX {
            let q = pmf(down);
            if u < q {
                return down;
            }
            u -= q;
            moved = true;
            down = if down == lo { u64::MAX } else { down - 1 };
        }
        if up <= hi {
            let q = pmf(up);
            if u < q {
                return up;
            }
            u -= q;
            moved = true;
            up += 1;
        }
        if !moved {
            return mode; // rounding left a sliver of probability
        }
    }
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

    #[test]
    fn rarefaction_keeps_depth_and_never_exceeds_the_counts() {
        let (n, p) = (6, 40);
        let mut rng = Rng::new(2);
        let counts: Vec<f64> = (0..n * p).map(|_| (rng.uniform().powi(3) * 400.0).floor()).collect();
        let depth = (0..n).map(|s| (0..p).map(|t| counts[t * n + s]).sum::<f64>()).fold(f64::INFINITY, f64::min) as u64 - 5;
        let r = rarefy(&counts, n, p, depth, 1, 1).unwrap();
        for s in 0..n {
            assert_eq!((0..p).map(|t| r[t * n + s]).sum::<f64>(), depth as f64);
        }
        assert!(r.iter().zip(&counts).all(|(a, b)| a <= b && a.fract() == 0.0));
        assert_eq!(r, rarefy(&counts, n, p, depth, 1, 4).unwrap());
        assert_ne!(r, rarefy(&counts, n, p, depth, 2, 1).unwrap());
        assert!(rarefy(&counts, n, p, 1_000_000, 1, 1).is_err());
        assert!(rarefy(&[0.5, 1.0], 1, 2, 1, 1, 1).is_err());
    }

    #[test]
    fn rarefaction_draws_follow_the_hypergeometric_distribution() {
        // One sample, three taxa; the mean of many draws must be depth * share, within sampling error.
        let counts = [700.0, 250.0, 50.0];
        for depth in [40u64, 100] {
        let runs = 4000;
        let mut sums = [0.0; 3];
        for seed in 0..runs {
            let r = rarefy(&counts, 1, 3, depth, seed, 1).unwrap();
            for t in 0..3 {
                sums[t] += r[t];
            }
        }
        for t in 0..3 {
            let share = counts[t] / 1000.0;
            let expected = depth as f64 * share;
            let sd = (depth as f64 * share * (1.0 - share) * (900.0 / 999.0) / runs as f64).sqrt();
            assert!((sums[t] / runs as f64 - expected).abs() < 5.0 * sd, "taxon {t}");
        }
        }
    }

    #[test]
    fn robust_clr_ignores_zeros() {
        let m = [1.0, 0.0, std::f64::consts::E, 4.0];
        let r = rclr(&m, 2, 2);
        assert!((r[0] + 0.5).abs() < 1e-14 && (r[2] - 0.5).abs() < 1e-14);
        assert_eq!(r[1], 0.0);
        assert_eq!(r[3], 0.0); // the only non-zero value of its sample
    }
}

//! PERMANOVA for one grouping variable (Anderson 2001), as `vegan::adonis2(dist ~ group)`.

use crate::{permute, rng::Rng};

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

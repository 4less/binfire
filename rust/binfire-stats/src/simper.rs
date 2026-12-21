//! SIMPER (similarity percentages, Clarke 1993): which taxa account for the Bray-Curtis
//! dissimilarity between two groups of samples? As `vegan::simper`.
//!
//! It is a decomposition, not a test: abundant and variable taxa rank high whether or not they differ.

use crate::error::{Result, StatError};
use crate::par;
use crate::rng::Rng;

pub struct TaxonContribution {
    pub taxon: usize,
    /// Mean contribution to the dissimilarity between the groups.
    pub average: f64,
    /// Standard deviation of the contribution over the sample pairs.
    pub sd: f64,
    /// average / sd: high values mark taxa that contribute consistently.
    pub ratio: f64,
    /// Mean abundance in each group.
    pub mean_a: f64,
    pub mean_b: f64,
    /// Running share of the overall dissimilarity, in the order of the list.
    pub cumulative: f64,
}

pub struct Simper {
    /// Mean Bray-Curtis dissimilarity between the groups.
    pub overall: f64,
    /// Largest contribution first.
    pub taxa: Vec<TaxonContribution>,
}

/// `values` is taxa-major (`values[taxon * n + sample]`); `a` and `b` list the samples of the two groups.
pub fn simper(values: &[f64], n: usize, p: usize, a: &[usize], b: &[usize], threads: usize) -> Result<Simper> {
    if a.is_empty() || b.is_empty() {
        return Err(StatError::Invalid("Both groups need at least one sample.".into()));
    }
    let totals: Vec<f64> = (0..n).map(|s| (0..p).map(|t| values[t * n + s]).sum()).collect();
    let pairs = (a.len() * b.len()) as f64;
    // Per taxon: sum and sum of squares of its contribution over all pairs.
    let stats = par::map(p, threads, |t| {
        let row = &values[t * n..(t + 1) * n];
        let (mut sum, mut squares) = (0.0, 0.0);
        for i in a {
            for j in b {
                let denominator = totals[*i] + totals[*j];
                let c = if denominator > 0.0 { (row[*i] - row[*j]).abs() / denominator } else { 0.0 };
                sum += c;
                squares += c * c;
            }
        }
        (sum, squares)
    });
    let mut taxa: Vec<TaxonContribution> = stats
        .iter()
        .enumerate()
        .map(|(t, (sum, squares))| {
            let average = sum / pairs;
            let sd = if pairs > 1.0 { ((squares - sum * sum / pairs) / (pairs - 1.0)).max(0.0).sqrt() } else { f64::NAN };
            let mean = |g: &[usize]| g.iter().map(|s| values[t * n + s]).sum::<f64>() / g.len() as f64;
            TaxonContribution { taxon: t, average, sd, ratio: average / sd, mean_a: mean(a), mean_b: mean(b), cumulative: 0.0 }
        })
        .collect();
    let overall: f64 = taxa.iter().map(|t| t.average).sum();
    taxa.sort_by(|x, y| y.average.total_cmp(&x.average).then(x.taxon.cmp(&y.taxon)));
    let mut running = 0.0;
    for t in taxa.iter_mut() {
        running += t.average;
        t.cumulative = if overall > 0.0 { running / overall } else { 0.0 };
    }
    Ok(Simper { overall, taxa })
}

/// Permutation test of every taxon's contribution (`permutations` in `vegan::simper`): is the taxon's
/// mean contribution larger than with the group labels shuffled among the samples of the two groups?
///
/// Result per taxon: (p, permutations used); p is NaN for a taxon that is absent from both groups.
/// With `stop_after`, a taxon's test ends once that many permutations were at least as large
/// (Besag & Clifford 1991). vegan shuffles the labels of every sample it was given; this test shuffles
/// the two compared groups only, which is the same when the data hold just these two groups.
#[allow(clippy::too_many_arguments)]
pub fn simper_test(
    values: &[f64], n: usize, p: usize, a: &[usize], b: &[usize], permutations: usize, stop_after: Option<usize>, seed: u32, threads: usize,
) -> Result<Vec<(f64, usize)>> {
    if a.is_empty() || b.is_empty() {
        return Err(StatError::Invalid("Both groups need at least one sample.".into()));
    }
    let members: Vec<usize> = a.iter().chain(b).copied().collect();
    let m = members.len();
    let totals: Vec<f64> = members.iter().map(|s| (0..p).map(|t| values[t * n + s]).sum()).collect();
    let pairs = (a.len() * b.len()) as f64;
    // labels[k * m + i]: is member i in the first group in permutation k? Row 0 is the observed split.
    let mut labels = vec![false; (permutations + 1) * m];
    labels[..a.len()].fill(true);
    for k in 1..=permutations {
        let mut row: Vec<bool> = (0..m).map(|i| i < a.len()).collect();
        Rng::stream(seed, k as u32).shuffle(&mut row);
        labels[k * m..(k + 1) * m].copy_from_slice(&row);
    }
    // With every total either 0 or one common value (relative or rarefied abundances), a sum over all
    // pairs becomes one pass over the sorted values.
    let common = totals.iter().cloned().fold(0.0, f64::max);
    let even = common > 0.0 && totals.iter().all(|t| *t == 0.0 || (t - common).abs() <= 1e-9 * common);
    let eps = f64::EPSILON.sqrt();

    Ok(par::map(p, threads, |t| {
        let x: Vec<f64> = members.iter().map(|s| values[t * n + s]).collect();
        if x.iter().all(|v| *v == 0.0) {
            return (f64::NAN, 0);
        }
        let mut order: Vec<usize> = (0..m).filter(|i| totals[*i] > 0.0).collect();
        order.sort_by(|i, j| x[*i].total_cmp(&x[*j]));
        let empty: Vec<usize> = (0..m).filter(|i| totals[*i] == 0.0).collect();
        let mean = |k: usize| -> f64 {
            let row = &labels[k * m..(k + 1) * m];
            if even {
                // Samples without any reads pair with the others at |x - 0| / (total + 0).
                let empty_a = empty.iter().filter(|i| row[**i]).count() as f64;
                let empty_b = empty.len() as f64 - empty_a;
                let (mut count, mut sum) = ([0.0f64; 2], [0.0f64; 2]);
                let mut between = 0.0;
                for i in &order {
                    let (own, other) = if row[*i] { (0, 1) } else { (1, 0) };
                    between += x[*i] * count[other] - sum[other];
                    count[own] += 1.0;
                    sum[own] += x[*i];
                }
                (between / (2.0 * common) + (sum[0] * empty_b + sum[1] * empty_a) / common) / pairs
            } else {
                let mut total = 0.0;
                for i in 0..m {
                    for j in 0..i {
                        let denominator = totals[i] + totals[j];
                        if row[i] != row[j] && denominator > 0.0 {
                            total += (x[i] - x[j]).abs() / denominator;
                        }
                    }
                }
                total / pairs
            }
        };
        let observed = mean(0);
        let mut extreme = 0;
        for k in 1..=permutations {
            // As vegan: a permutation counts when it is larger by more than the rounding error.
            if mean(k) - eps >= observed {
                extreme += 1;
                if stop_after == Some(extreme) {
                    return (extreme as f64 / k as f64, k);
                }
            }
        }
        ((extreme as f64 + 1.0) / (permutations as f64 + 1.0), permutations)
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contributions_add_up_to_bray_curtis() {
        // 2 taxa x 2 samples: sample 0 = (3, 1), sample 1 = (1, 5)
        let values = [3.0, 1.0, 1.0, 5.0];
        let s = simper(&values, 2, 2, &[0], &[1], 1).unwrap();
        assert!((s.overall - 6.0 / 10.0).abs() < 1e-15);
        assert_eq!(s.taxa[0].taxon, 1);
        assert!((s.taxa[0].average - 0.4).abs() < 1e-15);
        assert!((s.taxa[1].cumulative - 1.0).abs() < 1e-15);
        assert!(simper(&values, 2, 2, &[], &[1], 1).is_err());
    }

    /// Made-up table: taxon 0 differs between the groups, the others do not.
    fn table(n: usize, p: usize, relative: bool) -> Vec<f64> {
        let mut rng = Rng::new(11);
        let mut v = vec![0.0; n * p];
        for t in 0..p {
            for s in 0..n {
                let shift = if t == 0 && s < n / 2 { 30.0 } else { 0.0 };
                v[t * n + s] = if rng.uniform() < 0.3 { 0.0 } else { (rng.uniform() * 20.0).floor() + shift };
            }
        }
        if relative {
            for s in 0..n {
                let total: f64 = (0..p).map(|t| v[t * n + s]).sum();
                (0..p).for_each(|t| v[t * n + s] /= total);
            }
        }
        v
    }

    #[test]
    fn sorted_pass_gives_the_same_test_as_all_pairs() {
        let (n, p) = (30, 12);
        let mut v = table(n, p, true);
        (0..p).for_each(|t| v[t * n + 4] = 0.0); // a sample without reads
        let (a, b): (Vec<usize>, Vec<usize>) = ((0..15).collect(), (15..30).collect());
        let fast = simper_test(&v, n, p, &a, &b, 199, None, 5, 1).unwrap();
        // The same table on another scale per sample no longer has even totals: all pairs are summed.
        let mut scaled = v.clone();
        for s in 0..n {
            (0..p).for_each(|t| scaled[t * n + s] *= 1.0 + s as f64);
        }
        assert_ne!(simper_test(&scaled, n, p, &a, &b, 199, None, 5, 1).unwrap(), fast);
        // Brute force for the even table: the observed mean and every permutation by all pairs.
        let observed = simper(&v, n, p, &a, &b, 1).unwrap();
        for (t, (p_value, used)) in fast.iter().enumerate() {
            assert_eq!(*used, 199);
            let average = observed.taxa.iter().find(|c| c.taxon == t).unwrap().average;
            let mut extreme = 0;
            for k in 1..=199u32 {
                let mut row: Vec<bool> = (0..n).map(|i| i < 15).collect();
                Rng::stream(5, k).shuffle(&mut row);
                let pa: Vec<usize> = (0..n).filter(|i| row[*i]).collect();
                let pb: Vec<usize> = (0..n).filter(|i| !row[*i]).collect();
                let c = simper(&v, n, p, &pa, &pb, 1).unwrap().taxa.into_iter().find(|c| c.taxon == t).unwrap().average;
                extreme += (c - f64::EPSILON.sqrt() >= average) as usize;
            }
            assert_eq!(*p_value, (extreme as f64 + 1.0) / 200.0, "taxon {t}");
        }
        assert!(fast[0].0 <= 0.05);
    }

    #[test]
    fn test_is_the_same_on_any_number_of_threads_and_stops_early() {
        let (n, p) = (40, 20);
        let v = table(n, p, false);
        let (a, b): (Vec<usize>, Vec<usize>) = ((0..20).collect(), (20..40).collect());
        let one = simper_test(&v, n, p, &a, &b, 299, None, 3, 1).unwrap();
        assert_eq!(one, simper_test(&v, n, p, &a, &b, 299, None, 3, 6).unwrap());
        let early = simper_test(&v, n, p, &a, &b, 299, Some(10), 3, 1).unwrap();
        assert_eq!(early[0], one[0]);
        assert!(early.iter().any(|(_, used)| *used < 299));
        for ((p_early, _), (p_full, _)) in early.iter().zip(&one) {
            assert!(*p_early > 0.05 || (p_early - p_full).abs() < 1e-12);
        }
    }
}

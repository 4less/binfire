//! SIMPER (similarity percentages, Clarke 1993): which taxa account for the Bray-Curtis
//! dissimilarity between two groups of samples? As `vegan::simper`.
//!
//! It is a decomposition, not a test: abundant and variable taxa rank high whether or not they differ.

use crate::error::{Result, StatError};
use crate::par;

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
}

//! Diversity within a sample (alpha diversity). Each function takes the abundances of one sample.

use crate::error::{Result, StatError};
use crate::special::{ln_choose, solve_increasing};

/// Number of taxa present (observed richness).
pub fn observed(x: &[f64]) -> f64 {
    x.iter().filter(|v| **v > 0.0).count() as f64
}

fn total(x: &[f64]) -> f64 {
    x.iter().sum()
}

/// Shannon index H' = -Σ p ln p (natural logarithm, as `vegan::diversity`).
pub fn shannon(x: &[f64]) -> f64 {
    let n = total(x);
    if n <= 0.0 {
        return 0.0;
    }
    -x.iter().filter(|v| **v > 0.0).map(|v| { let p = v / n; p * p.ln() }).sum::<f64>()
}

/// Gini-Simpson index 1 - Σ p² (`diversity(x, "simpson")`).
pub fn simpson(x: &[f64]) -> f64 {
    let n = total(x);
    if n <= 0.0 {
        return 0.0;
    }
    1.0 - x.iter().map(|v| (v / n).powi(2)).sum::<f64>()
}

/// Inverse Simpson index 1 / Σ p² (`diversity(x, "invsimpson")`).
pub fn inverse_simpson(x: &[f64]) -> f64 {
    1.0 / (1.0 - simpson(x))
}

/// Pielou's evenness H' / ln(S); NaN for fewer than two taxa.
pub fn pielou(x: &[f64]) -> f64 {
    let s = observed(x);
    if s < 2.0 { f64::NAN } else { shannon(x) / s.ln() }
}

/// Good's coverage: 1 - singletons / total reads. Needs counts.
pub fn goods_coverage(x: &[f64]) -> f64 {
    1.0 - x.iter().filter(|v| **v == 1.0).count() as f64 / total(x)
}

pub struct Estimate {
    pub estimate: f64,
    pub std_error: f64,
}

/// Chao1 richness estimate in its bias-corrected form, with standard error (`vegan::estimateR`). Needs counts.
pub fn chao1(x: &[f64]) -> Estimate {
    let s = observed(x);
    let a1 = x.iter().filter(|v| **v == 1.0).count() as f64;
    let a2 = x.iter().filter(|v| **v == 2.0).count() as f64;
    let estimate = s + a1 * (a1 - 1.0) / (2.0 * (a2 + 1.0));
    // The variance formula of vegan (its own derivation for the bias-corrected estimator).
    let variance = a1
        * ((-a2 * a2 + (-2.0 * a2 - a1) * a1) * a1
            + (-1.0 + (-4.0 + (-5.0 - 2.0 * a2) * a2) * a2 + (-2.0 + (-1.0 + (2.0 * a2 + 2.0) * a2) * a2 + (4.0 + (6.0 + 4.0 * a2) * a2 + a1 * a2) * a1) * a1) * estimate)
        / 4.0
        / (a2 + 1.0).powi(4)
        / estimate;
    Estimate { estimate, std_error: variance.sqrt() }
}

/// ACE richness estimate (abundance-based coverage; taxa with at most 10 reads count as rare), as `vegan::estimateR`.
/// NaN when it is not defined (no rare taxa, or all rare taxa are singletons). Needs counts.
pub fn ace(x: &[f64]) -> f64 {
    let rare: Vec<f64> = x.iter().copied().filter(|v| *v > 0.0 && *v <= 10.0).collect();
    let s_abundant = x.iter().filter(|v| **v > 10.0).count() as f64;
    let s_rare = rare.len() as f64;
    let n_rare: f64 = rare.iter().sum();
    let a1 = rare.iter().filter(|v| **v == 1.0).count() as f64;
    let coverage = 1.0 - a1 / n_rare;
    if s_rare == 0.0 {
        return s_abundant;
    }
    if coverage <= 0.0 || n_rare <= 1.0 {
        return f64::NAN;
    }
    let spread: f64 = rare.iter().map(|v| v * (v - 1.0)).sum();
    let gamma2 = (s_rare / coverage * spread / (n_rare * (n_rare - 1.0)) - 1.0).max(0.0);
    s_abundant + s_rare / coverage + a1 / coverage * gamma2
}

/// Fisher's alpha: the α that solves S = α ln(1 + N / α) (`vegan::fisher.alpha`). Needs counts.
pub fn fisher_alpha(x: &[f64]) -> Result<f64> {
    let (s, n) = (observed(x), total(x));
    if s < 1.0 || n <= s {
        return Err(StatError::Invalid("Fisher's alpha needs more reads than taxa.".into()));
    }
    Ok(solve_increasing(|a| a * (n / a).ln_1p(), s, 1e-12, 1e12))
}

/// Expected number of taxa in a random subsample of `depth` reads (`vegan::rarefy`). Needs counts.
pub fn expected_richness(x: &[f64], depth: f64) -> Result<f64> {
    let n = total(x);
    if depth > n {
        return Err(StatError::Invalid(format!("The sample has {n} reads, fewer than the requested {depth}.")));
    }
    let all = ln_choose(n, depth);
    Ok(x.iter().filter(|v| **v > 0.0).map(|v| 1.0 - if n - v < depth { 0.0 } else { (ln_choose(n - v, depth) - all).exp() }).sum())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn even_communities() {
        let even = [5.0; 4];
        assert!((shannon(&even) - 4f64.ln()).abs() < 1e-14);
        assert!((simpson(&even) - 0.75).abs() < 1e-14);
        assert!((inverse_simpson(&even) - 4.0).abs() < 1e-13);
        assert!((pielou(&even) - 1.0).abs() < 1e-14);
        assert_eq!(observed(&[3.0, 0.0, 1.0]), 2.0);
        assert_eq!(shannon(&[0.0, 0.0]), 0.0);
    }

    #[test]
    fn richness_estimates() {
        // 3 singletons, 1 doubleton, 2 others: 6 + 3*2 / (2*2) = 7.5
        let x = [1.0, 1.0, 1.0, 2.0, 5.0, 9.0];
        assert!((chao1(&x).estimate - 7.5).abs() < 1e-14);
        assert!((goods_coverage(&x) - (1.0 - 3.0 / 19.0)).abs() < 1e-14);
        assert!((expected_richness(&x, 19.0).unwrap() - 6.0).abs() < 1e-12);
        assert!(expected_richness(&x, 20.0).is_err());
    }
}

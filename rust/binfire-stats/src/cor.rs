//! Correlation between two variables, with tests.

use crate::describe::{mean, rank, Ties};
use crate::dist;

pub struct Correlation {
    pub estimate: f64,
    /// t for Pearson and Spearman, z for Kendall.
    pub statistic: f64,
    /// Two-sided.
    pub p: f64,
    pub n: usize,
}

fn pearson_r(x: &[f64], y: &[f64]) -> f64 {
    let (mx, my) = (mean(x), mean(y));
    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
    for i in 0..x.len() {
        let (dx, dy) = (x[i] - mx, y[i] - my);
        sxy += dx * dy;
        sxx += dx * dx;
        syy += dy * dy;
    }
    sxy / (sxx * syy).sqrt()
}

fn t_test(r: f64, n: usize) -> Correlation {
    let df = n as f64 - 2.0;
    let statistic = r * (df / (1.0 - r * r)).sqrt();
    let p = if n < 3 || r.is_nan() { f64::NAN } else if r.abs() >= 1.0 { 0.0 } else { dist::t::two_sided(statistic, df) };
    Correlation { estimate: r, statistic, p, n }
}

/// Pearson correlation with its t-test (`cor.test(x, y)`). NaN if a variable is constant.
pub fn pearson(x: &[f64], y: &[f64]) -> Correlation {
    assert_eq!(x.len(), y.len());
    t_test(pearson_r(x, y), x.len())
}

/// Spearman rank correlation, tested with the t approximation
/// (`cor.test(x, y, method = "spearman", exact = FALSE)` uses the same idea with a slightly different statistic;
/// R reports S, we report t, the p-values agree).
pub fn spearman(x: &[f64], y: &[f64]) -> Correlation {
    assert_eq!(x.len(), y.len());
    t_test(pearson_r(&rank(x, Ties::Average).ranks, &rank(y, Ties::Average).ranks), x.len())
}

/// Kendall's tau-b with the normal approximation corrected for ties
/// (`cor.test(x, y, method = "kendall", exact = FALSE)`).
pub fn kendall(x: &[f64], y: &[f64]) -> Correlation {
    assert_eq!(x.len(), y.len());
    let n = x.len();
    let mut s = 0.0;
    for i in 0..n {
        for j in (i + 1)..n {
            let sign = (x[i] - x[j]).signum() * (y[i] - y[j]).signum();
            if (x[i] != x[j]) && (y[i] != y[j]) {
                s += sign;
            }
        }
    }
    // Sizes of the groups of tied values in each variable.
    let groups = |v: &[f64]| {
        let mut sorted = v.to_vec();
        sorted.sort_by(|a, b| a.total_cmp(b));
        let mut sizes = Vec::new();
        let mut i = 0;
        while i < n {
            let mut j = i;
            while j + 1 < n && sorted[j + 1] == sorted[i] {
                j += 1;
            }
            sizes.push((j - i + 1) as f64);
            i = j + 1;
        }
        sizes
    };
    let (tx, ty) = (groups(x), groups(y));
    let nf = n as f64;
    let pairs = nf * (nf - 1.0) / 2.0;
    let tied = |t: &[f64]| t.iter().map(|t| t * (t - 1.0) / 2.0).sum::<f64>();
    let estimate = s / ((pairs - tied(&tx)) * (pairs - tied(&ty))).sqrt();
    let v0 = nf * (nf - 1.0) * (2.0 * nf + 5.0);
    let vt = |t: &[f64]| t.iter().map(|t| t * (t - 1.0) * (2.0 * t + 5.0)).sum::<f64>();
    let v1 = |t: &[f64]| t.iter().map(|t| t * (t - 1.0)).sum::<f64>();
    let v2 = |t: &[f64]| t.iter().map(|t| t * (t - 1.0) * (t - 2.0)).sum::<f64>();
    let var = (v0 - vt(&tx) - vt(&ty)) / 18.0
        + v1(&tx) * v1(&ty) / (2.0 * nf * (nf - 1.0))
        + v2(&tx) * v2(&ty) / (9.0 * nf * (nf - 1.0) * (nf - 2.0));
    let statistic = s / var.sqrt();
    Correlation { estimate, statistic, p: 2.0 * dist::normal::sf(statistic.abs(), 0.0, 1.0), n }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn perfect_and_no_relation() {
        let x = [1.0, 2.0, 3.0, 4.0, 5.0];
        let up = [2.0, 4.0, 6.0, 8.0, 10.0];
        assert!((pearson(&x, &up).estimate - 1.0).abs() < 1e-15);
        assert_eq!(pearson(&x, &up).p, 0.0);
        let curve = [1.0, 8.0, 27.0, 64.0, 125.0];
        assert!((spearman(&x, &curve).estimate - 1.0).abs() < 1e-15);
        assert!((kendall(&x, &curve).estimate - 1.0).abs() < 1e-15);
        assert!(pearson(&x, &[3.0; 5]).estimate.is_nan());
    }
}

//! Corrections for testing many hypotheses at once (R's `p.adjust`).

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Method {
    Bonferroni,
    Holm,
    Hochberg,
    /// Benjamini-Hochberg false discovery rate ("fdr" in R)
    BenjaminiHochberg,
    /// Benjamini-Yekutieli, valid under any dependence
    BenjaminiYekutieli,
}

/// Adjusted p-values, in the order given. NaN entries stay NaN and are not counted as tests.
pub fn adjust(p: &[f64], method: Method) -> Vec<f64> {
    let mut order: Vec<usize> = (0..p.len()).filter(|i| !p[*i].is_nan()).collect();
    let n = order.len() as f64;
    let mut out = vec![f64::NAN; p.len()];
    // ascending by p
    order.sort_by(|a, b| p[*a].total_cmp(&p[*b]));
    match method {
        Method::Bonferroni => {
            for i in &order {
                out[*i] = (p[*i] * n).min(1.0);
            }
        }
        Method::Holm => {
            let mut running = 0.0f64;
            for (k, i) in order.iter().enumerate() {
                running = running.max((n - k as f64) * p[*i]);
                out[*i] = running.min(1.0);
            }
        }
        Method::Hochberg | Method::BenjaminiHochberg | Method::BenjaminiYekutieli => {
            let harmonic: f64 = (1..=order.len()).map(|k| 1.0 / k as f64).sum();
            let mut running = f64::INFINITY;
            for (k, i) in order.iter().enumerate().rev() {
                let rank = k as f64 + 1.0;
                let factor = match method {
                    Method::Hochberg => n - rank + 1.0,
                    Method::BenjaminiHochberg => n / rank,
                    _ => harmonic * n / rank,
                };
                running = running.min(factor * p[*i]);
                out[*i] = running.min(1.0);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_values() {
        let p = [0.01, 0.04, 0.03, 0.5];
        assert_eq!(adjust(&p, Method::Bonferroni), vec![0.04, 0.16, 0.12, 1.0]);
        assert_eq!(adjust(&p, Method::Holm), vec![0.04, 0.09, 0.09, 0.5]);
        let bh = adjust(&p, Method::BenjaminiHochberg);
        assert!((bh[0] - 0.04).abs() < 1e-15 && (bh[1] - 0.04 * 4.0 / 3.0).abs() < 1e-15 && (bh[2] - 0.04 * 4.0 / 3.0).abs() < 1e-15 && bh[3] == 0.5);
    }

    #[test]
    fn missing_values_are_not_counted() {
        let out = adjust(&[0.01, f64::NAN, 0.02], Method::Bonferroni);
        assert_eq!((out[0], out[2]), (0.02, 0.04));
        assert!(out[1].is_nan());
    }
}

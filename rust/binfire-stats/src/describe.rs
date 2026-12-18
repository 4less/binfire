//! Describing a list of numbers. Inputs must not contain missing values.

/// Arithmetic mean; NaN for an empty list.
pub fn mean(x: &[f64]) -> f64 {
    x.iter().sum::<f64>() / x.len() as f64
}

/// Sample variance (divides by n - 1); NaN for fewer than two values.
pub fn variance(x: &[f64]) -> f64 {
    if x.len() < 2 {
        return f64::NAN;
    }
    let m = mean(x);
    x.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / (x.len() as f64 - 1.0)
}

pub fn sd(x: &[f64]) -> f64 {
    variance(x).sqrt()
}

pub fn sorted(x: &[f64]) -> Vec<f64> {
    let mut s = x.to_vec();
    s.sort_by(|a, b| a.total_cmp(b));
    s
}

/// Quantile by linear interpolation between order statistics (R's default, type 7).
pub fn quantile(x: &[f64], prob: f64) -> f64 {
    quantile_sorted(&sorted(x), prob)
}

pub fn quantile_sorted(s: &[f64], prob: f64) -> f64 {
    if s.is_empty() || !(0.0..=1.0).contains(&prob) {
        return f64::NAN;
    }
    let h = (s.len() as f64 - 1.0) * prob;
    let lo = h.floor() as usize;
    let hi = (lo + 1).min(s.len() - 1);
    s[lo] + (h - lo as f64) * (s[hi] - s[lo])
}

pub fn median(x: &[f64]) -> f64 {
    quantile(x, 0.5)
}

/// Interquartile range.
pub fn iqr(x: &[f64]) -> f64 {
    let s = sorted(x);
    quantile_sorted(&s, 0.75) - quantile_sorted(&s, 0.25)
}

/// Median absolute deviation, scaled to estimate the standard deviation of normal data (as R's `mad`).
pub fn mad(x: &[f64]) -> f64 {
    let m = median(x);
    1.4826 * median(&x.iter().map(|v| (v - m).abs()).collect::<Vec<_>>())
}

/// What tied values get as their rank.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Ties {
    Average,
    Min,
    Max,
    /// In order of appearance (R's "first").
    First,
    /// Consecutive whole numbers without gaps.
    Dense,
}

pub struct Ranks {
    pub ranks: Vec<f64>,
    /// Sum of t³ - t over the groups of tied values, as the tie corrections of rank tests need it.
    pub tie_sum: f64,
}

/// Ranks starting at 1.
pub fn rank(x: &[f64], ties: Ties) -> Ranks {
    let n = x.len();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|a, b| x[*a].total_cmp(&x[*b]).then(a.cmp(b)));
    let mut ranks = vec![0.0; n];
    let mut tie_sum = 0.0;
    let (mut i, mut dense) = (0, 0.0);
    while i < n {
        let mut j = i;
        while j + 1 < n && x[order[j + 1]] == x[order[i]] {
            j += 1;
        }
        dense += 1.0;
        let t = (j - i + 1) as f64;
        tie_sum += t * t * t - t;
        for (offset, k) in (i..=j).enumerate() {
            ranks[order[k]] = match ties {
                Ties::Average => (i + j) as f64 / 2.0 + 1.0,
                Ties::Min => i as f64 + 1.0,
                Ties::Max => j as f64 + 1.0,
                Ties::First => (i + offset) as f64 + 1.0,
                Ties::Dense => dense,
            };
        }
        i = j + 1;
    }
    Ranks { ranks, tie_sum }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn basics() {
        let x = [2.0, 4.0, 4.0, 4.0, 5.0, 5.0, 7.0, 9.0];
        assert_eq!(mean(&x), 5.0);
        assert!((variance(&x) - 32.0 / 7.0).abs() < 1e-15);
        assert_eq!(median(&x), 4.5);
        assert_eq!(quantile(&x, 0.0), 2.0);
        assert_eq!(quantile(&x, 1.0), 9.0);
        assert!(variance(&[1.0]).is_nan());
    }

    #[test]
    fn rank_rules() {
        let x = [10.0, 20.0, 10.0, 30.0, 20.0, 10.0];
        assert_eq!(rank(&x, Ties::Average).ranks, vec![2.0, 4.5, 2.0, 6.0, 4.5, 2.0]);
        assert_eq!(rank(&x, Ties::Min).ranks, vec![1.0, 4.0, 1.0, 6.0, 4.0, 1.0]);
        assert_eq!(rank(&x, Ties::Max).ranks, vec![3.0, 5.0, 3.0, 6.0, 5.0, 3.0]);
        assert_eq!(rank(&x, Ties::First).ranks, vec![1.0, 4.0, 2.0, 6.0, 5.0, 3.0]);
        assert_eq!(rank(&x, Ties::Dense).ranks, vec![1.0, 2.0, 1.0, 3.0, 2.0, 1.0]);
        // ties of 3 and of 2: (27 - 3) + (8 - 2)
        assert_eq!(rank(&x, Ties::Average).tie_sum, 30.0);
    }
}

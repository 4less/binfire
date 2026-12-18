//! Probability distributions. Each has a density (or probability), the cumulative
//! probability `cdf`, the upper tail `sf` (accurate where 1 - cdf would lose digits)
//! and the quantile function. Parameters follow R (`pnorm`, `pt`, `pgamma(shape, rate)`, ...).

use crate::special::{beta_inc, binomial_term, deviance_term, erfc, gamma_p, gamma_q, ln_beta, poisson_term, solve_increasing, stirling_error};

/// Quantile of a continuous distribution on (lo, ∞) or (-∞, ∞) by bracketing and bisection.
fn quantile_from(cdf: impl Fn(f64) -> f64, p: f64, lower_bound: Option<f64>) -> f64 {
    if !(0.0..=1.0).contains(&p) {
        return f64::NAN;
    }
    if p == 1.0 {
        return f64::INFINITY;
    }
    match lower_bound {
        Some(lo) => {
            if p == 0.0 {
                return lo;
            }
            let mut hi = lo + 1.0;
            while cdf(hi) < p && hi < 1e300 {
                hi = lo + (hi - lo) * 2.0;
            }
            solve_increasing(cdf, p, lo, hi)
        }
        None => {
            if p == 0.0 {
                return f64::NEG_INFINITY;
            }
            let (mut lo, mut hi) = (-1.0, 1.0);
            while cdf(lo) > p && lo > -1e300 {
                lo *= 2.0;
            }
            while cdf(hi) < p && hi < 1e300 {
                hi *= 2.0;
            }
            solve_increasing(cdf, p, lo, hi)
        }
    }
}

/// Smallest k >= 0 with cdf(k) >= p, for a distribution on 0, 1, 2, ... (up to `max`, if any).
fn discrete_quantile(cdf: impl Fn(u64) -> f64, p: f64, max: Option<u64>) -> u64 {
    // R allows for rounding in p; without this, quantile(cdf(k)) could come out as k + 1.
    let p = p * (1.0 - 64.0 * f64::EPSILON);
    let mut hi = 1u64;
    let limit = max.unwrap_or(u64::MAX / 4);
    while hi < limit && cdf(hi) < p {
        hi *= 2;
    }
    let (mut lo, mut hi) = (0u64, hi.min(limit));
    if cdf(lo) >= p {
        return 0;
    }
    // invariant: cdf(lo) < p <= cdf(hi)
    while hi - lo > 1 {
        let mid = lo + (hi - lo) / 2;
        if cdf(mid) < p {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    hi
}

pub mod normal {
    use super::*;
    pub fn pdf(x: f64, mean: f64, sd: f64) -> f64 {
        let z = (x - mean) / sd;
        (-0.5 * z * z).exp() / (sd * (2.0 * std::f64::consts::PI).sqrt())
    }
    pub fn cdf(x: f64, mean: f64, sd: f64) -> f64 {
        0.5 * erfc(-(x - mean) / (sd * std::f64::consts::SQRT_2))
    }
    pub fn sf(x: f64, mean: f64, sd: f64) -> f64 {
        0.5 * erfc((x - mean) / (sd * std::f64::consts::SQRT_2))
    }
    pub fn quantile(p: f64, mean: f64, sd: f64) -> f64 {
        // The lower half is solved directly; the upper half by symmetry, which keeps the tails accurate.
        let z = if p == 0.5 {
            0.0
        } else if p < 0.5 {
            quantile_from(|x| cdf(x, 0.0, 1.0), p, None)
        } else {
            -quantile_from(|x| cdf(x, 0.0, 1.0), 1.0 - p, None)
        };
        mean + sd * z
    }
}

pub mod t {
    use super::*;
    pub fn pdf(x: f64, df: f64) -> f64 {
        let t = -deviance_term(0.5 * df, 0.5 * (df + 1.0)) + stirling_error(0.5 * (df + 1.0)) - stirling_error(0.5 * df);
        let x2n = x * x / df;
        (t - 0.5 * df * x2n.ln_1p()).exp() / ((2.0 * std::f64::consts::PI).sqrt() * (1.0 + x2n).sqrt())
    }
    /// Probability of a value below -|x|.
    fn tail(x: f64, df: f64) -> f64 {
        0.5 * beta_inc(0.5 * df, 0.5, df / (df + x * x))
    }
    pub fn cdf(x: f64, df: f64) -> f64 {
        if x <= 0.0 { tail(x, df) } else { 1.0 - tail(x, df) }
    }
    pub fn sf(x: f64, df: f64) -> f64 {
        cdf(-x, df)
    }
    /// P(|T| >= |x|)
    pub fn two_sided(x: f64, df: f64) -> f64 {
        2.0 * tail(x, df)
    }
    pub fn quantile(p: f64, df: f64) -> f64 {
        if p == 0.5 {
            0.0
        } else if p < 0.5 {
            quantile_from(|x| cdf(x, df), p, None)
        } else {
            -quantile_from(|x| cdf(x, df), 1.0 - p, None)
        }
    }
}

pub mod chi2 {
    use super::*;
    pub fn pdf(x: f64, df: f64) -> f64 {
        super::gamma::pdf(x, 0.5 * df, 0.5)
    }
    pub fn cdf(x: f64, df: f64) -> f64 {
        gamma_p(0.5 * df, 0.5 * x)
    }
    pub fn sf(x: f64, df: f64) -> f64 {
        gamma_q(0.5 * df, 0.5 * x)
    }
    pub fn quantile(p: f64, df: f64) -> f64 {
        quantile_from(|x| cdf(x, df), p, Some(0.0))
    }
}

pub mod f {
    use super::*;
    pub fn pdf(x: f64, d1: f64, d2: f64) -> f64 {
        if x <= 0.0 {
            return 0.0;
        }
        let scale = 1.0 / (d2 + x * d1);
        let (q, p) = (d2 * scale, x * d1 * scale);
        if d1 >= 2.0 {
            d1 * q / 2.0 * binomial_term((d1 - 2.0) / 2.0, (d1 + d2 - 2.0) / 2.0, p, q)
        } else {
            d1 * d1 * q / (2.0 * p * (d1 + d2)) * binomial_term(d1 / 2.0, (d1 + d2) / 2.0, p, q)
        }
    }
    pub fn cdf(x: f64, d1: f64, d2: f64) -> f64 {
        if x <= 0.0 { 0.0 } else { beta_inc(0.5 * d1, 0.5 * d2, d1 * x / (d1 * x + d2)) }
    }
    pub fn sf(x: f64, d1: f64, d2: f64) -> f64 {
        if x <= 0.0 { 1.0 } else { beta_inc(0.5 * d2, 0.5 * d1, d2 / (d2 + d1 * x)) }
    }
    pub fn quantile(p: f64, d1: f64, d2: f64) -> f64 {
        quantile_from(|x| cdf(x, d1, d2), p, Some(0.0))
    }
}

pub mod beta {
    use super::*;
    pub fn pdf(x: f64, a: f64, b: f64) -> f64 {
        if !(0.0..=1.0).contains(&x) {
            return 0.0;
        }
        if a < 1.0 || b < 1.0 {
            return ((a - 1.0) * x.ln() + (b - 1.0) * (-x).ln_1p() - ln_beta(a, b)).exp();
        }
        (a + b - 1.0) * binomial_term(a - 1.0, a + b - 2.0, x, 1.0 - x)
    }
    pub fn cdf(x: f64, a: f64, b: f64) -> f64 {
        beta_inc(a, b, x)
    }
    pub fn sf(x: f64, a: f64, b: f64) -> f64 {
        beta_inc(b, a, 1.0 - x)
    }
    pub fn quantile(p: f64, a: f64, b: f64) -> f64 {
        if !(0.0..=1.0).contains(&p) {
            return f64::NAN;
        }
        solve_increasing(|x| cdf(x, a, b), p, 0.0, 1.0)
    }
}

/// Gamma distribution with `shape` and `rate` (mean = shape / rate).
pub mod gamma {
    use super::*;
    pub fn pdf(x: f64, shape: f64, rate: f64) -> f64 {
        if x <= 0.0 {
            return 0.0;
        }
        if shape < 1.0 {
            poisson_term(shape, rate * x) * shape / x
        } else {
            poisson_term(shape - 1.0, rate * x) * rate
        }
    }
    pub fn cdf(x: f64, shape: f64, rate: f64) -> f64 {
        gamma_p(shape, rate * x)
    }
    pub fn sf(x: f64, shape: f64, rate: f64) -> f64 {
        gamma_q(shape, rate * x)
    }
    pub fn quantile(p: f64, shape: f64, rate: f64) -> f64 {
        quantile_from(|x| cdf(x, shape, rate), p, Some(0.0))
    }
}

/// Number of successes in `n` trials with success probability `prob`.
pub mod binomial {
    use super::*;
    pub fn pmf(k: u64, n: u64, prob: f64) -> f64 {
        if k > n {
            return 0.0;
        }
        binomial_term(k as f64, n as f64, prob, 1.0 - prob)
    }
    /// P(X <= k)
    pub fn cdf(k: u64, n: u64, prob: f64) -> f64 {
        if k >= n { 1.0 } else { beta_inc((n - k) as f64, k as f64 + 1.0, 1.0 - prob) }
    }
    /// P(X > k)
    pub fn sf(k: u64, n: u64, prob: f64) -> f64 {
        if k >= n { 0.0 } else { beta_inc(k as f64 + 1.0, (n - k) as f64, prob) }
    }
    pub fn quantile(p: f64, n: u64, prob: f64) -> u64 {
        discrete_quantile(|k| cdf(k, n, prob), p, Some(n))
    }
}

pub mod poisson {
    use super::*;
    pub fn pmf(k: u64, mean: f64) -> f64 {
        poisson_term(k as f64, mean)
    }
    pub fn cdf(k: u64, mean: f64) -> f64 {
        gamma_q(k as f64 + 1.0, mean)
    }
    pub fn sf(k: u64, mean: f64) -> f64 {
        gamma_p(k as f64 + 1.0, mean)
    }
    pub fn quantile(p: f64, mean: f64) -> u64 {
        discrete_quantile(|k| cdf(k, mean), p, None)
    }
}

/// Number of failures before `size` successes, each with probability `prob`
/// (R's `dnbinom(x, size, prob)`; `size` need not be whole). With a mean: prob = size / (size + mean).
pub mod negative_binomial {
    use super::*;
    pub fn prob_from_mean(size: f64, mean: f64) -> f64 {
        size / (size + mean)
    }
    pub fn pmf(k: u64, size: f64, prob: f64) -> f64 {
        if k == 0 {
            return prob.powf(size);
        }
        let k = k as f64;
        size / (size + k) * binomial_term(size, k + size, prob, 1.0 - prob)
    }
    pub fn cdf(k: u64, size: f64, prob: f64) -> f64 {
        beta_inc(size, k as f64 + 1.0, prob)
    }
    pub fn sf(k: u64, size: f64, prob: f64) -> f64 {
        beta_inc(k as f64 + 1.0, size, 1.0 - prob)
    }
    pub fn quantile(p: f64, size: f64, prob: f64) -> u64 {
        discrete_quantile(|k| cdf(k, size, prob), p, None)
    }
}

/// Number of white balls among `draws` taken without replacement from `white` white and `black` black balls
/// (R's `dhyper(x, m, n, k)`).
pub mod hypergeometric {
    use super::*;
    pub fn support(white: u64, black: u64, draws: u64) -> (u64, u64) {
        (draws.saturating_sub(black), draws.min(white))
    }
    pub fn pmf(k: u64, white: u64, black: u64, draws: u64) -> f64 {
        let (lo, hi) = support(white, black, draws);
        if k < lo || k > hi {
            return 0.0;
        }
        let (w, b, n, x) = (white as f64, black as f64, draws as f64, k as f64);
        if n == 0.0 {
            return 1.0;
        }
        let p = n / (w + b);
        binomial_term(x, w, p, 1.0 - p) * binomial_term(n - x, b, p, 1.0 - p) / binomial_term(n, w + b, p, 1.0 - p)
    }
    pub fn cdf(k: u64, white: u64, black: u64, draws: u64) -> f64 {
        let (lo, hi) = support(white, black, draws);
        if k >= hi {
            return 1.0;
        }
        (lo..=k).map(|i| pmf(i, white, black, draws)).sum::<f64>().min(1.0)
    }
    pub fn sf(k: u64, white: u64, black: u64, draws: u64) -> f64 {
        let (_, hi) = support(white, black, draws);
        ((k + 1)..=hi).map(|i| pmf(i, white, black, draws)).sum::<f64>().min(1.0)
    }
    pub fn quantile(p: f64, white: u64, black: u64, draws: u64) -> u64 {
        let (_, hi) = support(white, black, draws);
        discrete_quantile(|k| cdf(k, white, black, draws), p, Some(hi))
    }
}

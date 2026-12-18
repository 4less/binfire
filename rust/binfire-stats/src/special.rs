//! Special functions that the distributions are built on.

const EPS: f64 = 1e-16;
const TINY: f64 = 1e-300;

const LN_SQRT_2PI: f64 = 0.918_938_533_204_672_8;

/// The part of ln Γ(x) that Stirling's formula misses:
/// ln Γ(x) - ((x - ½) ln x - x + ln √(2π)), for x >= 15.
fn stirling_rest(x: f64) -> f64 {
    const S: [f64; 7] = [1.0 / 12.0, 1.0 / 360.0, 1.0 / 1260.0, 1.0 / 1680.0, 1.0 / 1188.0, 691.0 / 360_360.0, 1.0 / 156.0];
    let xx = x * x;
    (S[0] - (S[1] - (S[2] - (S[3] - (S[4] - (S[5] - S[6] / xx) / xx) / xx) / xx) / xx) / xx) / x
}

/// Natural logarithm of the gamma function, for x > 0 (and by reflection for negative non-integers).
/// Stirling's series; small x is first moved up with Γ(x + 1) = x Γ(x).
pub fn ln_gamma(x: f64) -> f64 {
    if x < 0.5 {
        return (std::f64::consts::PI / (std::f64::consts::PI * x).sin().abs()).ln() - ln_gamma(1.0 - x);
    }
    if x == 1.0 || x == 2.0 {
        return 0.0;
    }
    let (mut y, mut product) = (x, 1.0);
    while y < 15.0 {
        product *= y;
        y += 1.0;
    }
    (y - 0.5) * y.ln() - y + LN_SQRT_2PI + stirling_rest(y) - product.ln()
}

/// ln n! - ln(√(2πn) (n/e)^n): the error of Stirling's formula (Loader 2000).
pub fn stirling_error(n: f64) -> f64 {
    if n >= 15.0 {
        stirling_rest(n)
    } else {
        ln_gamma(n + 1.0) - (n + 0.5) * n.ln() + n - LN_SQRT_2PI
    }
}

/// x ln(x / np) + np - x, accurate when x is close to np (Loader 2000).
pub fn deviance_term(x: f64, np: f64) -> f64 {
    if (x - np).abs() < 0.1 * (x + np) {
        let v = (x - np) / (x + np);
        let mut s = (x - np) * v;
        let mut ej = 2.0 * x * v;
        for j in 1..1000 {
            ej *= v * v;
            let next = s + ej / (2 * j + 1) as f64;
            if next == s {
                return next;
            }
            s = next;
        }
        return s;
    }
    x * (x / np).ln() + np - x
}

/// Binomial probability of x successes in n trials (neither need be whole), with q = 1 - p
/// given separately so that it stays accurate when p is close to 1. Loader's saddle-point form, as R uses.
pub fn binomial_term(x: f64, n: f64, p: f64, q: f64) -> f64 {
    if p <= 0.0 {
        return if x == 0.0 { 1.0 } else { 0.0 };
    }
    if q <= 0.0 {
        return if x == n { 1.0 } else { 0.0 };
    }
    if x == 0.0 {
        if n == 0.0 {
            return 1.0;
        }
        return (if p < 0.1 { -deviance_term(n, n * q) - n * p } else { n * q.ln() }).exp();
    }
    if x == n {
        return (if q < 0.1 { -deviance_term(n, n * p) - n * q } else { n * p.ln() }).exp();
    }
    if x < 0.0 || x > n {
        return 0.0;
    }
    let lc = stirling_error(n) - stirling_error(x) - stirling_error(n - x) - deviance_term(x, n * p) - deviance_term(n - x, n * q);
    let lf = (2.0 * std::f64::consts::PI).ln() + x.ln() + (-x / n).ln_1p();
    (lc - 0.5 * lf).exp()
}

/// Poisson probability of x (need not be whole) for the given mean, in the same form.
pub fn poisson_term(x: f64, mean: f64) -> f64 {
    if mean <= 0.0 {
        return if x == 0.0 { 1.0 } else { 0.0 };
    }
    if x == 0.0 {
        return (-mean).exp();
    }
    if x < 0.0 {
        return 0.0;
    }
    (-stirling_error(x) - deviance_term(x, mean)).exp() / (2.0 * std::f64::consts::PI * x).sqrt()
}

/// ln of the beta function. Large arguments use Stirling corrections, which avoids the cancellation in
/// ln Γ(a) + ln Γ(b) - ln Γ(a + b) (as R's `lbeta`).
pub fn ln_beta(a: f64, b: f64) -> f64 {
    let (p, q) = (a.min(b), a.max(b));
    if p >= 15.0 {
        let corr = stirling_rest(p) + stirling_rest(q) - stirling_rest(p + q);
        -0.5 * q.ln() + LN_SQRT_2PI + corr + (p - 0.5) * (p / (p + q)).ln() + q * (-p / (p + q)).ln_1p()
    } else if q >= 15.0 {
        let corr = stirling_rest(q) - stirling_rest(p + q);
        ln_gamma(p) + corr + p - p * (p + q).ln() + (q - 0.5) * (-p / (p + q)).ln_1p()
    } else {
        ln_gamma(p) + ln_gamma(q) - ln_gamma(p + q)
    }
}

/// ln of "n choose k".
pub fn ln_choose(n: f64, k: f64) -> f64 {
    if k < 0.0 || k > n {
        return f64::NEG_INFINITY;
    }
    ln_gamma(n + 1.0) - ln_gamma(k + 1.0) - ln_gamma(n - k + 1.0)
}

fn gamma_series(a: f64, x: f64) -> f64 {
    let mut term = 1.0 / a;
    let mut sum = term;
    for n in 1..100_000 {
        term *= x / (a + n as f64);
        sum += term;
        if term.abs() < sum.abs() * EPS {
            break;
        }
    }
    sum * (a * poisson_term(a, x))
}

fn gamma_fraction(a: f64, x: f64) -> f64 {
    // modified Lentz
    let mut b = x + 1.0 - a;
    let mut c = 1.0 / TINY;
    let mut d = 1.0 / b;
    let mut h = d;
    for i in 1..100_000 {
        let an = -(i as f64) * (i as f64 - a);
        b += 2.0;
        d = an * d + b;
        if d.abs() < TINY {
            d = TINY;
        }
        c = b + an / c;
        if c.abs() < TINY {
            c = TINY;
        }
        d = 1.0 / d;
        let delta = d * c;
        h *= delta;
        if (delta - 1.0).abs() < EPS {
            break;
        }
    }
    (a * poisson_term(a, x)) * h
}

/// Regularized lower incomplete gamma function P(a, x).
pub fn gamma_p(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        0.0
    } else if x < a + 1.0 {
        gamma_series(a, x)
    } else {
        1.0 - gamma_fraction(a, x)
    }
}

/// Regularized upper incomplete gamma function Q(a, x) = 1 - P(a, x), accurate in the upper tail.
pub fn gamma_q(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        1.0
    } else if x < a + 1.0 {
        1.0 - gamma_series(a, x)
    } else {
        gamma_fraction(a, x)
    }
}

fn beta_fraction(a: f64, b: f64, x: f64) -> f64 {
    let (qab, qap, qam) = (a + b, a + 1.0, a - 1.0);
    let mut c = 1.0;
    let mut d = 1.0 - qab * x / qap;
    if d.abs() < TINY {
        d = TINY;
    }
    d = 1.0 / d;
    let mut h = d;
    for m in 1..100_000 {
        let m = m as f64;
        let m2 = 2.0 * m;
        let mut step = |aa: f64, h: &mut f64| {
            d = 1.0 + aa * d;
            if d.abs() < TINY {
                d = TINY;
            }
            c = 1.0 + aa / c;
            if c.abs() < TINY {
                c = TINY;
            }
            d = 1.0 / d;
            let delta = d * c;
            *h *= delta;
            delta
        };
        step(m * (b - m) * x / ((qam + m2) * (a + m2)), &mut h);
        let delta = step(-(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)), &mut h);
        if (delta - 1.0).abs() < EPS {
            break;
        }
    }
    h
}

/// Regularized incomplete beta function I_x(a, b).
pub fn beta_inc(a: f64, b: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    // x^a (1 - x)^b / B(a, b)
    let front = a * b / (a + b) * binomial_term(a, a + b, x, 1.0 - x);
    if x < (a + 1.0) / (a + b + 2.0) {
        front * beta_fraction(a, b, x) / a
    } else {
        1.0 - front * beta_fraction(b, a, 1.0 - x) / b
    }
}

/// Complementary error function.
pub fn erfc(x: f64) -> f64 {
    if x >= 0.0 {
        gamma_q(0.5, x * x)
    } else {
        1.0 + gamma_p(0.5, x * x)
    }
}

/// Error function.
pub fn erf(x: f64) -> f64 {
    if x >= 0.0 {
        gamma_p(0.5, x * x)
    } else {
        -gamma_p(0.5, x * x)
    }
}

/// Finds x in [lo, hi] with f(x) = target for an increasing f, by bisection down to the last digits.
pub fn solve_increasing(f: impl Fn(f64) -> f64, target: f64, mut lo: f64, mut hi: f64) -> f64 {
    // Halving reaches the last digit of any number within 2,200 steps (tiny quantiles need many).
    for _ in 0..2200 {
        let mid = 0.5 * (lo + hi);
        if mid <= lo || mid >= hi {
            break;
        }
        if f(mid) < target {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gamma_of_integers_and_halves() {
        assert!(ln_gamma(1.0).abs() < 1e-14);
        assert!(ln_gamma(2.0).abs() < 1e-14);
        assert!((ln_gamma(5.0) - 24f64.ln()).abs() < 1e-13);
        assert!((ln_gamma(0.5) - std::f64::consts::PI.sqrt().ln()).abs() < 1e-14);
    }

    #[test]
    fn incomplete_functions_add_up() {
        for (a, x) in [(0.5, 0.1), (3.0, 2.0), (10.0, 30.0), (100.0, 90.0)] {
            assert!((gamma_p(a, x) + gamma_q(a, x) - 1.0).abs() < 1e-14);
        }
        for (a, b, x) in [(2.0, 3.0, 0.3), (0.5, 0.5, 0.9), (20.0, 4.0, 0.7)] {
            assert!((beta_inc(a, b, x) + beta_inc(b, a, 1.0 - x) - 1.0).abs() < 1e-13);
        }
        // I_x(1, 1) = x
        assert!((beta_inc(1.0, 1.0, 0.37) - 0.37).abs() < 1e-14);
    }

    #[test]
    fn error_function() {
        assert!((erf(0.0)).abs() < 1e-15);
        assert!((erf(1.0) - 0.842_700_792_949_714_9).abs() < 1e-14);
        assert!((erfc(-1.0) + erfc(1.0) - 2.0).abs() < 1e-14);
    }
}

/// Digamma function ψ(x) = d/dx ln Γ(x), for x > 0.
pub fn digamma(x: f64) -> f64 {
    let (mut y, mut shift) = (x, 0.0);
    while y < 15.0 {
        shift -= 1.0 / y;
        y += 1.0;
    }
    let i2 = 1.0 / (y * y);
    shift + y.ln() - 0.5 / y
        - i2 * (1.0 / 12.0 - i2 * (1.0 / 120.0 - i2 * (1.0 / 252.0 - i2 * (1.0 / 240.0 - i2 * (1.0 / 132.0 - i2 * (691.0 / 32760.0 - i2 / 12.0))))))
}

/// Trigamma function ψ'(x), for x > 0.
pub fn trigamma(x: f64) -> f64 {
    let (mut y, mut shift) = (x, 0.0);
    while y < 15.0 {
        shift += 1.0 / (y * y);
        y += 1.0;
    }
    let i2 = 1.0 / (y * y);
    shift + 1.0 / y + 0.5 * i2
        + i2 / y * (1.0 / 6.0 - i2 * (1.0 / 30.0 - i2 * (1.0 / 42.0 - i2 * (1.0 / 30.0 - i2 * (5.0 / 66.0 - i2 * (691.0 / 2730.0 - i2 * 7.0 / 6.0))))))
}

#[cfg(test)]
mod more_tests {
    use super::*;

    #[test]
    fn digamma_and_trigamma() {
        let euler = 0.577_215_664_901_532_9;
        assert!((digamma(1.0) + euler).abs() < 1e-14);
        assert!((digamma(0.5) + euler + 2.0 * 2f64.ln()).abs() < 1e-14);
        assert!((trigamma(1.0) - std::f64::consts::PI.powi(2) / 6.0).abs() < 1e-14);
        assert!((trigamma(0.5) - std::f64::consts::PI.powi(2) / 2.0).abs() < 1e-13);
        // ψ(x + 1) = ψ(x) + 1/x
        assert!((digamma(40.3) - digamma(39.3) - 1.0 / 39.3).abs() < 1e-14);
    }
}

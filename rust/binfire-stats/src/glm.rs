//! Generalized linear models by iteratively reweighted least squares (R's `glm`, `MASS::glm.nb`).

use crate::dist;
use crate::error::{Result, StatError};
use crate::linalg::{self, Matrix};
use crate::special::{digamma, ln_gamma, trigamma};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Family {
    /// Yes/no outcomes (0 or 1, or a share between them) with the logit link: logistic regression.
    Binomial,
    /// Counts with the log link.
    Poisson,
    /// Counts with more spread than Poisson: variance = mean + mean² / theta. Log link.
    NegativeBinomial(f64),
}

impl Family {
    fn mean(&self, eta: f64) -> f64 {
        match self {
            Family::Binomial => {
                // Bounded as in R, so that weights never become exactly zero.
                let eta = eta.clamp(-36.04365338911715, 36.04365338911715);
                1.0 / (1.0 + (-eta).exp())
            }
            _ => eta.exp().max(f64::EPSILON),
        }
    }

    fn link(&self, mu: f64) -> f64 {
        match self {
            Family::Binomial => (mu / (1.0 - mu)).ln(),
            _ => mu.ln(),
        }
    }

    /// (weight, d eta / d mu) at a mean.
    fn working(&self, mu: f64) -> (f64, f64) {
        match self {
            Family::Binomial => (mu * (1.0 - mu), 1.0 / (mu * (1.0 - mu))),
            Family::Poisson => (mu, 1.0 / mu),
            Family::NegativeBinomial(theta) => (mu / (1.0 + mu / theta), 1.0 / mu),
        }
    }

    fn start(&self, y: f64) -> f64 {
        match self {
            Family::Binomial => (y + 0.5) / 2.0,
            Family::Poisson => y + 0.1,
            Family::NegativeBinomial(_) => y + if y == 0.0 { 1.0 / 6.0 } else { 0.0 },
        }
    }

    fn unit_deviance(&self, y: f64, mu: f64) -> f64 {
        let ylogy = |y: f64, mu: f64| if y == 0.0 { 0.0 } else { y * (y / mu).ln() };
        match self {
            Family::Binomial => 2.0 * (ylogy(y, mu) + ylogy(1.0 - y, 1.0 - mu)),
            Family::Poisson => 2.0 * (ylogy(y, mu) - (y - mu)),
            Family::NegativeBinomial(theta) => 2.0 * (ylogy(y, mu) - (y + theta) * ((y + theta) / (mu + theta)).ln()),
        }
    }

    fn log_likelihood(&self, y: f64, mu: f64) -> f64 {
        match self {
            Family::Binomial => y * mu.ln() + (1.0 - y) * (1.0 - mu).ln(),
            Family::Poisson => y * mu.ln() - mu - ln_gamma(y + 1.0),
            Family::NegativeBinomial(theta) => {
                ln_gamma(theta + y) - ln_gamma(*theta) - ln_gamma(y + 1.0) + theta * theta.ln() + y * mu.max(f64::MIN_POSITIVE).ln() - (theta + y) * (theta + mu).ln()
            }
        }
    }

    fn check(&self, y: &[f64]) -> Result<()> {
        let ok = match self {
            Family::Binomial => y.iter().all(|v| (0.0..=1.0).contains(v)),
            _ => y.iter().all(|v| *v >= 0.0),
        };
        if ok {
            Ok(())
        } else {
            Err(StatError::Invalid(match self {
                Family::Binomial => "A logistic model needs outcomes between 0 and 1.".into(),
                _ => "A count model needs outcomes that are not negative.".into(),
            }))
        }
    }
}

pub struct Glm {
    pub family: Family,
    /// One per column of the model matrix; NaN for columns left out as redundant.
    pub coefficients: Vec<f64>,
    pub std_errors: Vec<f64>,
    pub z: Vec<f64>,
    pub p: Vec<f64>,
    /// Fitted means.
    pub fitted: Vec<f64>,
    pub deviance: f64,
    /// Deviance of the model with the intercept (and offset) alone.
    pub null_deviance: f64,
    pub df_residual: f64,
    pub df_null: f64,
    pub log_likelihood: f64,
    pub aic: f64,
    pub rank: usize,
    pub iterations: usize,
    pub converged: bool,
    /// A logistic model that predicts some outcomes perfectly: its coefficients run off to infinity
    /// and their standard errors and Wald tests mean nothing. Use the likelihood-ratio test.
    pub separated: bool,
}

pub struct Options<'a> {
    /// Added to the linear predictor with a fixed coefficient of 1, e.g. log(sequencing depth).
    pub offset: Option<&'a [f64]>,
    pub intercept: bool,
    pub max_iterations: usize,
    /// Stops when the deviance changes by less than this share (R uses 1e-8).
    pub tolerance: f64,
}

impl Default for Options<'_> {
    fn default() -> Self {
        Options { offset: None, intercept: true, max_iterations: 100, tolerance: 1e-13 }
    }
}

struct Core {
    coefficients: Vec<f64>,
    mu: Vec<f64>,
    deviance: f64,
    qr: linalg::Qr,
    iterations: usize,
    converged: bool,
}

fn irls(x: &Matrix, y: &[f64], family: Family, offset: &[f64], options: &Options) -> Result<Core> {
    let (n, p) = (x.rows, x.cols);
    let mut mu: Vec<f64> = y.iter().map(|v| family.start(*v)).collect();
    let mut eta: Vec<f64> = mu.iter().map(|m| family.link(*m)).collect();
    let deviance_of = |mu: &[f64]| y.iter().zip(mu).map(|(y, m)| family.unit_deviance(*y, *m)).sum::<f64>();
    let mut deviance = deviance_of(&mu);
    let mut coefficients = vec![0.0; p];
    let mut last: Option<linalg::Qr> = None;
    let (mut converged, mut iterations) = (false, 0);
    for iteration in 1..=options.max_iterations {
        iterations = iteration;
        let mut xw = x.clone();
        let mut zw = vec![0.0; n];
        for i in 0..n {
            let (w, slope) = family.working(mu[i]);
            let root = w.sqrt();
            for j in 0..p {
                xw.data[i * p + j] *= root;
            }
            zw[i] = root * (eta[i] - offset[i] + (y[i] - mu[i]) * slope);
        }
        let d = linalg::qr(&xw);
        let mut next = d.solve(&zw);
        let predict = |b: &[f64]| -> (Vec<f64>, Vec<f64>) {
            let eta: Vec<f64> = (0..n).map(|i| offset[i] + (0..p).filter(|j| !b[*j].is_nan()).map(|j| x.at(i, j) * b[j]).sum::<f64>()).collect();
            let mu = eta.iter().map(|e| family.mean(*e)).collect();
            (eta, mu)
        };
        let (mut new_eta, mut new_mu) = predict(&next);
        let mut new_deviance = deviance_of(&new_mu);
        // Halve steps that make the fit worse or not finite.
        let mut halvings = 0;
        while (!new_deviance.is_finite() || (iteration > 1 && new_deviance > deviance * (1.0 + 1e-7) + 1e-9)) && halvings < 30 {
            for j in 0..p {
                if !next[j].is_nan() {
                    next[j] = 0.5 * (next[j] + coefficients[j]);
                }
            }
            (new_eta, new_mu) = predict(&next);
            new_deviance = deviance_of(&new_mu);
            halvings += 1;
        }
        if !new_deviance.is_finite() {
            return Err(StatError::NotConverged("The model could not be fitted to these data.".into()));
        }
        let change = (new_deviance - deviance).abs() / (new_deviance.abs() + 0.1);
        coefficients = next;
        eta = new_eta;
        mu = new_mu;
        deviance = new_deviance;
        last = Some(d);
        if change < options.tolerance {
            converged = true;
            break;
        }
    }
    Ok(Core { coefficients, mu, deviance, qr: last.expect("at least one iteration"), iterations, converged })
}

/// Fits a generalized linear model. `x` is the model matrix (with its intercept column if there is one).
pub fn fit(x: &Matrix, y: &[f64], family: Family, options: &Options) -> Result<Glm> {
    let (n, p) = (x.rows, x.cols);
    if y.len() != n || options.offset.is_some_and(|o| o.len() != n) {
        return Err(StatError::SizeMismatch("Outcome, offset and model matrix need the same number of observations.".into()));
    }
    family.check(y)?;
    let zero = vec![0.0; n];
    let offset = options.offset.unwrap_or(&zero);
    let core = irls(x, y, family, offset, options)?;
    let rank = core.qr.rank;

    // Null model: the intercept alone (with the offset), or nothing.
    let null_deviance = if options.intercept {
        let ones = Matrix::from_columns(&[vec![1.0; n]]);
        irls(&ones, y, family, offset, options)?.deviance
    } else {
        y.iter().zip(offset).map(|(y, o)| family.unit_deviance(*y, family.mean(*o))).sum()
    };

    let inverse = core.qr.xtx_inverse();
    let mut std_errors = vec![f64::NAN; p];
    for k in 0..rank {
        std_errors[core.qr.pivot[k]] = inverse.at(k, k).sqrt();
    }
    let z: Vec<f64> = core.coefficients.iter().zip(&std_errors).map(|(b, s)| b / s).collect();
    let p_values = z.iter().map(|z| if z.is_nan() { f64::NAN } else { 2.0 * dist::normal::sf(z.abs(), 0.0, 1.0) }).collect();
    let log_likelihood: f64 = y.iter().zip(&core.mu).map(|(y, m)| family.log_likelihood(*y, *m)).sum();
    let extra = matches!(family, Family::NegativeBinomial(_)) as usize; // theta counts as a parameter in glm.nb
    let separated = family == Family::Binomial && core.mu.iter().any(|m| *m < 1e-8 || *m > 1.0 - 1e-8);
    Ok(Glm {
        family,
        coefficients: core.coefficients,
        std_errors,
        z,
        p: p_values,
        fitted: core.mu,
        deviance: core.deviance,
        null_deviance,
        df_residual: (n - rank) as f64,
        df_null: (n - options.intercept as usize) as f64,
        log_likelihood,
        aic: -2.0 * log_likelihood + 2.0 * (rank + extra) as f64,
        rank,
        iterations: core.iterations,
        converged: core.converged,
        separated,
    })
}

pub struct LikelihoodRatio {
    /// Twice the gain in log-likelihood.
    pub statistic: f64,
    pub df: f64,
    pub p: f64,
}

/// Likelihood-ratio test of a model against a smaller model nested in it (`anova(small, large, test = "Chisq")`).
pub fn compare(small: &Glm, large: &Glm) -> Result<LikelihoodRatio> {
    let df = small.df_residual - large.df_residual;
    if df <= 0.0 {
        return Err(StatError::Invalid("The second model must have more terms than the first.".into()));
    }
    let statistic = (2.0 * (large.log_likelihood - small.log_likelihood)).max(0.0);
    Ok(LikelihoodRatio { statistic, df, p: dist::chi2::sf(statistic, df) })
}

/// Maximum-likelihood theta of a negative binomial for given means (`MASS::theta.ml`).
pub fn theta_ml(y: &[f64], mu: &[f64]) -> Result<f64> {
    let n = y.len() as f64;
    let mut theta = n / y.iter().zip(mu).map(|(y, m)| (y / m - 1.0).powi(2)).sum::<f64>();
    for _ in 0..200 {
        theta = theta.abs();
        let score: f64 = y.iter().zip(mu).map(|(y, m)| digamma(theta + y) - digamma(theta) + theta.ln() + 1.0 - (theta + m).ln() - (y + theta) / (m + theta)).sum();
        let info: f64 = y.iter().zip(mu).map(|(y, m)| -trigamma(theta + y) + trigamma(theta) - 1.0 / theta + 2.0 / (m + theta) - (y + theta) / (m + theta).powi(2)).sum();
        let step = score / info;
        theta += step;
        if !theta.is_finite() {
            break;
        }
        if step.abs() < 1e-10 * theta.abs().max(1.0) {
            return Ok(theta.abs());
        }
    }
    Err(StatError::NotConverged("The spread of the counts could not be estimated; they may not be more variable than Poisson counts.".into()))
}

pub struct NegativeBinomial {
    pub model: Glm,
    pub theta: f64,
}

/// Negative binomial model with theta estimated from the data (`MASS::glm.nb`).
pub fn fit_negative_binomial(x: &Matrix, y: &[f64], options: &Options) -> Result<NegativeBinomial> {
    let mut model = fit(x, y, Family::Poisson, options)?;
    let mut theta = theta_ml(y, &model.fitted)?;
    let mut last = f64::NEG_INFINITY;
    for _ in 0..100 {
        model = fit(x, y, Family::NegativeBinomial(theta), options)?;
        let next = theta_ml(y, &model.fitted)?;
        let ll: f64 = y.iter().zip(&model.fitted).map(|(y, m)| Family::NegativeBinomial(next).log_likelihood(*y, *m)).sum();
        let settled = (next - theta).abs() < 1e-9 * theta && (ll - last).abs() < 1e-9 * ll.abs().max(1.0);
        theta = next;
        last = ll;
        if settled {
            model = fit(x, y, Family::NegativeBinomial(theta), options)?;
            return Ok(NegativeBinomial { model, theta });
        }
    }
    Err(StatError::NotConverged("The negative binomial model did not settle.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intercept_only_models_give_the_mean() {
        let ones = Matrix::from_columns(&[vec![1.0; 6]]);
        let y = [0.0, 1.0, 1.0, 0.0, 1.0, 1.0];
        let m = fit(&ones, &y, Family::Binomial, &Options::default()).unwrap();
        assert!((m.fitted[0] - 4.0 / 6.0).abs() < 1e-10);
        assert!((m.deviance - m.null_deviance).abs() < 1e-9);
        let counts = [3.0, 0.0, 7.0, 2.0, 4.0, 2.0];
        let m = fit(&ones, &counts, Family::Poisson, &Options::default()).unwrap();
        assert!((m.coefficients[0] - 3f64.ln()).abs() < 1e-10);
    }

    #[test]
    fn perfect_separation_is_reported() {
        let x = Matrix::from_columns(&[vec![1.0; 8], vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]]);
        let y = [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0];
        let m = fit(&x, &y, Family::Binomial, &Options::default()).unwrap();
        assert!(m.separated);
        assert!(m.deviance < 1e-6);
    }

    #[test]
    fn bad_outcomes_are_errors() {
        let ones = Matrix::from_columns(&[vec![1.0; 3]]);
        assert!(fit(&ones, &[0.0, 2.0, 1.0], Family::Binomial, &Options::default()).is_err());
        assert!(fit(&ones, &[1.0, -1.0, 1.0], Family::Poisson, &Options::default()).is_err());
    }
}

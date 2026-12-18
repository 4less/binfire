//! Linear models by least squares (R's `lm`).

use crate::dist;
use crate::error::{Result, StatError};
use crate::linalg::{self, dot, Matrix};

pub struct LinearModel {
    /// One per column of the model matrix; NaN for columns left out as redundant (R shows NA).
    pub coefficients: Vec<f64>,
    pub std_errors: Vec<f64>,
    pub t: Vec<f64>,
    pub p: Vec<f64>,
    pub fitted: Vec<f64>,
    pub residuals: Vec<f64>,
    /// Residual sum of squares.
    pub rss: f64,
    pub df_residual: f64,
    /// Residual standard error.
    pub sigma: f64,
    pub rank: usize,
    pub r2: f64,
    pub adjusted_r2: f64,
    /// F test of the whole model against the intercept alone (or against zero without intercept).
    pub f: f64,
    pub f_df: (f64, f64),
    pub f_p: f64,
}

/// Fits y = x b + error. `intercept` says whether x contains a constant column (it changes R² and the F test, as in R).
pub fn fit(x: &Matrix, y: &[f64], intercept: bool) -> Result<LinearModel> {
    fit_weighted(x, y, None, intercept)
}

/// The same with a weight per observation (weighted least squares, `lm(..., weights = w)`).
pub fn fit_weighted(x: &Matrix, y: &[f64], weights: Option<&[f64]>, intercept: bool) -> Result<LinearModel> {
    let (n, p) = (x.rows, x.cols);
    if y.len() != n || weights.is_some_and(|w| w.len() != n) {
        return Err(StatError::SizeMismatch("Outcome, weights and model matrix need the same number of observations.".into()));
    }
    let root: Vec<f64> = match weights {
        Some(w) => w.iter().map(|v| v.sqrt()).collect(),
        None => vec![1.0; n],
    };
    let mut xw = x.clone();
    for i in 0..n {
        for j in 0..p {
            xw.data[i * p + j] *= root[i];
        }
    }
    let yw: Vec<f64> = y.iter().zip(&root).map(|(v, r)| v * r).collect();
    let d = linalg::qr(&xw);
    if d.rank >= n {
        return Err(StatError::TooFewObservations { needed: d.rank + 1, got: n });
    }
    let coefficients = d.solve(&yw);
    let fitted: Vec<f64> = (0..n).map(|i| (0..p).filter(|j| !coefficients[*j].is_nan()).map(|j| x.at(i, j) * coefficients[j]).sum()).collect();
    let residuals: Vec<f64> = y.iter().zip(&fitted).map(|(a, b)| a - b).collect();
    let rss: f64 = residuals.iter().zip(&root).map(|(r, w)| (r * w).powi(2)).sum();
    let df_residual = (n - d.rank) as f64;
    let sigma = (rss / df_residual).sqrt();
    let inverse = d.xtx_inverse();
    let mut std_errors = vec![f64::NAN; p];
    for k in 0..d.rank {
        std_errors[d.pivot[k]] = sigma * inverse.at(k, k).sqrt();
    }
    let t: Vec<f64> = coefficients.iter().zip(&std_errors).map(|(b, s)| b / s).collect();
    let p_values = t.iter().map(|t| if t.is_nan() { f64::NAN } else { dist::t::two_sided(*t, df_residual) }).collect();
    // Total variation: around the (weighted) mean with an intercept, around zero without.
    let total = if intercept {
        let sum_w = dot(&root, &root);
        let m = yw.iter().zip(&root).map(|(v, r)| v * r).sum::<f64>() / sum_w;
        y.iter().zip(&root).map(|(v, r)| ((v - m) * r).powi(2)).sum::<f64>()
    } else {
        dot(&yw, &yw)
    };
    let df_model = (d.rank - intercept as usize) as f64;
    let r2 = 1.0 - rss / total;
    let f = ((total - rss) / df_model) / (rss / df_residual);
    Ok(LinearModel {
        coefficients,
        std_errors,
        t,
        p: p_values,
        fitted,
        residuals,
        rss,
        df_residual,
        sigma,
        rank: d.rank,
        r2,
        adjusted_r2: 1.0 - (1.0 - r2) * ((n - intercept as usize) as f64 / df_residual),
        f,
        f_df: (df_model, df_residual),
        f_p: if df_model > 0.0 { dist::f::sf(f, df_model, df_residual) } else { f64::NAN },
    })
}

pub struct Comparison {
    pub f: f64,
    pub df: (f64, f64),
    pub p: f64,
}

/// F test of a model against a smaller model nested in it (`anova(small, large)`).
pub fn compare(small: &LinearModel, large: &LinearModel) -> Result<Comparison> {
    let df1 = small.df_residual - large.df_residual;
    if df1 <= 0.0 {
        return Err(StatError::Invalid("The second model must have more terms than the first.".into()));
    }
    let f = ((small.rss - large.rss) / df1) / (large.rss / large.df_residual);
    Ok(Comparison { f, df: (df1, large.df_residual), p: dist::f::sf(f, df1, large.df_residual) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_line() {
        let x = Matrix::from_columns(&[vec![1.0; 5], vec![0.0, 1.0, 2.0, 3.0, 4.0]]);
        let y = [1.0, 3.1, 4.9, 7.0, 9.0];
        let m = fit(&x, &y, true).unwrap();
        assert!((m.coefficients[1] - 1.99).abs() < 1e-12);
        assert!(m.r2 > 0.99 && m.rank == 2 && m.df_residual == 3.0);
        assert!(fit(&x, &y[..2], true).is_err());
    }
}

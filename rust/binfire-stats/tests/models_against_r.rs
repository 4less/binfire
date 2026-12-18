//! Linear and generalized linear models compared with R (`lm`, `glm`, `MASS::glm.nb`).
//! The references are made by `tests/r/make_model_fixtures.R`.

use binfire_stats::design::{model_matrix, PartialDesign, Term};
use binfire_stats::glm::{self, Family, Options};
use binfire_stats::linalg::Matrix;
use binfire_stats::lm;

fn read(name: &str) -> Vec<Vec<f64>> {
    let path = format!("{}/tests/fixtures/models/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut tokens = text.split_whitespace();
    let rows: usize = tokens.next().unwrap().parse().unwrap();
    let cols: usize = tokens.next().unwrap().parse().unwrap();
    let values: Vec<f64> = tokens.map(|t| if t == "NA" { f64::NAN } else { t.parse().unwrap_or_else(|e| panic!("{path}: {t}: {e}")) }).collect();
    assert_eq!(values.len(), rows * cols, "{path}");
    values.chunks(cols).map(|r| r.to_vec()).collect()
}

fn close(what: &str, actual: f64, expected: f64, tolerance: f64) {
    if expected.is_nan() {
        return;
    }
    assert!((actual - expected).abs() <= tolerance * expected.abs().max(1e-6), "{what}: {actual} vs R {expected}");
}

/// Compares coefficient, standard error, statistic and p-value with an R coefficient table.
fn table(what: &str, r: &[Vec<f64>], b: &[f64], se: &[f64], stat: &[f64], p: &[f64], tolerance: f64) {
    assert_eq!(r.len(), b.len(), "{what}");
    for (k, row) in r.iter().enumerate() {
        close(&format!("{what} coefficient {k}"), b[k], row[0], tolerance);
        close(&format!("{what} std error {k}"), se[k], row[1], tolerance);
        close(&format!("{what} statistic {k}"), stat[k], row[2], tolerance);
        close(&format!("{what} p {k}"), p[k], row[3], tolerance * 10.0);
    }
}

struct Data {
    x1: Term,
    g: Term,
    x2: Term,
    columns: Vec<Vec<f64>>,
}

fn data(case: &str) -> Data {
    let rows = read(&format!("{case}_data.txt"));
    let columns: Vec<Vec<f64>> = (0..rows[0].len()).map(|j| rows.iter().map(|r| r[j]).collect()).collect();
    Data {
        x1: Term::Numeric(columns[0].clone()),
        g: Term::Factor(columns[1].iter().map(|v| *v as u32).collect()),
        x2: Term::Numeric(columns[2].clone()),
        columns,
    }
}

fn x(terms: &[&Term]) -> Matrix {
    model_matrix(&terms.iter().map(|t| (*t).clone()).collect::<Vec<_>>(), true).unwrap().x
}

#[test]
fn linear_models_match_lm() {
    for case in ["small", "large"] {
        let d = data(case);
        let y = &d.columns[3];
        let full_x = x(&[&d.x1, &d.g, &d.x2]);
        let full = lm::fit(&full_x, y, true).unwrap();
        table(&format!("{case} lm"), &read(&format!("{case}_lm_coef.txt")), &full.coefficients, &full.std_errors, &full.t, &full.p, 1e-10);
        // sigma, R², adjusted R², F, df1, df2, p, residual sum of squares
        let s = &read(&format!("{case}_lm_summary.txt"))[0];
        for (k, v) in [full.sigma, full.r2, full.adjusted_r2, full.f, full.f_df.0, full.f_df.1, full.f_p, full.rss].into_iter().enumerate() {
            close(&format!("{case} lm summary {k}"), v, s[k], 1e-10);
        }

        // Nested models: anova(), and the same through a prepared partial design.
        let a = read(&format!("{case}_lm_anova.txt"));
        let c = lm::compare(&lm::fit(&x(&[&d.x1]), y, true).unwrap(), &full).unwrap();
        for (k, v) in [c.f, c.df.0, c.df.1, c.p].into_iter().enumerate() {
            close(&format!("{case} anova {k}"), v, a[0][k], 1e-10);
        }
        let partial = PartialDesign::new(&x(&[&d.x1, &d.g]), &Matrix::from_columns(&d.x2.columns())).unwrap().test(y);
        for (k, v) in [partial.f, partial.df1, partial.df2, partial.p, partial.coefficient, partial.partial_correlation].into_iter().enumerate() {
            close(&format!("{case} partial x2 {k}"), v, a[1][k], 1e-10);
        }
        let factor = PartialDesign::new(&x(&[&d.x1, &d.x2]), &Matrix::from_columns(&d.g.columns())).unwrap().test(y);
        for (k, v) in [factor.f, factor.df1, factor.df2, factor.p].into_iter().enumerate() {
            close(&format!("{case} partial g {k}"), v, a[2][k], 1e-10);
        }

        let w = lm::fit_weighted(&full_x, y, Some(&d.columns[8]), true).unwrap();
        table(&format!("{case} weighted lm"), &read(&format!("{case}_lm_weighted.txt")), &w.coefficients, &w.std_errors, &w.t, &w.p, 1e-10);

        // A redundant column gets no coefficient, as in R (NA); the others are unchanged.
        let x3 = Term::Numeric(d.columns[0].iter().map(|v| 2.0 * v - 1.0).collect());
        let aliased = lm::fit(&x(&[&d.x1, &d.g, &x3, &d.x2]), y, true).unwrap();
        for (k, e) in read(&format!("{case}_lm_aliased.txt"))[0].iter().enumerate() {
            if e.is_nan() {
                assert!(aliased.coefficients[k].is_nan(), "{case} aliased {k}");
            } else {
                close(&format!("{case} aliased {k}"), aliased.coefficients[k], *e, 1e-10);
            }
        }
    }
}

fn check_glm(what: &str, m: &glm::Glm, coef: &[Vec<f64>], summary: &[f64], tolerance: f64) {
    assert!(m.converged, "{what}");
    table(what, coef, &m.coefficients, &m.std_errors, &m.z, &m.p, tolerance);
    // deviance, null deviance, residual df, null df, log-likelihood, AIC
    for (k, v) in [m.deviance, m.null_deviance, m.df_residual, m.df_null, m.log_likelihood, m.aic].into_iter().enumerate() {
        close(&format!("{what} summary {k}"), v, summary[k], tolerance);
    }
}

#[test]
fn generalized_linear_models_match_glm() {
    for case in ["small", "large"] {
        let d = data(case);
        let full_x = x(&[&d.x1, &d.g, &d.x2]);
        let small_x = x(&[&d.x1, &d.x2]);

        let s = read(&format!("{case}_binomial_summary.txt"));
        let bin = glm::fit(&full_x, &d.columns[4], Family::Binomial, &Options::default()).unwrap();
        check_glm(&format!("{case} binomial"), &bin, &read(&format!("{case}_binomial_coef.txt")), &s[0], 1e-9);
        assert!(!bin.separated);
        let lr = glm::compare(&glm::fit(&small_x, &d.columns[4], Family::Binomial, &Options::default()).unwrap(), &bin).unwrap();
        for (k, v) in [lr.statistic, lr.df, lr.p].into_iter().enumerate() {
            close(&format!("{case} binomial LRT {k}"), v, s[1][k], 1e-8);
        }

        let options = Options { offset: Some(&d.columns[7]), ..Options::default() };
        let s = read(&format!("{case}_poisson_summary.txt"));
        let poi = glm::fit(&full_x, &d.columns[5], Family::Poisson, &options).unwrap();
        check_glm(&format!("{case} poisson"), &poi, &read(&format!("{case}_poisson_coef.txt")), &s[0], 1e-9);
        let lr = glm::compare(&glm::fit(&small_x, &d.columns[5], Family::Poisson, &options).unwrap(), &poi).unwrap();
        for (k, v) in [lr.statistic, lr.df, lr.p].into_iter().enumerate() {
            close(&format!("{case} poisson LRT {k}"), v, s[1][k], 1e-8);
        }

        let s = &read(&format!("{case}_nb_summary.txt"))[0];
        let nb = glm::fit_negative_binomial(&full_x, &d.columns[6], &Options::default()).unwrap();
        close(&format!("{case} theta"), nb.theta, s[6], 1e-6);
        check_glm(&format!("{case} negative binomial"), &nb.model, &read(&format!("{case}_nb_coef.txt")), s, 1e-6);
    }
}

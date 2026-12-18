//! Distributions, descriptive statistics and correlation compared with base R.
//! The references are made by `tests/r/make_base_fixtures.R`.

use binfire_stats::describe::{self, Ties};
use binfire_stats::{cor, dist, special};

fn read(name: &str) -> Vec<Vec<f64>> {
    let path = format!("{}/tests/fixtures/base/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut tokens = text.split_whitespace();
    let rows: usize = tokens.next().unwrap().parse().unwrap();
    let cols: usize = tokens.next().unwrap().parse().unwrap();
    let values: Vec<f64> = tokens.map(|t| if t == "NA" { f64::NAN } else { t.parse().unwrap_or_else(|e| panic!("{path}: {t}: {e}")) }).collect();
    assert_eq!(values.len(), rows * cols, "{path}");
    values.chunks(cols).map(|r| r.to_vec()).collect()
}

/// Relative difference; values this close to zero count as equal to zero.
fn rel(actual: f64, expected: f64) -> f64 {
    if actual == expected {
        return 0.0;
    }
    (actual - expected).abs() / expected.abs().max(1e-290)
}

/// Checks density, cdf and upper tail of one distribution; returns the worst relative difference.
fn check(name: &str, tolerance: f64, f: impl Fn(&[f64], f64) -> [f64; 3]) {
    let mut worst: f64 = 0.0;
    for row in read(&format!("{name}.txt")) {
        let got = f(&row[0..3], row[3]);
        for (k, what) in ["density", "cdf", "upper tail"].iter().enumerate() {
            let d = rel(got[k], row[4 + k]);
            assert!(d < tolerance, "{name} {what} at {:?}, x = {}: {} vs R {} ({d:e})", &row[0..3], row[3], got[k], row[4 + k]);
            worst = worst.max(d);
        }
    }
    println!("{name}: worst relative difference {worst:.1e}");
}

fn check_quantile(name: &str, tolerance: f64, f: impl Fn(&[f64], f64) -> f64) {
    let mut worst: f64 = 0.0;
    for row in read(&format!("{name}_quantile.txt")) {
        let got = f(&row[0..3], row[3]);
        let d = rel(got, row[4]);
        assert!(d < tolerance, "{name} quantile at {:?}, p = {}: {got} vs R {} ({d:e})", &row[0..3], row[3], row[4]);
        worst = worst.max(d);
    }
    println!("{name} quantile: worst relative difference {worst:.1e}");
}

const TOL: f64 = 1e-11;

#[test]
fn ln_gamma_matches_r() {
    for row in read("lgamma.txt") {
        assert!((special::ln_gamma(row[0]) - row[1]).abs() < 1e-12 * row[1].abs().max(1.0), "lgamma({})", row[0]);
    }
}

#[test]
fn continuous_distributions_match_r() {
    use dist::{beta, chi2, f, gamma, normal, t};
    check("normal", TOL, |a, x| [normal::pdf(x, a[0], a[1]), normal::cdf(x, a[0], a[1]), normal::sf(x, a[0], a[1])]);
    check("t", TOL, |a, x| [t::pdf(x, a[0]), t::cdf(x, a[0]), t::sf(x, a[0])]);
    check("chi2", TOL, |a, x| [chi2::pdf(x, a[0]), chi2::cdf(x, a[0]), chi2::sf(x, a[0])]);
    check("f", TOL, |a, x| [f::pdf(x, a[0], a[1]), f::cdf(x, a[0], a[1]), f::sf(x, a[0], a[1])]);
    check("beta", TOL, |a, x| [beta::pdf(x, a[0], a[1]), beta::cdf(x, a[0], a[1]), beta::sf(x, a[0], a[1])]);
    check("gamma", TOL, |a, x| [gamma::pdf(x, a[0], a[1]), gamma::cdf(x, a[0], a[1]), gamma::sf(x, a[0], a[1])]);
}

#[test]
fn continuous_quantiles_match_r() {
    use dist::{beta, chi2, f, gamma, normal, t};
    check_quantile("normal", TOL, |a, p| normal::quantile(p, a[0], a[1]));
    check_quantile("t", TOL, |a, p| t::quantile(p, a[0]));
    check_quantile("chi2", TOL, |a, p| chi2::quantile(p, a[0]));
    // R's qf loses digits for small quantiles (qf(1e-10, 1, 1) is 0 in R; the true value is 2.47e-20).
    // So the F quantile is checked against our cdf, which itself matches R's pf above.
    for row in read("f_quantile.txt") {
        let q = f::quantile(row[3], row[0], row[1]);
        let back = f::cdf(q, row[0], row[1]);
        assert!(rel(back, row[3]) < 1e-12, "f quantile at {:?}, p = {}: cdf(q) = {back}", &row[0..2], row[3]);
        if row[3] >= 0.01 {
            assert!(rel(q, row[4]) < 1e-9, "f quantile at {:?}, p = {}: {q} vs R {}", &row[0..2], row[3], row[4]);
        }
    }
    check_quantile("beta", TOL, |a, p| beta::quantile(p, a[0], a[1]));
    check_quantile("gamma", TOL, |a, p| gamma::quantile(p, a[0], a[1]));
}

#[test]
fn discrete_distributions_match_r() {
    use dist::{binomial, hypergeometric, negative_binomial, poisson};
    let u = |v: f64| v as u64;
    check("binomial", TOL, |a, x| [binomial::pmf(u(x), u(a[0]), a[1]), binomial::cdf(u(x), u(a[0]), a[1]), binomial::sf(u(x), u(a[0]), a[1])]);
    check("poisson", TOL, |a, x| [poisson::pmf(u(x), a[0]), poisson::cdf(u(x), a[0]), poisson::sf(u(x), a[0])]);
    check("negative_binomial", TOL, |a, x| {
        [negative_binomial::pmf(u(x), a[0], a[1]), negative_binomial::cdf(u(x), a[0], a[1]), negative_binomial::sf(u(x), a[0], a[1])]
    });
    check("hypergeometric", TOL, |a, x| {
        [hypergeometric::pmf(u(x), u(a[0]), u(a[1]), u(a[2])), hypergeometric::cdf(u(x), u(a[0]), u(a[1]), u(a[2])), hypergeometric::sf(u(x), u(a[0]), u(a[1]), u(a[2]))]
    });
    check_quantile("binomial", 1e-15, |a, p| binomial::quantile(p, u(a[0]), a[1]) as f64);
    check_quantile("poisson", 1e-15, |a, p| poisson::quantile(p, a[0]) as f64);
    check_quantile("negative_binomial", 1e-15, |a, p| negative_binomial::quantile(p, a[0], a[1]) as f64);
    check_quantile("hypergeometric", 1e-15, |a, p| hypergeometric::quantile(p, u(a[0]), u(a[1]), u(a[2])) as f64);
}

const DATASETS: [&str; 6] = ["normal", "related", "ties", "zeros", "small", "negative"];

fn columns(name: &str) -> (Vec<f64>, Vec<f64>) {
    let rows = read(&format!("data_{name}.txt"));
    (rows.iter().map(|r| r[0]).collect(), rows.iter().map(|r| r[1]).collect())
}

#[test]
fn descriptive_statistics_match_r() {
    let probs = [0.0, 0.05, 0.25, 0.5, 0.613, 0.75, 0.99, 1.0];
    for name in DATASETS {
        let (x, _) = columns(name);
        let e = &read(&format!("describe_{name}.txt"))[0];
        let mut got = vec![describe::mean(&x), describe::variance(&x), describe::sd(&x), describe::median(&x), describe::iqr(&x), describe::mad(&x)];
        got.extend(probs.iter().map(|p| describe::quantile(&x, *p)));
        for (k, (g, e)) in got.iter().zip(e).enumerate() {
            assert!((g - e).abs() <= 1e-13 * e.abs().max(1.0), "{name} value {k}: {g} vs R {e}");
        }
        let ranks = read(&format!("rank_{name}.txt"));
        for (k, ties) in [Ties::Average, Ties::Min, Ties::Max, Ties::First, Ties::Dense].into_iter().enumerate() {
            assert_eq!(describe::rank(&x, ties).ranks, ranks[k], "{name} ranks {ties:?}");
        }
    }
}

#[test]
fn correlations_match_r() {
    for name in DATASETS {
        let (x, y) = columns(name);
        let e = read(&format!("cor_{name}.txt"));
        for (k, (what, r)) in [("pearson", cor::pearson(&x, &y)), ("spearman", cor::spearman(&x, &y)), ("kendall", cor::kendall(&x, &y))].into_iter().enumerate() {
            assert!((r.estimate - e[k][0]).abs() < 1e-13, "{name} {what} estimate: {} vs R {}", r.estimate, e[k][0]);
            if !e[k][1].is_nan() {
                assert!(rel(r.statistic, e[k][1]) < 1e-11, "{name} {what} statistic: {} vs R {}", r.statistic, e[k][1]);
            }
            assert!(rel(r.p, e[k][2]) < 1e-9, "{name} {what} p: {} vs R {}", r.p, e[k][2]);
        }
    }
}

fn matrix(name: &str) -> binfire_stats::linalg::Matrix {
    let rows = read(name);
    binfire_stats::linalg::Matrix::from_rows(rows.len(), rows[0].len(), rows.concat())
}

fn all_close(actual: &[f64], expected: &[f64], tolerance: f64, what: &str) {
    assert_eq!(actual.len(), expected.len(), "{what}");
    for (k, (a, e)) in actual.iter().zip(expected).enumerate() {
        if e.is_nan() {
            assert!(a.is_nan(), "{what} [{k}]: {a} vs R NA");
        } else {
            assert!((a - e).abs() <= tolerance * e.abs().max(1.0), "{what} [{k}]: {a} vs R {e}");
        }
    }
}

#[test]
fn linear_algebra_matches_r() {
    use binfire_stats::linalg;
    for case in ["tall", "square", "wide"] {
        let s = linalg::svd(&matrix(&format!("la_{case}.txt")));
        all_close(&s.values, &read(&format!("la_{case}_svd.txt"))[0], 1e-13, &format!("svd {case}"));
    }
    // Least squares with a dependent column, as lm.fit: same rank, same column left out, same coefficients.
    let (x, y) = (matrix("la_design.txt"), read("la_y.txt").remove(0));
    let d = linalg::qr(&x);
    let rank = &read("la_rank.txt")[0];
    assert_eq!(d.rank as f64, rank[0]);
    assert_eq!(d.pivot.iter().map(|p| *p as f64 + 1.0).collect::<Vec<_>>(), rank[1..]);
    all_close(&d.solve(&y), &read("la_coefficients.txt")[0], 1e-12, "coefficients");
    all_close(&d.residuals(&y), &read("la_residuals.txt")[0], 1e-12, "residuals");

    let s = matrix("la_spd.txt");
    all_close(&linalg::cholesky(&s).unwrap().data, &matrix("la_chol.txt").data, 1e-12, "cholesky");
    let f = linalg::lu(&s).unwrap();
    all_close(&f.inverse().data, &matrix("la_inverse.txt").data, 1e-10, "inverse");
    all_close(&[f.determinant()], &read("la_det.txt")[0], 1e-11, "determinant");

    let e = linalg::eigen_symmetric(&matrix("la_sym.txt")).unwrap();
    all_close(&e.values, &read("la_eigenvalues.txt")[0], 1e-12, "eigenvalues");
    let theirs = matrix("la_eigenvectors.txt");
    for k in 0..6 {
        let (a, b) = (e.vectors.column(k), theirs.column(k));
        let sign = if linalg::dot(&a, &b) < 0.0 { -1.0 } else { 1.0 };
        all_close(&a.iter().map(|v| v * sign).collect::<Vec<_>>(), &b, 1e-11, &format!("eigenvector {k}"));
    }
}

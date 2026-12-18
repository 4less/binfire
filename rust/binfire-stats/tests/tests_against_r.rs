//! Classical tests and multiple-testing corrections compared with R.
//! The references are made by `tests/r/make_test_fixtures.R`.

use binfire_stats::htest::{self, Exactness, Test};
use binfire_stats::linalg::Matrix;
use binfire_stats::multiple::{adjust, Method};

fn read(name: &str) -> Vec<Vec<f64>> {
    let path = format!("{}/tests/fixtures/htest/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut tokens = text.split_whitespace();
    let rows: usize = tokens.next().unwrap().parse().unwrap();
    let cols: usize = tokens.next().unwrap().parse().unwrap();
    let values: Vec<f64> = tokens.map(|t| if t == "NA" { f64::NAN } else { t.parse().unwrap_or_else(|e| panic!("{path}: {t}: {e}")) }).collect();
    assert_eq!(values.len(), rows * cols, "{path}");
    values.chunks(cols).map(|r| r.to_vec()).collect()
}

fn matrix(name: &str) -> Matrix {
    let rows = read(name);
    Matrix::from_rows(rows.len(), rows[0].len(), rows.concat())
}

/// Compares with an R row: statistic, df, df2, p, estimate, lower, upper. NA in R means "not compared".
fn same(what: &str, got: &Test, r: &[f64]) {
    let pairs = [
        ("statistic", got.statistic, r[0]),
        ("df", got.df, r[1]),
        ("df2", got.df2, r[2]),
        ("p", got.p, r[3]),
        ("estimate", got.estimate, r[4]),
        ("lower", got.interval.0, r[5]),
        ("upper", got.interval.1, r[6]),
    ];
    for (field, a, e) in pairs {
        if e.is_nan() {
            continue;
        }
        if e.is_infinite() {
            assert_eq!(a, e, "{what} {field}");
            continue;
        }
        // R finds the odds ratio with a root search that stops at about 4 digits; ours is solved to the last digit.
        let tolerance = if what.contains("Fisher") && field == "estimate" { 2e-3 } else { 1e-9 };
        assert!((a - e).abs() <= tolerance * e.abs().max(1e-3), "{what} {field}: {a} vs R {e}");
    }
}

#[test]
fn tests_on_groups_match_r() {
    for case in ["normal", "equal", "ties", "zeros", "tiny", "large"] {
        let data = read(&format!("{case}_data.txt"));
        let group = |g: f64| data.iter().filter(|r| r[1] == g).map(|r| r[0]).collect::<Vec<f64>>();
        let (x, y, z) = (group(0.0), group(1.0), group(2.0));
        let groups: [&[f64]; 3] = [&x, &y, &z];
        let m = x.len().min(y.len());
        let differences: Vec<f64> = (0..m).map(|i| x[i] - y[i]).collect();
        let r = read(&format!("{case}_tests.txt"));
        let name = |t: &str| format!("{case}: {t}");
        same(&name("Welch t"), &htest::t_welch(&x, &y).unwrap(), &r[0]);
        same(&name("Student t"), &htest::t_student(&x, &y).unwrap(), &r[1]);
        same(&name("one-sample t"), &htest::t_one_sample(&x, 0.3).unwrap(), &r[2]);
        same(&name("paired t"), &htest::t_paired(&x[..m], &y[..m]).unwrap(), &r[3]);
        same(&name("rank-sum"), &htest::wilcoxon_rank_sum(&x, &y, Exactness::Auto).unwrap(), &r[4]);
        same(&name("rank-sum normal"), &htest::wilcoxon_rank_sum(&x, &y, Exactness::Normal).unwrap(), &r[5]);
        same(&name("signed-rank"), &htest::wilcoxon_signed_rank(&differences, Exactness::Auto).unwrap(), &r[6]);
        same(&name("signed-rank normal"), &htest::wilcoxon_signed_rank(&differences, Exactness::Normal).unwrap(), &r[7]);
        same(&name("ANOVA"), &htest::anova(&groups).unwrap(), &r[8]);
        same(&name("Welch ANOVA"), &htest::anova_welch(&groups).unwrap(), &r[9]);
        same(&name("Kruskal-Wallis"), &htest::kruskal_wallis(&groups).unwrap(), &r[10]);
        same(&name("Bartlett"), &htest::bartlett(&groups).unwrap(), &r[11]);
        same(&name("Levene"), &htest::levene(&groups).unwrap(), &r[12]);
        same(&name("Fligner-Killeen"), &htest::fligner_killeen(&groups).unwrap(), &r[13]);
    }
}

#[test]
fn friedman_matches_r() {
    for case in ["plain", "ties"] {
        same(&format!("Friedman {case}"), &htest::friedman(&matrix(&format!("friedman_{case}.txt"))).unwrap(), &read(&format!("friedman_{case}_result.txt"))[0]);
    }
}

#[test]
fn tests_on_tables_match_r() {
    for case in ["a", "b", "c", "d", "e", "f"] {
        let t = matrix(&format!("table_{case}.txt"));
        let r = read(&format!("table_{case}_result.txt"));
        same(&format!("table {case}: chi-square"), &htest::chi_square(&t, false).unwrap(), &r[0]);
        same(&format!("table {case}: chi-square corrected"), &htest::chi_square(&t, true).unwrap(), &r[1]);
        if t.rows == 2 && t.cols == 2 {
            let u = |i, j| t.at(i, j) as u64;
            same(&format!("table {case}: Fisher"), &htest::fisher_exact(u(0, 0), u(0, 1), u(1, 0), u(1, 1)).unwrap(), &r[2]);
            same(&format!("table {case}: McNemar"), &htest::mcnemar(t.at(0, 1), t.at(1, 0), true).unwrap(), &r[3]);
            same(&format!("table {case}: McNemar plain"), &htest::mcnemar(t.at(0, 1), t.at(1, 0), false).unwrap(), &r[4]);
        }
    }
    same("goodness of fit", &htest::chi_square_fit(&[18.0, 30.0, 12.0, 40.0], &[0.2, 0.3, 0.1, 0.4]).unwrap(), &read("gof_result.txt")[0]);
}

#[test]
fn p_adjust_matches_r() {
    let r = read("padjust.txt");
    for (k, method) in [Method::Bonferroni, Method::Holm, Method::Hochberg, Method::BenjaminiHochberg, Method::BenjaminiYekutieli].into_iter().enumerate() {
        let got = adjust(&r[0], method);
        for (a, e) in got.iter().zip(&r[k + 1]) {
            assert!((a - e).abs() <= 1e-14 * e.abs().max(1e-300), "{method:?}: {a} vs R {e}");
        }
    }
}

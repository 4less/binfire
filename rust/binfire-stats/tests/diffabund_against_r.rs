//! Differential abundance compared with base R, taxon by taxon (see `tests/r/make_diffabund_fixtures.R`).

use binfire_stats::design::Term;
use binfire_stats::diffabund::{run, Method, Options};

fn read(name: &str) -> Vec<Vec<f64>> {
    let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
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
        assert!(actual.is_nan(), "{what}: {actual} vs R NA");
        return;
    }
    assert!((actual - expected).abs() <= tolerance * expected.abs().max(1e-6), "{what}: {actual} vs R {expected}");
}

const CASES: [&str; 4] = ["effect3", "null2", "weak4", "uneven"];

#[test]
fn every_method_matches_r_taxon_by_taxon() {
    let methods = [(Method::ClrRank, "clr-rank"), (Method::RelRank, "rel-rank"), (Method::ClrLinear, "clr-lm"), (Method::RelLinear, "rel-lm"), (Method::Presence, "presence")];
    let mut compared = 0;
    for name in CASES {
        let counts = read(&format!("{name}_counts.txt"));
        let (p, n) = (counts.len(), counts[0].len());
        let values = counts.concat();
        let meta = read(&format!("{name}_meta.txt"));
        let column = |j: usize| meta.iter().map(|r| r[j]).collect::<Vec<f64>>();
        let g = Term::Factor(read(&format!("{name}_groups.txt"))[0].iter().map(|v| *v as u32).collect());
        let x = Term::Numeric(column(0));
        let covariates = [Term::Numeric(column(1)), Term::Factor(column(2).iter().map(|v| *v as u32).collect())];
        for (method, label) in methods {
            for (variable, v_label) in [(&g, "g"), (&x, "x")] {
                for (adjust, a_label) in [(false, "plain"), (true, "adjusted")] {
                    let what = format!("{name} {label} {v_label} {a_label}");
                    let o = run(&values, n, p, variable, if adjust { &covariates } else { &[] }, &Options { method, threads: 3, ..Options::default() }).unwrap();
                    // R rows per taxon: statistic, p, q, effect; NA where the taxon was not tested.
                    let r = read(&format!("da/{name}_{label}_{v_label}_{a_label}.txt"));
                    let tested: Vec<usize> = (0..p).filter(|t| !r[*t][1].is_nan()).collect();
                    assert_eq!(o.taxa.iter().map(|t| t.taxon).collect::<Vec<_>>(), tested, "{what}: tested taxa");
                    for t in &o.taxa {
                        let e = &r[t.taxon];
                        let tag = format!("{what} taxon {}", t.taxon);
                        close(&format!("{tag} statistic"), t.result.statistic, e[0], 1e-7);
                        close(&format!("{tag} p"), t.result.p, e[1], 1e-7);
                        close(&format!("{tag} q"), t.result.q, e[2], 1e-7);
                        close(&format!("{tag} effect"), t.result.effect, e[3], 1e-6);
                        compared += 1;
                    }
                }
            }
        }
        // Pairwise tests: the first two of three or more groups.
        if std::path::Path::new(&format!("{}/tests/fixtures/da/{name}_pair01.txt", env!("CARGO_MANIFEST_DIR"))).exists() {
            let o = run(&values, n, p, &g, &[], &Options { method: Method::ClrRank, ..Options::default() }).unwrap();
            assert_eq!(o.pairs[0], (0, 1));
            let r = read(&format!("da/{name}_pair01.txt"));
            for t in &o.taxa {
                let c = t.pairwise[0].as_ref().unwrap();
                let tag = format!("{name} pair taxon {}", t.taxon);
                close(&format!("{tag} statistic"), c.statistic, r[t.taxon][0], 1e-9);
                close(&format!("{tag} p"), c.p, r[t.taxon][1], 1e-9);
                close(&format!("{tag} q"), c.q, r[t.taxon][2], 1e-9);
                close(&format!("{tag} effect"), c.effect, r[t.taxon][3], 1e-9);
            }
        }
    }
    println!("{compared} taxon results compared with R");
}

#[test]
fn associations_between_variables_match_r() {
    use binfire_stats::association::{between, separable, Kind, Options};
    for name in CASES {
        let meta = read(&format!("{name}_meta.txt"));
        let column = |j: usize| meta.iter().map(|r| r[j]).collect::<Vec<f64>>();
        let codes = |v: &[f64]| Term::Factor(v.iter().map(|x| *x as u32).collect());
        let g = codes(&read(&format!("{name}_groups.txt"))[0]);
        let (x, z, batch) = (Term::Numeric(column(0)), Term::Numeric(column(1)), codes(&column(2)));
        let sparse = codes(&read(&format!("da/{name}_sparse.txt"))[0]);
        // R rows: statistic, p, strength, test (0 chi-square, 1 Fisher, 2 permutation, 3 Wilcoxon, 4 Kruskal-Wallis, 5 Spearman)
        let r = read(&format!("da/{name}_association.txt"));
        let options = Options { permutations: 9999, threads: 3, ..Options::default() };
        for (k, (label, a, b)) in [("g x batch", &g, &batch), ("g x sparse", &g, &sparse), ("x by g", &x, &g), ("x and z", &x, &z)].into_iter().enumerate() {
            let got = between(a, b, &options).unwrap();
            let kind = [Kind::ChiSquare, Kind::FisherExact, Kind::ChiSquarePermutation, Kind::Wilcoxon, Kind::KruskalWallis, Kind::Spearman][r[k][3] as usize];
            let what = format!("{name} {label}");
            assert_eq!(got.test, kind, "{what}");
            // R's Fisher odds ratio is only solved to about 4 digits.
            close(&format!("{what} statistic"), got.statistic, r[k][0], if kind == Kind::FisherExact { 2e-3 } else { 1e-9 });
            close(&format!("{what} strength"), got.strength, r[k][2], 1e-9);
            if kind == Kind::ChiSquarePermutation {
                assert!((got.p - r[k][1]).abs() < 0.03, "{what} p: {} vs R {}", got.p, r[k][1]);
            } else {
                close(&format!("{what} p"), got.p, r[k][1], 1e-9);
            }
            assert!(separable(a, b), "{what}");
        }
    }
}

#[test]
fn screen_with_missing_values_matches_adonis2_and_betadisper() {
    use binfire_stats::missing::MISSING;
    use binfire_stats::screen::{screen, Options};
    use binfire_stats::{distance, transform};
    for name in CASES {
        let counts = read(&format!("{name}_counts.txt"));
        let (p, n) = (counts.len(), counts[0].len());
        let dist = distance::matrix(distance::Metric::BrayCurtis, &transform::relative(&counts.concat(), n, p), n, p, 2);
        let meta = read(&format!("{name}_meta.txt"));
        let column = |j: usize| meta.iter().map(|r| r[j]).collect::<Vec<f64>>();
        let missing = read(&format!("da/{name}_screen_missing.txt"));
        let variables = vec![
            Term::Factor(read(&format!("{name}_groups.txt"))[0].iter().map(|v| *v as u32).collect()),
            Term::Numeric(missing[0].clone()),
            Term::Numeric(column(1)),
            Term::Factor(missing[1].iter().map(|v| if v.is_nan() { MISSING } else { *v as u32 }).collect()),
            Term::Numeric(column(3)),
        ];
        // Everything adjusted for z (variable 2); z itself is tested without adjustment.
        let s = screen(&dist, n, &variables, &[2], &Options { permutations: 9999, threads: 4, ..Options::default() }).unwrap();
        assert!(s.skipped.is_empty(), "{name}: {:?}", s.skipped);
        // R rows g, x, z, batch, noise: n, df, R², F, p, spread F, spread p
        let r = read(&format!("da/{name}_screen.txt"));
        for row in &s.rows {
            let e = &r[row.variable];
            let what = format!("{name} variable {}", row.variable);
            assert_eq!((row.n as f64, row.df as f64), (e[0], e[1]), "{what}");
            close(&format!("{what} R2"), row.r2, e[2], 1e-9);
            close(&format!("{what} F"), row.f, e[3], 1e-9);
            assert!((row.p - e[4]).abs() < 0.03, "{what} p: {} vs R {}", row.p, e[4]);
            match &row.spread {
                Some(spread) => {
                    close(&format!("{what} spread F"), spread.f, e[5], 1e-9);
                    close(&format!("{what} spread p"), spread.p, e[6], 1e-8);
                }
                None => assert!(e[5].is_nan(), "{what}: R has a spread test"),
            }
        }
        assert!(s.rows.windows(2).all(|w| w[0].adjusted_r2 >= w[1].adjusted_r2));
    }
}

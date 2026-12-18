//! Compares every method with reference results from R (vegan, ape, stats).
//! The references are made by `tests/r/make_fixtures.R`; versions are in `tests/fixtures/VERSIONS.txt`.

use binfire_stats::{distance, distance::Metric, pcoa, permanova, transform};

const CASES: [&str; 4] = ["effect3", "null2", "weak4", "uneven"];

struct Matrix {
    rows: usize,
    cols: usize,
    /// row-major
    values: Vec<f64>,
}

fn read(name: &str) -> Matrix {
    let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut numbers = text.split_whitespace().map(|t| t.parse::<f64>().unwrap_or_else(|e| panic!("{path}: {t}: {e}")));
    let (rows, cols) = (numbers.next().unwrap() as usize, numbers.next().unwrap() as usize);
    let values: Vec<f64> = numbers.collect();
    assert_eq!(values.len(), rows * cols, "{path}");
    Matrix { rows, cols, values }
}

/// Largest difference between two lists, relative to the size of the expected values.
fn worst(actual: &[f64], expected: &[f64]) -> f64 {
    assert_eq!(actual.len(), expected.len());
    let scale = expected.iter().fold(1e-300f64, |m, v| m.max(v.abs()));
    actual.iter().zip(expected).fold(0.0f64, |m, (a, e)| m.max((a - e).abs())) / scale
}

/// Counts as the app stores them: `[taxon * n + sample]`, which is how R writes a taxa x samples matrix row by row.
fn counts(case: &str) -> (Vec<f64>, usize, usize) {
    let m = read(&format!("{case}_counts.txt"));
    (m.values, m.cols, m.rows)
}

fn distances(case: &str, which: &str) -> (Vec<f64>, usize) {
    let (c, n, p) = counts(case);
    let dist = match which {
        "bray" => distance::matrix(Metric::BrayCurtis, &transform::relative(&c, n, p), n, p, 4),
        "jaccard" => distance::matrix(Metric::Jaccard, &c, n, p, 4),
        _ => distance::matrix(Metric::Euclidean, &transform::clr(&c, n, p), n, p, 4),
    };
    (dist, n)
}

#[test]
fn normalizations_match_r() {
    for case in CASES {
        let (c, n, p) = counts(case);
        assert!(worst(&transform::relative(&c, n, p), &read(&format!("{case}_relative.txt")).values) < 1e-14, "{case} relative");
        assert!(worst(&transform::clr(&c, n, p), &read(&format!("{case}_clr.txt")).values) < 1e-13, "{case} clr");
    }
}

#[test]
fn distances_match_vegan() {
    for case in CASES {
        for which in ["bray", "jaccard", "aitchison"] {
            let (dist, _) = distances(case, which);
            let diff = worst(&dist, &read(&format!("{case}_{which}.txt")).values);
            assert!(diff < 1e-13, "{case} {which}: {diff:e}");
        }
    }
}

#[test]
fn pcoa_matches_cmdscale_and_ape() {
    for case in CASES {
        for which in ["bray", "jaccard", "aitchison"] {
            let (dist, n) = distances(case, which);
            let r = pcoa::pcoa(&dist, n, 3, 2).unwrap();
            let eigen = read(&format!("{case}_{which}_pcoa_eigen.txt"));
            let diff = worst(&r.eigenvalues, &eigen.values[0..3]);
            assert!(diff < 1e-12, "{case} {which} eigenvalues: {diff:e}");
            let relative: Vec<f64> = r.eigenvalues.iter().map(|e| e / r.trace).collect();
            let diff = worst(&relative, &eigen.values[3..6]);
            assert!(diff < 1e-12, "{case} {which} relative eigenvalues: {diff:e}");

            // An axis may point the other way; everything else must agree.
            let points = read(&format!("{case}_{which}_pcoa_points.txt"));
            assert_eq!((points.rows, points.cols), (n, 3));
            for axis in 0..3 {
                let ours: Vec<f64> = (0..n).map(|i| r.coordinates[i * 3 + axis]).collect();
                let theirs: Vec<f64> = (0..n).map(|i| points.values[i * 3 + axis]).collect();
                let sign = if ours.iter().zip(&theirs).map(|(a, b)| a * b).sum::<f64>() < 0.0 { -1.0 } else { 1.0 };
                let flipped: Vec<f64> = ours.iter().map(|v| v * sign).collect();
                let diff = worst(&flipped, &theirs);
                assert!(diff < 1e-10, "{case} {which} axis {axis}: {diff:e}");
            }
        }
    }
}

#[test]
fn permanova_matches_adonis2() {
    for case in CASES {
        let groups: Vec<u32> = read(&format!("{case}_groups.txt")).values.iter().map(|g| *g as u32).collect();
        for which in ["bray", "jaccard", "aitchison"] {
            let (dist, n) = distances(case, which);
            let r = permanova::test(&dist, n, &groups, 9999, None, 1, 4);
            // F, R2, SS model, SS residual, SS total, df model, df residual, p
            let e = read(&format!("{case}_{which}_adonis.txt")).values;
            let diff = worst(&[r.f, r.r2, r.ss_between, r.ss_within, r.ss_total], &e[0..5]);
            assert!(diff < 1e-11, "{case} {which} statistics: {diff:e}");
            assert_eq!((r.df_between as f64, r.df_within as f64), (e[5], e[6]), "{case} {which} df");
            // Both p-values come from 9,999 random permutations, so they agree only within sampling error
            // (about 0.007 at worst for the difference; 0.03 is four times that).
            assert!((r.p - e[7]).abs() < 0.03, "{case} {which} p: {} vs {}", r.p, e[7]);
        }
    }
}

#[test]
fn early_stopping_gives_a_compatible_p_value() {
    for case in CASES {
        let groups: Vec<u32> = read(&format!("{case}_groups.txt")).values.iter().map(|g| *g as u32).collect();
        let (dist, n) = distances(case, "bray");
        let full = permanova::test(&dist, n, &groups, 9999, None, 1, 4);
        let early = permanova::test(&dist, n, &groups, 9999, Some(20), 1, 4);
        assert!(early.permutations <= full.permutations);
        // With 20 extreme permutations, the estimate has a relative error of about 1/sqrt(20).
        assert!((early.p - full.p).abs() < 4.0 * full.p / 20f64.sqrt() + 0.002, "{case}: {} vs {}", early.p, full.p);
    }
}

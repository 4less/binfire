//! Model-based community methods compared with vegan: PERMANOVA with numeric variables, covariates,
//! several terms and strata (`adonis2`), PERMDISP (`betadisper`), dbRDA (`dbrda`), forward selection (`ordiR2step`).
//! The references are made by `tests/r/make_fixtures.R`.

#![allow(clippy::needless_range_loop)]

use binfire_stats::design::{model_matrix, PartialDesign, Term};
use binfire_stats::distance::{self, Metric};
use binfire_stats::linalg::Matrix;
use binfire_stats::ordination::{biplot, dbrda, forward_selection, SelectionOptions};
use binfire_stats::permanova::{partial, sequential, Gower, Permutations};
use binfire_stats::permute::{Permuter, Scheme};
use binfire_stats::{dispersion, transform};

const CASES: [&str; 4] = ["effect3", "null2", "weak4", "uneven"];
const DISTANCES: [&str; 3] = ["bray", "jaccard", "aitchison"];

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
    assert!((actual - expected).abs() <= tolerance * expected.abs().max(1e-6), "{what}: {actual} vs R {expected}");
}

/// Both p-values come from 9,999 random permutations, so they agree only within sampling error.
fn close_p(what: &str, actual: f64, expected: f64) {
    assert!((actual - expected).abs() < 0.03, "{what} p: {actual} vs R {expected}");
}

struct Case {
    n: usize,
    g: Gower,
    dist: Vec<f64>,
    group: Term,
    x: Term,
    z: Term,
    batch: Term,
    noise: Term,
    codes: Vec<u32>,
    batch_codes: Vec<u32>,
}

fn case(name: &str, which: &str) -> Case {
    let counts = read(&format!("{name}_counts.txt"));
    let (p, n) = (counts.len(), counts[0].len());
    let c = counts.concat();
    let dist = match which {
        "bray" => distance::matrix(Metric::BrayCurtis, &transform::relative(&c, n, p), n, p, 2),
        "jaccard" => distance::matrix(Metric::Jaccard, &transform::presence_absence(&c), n, p, 2),
        _ => distance::matrix(Metric::Euclidean, &transform::clr(&c, n, p), n, p, 2),
    };
    let codes: Vec<u32> = read(&format!("{name}_groups.txt"))[0].iter().map(|v| *v as u32).collect();
    let meta = read(&format!("{name}_meta.txt"));
    let column = |j: usize| meta.iter().map(|r| r[j]).collect::<Vec<f64>>();
    let batch_codes: Vec<u32> = column(2).iter().map(|v| *v as u32).collect();
    Case {
        n,
        g: Gower::from_distances(&dist, n).unwrap(),
        dist,
        group: Term::Factor(codes.clone()),
        x: Term::Numeric(column(0)),
        z: Term::Numeric(column(1)),
        batch: Term::Factor(batch_codes.clone()),
        noise: Term::Numeric(column(3)),
        codes,
        batch_codes,
    }
}

fn columns(term: &Term) -> Matrix {
    Matrix::from_columns(&term.columns())
}

fn with_intercept(terms: &[&Term]) -> Matrix {
    model_matrix(&terms.iter().map(|t| (*t).clone()).collect::<Vec<_>>(), true).unwrap().x
}

#[test]
fn permanova_with_numeric_variables_covariates_and_terms_matches_adonis2() {
    for name in CASES {
        for which in DISTANCES {
            let c = case(name, which);
            let tag = format!("{name} {which}");
            let free = Permuter::new(c.n, &Scheme::Free, 1).unwrap();
            let perms = Permutations { count: 9999, stop_after: None, permuter: &free, threads: 4 };
            // R rows: Df, SumOfSqs, R2, F, p

            // One numeric variable.
            let r = read(&format!("{name}_{which}_numeric.txt"));
            let m = partial(&c.g, &PartialDesign::new(&Matrix::from_columns(&[vec![1.0; c.n]]), &columns(&c.x)).unwrap(), &perms).unwrap();
            close(&format!("{tag} numeric SS"), m.terms[0].ss, r[0][1], 1e-10);
            close(&format!("{tag} numeric R2"), m.terms[0].r2, r[0][2], 1e-10);
            close(&format!("{tag} numeric F"), m.terms[0].f, r[0][3], 1e-10);
            close(&format!("{tag} numeric residual"), m.ss_residual, r[1][1], 1e-10);
            close_p(&format!("{tag} numeric"), m.terms[0].p, r[0][4]);

            // Each variable after the two others (by = "margin"): rows z, batch, g.
            let r = read(&format!("{name}_{which}_margin.txt"));
            let margins: [(&str, &Term, [&Term; 2]); 3] = [("z", &c.z, [&c.batch, &c.group]), ("batch", &c.batch, [&c.z, &c.group]), ("g", &c.group, [&c.z, &c.batch])];
            for (k, (label, tested, others)) in margins.iter().enumerate() {
                let m = partial(&c.g, &PartialDesign::new(&with_intercept(others), &columns(tested)).unwrap(), &perms).unwrap();
                assert_eq!(m.terms[0].df as f64, r[k][0], "{tag} margin {label} df");
                close(&format!("{tag} margin {label} SS"), m.terms[0].ss, r[k][1], 1e-9);
                close(&format!("{tag} margin {label} R2"), m.terms[0].r2, r[k][2], 1e-9);
                close(&format!("{tag} margin {label} F"), m.terms[0].f, r[k][3], 1e-9);
                close(&format!("{tag} margin {label} residual"), m.ss_residual, r[3][1], 1e-9);
                assert_eq!(m.df_residual as f64, r[3][0]);
                close_p(&format!("{tag} margin {label}"), m.terms[0].p, r[k][4]);
            }

            // Terms in order (by = "terms"): g, x, batch.
            let r = read(&format!("{name}_{which}_terms.txt"));
            let m = sequential(&c.g, &[columns(&c.group), columns(&c.x), columns(&c.batch)], &perms).unwrap();
            for (k, term) in m.terms.iter().enumerate() {
                assert_eq!(term.df as f64, r[k][0], "{tag} terms {k} df");
                close(&format!("{tag} terms {k} SS"), term.ss, r[k][1], 1e-9);
                close(&format!("{tag} terms {k} R2"), term.r2, r[k][2], 1e-9);
                close(&format!("{tag} terms {k} F"), term.f, r[k][3], 1e-9);
                close_p(&format!("{tag} terms {k}"), term.p, r[k][4]);
            }
            close(&format!("{tag} terms residual"), m.ss_residual, r[3][1], 1e-9);
            close(&format!("{tag} terms total"), m.ss_total, r[4][1], 1e-9);

            // Permutations within batches (strata).
            let r = read(&format!("{name}_{which}_strata.txt"));
            let blocks = Permuter::new(c.n, &Scheme::Blocks(c.batch_codes.clone()), 1).unwrap();
            let within = Permutations { count: 9999, stop_after: None, permuter: &blocks, threads: 4 };
            let m = partial(&c.g, &PartialDesign::new(&Matrix::from_columns(&[vec![1.0; c.n]]), &columns(&c.group)).unwrap(), &within).unwrap();
            close(&format!("{tag} strata F"), m.terms[0].f, r[0][3], 1e-10);
            close_p(&format!("{tag} strata"), m.terms[0].p, r[0][4]);
        }
    }
}

#[test]
fn permdisp_matches_betadisper() {
    for name in CASES {
        for which in DISTANCES {
            let c = case(name, which);
            for (adjust, label) in [(true, "TRUE"), (false, "FALSE")] {
                let d = dispersion::betadisper(&c.dist, c.n, &c.codes, adjust).unwrap();
                let distances = &read(&format!("{name}_{which}_disp_{label}_distances.txt"))[0];
                for (i, (a, e)) in d.distances.iter().zip(distances).enumerate() {
                    close(&format!("{name} {which} {label} distance {i}"), *a, *e, 1e-10);
                }
                // F, df1, df2, p, permutation p
                let r = &read(&format!("{name}_{which}_disp_{label}.txt"))[0];
                close(&format!("{name} {which} {label} F"), d.f, r[0], 1e-9);
                assert_eq!((d.df.0, d.df.1), (r[1], r[2]));
                close(&format!("{name} {which} {label} p"), d.p, r[3], 1e-8);
                let free = Permuter::new(c.n, &Scheme::Free, 1).unwrap();
                close_p(&format!("{name} {which} {label} permutation"), d.permutation_p(9999, &free, 4).0, r[4]);
            }
        }
    }
}

/// Compares coordinates axis by axis; an axis may point the other way.
fn same_axes(what: &str, ours: &[f64], n_axes: usize, theirs: &[Vec<f64>]) {
    for axis in 0..theirs[0].len() {
        let a: Vec<f64> = (0..theirs.len()).map(|i| ours[i * n_axes + axis]).collect();
        let b: Vec<f64> = theirs.iter().map(|r| r[axis]).collect();
        let sign = if a.iter().zip(&b).map(|(x, y)| x * y).sum::<f64>() < 0.0 { -1.0 } else { 1.0 };
        let scale = b.iter().fold(1e-12f64, |m, v| m.max(v.abs()));
        for (i, (x, y)) in a.iter().zip(&b).enumerate() {
            assert!((sign * x - y).abs() <= 1e-8 * scale, "{what} axis {axis} sample {i}: {} vs R {y}", sign * x);
        }
    }
}

#[test]
fn adjusted_pcoa_and_dbrda_match_vegan() {
    for name in CASES {
        for which in DISTANCES {
            let c = case(name, which);
            let tag = format!("{name} {which}");
            // Adjusted for z and batch: total, removed by the adjustment, first three eigenvalues.
            let condition = Matrix::from_columns(&[c.z.columns(), c.batch.columns()].concat());
            let m = dbrda(&c.g, Some(&condition), None, 3, 2).unwrap();
            let r = &read(&format!("{name}_{which}_partial_eigen.txt"))[0];
            close(&format!("{tag} total"), m.total, r[0], 1e-10);
            close(&format!("{tag} conditioned"), m.conditioned, r[1], 1e-9);
            for k in 0..3 {
                close(&format!("{tag} adjusted eigenvalue {k}"), m.unconstrained.eigenvalues[k], r[2 + k], 1e-9);
            }
            same_axes(&format!("{tag} adjusted PCoA"), &m.unconstrained.coordinates, 3, &read(&format!("{name}_{which}_partial_points.txt")));

            // Constrained by group and x, adjusted for z.
            let constraints = Matrix::from_columns(&[c.group.columns(), c.x.columns()].concat());
            let m = dbrda(&c.g, Some(&columns(&c.z)), Some(&constraints), 3, 2).unwrap();
            let r = &read(&format!("{name}_{which}_dbrda_eigen.txt"))[0];
            let constrained = m.constrained.as_ref().unwrap();
            close(&format!("{tag} dbrda conditioned"), m.conditioned, r[1], 1e-9);
            close(&format!("{tag} dbrda constrained total"), constrained.total, r[2], 1e-9);
            let points = read(&format!("{name}_{which}_dbrda_points.txt"));
            let kc = points[0].len();
            for k in 0..kc {
                close(&format!("{tag} constrained eigenvalue {k}"), constrained.eigenvalues[k], r[3 + k], 1e-9);
            }
            for k in 0..3 {
                close(&format!("{tag} residual eigenvalue {k}"), m.unconstrained.eigenvalues[k], r[3 + kc + k], 1e-9);
            }
            same_axes(&format!("{tag} dbRDA"), &constrained.coordinates, constrained.n_axes, &points);
            same_axes(&format!("{tag} dbRDA wa"), m.weighted.as_ref().unwrap(), constrained.n_axes, &read(&format!("{name}_{which}_dbrda_wa.txt")));
            let arrow = biplot(&m, &c.x.columns()[0]);
            for (k, r) in read(&format!("{name}_{which}_dbrda_biplot.txt"))[0].iter().enumerate() {
                close(&format!("{tag} biplot {k}"), arrow[k].abs(), r.abs(), 1e-8);
            }
        }
    }
}

#[test]
fn forward_selection_matches_ordir2step() {
    for name in CASES {
        for which in DISTANCES {
            let c = case(name, which);
            let candidates = [columns(&c.group), columns(&c.x), columns(&c.z), columns(&c.batch), columns(&c.noise)];
            let free = Permuter::new(c.n, &Scheme::Free, 1).unwrap();
            let perms = Permutations { count: 999, stop_after: None, permuter: &free, threads: 4 };
            let s = forward_selection(&c.g, &candidates, None, &SelectionOptions::default(), &perms).unwrap();
            // R rows: candidate (-1 = nothing chosen), adjusted R² of all candidates, adjusted R² after the step, p
            let r = read(&format!("{name}_{which}_selection.txt"));
            let tag = format!("{name} {which}");
            close(&format!("{tag} full adjusted R2"), s.full_adjusted_r2.unwrap(), r[0][1], 1e-9);
            if r[0][0] < 0.0 {
                assert!(s.steps.is_empty(), "{tag}: R chose nothing, we chose {:?}", s.steps.iter().map(|x| x.candidate).collect::<Vec<_>>());
                continue;
            }
            assert_eq!(s.steps.iter().map(|x| x.candidate as f64).collect::<Vec<_>>(), r.iter().map(|x| x[0]).collect::<Vec<_>>(), "{tag} chosen variables");
            for (k, step) in s.steps.iter().enumerate() {
                close(&format!("{tag} step {k} adjusted R2"), step.adjusted_r2, r[k][2], 1e-9);
                assert!((step.p - r[k][3]).abs() < 0.03, "{tag} step {k} p: {} vs R {}", step.p, r[k][3]);
            }
        }
    }
}

fn counts(name: &str) -> (Vec<f64>, usize, usize) {
    let rows = read(&format!("{name}_counts.txt"));
    (rows.concat(), rows[0].len(), rows.len())
}

fn same_matrix(what: &str, actual: &[f64], expected: &[Vec<f64>], tolerance: f64) {
    let e = expected.concat();
    assert_eq!(actual.len(), e.len(), "{what}");
    let scale = e.iter().fold(1e-300f64, |m, v| m.max(v.abs()));
    for (k, (a, b)) in actual.iter().zip(&e).enumerate() {
        assert!((a - b).abs() <= tolerance * scale, "{what} [{k}]: {a} vs R {b}");
    }
}

#[test]
fn simper_matches_vegan() {
    for name in CASES {
        let (c, n, p) = counts(name);
        let groups = &read(&format!("{name}_groups.txt"))[0];
        let members = |g: f64| (0..n).filter(|i| groups[*i] == g).collect::<Vec<usize>>();
        let s = binfire_stats::simper::simper(&c, n, p, &members(0.0), &members(1.0), 3).unwrap();
        close(&format!("{name} overall"), s.overall, read(&format!("{name}_simper_overall.txt"))[0][0], 1e-12);
        // R rows per taxon: average, sd, ratio, mean in group a, mean in group b
        let r = read(&format!("{name}_simper.txt"));
        for t in &s.taxa {
            let e = &r[t.taxon];
            for (field, a, b) in [("average", t.average, e[0]), ("sd", t.sd, e[1]), ("ratio", t.ratio, e[2]), ("mean a", t.mean_a, e[3]), ("mean b", t.mean_b, e[4])] {
                close(&format!("{name} taxon {} {field}", t.taxon), a, b, 1e-10);
            }
        }
        assert!(s.taxa.windows(2).all(|w| w[0].average >= w[1].average));
        // Permutation p-values: random on both sides, so close but not equal. NA in R is a taxon absent from both groups.
        let expected = &read(&format!("{name}_simper_p.txt"))[0];
        let tested = binfire_stats::simper::simper_test(&c, n, p, &members(0.0), &members(1.0), 999, None, 1, 3).unwrap();
        for (t, (p_value, _)) in tested.iter().enumerate() {
            if expected[t].is_nan() || p_value.is_nan() {
                assert!(expected[t].is_nan() && p_value.is_nan(), "{name} taxon {t}: {p_value} vs R {}", expected[t]);
            } else {
                assert!((p_value - expected[t]).abs() < 0.08, "{name} taxon {t} p: {p_value} vs R {}", expected[t]);
            }
        }
    }
}

#[test]
fn alpha_diversity_matches_vegan() {
    use binfire_stats::alpha;
    for name in CASES {
        let (c, n, p) = counts(name);
        // R rows: observed, Shannon, Simpson, inverse Simpson, Pielou, Chao1, se Chao1, ACE, Fisher's alpha, rarefied richness
        let r = read(&format!("{name}_alpha.txt"));
        let depth = (0..n).map(|s| (0..p).map(|t| c[t * n + s]).sum::<f64>()).fold(f64::INFINITY, f64::min);
        for s in 0..n {
            let x: Vec<f64> = (0..p).map(|t| c[t * n + s]).collect();
            let chao = alpha::chao1(&x);
            let got = [
                alpha::observed(&x), alpha::shannon(&x), alpha::simpson(&x), alpha::inverse_simpson(&x), alpha::pielou(&x),
                chao.estimate, chao.std_error, alpha::ace(&x), alpha::fisher_alpha(&x).unwrap(), alpha::expected_richness(&x, depth).unwrap(),
            ];
            for (k, v) in got.iter().enumerate() {
                if r[k][s].is_nan() {
                    assert!(v.is_nan(), "{name} sample {s} measure {k}: {v} vs R NaN");
                } else {
                    // R finds Fisher's alpha with a root search that stops at about 4 digits; ours solves the equation to the last digit.
                    close(&format!("{name} sample {s} measure {k}"), *v, r[k][s], if k == 8 { 1e-4 } else { 1e-10 });
                }
            }
        }
    }
}

#[test]
fn further_distances_and_transformations_match_vegan() {
    for name in CASES {
        let (c, n, p) = counts(name);
        let d = |metric, values: &[f64]| distance::matrix(metric, values, n, p, 2);
        same_matrix(&format!("{name} manhattan"), &d(Metric::Manhattan, &c), &read(&format!("{name}_manhattan.txt")), 1e-13);
        same_matrix(&format!("{name} canberra"), &d(Metric::Canberra, &c), &read(&format!("{name}_canberra.txt")), 1e-13);
        same_matrix(&format!("{name} sorensen"), &d(Metric::Sorensen, &c), &read(&format!("{name}_sorensen.txt")), 1e-13);
        same_matrix(&format!("{name} jsd"), &d(Metric::JensenShannon, &c), &read(&format!("{name}_jsd.txt")), 1e-12);
        same_matrix(&format!("{name} hellinger distance"), &d(Metric::Euclidean, &transform::hellinger(&c, n, p)), &read(&format!("{name}_hellinger_dist.txt")), 1e-13);
        same_matrix(&format!("{name} robust aitchison"), &d(Metric::Euclidean, &transform::rclr(&c, n, p)), &read(&format!("{name}_robust_aitchison.txt")), 1e-12);
        same_matrix(&format!("{name} hellinger"), &transform::hellinger(&c, n, p), &read(&format!("{name}_hellinger.txt")), 1e-14);
        same_matrix(&format!("{name} rclr"), &transform::rclr(&c, n, p), &read(&format!("{name}_rclr.txt")), 1e-13);
        same_matrix(&format!("{name} clr pseudocount"), &transform::clr_pseudocount(&c, n, p, 0.5), &read(&format!("{name}_clr_half.txt")), 1e-13);
        same_matrix(&format!("{name} alr"), &transform::alr(&c, n, p, 2, 1.0).unwrap(), &read(&format!("{name}_alr.txt")), 1e-13);
    }
}

#[test]
fn envfit_matches_vegan() {
    use binfire_stats::envfit::{factor, vector, Fit};
    for name in CASES {
        let points = read(&format!("{name}_bray_pcoa_points.txt"));
        let scores = Matrix::from_rows(points.len(), 3, points.concat());
        let c = case(name, "bray");
        let permuter = Permuter::new(c.n, &Scheme::Free, 1).unwrap();
        let fit = Fit { permutations: 9999, permuter: &permuter, threads: 4 };
        // R rows x, z, noise: direction on three axes, r², p
        let r = read(&format!("{name}_envfit_vectors.txt"));
        for (k, (label, term)) in [("x", &c.x), ("z", &c.z), ("noise", &c.noise)].into_iter().enumerate() {
            let Term::Numeric(values) = term else { unreachable!() };
            let v = vector(&scores, values, &fit).unwrap();
            for axis in 0..3 {
                assert!((v.direction[axis] - r[k][axis]).abs() < 1e-9, "{name} {label} direction {axis}: {} vs R {}", v.direction[axis], r[k][axis]);
            }
            close(&format!("{name} {label} r2"), v.r2, r[k][3], 1e-9);
            close_p(&format!("{name} {label}"), v.p, r[k][4]);
        }
        // Centroids: the levels of g, then those of batch. r² and p: rows g, batch.
        let centroids = read(&format!("{name}_envfit_centroids.txt"));
        let r = read(&format!("{name}_envfit_factors.txt"));
        let mut row = 0;
        for (k, (label, codes)) in [("g", &c.codes), ("batch", &c.batch_codes)].into_iter().enumerate() {
            let f = factor(&scores, codes, &fit).unwrap();
            for g in 0..f.centroids.len() / 3 {
                for axis in 0..3 {
                    assert!((f.centroids[g * 3 + axis] - centroids[row][axis]).abs() < 1e-10, "{name} {label} centroid {g} axis {axis}");
                }
                row += 1;
            }
            close(&format!("{name} {label} r2"), f.r2, r[k][0], 1e-9);
            close_p(&format!("{name} {label}"), f.p, r[k][1]);
        }
    }
}

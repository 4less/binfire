//! How long the methods take with 1 and with several threads:  cargo run --release --example speed
use binfire_stats::design::PartialDesign;
use binfire_stats::linalg::Matrix;
use binfire_stats::permanova::{self, Gower, Permutations};
use binfire_stats::permute::{Permuter, Scheme};
use binfire_stats::{dispersion, distance, distance::Metric, ordination, pcoa, rng::Rng};
use std::time::Instant;

fn main() {
    let (n, p) = (1700, 1000);
    let mut rng = Rng::new(42);
    let values: Vec<f64> = (0..n * p).map(|_| if rng.uniform() < 0.8 { 0.0 } else { (rng.uniform() * 1000.0).floor() + 1.0 }).collect();
    let codes: Vec<u32> = (0..n).map(|i| (i % 3) as u32).collect();
    let numeric: Vec<f64> = (0..n).map(|_| rng.uniform()).collect();
    let covariates = Matrix::from_columns(&[vec![1.0; n], (0..n).map(|_| rng.uniform()).collect(), (0..n).map(|i| (i % 2) as f64).collect()]);
    let all = std::thread::available_parallelism().map_or(1, |t| t.get());
    println!("{n} samples x {p} taxa, 999 permutations");
    for threads in [1, all] {
        let time = |f: &mut dyn FnMut()| { let t = Instant::now(); f(); t.elapsed().as_secs_f64() };
        let mut dist = Vec::new();
        let a = time(&mut || dist = distance::matrix(Metric::BrayCurtis, &values, n, p, threads));
        let b = time(&mut || { pcoa::pcoa(&dist, n, 3, threads).unwrap(); });
        let c = time(&mut || { permanova::test(&dist, n, &codes, 999, None, 1, threads); });
        let g = Gower::from_distances(&dist, n).unwrap();
        let free = Permuter::new(n, &Scheme::Free, 1).unwrap();
        let perms = Permutations { count: 999, stop_after: None, permuter: &free, threads };
        let design = PartialDesign::new(&covariates, &Matrix::from_columns(std::slice::from_ref(&numeric))).unwrap();
        let d = time(&mut || { permanova::partial(&g, &design, &perms).unwrap(); });
        let e = time(&mut || { ordination::dbrda(&g, Some(&covariates), None, 3, threads).unwrap(); });
        let f = time(&mut || { dispersion::betadisper(&dist, n, &codes, true).unwrap(); });
        println!("{threads:>2} threads: distances {a:.2} s, PCoA {b:.2} s, PERMANOVA {c:.2} s, adjusted PERMANOVA (2 covariates) {d:.2} s, adjusted PCoA {e:.2} s, PERMDISP {f:.3} s");
    }
}

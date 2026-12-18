//! How long the methods take with 1 and with several threads:  cargo run --release --example speed
use binfire_stats::{distance, distance::Metric, pcoa, permanova, rng::Rng};
use std::time::Instant;

fn main() {
    let (n, p) = (1700, 1000);
    let mut rng = Rng::new(42);
    let values: Vec<f64> = (0..n * p).map(|_| if rng.uniform() < 0.8 { 0.0 } else { (rng.uniform() * 1000.0).floor() + 1.0 }).collect();
    let codes: Vec<u32> = (0..n).map(|i| (i % 3) as u32).collect();
    let all = std::thread::available_parallelism().map_or(1, |t| t.get());
    println!("{n} samples x {p} taxa");
    for threads in [1, all] {
        let t = Instant::now();
        let dist = distance::matrix(Metric::BrayCurtis, &values, n, p, threads);
        let a = t.elapsed().as_secs_f64();
        let t = Instant::now();
        let _ = pcoa::pcoa(&dist, n, 3, threads).unwrap();
        let b = t.elapsed().as_secs_f64();
        let t = Instant::now();
        let r = permanova::test(&dist, n, &codes, 999, None, 1, threads);
        let c = t.elapsed().as_secs_f64();
        println!("{threads:>2} threads: distances {a:.2} s, PCoA {b:.2} s, PERMANOVA {c:.2} s (p = {:.3})", r.p);
    }
}

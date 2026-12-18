//! How long differential abundance takes:  cargo run --release --example speed_taxa
use binfire_stats::design::Term;
use binfire_stats::diffabund::{run, Method, Options};
use binfire_stats::rng::Rng;
use std::time::Instant;

fn main() {
    let (n, p) = (1700, 1000);
    let mut rng = Rng::new(42);
    let values: Vec<f64> = (0..n * p).map(|_| if rng.uniform() < 0.8 { 0.0 } else { (rng.uniform() * 1000.0).floor() + 1.0 }).collect();
    let groups = Term::Factor((0..n).map(|i| (i % 3) as u32).collect());
    let covariates = [Term::Numeric((0..n).map(|_| rng.uniform()).collect()), Term::Factor((0..n).map(|i| (i % 2) as u32).collect())];
    let all = std::thread::available_parallelism().map_or(1, |t| t.get());
    println!("{n} samples x {p} taxa, 3 groups (with pairwise tests)");
    for threads in [1, all] {
        let mut line = format!("{threads:>2} threads:");
        for (method, label) in [(Method::ClrRank, "rank test"), (Method::ClrLinear, "linear model"), (Method::Presence, "presence")] {
            for (adjusted, tag) in [(false, ""), (true, " adjusted")] {
                let t = Instant::now();
                let o = run(&values, n, p, &groups, if adjusted { &covariates } else { &[] }, &Options { method, threads, ..Options::default() }).unwrap();
                line += &format!(" {label}{tag} {:.2} s ({} taxa),", t.elapsed().as_secs_f64(), o.taxa.len());
            }
        }
        println!("{}", line.trim_end_matches(','));
    }
}

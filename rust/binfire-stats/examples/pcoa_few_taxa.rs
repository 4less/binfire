//! PCoA of samples that hold very few taxa (the top rank of a taxonomy):  cargo run --release --example pcoa_few_taxa
use binfire_stats::distance::{matrix, Metric};
use binfire_stats::pcoa::pcoa;
use binfire_stats::rng::Rng;
use std::time::Instant;

fn main() {
    let n = 1700;
    for (p, label) in [(2usize, "2 taxa"), (3, "3 taxa"), (40, "40 taxa"), (1000, "1000 taxa")] {
        let mut rng = Rng::new(3);
        // Samples in rows, shares that sum to 1; with 2 taxa nearly all of it is the first one.
        let mut values = vec![0.0; n * p];
        for i in 0..n {
            let mut total = 0.0;
            for j in 0..p {
                let v = if j == 0 { 0.9 + 0.1 * rng.uniform() } else if rng.uniform() < 0.5 { 0.0 } else { rng.uniform() * 0.1 };
                values[i * p + j] = v;
                total += v;
            }
            for j in 0..p {
                values[i * p + j] /= total;
            }
        }
        for metric in [0u32, 1, 2] {
            let dist = matrix(Metric::from_code(metric), &values, n, p, 8);
            let t = Instant::now();
            let r = pcoa(&dist, n, 10, 8).unwrap();
            println!("{label:>10} metric {metric}: {:>8.2} s  eigenvalues {:.3e} {:.3e} {:.3e} .. {:.3e}", t.elapsed().as_secs_f64(), r.eigenvalues[0], r.eigenvalues[1], r.eigenvalues[2], r.eigenvalues[9]);
        }
    }
}

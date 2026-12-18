//! Time of one association test for variables with many levels:  cargo run --release --example assoc_speed
use binfire_stats::association::{between, Options};
use binfire_stats::design::Term;
use binfire_stats::rng::Rng;
use std::time::Instant;

fn main() {
    let n = 1700;
    let mut rng = Rng::new(7);
    let factor = |rng: &mut Rng, levels: u32| Term::Factor((0..n).map(|_| (rng.uniform() * levels as f64) as u32).collect());
    let numeric = |rng: &mut Rng| Term::Numeric((0..n).map(|_| rng.uniform()).collect());
    for (la, lb) in [(3u32, 4u32), (40, 60), (300, 500), (900, 900)] {
        let (a, b) = (factor(&mut rng, la), factor(&mut rng, lb));
        let t = Instant::now();
        let r = between(&a, &b, &Options::default()).unwrap();
        println!("{la:>4} x {lb:<4} levels: {:>8.3} s  p {:.3} strength {:.3}", t.elapsed().as_secs_f64(), r.p, r.strength);
    }
    let (a, b) = (factor(&mut rng, 900), numeric(&mut rng));
    let t = Instant::now();
    between(&a, &b, &Options::default()).unwrap();
    println!(" 900 levels x numeric: {:>8.3} s", t.elapsed().as_secs_f64());
}

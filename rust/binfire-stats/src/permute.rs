//! Permutation tests: drawing permutations and turning them into a p-value.
//! Permutation `i` always comes from its own random stream, so a test gives the same
//! p-value however the permutations are shared out over threads or workers.

use crate::error::{Result, StatError};
use crate::{par, rng::Rng};

/// Which observations may change places.
#[derive(Clone, Debug)]
pub enum Scheme {
    /// Any observation with any other.
    Free,
    /// Only within the same block (e.g. the same subject or batch); one block code per observation
    /// (`strata` in vegan).
    Blocks(Vec<u32>),
}

/// Checks a scheme once and hands out permutations.
pub struct Permuter {
    n: usize,
    /// Positions of the members of each block (one block for `Free`).
    blocks: Vec<Vec<usize>>,
    seed: u32,
}

impl Permuter {
    pub fn new(n: usize, scheme: &Scheme, seed: u32) -> Result<Permuter> {
        let blocks = match scheme {
            Scheme::Free => vec![(0..n).collect()],
            Scheme::Blocks(codes) => {
                if codes.len() != n {
                    return Err(StatError::SizeMismatch("Needs one block per observation.".into()));
                }
                let mut order: Vec<usize> = (0..n).collect();
                order.sort_by_key(|i| codes[*i]);
                let mut blocks: Vec<Vec<usize>> = Vec::new();
                for i in order {
                    match blocks.last_mut() {
                        Some(b) if codes[b[0]] == codes[i] => b.push(i),
                        _ => blocks.push(vec![i]),
                    }
                }
                blocks
            }
        };
        Ok(Permuter { n, blocks, seed })
    }

    /// Permutation number `index`: `out[i]` is the observation that moves to position i.
    pub fn permutation(&self, index: usize) -> Vec<usize> {
        let mut rng = Rng::stream(self.seed, index as u32);
        let mut out: Vec<usize> = (0..self.n).collect();
        for block in &self.blocks {
            let mut members = block.clone();
            rng.shuffle(&mut members);
            for (position, from) in block.iter().zip(members) {
                out[*position] = from;
            }
        }
        out
    }
}

/// p-value from the outcomes of permutations taken in order (true = at least as extreme as observed).
/// With `stop_after`, sampling ends once that many were extreme (Besag & Clifford 1991): a clearly
/// non-significant test then needs few permutations and p stays valid. Returns (p, permutations used).
pub fn p_value(extreme: &[bool], stop_after: Option<usize>) -> (f64, usize) {
    let mut exceed = 0;
    for (k, e) in extreme.iter().enumerate() {
        if *e {
            exceed += 1;
            if stop_after == Some(exceed) {
                return (exceed as f64 / (k as f64 + 1.0), k + 1);
            }
        }
    }
    ((exceed as f64 + 1.0) / (extreme.len() as f64 + 1.0), extreme.len())
}

/// Permutations are done in blocks of this size per thread, so early stopping wastes little work.
const BLOCK: usize = 64;

/// Runs up to `permutations` permutations on `threads` threads. `is_extreme(i)` does permutation `i`
/// and says whether its statistic is at least as extreme as the observed one. Returns (p, permutations used).
pub fn run<F>(permutations: usize, stop_after: Option<usize>, threads: usize, is_extreme: F) -> (f64, usize)
where
    F: Fn(usize) -> bool + Sync,
{
    run_ranges(permutations, stop_after, threads, |range| range.map(&is_extreme).collect())
}

/// As `run`, for tests that are cheaper when they do several permutations at once: `extreme(range)`
/// gives the outcome of each permutation of the range.
pub fn run_ranges<F>(permutations: usize, stop_after: Option<usize>, threads: usize, extreme_of: F) -> (f64, usize)
where
    F: Fn(std::ops::Range<usize>) -> Vec<bool> + Sync,
{
    let threads = threads.max(1);
    let mut extreme: Vec<bool> = Vec::with_capacity(permutations);
    while extreme.len() < permutations {
        let from = extreme.len();
        let to = (from + BLOCK * threads).min(permutations);
        let pieces = par::ranges(to - from, threads);
        let done = par::map(pieces.len(), threads, |k| extreme_of(from + pieces[k].start..from + pieces[k].end));
        extreme.extend(done.into_iter().flatten());
        if let Some(stop) = stop_after {
            if extreme.iter().filter(|e| **e).count() >= stop {
                break;
            }
        }
    }
    p_value(&extreme, stop_after)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_permutations_move_everything_and_repeat() {
        let p = Permuter::new(50, &Scheme::Free, 3).unwrap();
        let a = p.permutation(7);
        assert_eq!(a, p.permutation(7));
        assert_ne!(a, p.permutation(8));
        let mut sorted = a.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, (0..50).collect::<Vec<_>>());
    }

    #[test]
    fn blocks_keep_observations_in_their_block() {
        let codes: Vec<u32> = (0..60).map(|i| (i % 4) as u32).collect();
        let p = Permuter::new(60, &Scheme::Blocks(codes.clone()), 1).unwrap();
        let mut moved = false;
        for index in 0..20 {
            let perm = p.permutation(index);
            for (i, from) in perm.iter().enumerate() {
                assert_eq!(codes[i], codes[*from]);
                moved |= i != *from;
            }
        }
        assert!(moved);
        assert!(Permuter::new(5, &Scheme::Blocks(vec![0, 1]), 1).is_err());
    }

    #[test]
    fn p_value_rules() {
        let flags = [false, true, false, true, true];
        assert_eq!(p_value(&flags, None), (4.0 / 6.0, 5));
        assert_eq!(p_value(&flags, Some(2)), (2.0 / 4.0, 4));
        assert_eq!(p_value(&[false; 9], Some(3)), (0.1, 9));
    }

    #[test]
    fn run_is_independent_of_threads() {
        let rule = |i: usize| Rng::stream(9, i as u32).uniform() < 0.07;
        for stop in [None, Some(10)] {
            let one = run(999, stop, 1, rule);
            assert_eq!(one, run(999, stop, 7, rule));
        }
    }
}

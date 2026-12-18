//! Seeded random numbers, so that p-values are the same on every run.

/// mulberry32: the generator the app has always used.
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: u32) -> Self {
        Rng(seed)
    }

    /// A generator of its own for piece `index` of a calculation. Pieces can then
    /// run in any order and on any thread without changing the result.
    pub fn stream(seed: u32, index: u32) -> Self {
        // splitmix-style mixing, so that neighbouring indices give unrelated streams
        let mut z = seed ^ index.wrapping_mul(0x9E37_79B9);
        z = (z ^ (z >> 16)).wrapping_mul(0x85EB_CA6B);
        z = (z ^ (z >> 13)).wrapping_mul(0xC2B2_AE35);
        Rng(z ^ (z >> 16))
    }

    /// Uniform in [0, 1).
    pub fn uniform(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
    }

    /// Fisher-Yates shuffle.
    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            let j = (self.uniform() * (i as f64 + 1.0)).floor() as usize;
            items.swap(i, j);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_typescript_generator() {
        // First values of mulberry32(42) in JavaScript.
        let mut r = Rng::new(42);
        let expected = [0.6011037519201636, 0.44829055899754167, 0.8524657934904099];
        for e in expected {
            assert!((r.uniform() - e).abs() < 1e-15);
        }
    }

    #[test]
    fn streams_differ_and_repeat() {
        let a: Vec<f64> = (0..4).map(|_| Rng::stream(1, 0).uniform()).collect();
        assert!(a.iter().all(|v| *v == a[0]));
        assert_ne!(Rng::stream(1, 0).uniform(), Rng::stream(1, 1).uniform());
    }

    #[test]
    fn shuffle_keeps_all_items() {
        let mut v: Vec<u32> = (0..100).collect();
        Rng::new(3).shuffle(&mut v);
        let mut sorted = v.clone();
        sorted.sort();
        assert_eq!(sorted, (0..100).collect::<Vec<u32>>());
        assert_ne!(v, sorted);
    }
}

//! Runs independent pieces of work on several threads.

/// Results of `work(0..n_tasks)`, in order. Threads take the next free task, so
/// tasks of unequal size are balanced. With one thread, or in WebAssembly,
/// everything runs on the calling thread.
pub fn map<T, F>(n_tasks: usize, threads: usize, work: F) -> Vec<T>
where
    T: Send,
    F: Fn(usize) -> T + Sync,
{
    #[cfg(not(target_arch = "wasm32"))]
    if threads > 1 && n_tasks > 1 {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let next = AtomicUsize::new(0);
        let mut done: Vec<(usize, T)> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..threads.min(n_tasks))
                .map(|_| {
                    scope.spawn(|| {
                        let mut mine = Vec::new();
                        loop {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            if i >= n_tasks {
                                return mine;
                            }
                            mine.push((i, work(i)));
                        }
                    })
                })
                .collect();
            handles.into_iter().flat_map(|h| h.join().expect("a worker thread panicked")).collect()
        });
        done.sort_by_key(|(i, _)| *i);
        return done.into_iter().map(|(_, t)| t).collect();
    }
    let _ = threads;
    (0..n_tasks).map(work).collect()
}

/// Splits `0..n` into at most `pieces` ranges of nearly equal length.
pub fn ranges(n: usize, pieces: usize) -> Vec<std::ops::Range<usize>> {
    let pieces = pieces.clamp(1, n.max(1));
    (0..pieces).map(|k| (k * n / pieces)..((k + 1) * n / pieces)).filter(|r| !r.is_empty()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_order_with_any_number_of_threads() {
        let expected: Vec<usize> = (0..1000).map(|i| i * i).collect();
        for threads in [1, 2, 7, 64] {
            assert_eq!(map(1000, threads, |i| i * i), expected);
        }
    }

    #[test]
    fn ranges_cover_everything_once() {
        for (n, pieces) in [(10, 3), (3, 10), (0, 4), (100, 1)] {
            let covered: Vec<usize> = ranges(n, pieces).into_iter().flatten().collect();
            assert_eq!(covered, (0..n).collect::<Vec<_>>());
        }
    }
}

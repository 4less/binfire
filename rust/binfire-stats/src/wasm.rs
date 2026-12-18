//! Interface for the browser. A WebAssembly module has one thread, so the page
//! starts several workers, each with its own instance, and gives every worker a
//! piece of the work (rows of the distance matrix, a range of permutations).
//!
//! The caller owns all memory: `alloc`, fill, call, read, `dealloc`.

use crate::{distance, pcoa, permanova};
use std::slice::{from_raw_parts, from_raw_parts_mut};

/// Room for `len` 64-bit numbers.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut f64 {
    let mut v = Vec::<f64>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` must come from `alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut f64, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}

/// Distances from the samples `from .. to` to all later samples, written into the
/// full n x n matrix `dist` (both triangles). `samples` has one row per sample.
///
/// # Safety
/// `samples` must hold n * p numbers and `dist` n * n.
#[no_mangle]
pub unsafe extern "C" fn distance_rows(metric: u32, samples: *const f64, n: usize, p: usize, from: usize, to: usize, dist: *mut f64) {
    let samples = from_raw_parts(samples, n * p);
    let dist = from_raw_parts_mut(dist, n * n);
    for i in from..to.min(n) {
        for (k, d) in distance::row(distance::Metric::from_code(metric), samples, n, p, i).into_iter().enumerate() {
            let j = i + 1 + k;
            dist[i * n + j] = d;
            dist[j * n + i] = d;
        }
    }
}

/// PCoA. Writes n * n_axes coordinates, then `eigen` = n_axes eigenvalues followed by the trace.
/// Returns the number of axes, or 0 if it failed.
///
/// # Safety
/// `dist` must hold n * n numbers, `coordinates` n * n_axes and `eigen` n_axes + 1.
#[no_mangle]
pub unsafe extern "C" fn pcoa_axes(dist: *const f64, n: usize, n_axes: usize, coordinates: *mut f64, eigen: *mut f64) -> usize {
    let Ok(r) = pcoa::pcoa(from_raw_parts(dist, n * n), n, n_axes, 1) else { return 0 };
    from_raw_parts_mut(coordinates, n * r.n_axes).copy_from_slice(&r.coordinates);
    let out = from_raw_parts_mut(eigen, r.n_axes + 1);
    out[..r.n_axes].copy_from_slice(&r.eigenvalues);
    out[r.n_axes] = r.trace;
    r.n_axes
}

/// Observed PERMANOVA statistics for squared distances: writes F, R², SS between, SS within, SS total.
///
/// # Safety
/// `d2` must hold m * m numbers, `codes` m and `out` 5.
#[no_mangle]
pub unsafe extern "C" fn permanova_statistics(d2: *const f64, m: usize, codes: *const u32, out: *mut f64) {
    let r = permanova::statistics(from_raw_parts(d2, m * m), m, from_raw_parts(codes, m));
    from_raw_parts_mut(out, 5).copy_from_slice(&[r.f, r.r2, r.ss_between, r.ss_within, r.ss_total]);
}

/// Permutations `from .. to`: returns how many were at least as extreme, and
/// writes one byte per permutation (1 = extreme) so that the page can apply the stopping rule in order.
///
/// # Safety
/// `d2` must hold m * m numbers, `codes` m and `extreme` to - from bytes.
#[no_mangle]
pub unsafe extern "C" fn permanova_permute(d2: *const f64, m: usize, codes: *const u32, observed_f: f64, seed: u32, from: usize, to: usize, extreme: *mut u8) -> usize {
    let flags = permanova::permute(from_raw_parts(d2, m * m), m, from_raw_parts(codes, m), observed_f, seed, from..to);
    let out = from_raw_parts_mut(extreme, to - from);
    for (o, f) in out.iter_mut().zip(&flags) {
        *o = *f as u8;
    }
    flags.iter().filter(|f| **f).count()
}

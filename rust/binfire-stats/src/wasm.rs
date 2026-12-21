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

// ─── Whole methods ────────────────────────────────────────────────────────────
//
// These take plain numbers and leave their result in one buffer of numbers, which the caller reads
// through `out_ptr`. They return the length of the result, or -1 with a message behind `error_ptr`.
// Variables are passed as n numbers each, with NaN for a missing value, and a kind: 0 numeric, 1 groups
// (group codes as numbers).

use crate::design::{intercept, model_matrix, orthonormal_addition, Term};
use crate::linalg::{dot, Matrix};
use crate::permanova::Gower;
use crate::permute::{Permuter, Scheme};
use crate::{alpha, diffabund, htest, missing, ordination, screen, simper, transform};
use std::cell::RefCell;

thread_local! {
    static OUT: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

fn finish(result: std::result::Result<Vec<f64>, String>) -> i32 {
    match result {
        Ok(v) => {
            let len = v.len() as i32;
            OUT.with(|o| *o.borrow_mut() = v);
            len
        }
        Err(message) => {
            ERROR.with(|e| *e.borrow_mut() = message);
            -1
        }
    }
}

/// Where the result of the last call is.
#[no_mangle]
pub extern "C" fn out_ptr() -> *const f64 {
    OUT.with(|o| o.borrow().as_ptr())
}

/// The message of the last failed call (UTF-8).
#[no_mangle]
pub extern "C" fn error_ptr() -> *const u8 {
    ERROR.with(|e| e.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn error_len() -> usize {
    ERROR.with(|e| e.borrow().len())
}

unsafe fn term(values: *const f64, n: usize, kind: f64) -> Term {
    let v = from_raw_parts(values, n);
    if kind == 0.0 {
        Term::Numeric(v.to_vec())
    } else {
        Term::Factor(v.iter().map(|x| if x.is_nan() { missing::MISSING } else { *x as u32 }).collect())
    }
}

unsafe fn terms(values: *const f64, kinds: *const f64, k: usize, n: usize) -> Vec<Term> {
    (0..k).map(|j| term(values.add(j * n), n, *kinds.add(j))).collect()
}

unsafe fn indices(values: *const f64, len: usize) -> Vec<usize> {
    from_raw_parts(values, len).iter().map(|v| *v as usize).collect()
}

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// A table (taxa-major) on another scale. kind: 0 as it is, 1 relative abundance, 2 centred log-ratio,
/// 3 rarefied to the smallest sample.
///
/// # Safety
/// `values` must hold n * p numbers.
#[no_mangle]
pub unsafe extern "C" fn normalize(kind: u32, values: *const f64, n: usize, p: usize, seed: u32) -> i32 {
    let v = from_raw_parts(values, n * p);
    finish(match kind {
        1 => Ok(transform::relative(v, n, p)),
        2 => Ok(transform::clr(v, n, p)),
        3 => {
            let depth = (0..n).map(|s| (0..p).map(|t| v[t * n + s]).sum::<f64>()).fold(f64::INFINITY, f64::min);
            transform::rarefy(v, n, p, if depth.is_finite() { depth.floor() as u64 } else { 0 }, seed, 1).map_err(text)
        }
        _ => Ok(v.to_vec()),
    })
}

/// The full n x n distance matrix of a table (taxa-major). metric: see `distance::Metric::from_code`;
/// Jaccard (1) is taken on presence / absence.
///
/// # Safety
/// `values` must hold n * p numbers.
#[no_mangle]
pub unsafe extern "C" fn distances(metric: u32, values: *const f64, n: usize, p: usize) -> i32 {
    let v = from_raw_parts(values, n * p);
    let m = distance::Metric::from_code(metric);
    finish(Ok(if metric == 1 { distance::matrix(m, &transform::presence_absence(v), n, p, 1) } else { distance::matrix(m, v, n, p, 1) }))
}

/// PCoA. Result: number of axes, total variation, then the eigenvalues, then n rows of coordinates.
///
/// # Safety
/// `dist` must hold n * n numbers.
#[no_mangle]
pub unsafe extern "C" fn pcoa_whole(dist: *const f64, n: usize, n_axes: usize) -> i32 {
    finish(pcoa::pcoa(from_raw_parts(dist, n * n), n, n_axes, 1).map_err(text).map(|r| {
        let mut out = vec![r.n_axes as f64, r.trace];
        out.extend(&r.eigenvalues);
        out.extend(&r.coordinates);
        out
    }))
}

/// PCoA of what the given variables leave unexplained. Result: number of axes, total variation,
/// variation removed, then the eigenvalues, then n rows of coordinates.
///
/// # Safety
/// `dist` must hold n * n numbers, `variables` k * n without missing values and `kinds` k.
#[no_mangle]
pub unsafe extern "C" fn pcoa_adjusted(dist: *const f64, n: usize, n_axes: usize, variables: *const f64, kinds: *const f64, k: usize) -> i32 {
    let run = || -> std::result::Result<Vec<f64>, String> {
        let g = Gower::from_distances(from_raw_parts(dist, n * n), n).map_err(text)?;
        let x = model_matrix(&terms(variables, kinds, k, n), false).map_err(text)?.x;
        let rank = orthonormal_addition(&(0..x.cols).map(|j| x.column(j)).collect::<Vec<_>>(), &[intercept(n)]).len();
        if n < rank + 4 {
            return Err("The adjustment variables have too many different values for these samples, so nothing would be left for the adjusted PCoA.".into());
        }
        let r = ordination::dbrda(&g, Some(&x), None, n_axes, 1).map_err(text)?;
        let axes = r.unconstrained;
        let mut out = vec![axes.n_axes as f64, r.total, r.conditioned];
        out.extend(&axes.eigenvalues);
        out.extend(&axes.coordinates);
        Ok(out)
    };
    finish(run())
}

/// PERMANOVA of one variable, adjusted for others, on the samples that have all values; of its
/// permutations only `from .. to` are done, so that one test can be spread over several workers.
/// Result: status (0 tested, 1 too few samples, 2 one value, 3 all values unique, 4 not separable from the
/// adjustment variables, 5 no variation), samples, df, R², adjusted R², F; then one number per permutation,
/// 1 where it was at least as extreme as the data (see `permutation_p`).
///
/// # Safety
/// `dist` must hold n * n numbers, `variable` n, `adjust` k * n and `kinds` k.
#[no_mangle]
pub unsafe extern "C" fn permanova_variable(dist: *const f64, n: usize, variable: *const f64, kind: f64, adjust: *const f64, kinds: *const f64, k: usize, seed: u32, from: usize, to: usize) -> i32 {
    let variable = term(variable, n, kind);
    let adjust = terms(adjust, kinds, k, n);
    let d = from_raw_parts(dist, n * n);
    finish(Ok(match screen::test_variable_piece(d, n, &variable, &adjust.iter().collect::<Vec<_>>(), seed, from..to) {
        Ok((r, flags)) => {
            let mut out = vec![0.0, r.n as f64, r.df as f64, r.r2, r.adjusted_r2, r.f];
            out.extend(flags.iter().map(|f| *f as u8 as f64));
            out
        }
        Err(reason) => vec![match reason {
            screen::Skipped::TooFewSamples => 1.0,
            screen::Skipped::OneValue => 2.0,
            screen::Skipped::AllUnique => 3.0,
            screen::Skipped::Inseparable => 4.0,
            screen::Skipped::NoVariation => 5.0,
        }],
    }))
}

/// Do the groups differ in spread (PERMDISP)? Result: 1, F, p; or a single 0 when it cannot be tested.
///
/// # Safety
/// `dist` must hold n * n numbers and `codes` n.
#[no_mangle]
pub unsafe extern "C" fn group_spread(dist: *const f64, n: usize, codes: *const f64, min_group: usize) -> i32 {
    finish(Ok(match screen::spread(from_raw_parts(dist, n * n), n, &term(codes, n, 1.0), min_group) {
        Some(s) => vec![1.0, s.f, s.p],
        None => vec![0.0],
    }))
}

struct SelectionInput {
    g: Gower,
    columns: Vec<Matrix>,
    condition: Option<Matrix>,
    chosen: Vec<usize>,
}

#[allow(clippy::too_many_arguments)]
unsafe fn selection_input(dist: *const f64, n: usize, candidates: *const f64, candidate_kinds: *const f64, c: usize, adjust: *const f64, kinds: *const f64, k: usize, chosen: *const f64, n_chosen: usize) -> std::result::Result<SelectionInput, String> {
    Ok(SelectionInput {
        g: Gower::from_distances(from_raw_parts(dist, n * n), n).map_err(text)?,
        columns: terms(candidates, candidate_kinds, c, n).iter().map(|t| Matrix::from_columns(&t.columns())).collect(),
        condition: if k > 0 { Some(model_matrix(&terms(adjust, kinds, k, n), false).map_err(text)?.x) } else { None },
        chosen: indices(chosen, n_chosen),
    })
}

fn selection_options(max_steps: usize) -> ordination::SelectionOptions {
    ordination::SelectionOptions { p_enter: 0.05, stop_at_full: true, first_may_exceed_full: true, max_steps }
}

/// One step of the forward selection of variables (dbRDA), without its permutation test: which candidate
/// comes next after the ones in `chosen`? All variables must be complete.
/// Result: starting adjusted R², adjusted R² of all candidates (NaN when there are too many), whether there
/// is a next candidate (1 or 0), its index, df, adjusted R², gain and F; then the number r of candidates not
/// chosen and r times (candidate, gain, the chosen candidate it overlaps with most or -1, the share it has
/// in common with it).
///
/// # Safety
/// `dist` must hold n * n numbers, `candidates` c * n with `candidate_kinds` c, `adjust` k * n with `kinds` k,
/// `chosen` n_chosen indices.
#[no_mangle]
pub unsafe extern "C" fn selection_propose(dist: *const f64, n: usize, candidates: *const f64, candidate_kinds: *const f64, c: usize, adjust: *const f64, kinds: *const f64, k: usize, chosen: *const f64, n_chosen: usize, max_steps: usize) -> i32 {
    let run = || -> std::result::Result<Vec<f64>, String> {
        let input = selection_input(dist, n, candidates, candidate_kinds, c, adjust, kinds, k, chosen, n_chosen)?;
        let p = ordination::propose(&input.g, &input.columns, input.condition.as_ref(), &input.chosen, &selection_options(max_steps)).map_err(text)?;
        let mut out = vec![p.start_adjusted_r2, p.full_adjusted_r2.unwrap_or(f64::NAN)];
        match &p.best {
            Some((step, design)) => {
                let f = crate::permanova::PartialTest::new(&input.g, design).map_err(text)?.f;
                out.extend([1.0, step.candidate as f64, step.df as f64, step.adjusted_r2, step.gain, f]);
            }
            None => out.extend([0.0; 6]),
        }
        let own = |candidate: usize| orthonormal_addition(&(0..input.columns[candidate].cols).map(|j| input.columns[candidate].column(j)).collect::<Vec<_>>(), &[intercept(n)]);
        let spaces: Vec<(usize, Vec<Vec<f64>>)> = input.chosen.iter().map(|candidate| (*candidate, own(*candidate))).collect();
        out.push(p.rest.len() as f64);
        for (candidate, gain) in &p.rest {
            let space = own(*candidate);
            let (mut like, mut most) = (-1.0, 0.0);
            for (other, basis) in &spaces {
                let shared = space.iter().map(|a| basis.iter().map(|b| dot(a, b).powi(2)).sum::<f64>()).sum::<f64>() / space.len().max(1) as f64;
                if shared > most {
                    (like, most) = (*other as f64, shared);
                }
            }
            out.extend([*candidate as f64, *gain, like, most]);
        }
        Ok(out)
    };
    finish(run())
}

/// Permutations `from .. to` of the test of the next candidate (see `selection_propose`).
/// Result: one number per permutation, 1 where it was at least as extreme as the data.
///
/// # Safety
/// As `selection_propose`.
#[no_mangle]
pub unsafe extern "C" fn selection_permute(dist: *const f64, n: usize, candidates: *const f64, candidate_kinds: *const f64, c: usize, adjust: *const f64, kinds: *const f64, k: usize, chosen: *const f64, n_chosen: usize, max_steps: usize, seed: u32, from: usize, to: usize) -> i32 {
    let run = || -> std::result::Result<Vec<f64>, String> {
        let input = selection_input(dist, n, candidates, candidate_kinds, c, adjust, kinds, k, chosen, n_chosen)?;
        let p = ordination::propose(&input.g, &input.columns, input.condition.as_ref(), &input.chosen, &selection_options(max_steps)).map_err(text)?;
        let Some((_, design)) = &p.best else { return Err("There is no candidate left to test.".into()) };
        let test = crate::permanova::PartialTest::new(&input.g, design).map_err(text)?;
        let permuter = Permuter::new(n, &Scheme::Free, seed).map_err(text)?;
        Ok(test.extreme(&permuter, from..to).iter().map(|e| *e as u8 as f64).collect())
    };
    finish(run())
}

/// The p-value from the outcomes of permutations taken in order (1 = at least as extreme as the data);
/// with `stop_after` > 0, sampling counts as ended once that many were extreme. Result: p, permutations
/// used, and 1 if the stopping rule ended the test.
///
/// # Safety
/// `extreme` must hold n numbers.
#[no_mangle]
pub unsafe extern "C" fn permutation_p(extreme: *const f64, n: usize, stop_after: usize) -> i32 {
    let flags: Vec<bool> = from_raw_parts(extreme, n).iter().map(|v| *v != 0.0).collect();
    let (p, used) = crate::permute::p_value(&flags, (stop_after > 0).then_some(stop_after));
    let stopped = stop_after > 0 && flags.iter().filter(|f| **f).count() >= stop_after;
    finish(Ok(vec![p, used as f64, stopped as u8 as f64]))
}

/// Differential abundance of every taxon for the samples `samples` of a table (taxa-major, n samples).
/// `variable` and `adjust` hold one value per tested sample. method: 0 rank test on CLR, 1 rank test on
/// relative abundance, 2 linear model on CLR, 3 linear model on log2 relative abundance, 4 presence.
/// Result: test, effect kind, taxa tested t, taxa too rare, groups g, pairs q; the g group codes; q pairs of
/// group positions; then per taxon: index, prevalence, statistic, p, q, effect, rises, g group summaries,
/// and per pair (tested, statistic, p, q, effect, rises).
///
/// # Safety
/// `values` must hold n * p numbers, `samples` m, `variable` m, `adjust` k * m and `kinds` k.
#[no_mangle]
pub unsafe extern "C" fn differential_abundance(values: *const f64, n: usize, p: usize, samples: *const f64, m: usize, variable: *const f64, kind: f64, adjust: *const f64, kinds: *const f64, k: usize, method: u32, min_prevalence: f64, pairwise: u32) -> i32 {
    let options = diffabund::Options {
        method: [diffabund::Method::ClrRank, diffabund::Method::RelRank, diffabund::Method::ClrLinear, diffabund::Method::RelLinear, diffabund::Method::Presence][method.min(4) as usize],
        min_prevalence,
        exactness: htest::Exactness::Auto,
        pairwise: pairwise != 0,
        ..diffabund::Options::default()
    };
    let result = diffabund::run_on(from_raw_parts(values, n * p), n, p, &indices(samples, m), &term(variable, m, kind), &terms(adjust, kinds, k, m), &options);
    finish(result.map_err(text).map(|o| {
        let flat = |t: &diffabund::Tested| [t.statistic, t.p, t.q, t.effect, t.rises as u32 as f64];
        let mut out = vec![o.test as u32 as f64, o.effect as u32 as f64, o.taxa.len() as f64, o.n_rare as f64, o.groups.len() as f64, o.pairs.len() as f64];
        out.extend(o.groups.iter().map(|g| *g as f64));
        out.extend(o.pairs.iter().flat_map(|(a, b)| [*a as f64, *b as f64]));
        for t in &o.taxa {
            out.extend([t.taxon as f64, t.prevalence]);
            out.extend(flat(&t.result));
            out.extend(&t.group_summary);
            for pair in &t.pairwise {
                match pair {
                    Some(c) => {
                        out.push(1.0);
                        out.extend(flat(c));
                    }
                    None => out.extend([0.0; 6]),
                }
            }
        }
        out
    }))
}

/// SIMPER between two groups of samples of a table (taxa-major). Result: overall dissimilarity, then per
/// contributing taxon, strongest first: index, average, sd, ratio, mean in a, mean in b, cumulative share,
/// and the p-value of a Wilcoxon rank-sum test of the taxon between the groups (NaN if it cannot be tested).
///
/// The rank test stands in for the permutation test of `vegan::simper` (`simper::simper_test`), which
/// misleads when the groups differ in size and spread.
///
/// # Safety
/// `values` must hold n * p numbers, `a` na sample indices and `b` nb.
#[no_mangle]
pub unsafe extern "C" fn simper_groups(values: *const f64, n: usize, p: usize, a: *const f64, na: usize, b: *const f64, nb: usize) -> i32 {
    let (v, a, b) = (from_raw_parts(values, n * p), indices(a, na), indices(b, nb));
    finish(simper::simper(v, n, p, &a, &b, 1).map_err(text).map(|s| {
        let mut out = vec![s.overall];
        for t in s.taxa.iter().filter(|t| t.average > 0.0) {
            let of = |g: &[usize]| g.iter().map(|i| v[t.taxon * n + i]).collect::<Vec<f64>>();
            let p_value = htest::wilcoxon_rank_sum(&of(&a), &of(&b), htest::Exactness::Auto).map_or(f64::NAN, |test| test.p);
            out.extend([t.taxon as f64, t.average, t.sd, t.ratio, t.mean_a, t.mean_b, t.cumulative, p_value]);
        }
        out
    }))
}

/// Alpha diversity of every sample of a table (taxa-major). Result per sample: Shannon, Gini-Simpson,
/// observed richness, Chao1, Pielou's evenness.
///
/// # Safety
/// `values` must hold n * p numbers.
#[no_mangle]
pub unsafe extern "C" fn alpha_diversity(values: *const f64, n: usize, p: usize) -> i32 {
    let v = from_raw_parts(values, n * p);
    let mut out = Vec::with_capacity(5 * n);
    for s in 0..n {
        let x: Vec<f64> = (0..p).map(|t| v[t * n + s]).collect();
        out.extend([alpha::shannon(&x), alpha::simpson(&x), alpha::observed(&x), alpha::chao1(&x).estimate, alpha::pielou(&x)]);
    }
    finish(Ok(out))
}

/// Benjamini-Hochberg correction of n p-values; NaN stays NaN and is not counted.
///
/// # Safety
/// `p` must hold n numbers.
#[no_mangle]
pub unsafe extern "C" fn fdr(p: *const f64, n: usize) -> i32 {
    finish(Ok(crate::multiple::adjust(from_raw_parts(p, n), crate::multiple::Method::BenjaminiHochberg)))
}

/// dbRDA with constraints: the ordination of what the constraining variables explain, after the
/// adjustment variables were removed (`dbrda(d ~ constraints + Condition(adjust))`), with a permutation
/// test of all constraints together. Run on the samples that have every value.
/// Result: samples m, constrained axes kc, residual axes ku, variation in total, removed by the adjustment,
/// explained by the constraints and left over, df of the constraints, residual df, F, p, adjusted R²;
/// then the m sample indices, kc eigenvalues, m rows of sample positions, m rows of fitted positions,
/// ku eigenvalues and m rows of the residual axes, and per constraint its direction along the kc axes
/// (NaN for groups, which are drawn as centroids).
///
/// # Safety
/// `dist` must hold n * n numbers, `constraints` c * n, `constraint_kinds` c, `adjust` k * n and `kinds` k.
#[no_mangle]
pub unsafe extern "C" fn dbrda_constrained(dist: *const f64, n: usize, n_axes: usize, constraints: *const f64, constraint_kinds: *const f64, c: usize, adjust: *const f64, kinds: *const f64, k: usize, seed: u32, permutations: usize) -> i32 {
    let run = || -> std::result::Result<Vec<f64>, String> {
        let constraints = terms(constraints, constraint_kinds, c, n);
        let adjust = terms(adjust, kinds, k, n);
        let index = missing::complete_cases(&constraints.iter().chain(adjust.iter()).collect::<Vec<_>>());
        let m = index.len();
        if m < 4 {
            return Err(format!("Only {m} samples have a value for every variable."));
        }
        let constraints: Vec<Term> = constraints.iter().map(|t| missing::subset(t, &index)).collect();
        let adjust: Vec<Term> = adjust.iter().map(|t| missing::subset(t, &index)).collect();
        let d = from_raw_parts(dist, n * n);
        let g = if m == n { Gower::from_distances(d, m) } else { Gower::from_distances(&missing::submatrix(d, n, &index), m) }.map_err(text)?;
        let x = model_matrix(&constraints, false).map_err(text)?.x;
        let z = if adjust.is_empty() { None } else { Some(model_matrix(&adjust, false).map_err(text)?.x) };
        let r = ordination::dbrda(&g, z.as_ref(), Some(&x), n_axes, 1).map_err(text)?;
        let df = r.constraint_basis.len();
        if m < r.condition_basis.len() + df + 2 {
            return Err("The variables have too many different values for these samples, so nothing is left to test them against.".into());
        }
        let design = crate::design::PartialDesign::from_bases(r.condition_basis.clone(), r.constraint_basis.clone()).map_err(text)?;
        let test = permanova::PartialTest::new(&g, &design).map_err(text)?;
        let permuter = Permuter::new(m, &Scheme::Free, seed).map_err(text)?;
        let (p, used) = crate::permute::p_value(&test.extreme(&permuter, 0..permutations), None);
        let t = test.result(p, used);
        let (ss, res, dfr) = (t.terms[0].ss, t.ss_residual, t.df_residual as f64);
        let adjusted_r2 = ((res + ss) / (dfr + df as f64) - res / dfr) / (g.total / (m as f64 - 1.0));
        let axes = r.constrained.as_ref().ok_or("No constraints.")?;
        let rest = &r.unconstrained;
        let mut out = vec![m as f64, axes.n_axes as f64, rest.n_axes as f64, r.total, r.conditioned, axes.total, rest.total, df as f64, dfr, t.terms[0].f, p, adjusted_r2];
        out.extend(index.iter().map(|i| *i as f64));
        out.extend(&axes.eigenvalues);
        out.extend(r.weighted.as_ref().ok_or("No constraints.")?);
        out.extend(&axes.coordinates);
        out.extend(&rest.eigenvalues[..rest.n_axes]);
        out.extend(&rest.coordinates);
        for term in &constraints {
            match term {
                Term::Numeric(v) => out.extend(ordination::biplot(&r, v)),
                Term::Factor(_) => out.extend(std::iter::repeat_n(f64::NAN, axes.n_axes)),
            }
        }
        Ok(out)
    };
    finish(run())
}

/// Fits one variable onto an ordination (`vegan::envfit`), on the samples that have a value for it.
/// `scores` holds n rows of k axes. Result: status (0 fitted, 1 too few samples, 2 one value, 3 all values
/// unique, 5 no variation), samples, r², p; then for a numeric variable its direction (k numbers, length 1),
/// for groups one centroid of k numbers per group code (NaN for groups without samples).
///
/// # Safety
/// `scores` must hold n * k numbers and `variable` n.
#[no_mangle]
pub unsafe extern "C" fn envfit_variable(scores: *const f64, n: usize, k: usize, variable: *const f64, kind: f64, seed: u32, permutations: usize) -> i32 {
    let variable = term(variable, n, kind);
    let index = missing::complete_cases(&[&variable]);
    let m = index.len();
    let all = from_raw_parts(scores, n * k);
    let run = || -> Vec<f64> {
        if m < k + 2 {
            return vec![1.0];
        }
        let variable = missing::subset(&variable, &index);
        let distinct = missing::distinct(&variable);
        if distinct < 2 {
            return vec![2.0];
        }
        let points = Matrix::from_rows(m, k, index.iter().flat_map(|i| all[i * k..(i + 1) * k].iter().copied()).collect());
        let Ok(permuter) = Permuter::new(m, &Scheme::Free, seed) else { return vec![1.0] };
        let fit = crate::envfit::Fit { permutations, permuter: &permuter, threads: 1 };
        match &variable {
            Term::Numeric(v) => match crate::envfit::vector(&points, v, &fit) {
                Ok(f) => [vec![0.0, m as f64, f.r2, f.p], f.direction].concat(),
                Err(_) => vec![5.0],
            },
            Term::Factor(_) if distinct >= m => vec![3.0],
            Term::Factor(codes) => match crate::envfit::factor(&points, codes, &fit) {
                Ok(f) => [vec![0.0, m as f64, f.r2, f.p], f.centroids].concat(),
                Err(_) => vec![5.0],
            },
        }
    };
    finish(Ok(run()))
}

/// How strongly two variables are related, on the samples that have both values.
/// Result: status (0 tested, 1 fewer than 5 samples, 2 a variable has one value there, 5 not testable);
/// then samples, strength (0 to 1), p, test (0 chi-square, 1 Fisher's exact, 2 chi-square with permutations,
/// 3 Wilcoxon, 4 Kruskal-Wallis, 5 Spearman), statistic.
///
/// # Safety
/// `a` and `b` must hold n numbers each.
#[no_mangle]
pub unsafe extern "C" fn association_pair(a: *const f64, kind_a: f64, b: *const f64, kind_b: f64, n: usize, seed: u32) -> i32 {
    use crate::association::{between, Kind, Options};
    let (a, b) = (term(a, n, kind_a), term(b, n, kind_b));
    let index = missing::complete_cases(&[&a, &b]);
    let m = index.len();
    finish(Ok(if m < 5 {
        vec![1.0]
    } else {
        let (a, b) = (missing::subset(&a, &index), missing::subset(&b, &index));
        if missing::distinct(&a) < 2 || missing::distinct(&b) < 2 {
            vec![2.0]
        } else {
            match between(&a, &b, &Options { seed, stop_after: Some(20), ..Options::default() }) {
                Ok(r) => {
                    let test = match r.test {
                        Kind::ChiSquare => 0.0,
                        Kind::FisherExact => 1.0,
                        Kind::ChiSquarePermutation => 2.0,
                        Kind::Wilcoxon => 3.0,
                        Kind::KruskalWallis => 4.0,
                        Kind::Spearman => 5.0,
                    };
                    vec![0.0, m as f64, r.strength, r.p, test, r.statistic, crate::association::separable(&a, &b) as u8 as f64]
                }
                Err(_) => vec![5.0],
            }
        }
    }))
}

/// Spearman's rank correlation of two variables without missing values. Result: rho, two-sided p.
///
/// # Safety
/// `x` and `y` must hold n numbers each.
#[no_mangle]
pub unsafe extern "C" fn spearman_test(x: *const f64, y: *const f64, n: usize) -> i32 {
    let (x, y) = (from_raw_parts(x, n), from_raw_parts(y, n));
    finish(Ok(if n < 3 {
        vec![0.0, 1.0]
    } else {
        let c = crate::cor::spearman(x, y);
        if c.estimate.is_finite() { vec![c.estimate, c.p] } else { vec![0.0, 1.0] }
    }))
}

/// Hierarchical clustering of an n x n distance matrix (`hclust`). linkage: 0 average, 1 complete, 2 single.
/// Result: n − 1 merges of three numbers (the two parts in R's notation, the height), then the n
/// observations in the order of the tree.
///
/// # Safety
/// `dist` must hold n * n numbers.
#[no_mangle]
pub unsafe extern "C" fn hclust_tree(dist: *const f64, n: usize, linkage: u32) -> i32 {
    use crate::cluster::{hclust, Linkage};
    let linkage = match linkage {
        1 => Linkage::Complete,
        2 => Linkage::Single,
        _ => Linkage::Average,
    };
    finish(hclust(from_raw_parts(dist, n * n), n, linkage).map_err(text).map(|h| {
        let mut out = Vec::with_capacity(4 * n);
        for (m, (a, b)) in h.merge.iter().enumerate() {
            out.extend([*a as f64, *b as f64, h.height[m]]);
        }
        out.extend(h.order.iter().map(|i| *i as f64));
        out
    }))
}

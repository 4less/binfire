//! The statistics of binfire.
//!
//! Every method is a plain function on slices, so that it can be tested against R
//! (see `tests/`). Heavy methods are split into independent pieces of work, e.g.
//! rows of a distance matrix or single permutations. `par::map` runs the pieces on
//! several threads; in the browser, where a WebAssembly module has one thread, the
//! page hands the same pieces to several workers (see `wasm`). A result never
//! depends on how many threads or workers were used.
//!
//! Abundance matrices are taxa-major, as in the app: `matrix[taxon * n_samples + sample]`.

// Numerical code reads best with explicit indices.
#![allow(clippy::needless_range_loop)]

pub mod alpha;
pub mod association;
pub mod cluster;
pub mod cor;
pub mod describe;
pub mod design;
pub mod diffabund;
pub mod dispersion;
pub mod envfit;
pub mod dist;
pub mod distance;
pub mod error;
pub mod glm;
pub mod htest;
pub mod linalg;
pub mod missing;
pub mod lm;
pub mod multiple;
pub mod ordination;
pub mod par;
pub mod pcoa;
pub mod permanova;
pub mod permute;
pub mod rng;
pub mod screen;
pub mod simper;
pub mod special;
pub mod transform;
pub mod wasm;

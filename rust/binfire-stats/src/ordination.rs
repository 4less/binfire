//! Distance-based redundancy analysis (dbRDA): ordination with variables adjusted for
//! or used as constraints (`vegan::dbrda`), and forward selection of variables (`vegan::ordiR2step`).

use crate::design::{intercept, orthonormal_addition, PartialDesign};
use crate::error::{Result, StatError};
use crate::linalg::{self, dot, Matrix};
use crate::permanova::{adjusted_r2, partial, project_out, quadratic_form, Gower, Permutations};

/// Axes of one part of an ordination.
pub struct Axes {
    /// Largest first.
    pub eigenvalues: Vec<f64>,
    /// `coordinates[sample * n_axes + axis]`: unit eigenvectors times √eigenvalue.
    pub coordinates: Vec<f64>,
    pub n_axes: usize,
    /// Variation in this part (sum of all its eigenvalues, negative ones included).
    pub total: f64,
}

pub struct Dbrda {
    /// Variation of the whole distance matrix.
    pub total: f64,
    /// Variation removed by the variables that are adjusted for (`Condition(...)` in vegan).
    pub conditioned: f64,
    /// The part the constraining variables explain; None without constraints.
    pub constrained: Option<Axes>,
    /// What is left: the axes of a PCoA adjusted for everything above.
    pub unconstrained: Axes,
}

fn axes(matrix: &[f64], m: usize, n_axes: usize, threads: usize) -> Result<Axes> {
    let total: f64 = (0..m).map(|i| matrix[i * m + i]).sum();
    let k = n_axes.min(m.saturating_sub(1));
    let e = linalg::eigen_largest(&Matrix::from_rows(m, m, matrix.to_vec()), k, threads)?;
    let mut coordinates = vec![0.0; m * k];
    for a in 0..k {
        let scale = e.values[a].max(0.0).sqrt();
        for i in 0..m {
            coordinates[i * k + a] = scale * e.vectors.at(i, a);
        }
    }
    Ok(Axes { eigenvalues: e.values, coordinates, n_axes: k, total })
}

/// dbRDA of a distance matrix. `condition` holds columns to adjust for, `constraints` columns whose
/// effect is to be shown; both without an intercept, either may be None.
/// With only `condition` this is the adjusted PCoA: `dbrda(d ~ Condition(z))`.
pub fn dbrda(g: &Gower, condition: Option<&Matrix>, constraints: Option<&Matrix>, n_axes: usize, threads: usize) -> Result<Dbrda> {
    let m = g.m;
    let columns_of = |x: &Matrix| (0..x.cols).map(|j| x.column(j)).collect::<Vec<_>>();
    let mut basis = vec![intercept(m)];
    let conditioned_basis = match condition {
        Some(z) if z.rows != m => return Err(StatError::SizeMismatch("The adjustment variables and the distance matrix have different numbers of samples.".into())),
        Some(z) => orthonormal_addition(&columns_of(z), &basis),
        None => Vec::new(),
    };
    let after_condition = project_out(&g.values, m, &conditioned_basis);
    let conditioned = g.total - (0..m).map(|i| after_condition[i * m + i]).sum::<f64>();
    basis.extend(conditioned_basis);

    let (constrained, rest) = match constraints {
        None => (None, after_condition),
        Some(x) => {
            if x.rows != m {
                return Err(StatError::SizeMismatch("The constraints and the distance matrix have different numbers of samples.".into()));
            }
            let q = orthonormal_addition(&columns_of(x), &basis);
            if q.is_empty() {
                return Err(StatError::Singular("The constraints add nothing to the adjustment variables.".into()));
            }
            // The fitted part Q Q' R Q Q' has the eigenvalues of the small matrix Q' R Q.
            let k = q.len();
            let rq: Vec<Vec<f64>> = q.iter().map(|c| (0..m).map(|a| dot(&after_condition[a * m..(a + 1) * m], c)).collect()).collect();
            let mut small = Matrix::zeros(k, k);
            for a in 0..k {
                for b in 0..k {
                    small.set(a, b, dot(&q[a], &rq[b]));
                }
            }
            let e = linalg::eigen_symmetric(&small)?;
            let keep = n_axes.min(k);
            let mut coordinates = vec![0.0; m * keep];
            for axis in 0..keep {
                let scale = e.values[axis].max(0.0).sqrt();
                let mut u = vec![0.0; m];
                for (c, column) in q.iter().enumerate() {
                    let f = e.vectors.at(c, axis);
                    for i in 0..m {
                        u[i] += f * column[i];
                    }
                }
                // Same sign rule as everywhere: the largest entry is positive.
                let largest = u.iter().fold(0.0f64, |mx, v| if v.abs() > mx.abs() { *v } else { mx });
                let sign = if largest < 0.0 { -1.0 } else { 1.0 };
                for i in 0..m {
                    coordinates[i * keep + axis] = sign * scale * u[i];
                }
            }
            let total = e.values.iter().sum();
            let constrained = Axes { eigenvalues: e.values[..keep].to_vec(), coordinates, n_axes: keep, total };
            (Some(constrained), project_out(&after_condition, m, &q))
        }
    };
    Ok(Dbrda { total: g.total, conditioned, constrained, unconstrained: axes(&rest, m, n_axes, threads)? })
}

// ─── Forward selection ────────────────────────────────────────────────────────

pub struct SelectionOptions {
    /// A variable enters only with a permutation p-value at or below this (vegan: `Pin = 0.05`).
    pub p_enter: f64,
    /// Stop when the model would exceed the adjusted R² of all candidates together (Blanchet et al. 2008).
    pub stop_at_full: bool,
    /// Do not apply that rule to the first variable. With redundant candidates the best single variable
    /// can exceed all of them together, and the selection would come out empty despite a clear association.
    /// vegan applies the rule to the first variable too (false).
    pub first_may_exceed_full: bool,
    pub max_steps: usize,
}

impl Default for SelectionOptions {
    fn default() -> Self {
        SelectionOptions { p_enter: 0.05, stop_at_full: true, first_may_exceed_full: false, max_steps: usize::MAX }
    }
}

pub struct SelectionStep {
    /// Index into the candidates.
    pub candidate: usize,
    pub df: usize,
    /// Adjusted R² of the model up to and including this variable, and what the variable added.
    pub adjusted_r2: f64,
    pub gain: f64,
    pub f: f64,
    pub p: f64,
}

pub struct Selection {
    /// Adjusted R² of the adjustment variables alone (0 without any).
    pub start_adjusted_r2: f64,
    /// Adjusted R² with all candidates; None when there are too many for the number of samples.
    pub full_adjusted_r2: Option<f64>,
    pub steps: Vec<SelectionStep>,
    /// Candidates not chosen: (index, what each would still add to the adjusted R²).
    pub rest: Vec<(usize, f64)>,
}

/// Adds variables one at a time, always the one that raises the adjusted R² most, until the next one
/// is not significant or a stopping rule applies (`ordiR2step` on a dbRDA).
/// Each candidate is a matrix of its columns; `condition` is adjusted for throughout.
pub fn forward_selection(g: &Gower, candidates: &[Matrix], condition: Option<&Matrix>, options: &SelectionOptions, permutations: &Permutations) -> Result<Selection> {
    let m = g.m;
    let columns_of = |x: &Matrix| (0..x.cols).map(|j| x.column(j)).collect::<Vec<_>>();
    let mut base = vec![intercept(m)];
    if let Some(z) = condition {
        let added = orthonormal_addition(&columns_of(z), &base);
        base.extend(added);
    }
    let explained = |columns: &[Vec<f64>]| columns.iter().map(|q| quadratic_form(&g.values, m, q)).sum::<f64>();
    let mut ss = explained(&base[1..]);
    let mut current = adjusted_r2(ss, g.total, base.len() - 1, m);
    let start_adjusted_r2 = current;

    let everything: Vec<Vec<f64>> = candidates.iter().flat_map(columns_of).collect();
    let all = orthonormal_addition(&everything, &base);
    let df_all = base.len() - 1 + all.len();
    let full_adjusted_r2 = if m > df_all + 3 { Some(adjusted_r2(ss + explained(&all), g.total, df_all, m)) } else { None };

    struct Option_ {
        candidate: usize,
        tested: Vec<Vec<f64>>,
        added: f64,
        adjusted: f64,
    }
    let mut open: Vec<usize> = (0..candidates.len()).collect();
    let evaluate = |open: &[usize], base: &[Vec<f64>], ss: f64, current: f64| -> Vec<Option_> {
        let mut out: Vec<Option_> = open
            .iter()
            .map(|c| {
                let tested = orthonormal_addition(&columns_of(&candidates[*c]), base);
                let added = explained(&tested);
                let adjusted = if tested.is_empty() { current } else { adjusted_r2(ss + added, g.total, base.len() - 1 + tested.len(), m) };
                Option_ { candidate: *c, tested, added, adjusted }
            })
            .collect();
        out.sort_by(|a, b| b.adjusted.total_cmp(&a.adjusted).then(a.candidate.cmp(&b.candidate)));
        out
    };

    let mut steps: Vec<SelectionStep> = Vec::new();
    let mut choices = evaluate(&open, &base, ss, current);
    while !choices.is_empty() && steps.len() < options.max_steps {
        let best = &choices[0];
        if best.tested.is_empty() || m < base.len() + best.tested.len() + 2 || best.adjusted.is_nan() || best.adjusted <= current {
            break;
        }
        let exempt = steps.is_empty() && options.first_may_exceed_full;
        if options.stop_at_full && !exempt && full_adjusted_r2.is_some_and(|full| best.adjusted > full + 1e-12) {
            break;
        }
        let design = PartialDesign::from_bases(base.clone(), best.tested.clone())?;
        let test = partial(g, &design, permutations)?;
        if test.terms[0].p > options.p_enter {
            break;
        }
        steps.push(SelectionStep { candidate: best.candidate, df: best.tested.len(), adjusted_r2: best.adjusted, gain: best.adjusted - current, f: test.terms[0].f, p: test.terms[0].p });
        ss += best.added;
        current = best.adjusted;
        let chosen = best.candidate;
        base.extend(best.tested.clone());
        open.retain(|c| *c != chosen);
        choices = evaluate(&open, &base, ss, current);
    }
    let rest = choices.iter().map(|c| (c.candidate, (c.adjusted - current).max(0.0))).collect();
    Ok(Selection { start_adjusted_r2, full_adjusted_r2, steps, rest })
}

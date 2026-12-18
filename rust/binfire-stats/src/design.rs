//! Design matrices: turning variables into the columns of a model.

use crate::error::{Result, StatError};
use crate::linalg::{self, dot, norm, Matrix};

/// A variable of a model.
#[derive(Clone, Debug)]
pub enum Term {
    /// One column with the values as they are.
    Numeric(Vec<f64>),
    /// A grouping: one code per observation. The lowest code in use is the reference level;
    /// every other level in use gets a 0/1 column (R's treatment contrasts).
    Factor(Vec<u32>),
}

impl Term {
    pub fn len(&self) -> usize {
        match self {
            Term::Numeric(v) => v.len(),
            Term::Factor(c) => c.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// The columns this variable adds to a model that has an intercept.
    pub fn columns(&self) -> Vec<Vec<f64>> {
        match self {
            Term::Numeric(v) => vec![v.clone()],
            Term::Factor(codes) => {
                let mut levels: Vec<u32> = codes.clone();
                levels.sort_unstable();
                levels.dedup();
                levels.iter().skip(1).map(|level| codes.iter().map(|c| (c == level) as u8 as f64).collect()).collect()
            }
        }
    }
}

/// Columns of the interaction of two variables: every product of a column of `a` with a column of `b`.
pub fn interaction(a: &[Vec<f64>], b: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let mut out = Vec::with_capacity(a.len() * b.len());
    for x in a {
        for y in b {
            out.push(x.iter().zip(y).map(|(p, q)| p * q).collect());
        }
    }
    out
}

/// A model matrix and, for each column, the index of the term it belongs to (the intercept has none).
pub struct ModelMatrix {
    pub x: Matrix,
    pub term_of_column: Vec<Option<usize>>,
}

/// Intercept (if wanted) followed by the columns of every term (R's `model.matrix(~ a + b + ...)`).
pub fn model_matrix(terms: &[Term], intercept: bool) -> Result<ModelMatrix> {
    let n = terms.first().map_or(0, |t| t.len());
    if terms.iter().any(|t| t.len() != n) {
        return Err(StatError::SizeMismatch("All variables of a model need the same number of observations.".into()));
    }
    let mut columns = Vec::new();
    let mut term_of_column = Vec::new();
    if intercept {
        columns.push(vec![1.0; n]);
        term_of_column.push(None);
    }
    for (k, term) in terms.iter().enumerate() {
        for column in term.columns() {
            columns.push(column);
            term_of_column.push(Some(k));
        }
    }
    Ok(ModelMatrix { x: Matrix::from_columns(&columns), term_of_column })
}

/// A model split into what is adjusted for (`base`, including the intercept) and what is tested,
/// prepared so that many outcomes can be tested quickly against the same design.
pub struct PartialDesign {
    pub n: usize,
    /// Orthonormal basis of the base columns.
    pub base: Vec<Vec<f64>>,
    /// Orthonormal basis of what the tested columns add to the base.
    pub tested: Vec<Vec<f64>>,
    pub df_residual: usize,
    /// For a single tested column: its part that the base does not explain.
    single: Option<(Vec<f64>, f64)>,
}

impl PartialDesign {
    /// Redundant base columns are dropped. Tested columns that the base (partly) determines are an error,
    /// because the variable can then not be told apart from what is adjusted for.
    pub fn new(base: &Matrix, tested: &Matrix) -> Result<PartialDesign> {
        let n = base.rows;
        if tested.rows != n {
            return Err(StatError::SizeMismatch("Base and tested columns need the same number of observations.".into()));
        }
        let q_base = linalg::qr(base).q_columns();
        let mut left = Vec::with_capacity(tested.cols);
        for j in 0..tested.cols {
            let column = tested.column(j);
            let mut r = column.clone();
            // Twice, so that the rounding errors of the first pass are removed as well.
            for _ in 0..2 {
                for q in &q_base {
                    let c = dot(q, &r);
                    for i in 0..n {
                        r[i] -= c * q[i];
                    }
                }
            }
            if norm(&r) <= linalg::QR_TOLERANCE * norm(&column) {
                return Err(StatError::Singular(if base.cols > 1 {
                    "The variable cannot be separated from the variables that are adjusted for.".into()
                } else {
                    "The variable has only one distinct value.".into()
                }));
            }
            left.push(r);
        }
        let d = linalg::qr(&Matrix::from_columns(&left));
        if d.rank < tested.cols {
            return Err(StatError::Singular("The columns of the variable are redundant.".into()));
        }
        let used = q_base.len() + tested.cols;
        if n <= used {
            return Err(StatError::TooFewObservations { needed: used + 1, got: n });
        }
        let single = if left.len() == 1 { let r = left.remove(0); let rr = dot(&r, &r); Some((r, rr)) } else { None };
        Ok(PartialDesign { n, base: q_base, tested: d.q_columns(), df_residual: n - used, single })
    }

    /// From bases that are already orthonormal: `base` (with the intercept first) and `tested`, orthogonal to it.
    pub fn from_bases(base: Vec<Vec<f64>>, tested: Vec<Vec<f64>>) -> Result<PartialDesign> {
        let n = base.first().map_or(0, |q| q.len());
        let used = base.len() + tested.len();
        if n <= used {
            return Err(StatError::TooFewObservations { needed: used + 1, got: n });
        }
        Ok(PartialDesign { n, base, tested, df_residual: n - used, single: None })
    }

    /// What is left of `y` after removing the base.
    pub fn residual(&self, y: &[f64]) -> Vec<f64> {
        let mut e = y.to_vec();
        for _ in 0..2 {
            for q in &self.base {
                let c = dot(q, &e);
                for i in 0..self.n {
                    e[i] -= c * q[i];
                }
            }
        }
        e
    }

    /// F test of the tested columns after the base (the same as comparing the two nested models with `anova`).
    pub fn test(&self, y: &[f64]) -> PartialFit {
        let e = self.residual(y);
        let reduced = dot(&e, &e);
        let explained: f64 = self.tested.iter().map(|q| dot(q, &e).powi(2)).sum();
        let (df1, df2) = (self.tested.len() as f64, self.df_residual as f64);
        let none = PartialFit { f: f64::NAN, p: f64::NAN, df1, df2, coefficient: f64::NAN, partial_correlation: f64::NAN, partial_r2: f64::NAN };
        if reduced <= 1e-24 * dot(y, y) || reduced == 0.0 {
            return none; // nothing left to explain
        }
        let rest = (reduced - explained).max(0.0);
        let f = (explained / df1) / (rest / df2);
        let (coefficient, partial_correlation) = match &self.single {
            Some((r, rr)) => (dot(r, &e) / rr, dot(r, &e) / (rr * reduced).sqrt()),
            None => (f64::NAN, f64::NAN),
        };
        PartialFit { f, p: crate::dist::f::sf(f, df1, df2), df1, df2, coefficient, partial_correlation, partial_r2: explained / reduced }
    }
}

pub struct PartialFit {
    pub f: f64,
    pub p: f64,
    pub df1: f64,
    pub df2: f64,
    /// Coefficient of a single tested column, in its own units (NaN for several columns).
    pub coefficient: f64,
    /// Partial correlation of a single tested column with the outcome.
    pub partial_correlation: f64,
    /// Share of the variation left after the base that the tested columns explain.
    pub partial_r2: f64,
}

/// Orthonormal columns for what `columns` add to the orthonormal `basis`; columns that add nothing are dropped.
pub fn orthonormal_addition(columns: &[Vec<f64>], basis: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let mut out: Vec<Vec<f64>> = Vec::new();
    for column in columns {
        let mut r = column.clone();
        for _ in 0..2 {
            for q in basis.iter().chain(out.iter()) {
                let c = dot(q, &r);
                for i in 0..r.len() {
                    r[i] -= c * q[i];
                }
            }
        }
        let length = norm(&r);
        if length > linalg::QR_TOLERANCE * norm(column) {
            out.push(r.iter().map(|v| v / length).collect());
        }
    }
    out
}

/// The constant column of length 1, the basis of a model with only an intercept.
pub fn intercept(n: usize) -> Vec<f64> {
    vec![1.0 / (n as f64).sqrt(); n]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn factor_columns_use_the_first_level_as_reference() {
        let t = Term::Factor(vec![2, 0, 5, 2, 0]);
        assert_eq!(t.columns(), vec![vec![1.0, 0.0, 0.0, 1.0, 0.0], vec![0.0, 0.0, 1.0, 0.0, 0.0]]);
        let m = model_matrix(&[Term::Numeric(vec![1.0, 2.0, 3.0, 4.0, 5.0]), t], true).unwrap();
        assert_eq!((m.x.rows, m.x.cols), (5, 4));
        assert_eq!(m.term_of_column, vec![None, Some(0), Some(1), Some(1)]);
    }

    #[test]
    fn inseparable_variables_are_an_error() {
        let base = Matrix::from_columns(&[vec![1.0; 6], vec![0.0, 0.0, 1.0, 1.0, 2.0, 2.0]]);
        let same = Matrix::from_columns(&[vec![1.0, 1.0, 3.0, 3.0, 5.0, 5.0]]);
        assert!(PartialDesign::new(&base, &same).is_err());
        let other = Matrix::from_columns(&[vec![0.3, -1.0, 2.0, 0.1, 0.7, -0.4]]);
        assert_eq!(PartialDesign::new(&base, &other).unwrap().df_residual, 3);
    }
}

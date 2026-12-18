//! Missing values. Numeric variables mark them with NaN, groupings with the code `MISSING`.
//! Methods take complete data; these helpers pick the complete observations and say how many were left out.

use crate::design::Term;

/// Group code of an observation without a value.
pub const MISSING: u32 = u32::MAX;

pub fn is_missing(term: &Term, i: usize) -> bool {
    match term {
        Term::Numeric(v) => v[i].is_nan(),
        Term::Factor(c) => c[i] == MISSING,
    }
}

/// Indices of the observations that have a value in every variable.
pub fn complete_cases(terms: &[&Term]) -> Vec<usize> {
    let n = terms.first().map_or(0, |t| t.len());
    (0..n).filter(|i| terms.iter().all(|t| !is_missing(t, *i))).collect()
}

/// The variable for the given observations only.
pub fn subset(term: &Term, index: &[usize]) -> Term {
    match term {
        Term::Numeric(v) => Term::Numeric(index.iter().map(|i| v[*i]).collect()),
        Term::Factor(c) => Term::Factor(index.iter().map(|i| c[*i]).collect()),
    }
}

/// Rows and columns `index` of a full n x n matrix.
pub fn submatrix(matrix: &[f64], n: usize, index: &[usize]) -> Vec<f64> {
    let mut out = Vec::with_capacity(index.len() * index.len());
    for i in index {
        for j in index {
            out.push(matrix[i * n + j]);
        }
    }
    out
}

/// Number of distinct values (groups in use, or distinct numbers).
pub fn distinct(term: &Term) -> usize {
    match term {
        Term::Numeric(v) => {
            let mut s = v.clone();
            s.sort_by(|a, b| a.total_cmp(b));
            s.dedup();
            s.len()
        }
        Term::Factor(c) => {
            let mut s = c.clone();
            s.sort_unstable();
            s.dedup();
            s.len()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn complete_cases_and_subsets() {
        let x = Term::Numeric(vec![1.0, f64::NAN, 3.0, 4.0]);
        let g = Term::Factor(vec![0, 1, MISSING, 1]);
        let keep = complete_cases(&[&x, &g]);
        assert_eq!(keep, vec![0, 3]);
        assert!(matches!(subset(&g, &keep), Term::Factor(c) if c == vec![0, 1]));
        assert_eq!(submatrix(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0], 3, &[0, 2]), vec![1.0, 3.0, 7.0, 9.0]);
        assert_eq!(distinct(&g), 3);
    }
}

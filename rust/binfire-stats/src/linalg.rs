//! Linear algebra on dense matrices: products, QR, Cholesky, LU, eigenvalues of
//! symmetric matrices (all of them, or the largest few), singular values.

use crate::error::{Result, StatError};
use crate::{par, rng::Rng};

/// A dense matrix, row by row: `data[row * cols + col]`.
#[derive(Clone, Debug, PartialEq)]
pub struct Matrix {
    pub rows: usize,
    pub cols: usize,
    pub data: Vec<f64>,
}

impl Matrix {
    pub fn zeros(rows: usize, cols: usize) -> Matrix {
        Matrix { rows, cols, data: vec![0.0; rows * cols] }
    }

    pub fn identity(n: usize) -> Matrix {
        let mut m = Matrix::zeros(n, n);
        for i in 0..n {
            m.data[i * n + i] = 1.0;
        }
        m
    }

    pub fn from_rows(rows: usize, cols: usize, data: Vec<f64>) -> Matrix {
        assert_eq!(data.len(), rows * cols);
        Matrix { rows, cols, data }
    }

    /// From a list of columns of equal length.
    pub fn from_columns(columns: &[Vec<f64>]) -> Matrix {
        let cols = columns.len();
        let rows = columns.first().map_or(0, |c| c.len());
        let mut m = Matrix::zeros(rows, cols);
        for (j, column) in columns.iter().enumerate() {
            assert_eq!(column.len(), rows);
            for (i, v) in column.iter().enumerate() {
                m.data[i * cols + j] = *v;
            }
        }
        m
    }

    #[inline]
    pub fn at(&self, i: usize, j: usize) -> f64 {
        self.data[i * self.cols + j]
    }

    #[inline]
    pub fn set(&mut self, i: usize, j: usize, v: f64) {
        self.data[i * self.cols + j] = v;
    }

    pub fn row(&self, i: usize) -> &[f64] {
        &self.data[i * self.cols..(i + 1) * self.cols]
    }

    pub fn column(&self, j: usize) -> Vec<f64> {
        (0..self.rows).map(|i| self.at(i, j)).collect()
    }

    pub fn transpose(&self) -> Matrix {
        let mut t = Matrix::zeros(self.cols, self.rows);
        for i in 0..self.rows {
            for j in 0..self.cols {
                t.data[j * self.rows + i] = self.at(i, j);
            }
        }
        t
    }

    /// `self * other`; the rows of the result are shared out over the threads.
    pub fn multiply(&self, other: &Matrix, threads: usize) -> Matrix {
        assert_eq!(self.cols, other.rows);
        let (n, m, k) = (self.rows, other.cols, self.cols);
        let row = |i: usize| {
            let mut out = vec![0.0; m];
            for l in 0..k {
                let a = self.data[i * k + l];
                if a != 0.0 {
                    let b = &other.data[l * m..(l + 1) * m];
                    for j in 0..m {
                        out[j] += a * b[j];
                    }
                }
            }
            out
        };
        let rows = if threads > 1 && n * m * k > 200_000 { par::map(n, threads, row) } else { (0..n).map(row).collect() };
        Matrix { rows: n, cols: m, data: rows.concat() }
    }

    /// `self * vec`; the rows are shared out over the threads.
    pub fn multiply_vec(&self, vec: &[f64], threads: usize) -> Vec<f64> {
        assert_eq!(self.cols, vec.len());
        let row = |i: usize| dot(self.row(i), vec);
        if threads <= 1 || self.rows * self.cols < 65_536 {
            return (0..self.rows).map(row).collect();
        }
        let ranges = par::ranges(self.rows, threads);
        par::map(ranges.len(), threads, |k| ranges[k].clone().map(row).collect::<Vec<f64>>()).concat()
    }
}

#[inline]
pub fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0;
    for i in 0..a.len() {
        s += a[i] * b[i];
    }
    s
}

pub fn norm(a: &[f64]) -> f64 {
    dot(a, a).sqrt()
}

// ─── QR ───────────────────────────────────────────────────────────────────────

/// QR decomposition by Householder reflections, as R's `qr()` (LINPACK `dqrdc2`):
/// a column that is (nearly) a combination of earlier columns is moved to the end
/// and left out, so the first `rank` columns of `pivot` are the ones in use.
pub struct Qr {
    rows: usize,
    cols: usize,
    /// Columns after the reflections: R in the upper triangle.
    r: Vec<Vec<f64>>,
    /// One reflection vector per used column (zero above its diagonal position).
    reflectors: Vec<Vec<f64>>,
    pub rank: usize,
    /// `pivot[k]` is the original index of the column in position k.
    pub pivot: Vec<usize>,
}

/// Columns whose remaining length is below this share of their length are dropped (R's default for `lm`).
pub const QR_TOLERANCE: f64 = 1e-7;

pub fn qr(a: &Matrix) -> Qr {
    qr_with_tolerance(a, QR_TOLERANCE)
}

pub fn qr_with_tolerance(a: &Matrix, tolerance: f64) -> Qr {
    let (n, p) = (a.rows, a.cols);
    let mut columns: Vec<Vec<f64>> = (0..p).map(|j| a.column(j)).collect();
    let original: Vec<f64> = columns.iter().map(|c| norm(c)).collect();
    let mut norms = original.clone();
    let mut pivot: Vec<usize> = (0..p).collect();
    let mut reflectors = Vec::new();
    let mut candidates = p;
    let mut l = 0;
    while l < candidates.min(n) {
        // Move columns that are nearly dependent on the earlier ones to the end.
        while l < candidates && norm(&columns[l][l..]) <= norms[l] * tolerance {
            columns[l..].rotate_left(1);
            norms[l..].rotate_left(1);
            pivot[l..].rotate_left(1);
            candidates -= 1;
        }
        if l >= candidates {
            break;
        }
        let x = &columns[l];
        let alpha = norm(&x[l..]);
        let alpha = if x[l] > 0.0 { -alpha } else { alpha };
        let mut v = vec![0.0; n];
        v[l..].copy_from_slice(&x[l..]);
        v[l] -= alpha;
        let vv = dot(&v[l..], &v[l..]);
        if vv > 0.0 {
            for column in columns[l..].iter_mut() {
                let f = 2.0 * dot(&v[l..], &column[l..]) / vv;
                for i in l..n {
                    column[i] -= f * v[i];
                }
            }
        }
        reflectors.push(v);
        l += 1;
    }
    let _ = original;
    Qr { rows: n, cols: p, r: columns, reflectors, rank: l, pivot }
}

impl Qr {
    /// Qᵀ y
    pub fn qty(&self, y: &[f64]) -> Vec<f64> {
        let mut out = y.to_vec();
        for (l, v) in self.reflectors.iter().enumerate() {
            let vv = dot(&v[l..], &v[l..]);
            if vv > 0.0 {
                let f = 2.0 * dot(&v[l..], &out[l..]) / vv;
                for i in l..self.rows {
                    out[i] -= f * v[i];
                }
            }
        }
        out
    }

    /// Q y
    pub fn qy(&self, y: &[f64]) -> Vec<f64> {
        let mut out = y.to_vec();
        for (l, v) in self.reflectors.iter().enumerate().rev() {
            let vv = dot(&v[l..], &v[l..]);
            if vv > 0.0 {
                let f = 2.0 * dot(&v[l..], &out[l..]) / vv;
                for i in l..self.rows {
                    out[i] -= f * v[i];
                }
            }
        }
        out
    }

    /// Least-squares coefficients for `y`, in the original column order. Dropped columns get NaN (R shows NA).
    pub fn solve(&self, y: &[f64]) -> Vec<f64> {
        let z = self.qty(y);
        let mut beta = vec![0.0; self.rank];
        for i in (0..self.rank).rev() {
            let mut s = z[i];
            for j in (i + 1)..self.rank {
                s -= self.r[j][i] * beta[j];
            }
            beta[i] = s / self.r[i][i];
        }
        let mut out = vec![f64::NAN; self.cols];
        for (k, b) in beta.iter().enumerate() {
            out[self.pivot[k]] = *b;
        }
        out
    }

    /// Fitted values: the projection of `y` onto the columns.
    pub fn fitted(&self, y: &[f64]) -> Vec<f64> {
        let mut z = self.qty(y);
        for v in z[self.rank..].iter_mut() {
            *v = 0.0;
        }
        self.qy(&z)
    }

    /// What is left of `y` after the projection.
    pub fn residuals(&self, y: &[f64]) -> Vec<f64> {
        let mut z = self.qty(y);
        for v in z[..self.rank].iter_mut() {
            *v = 0.0;
        }
        self.qy(&z)
    }

    /// An orthonormal basis of the space the columns span: `rank` columns of length `rows`.
    pub fn q_columns(&self) -> Vec<Vec<f64>> {
        (0..self.rank)
            .map(|k| {
                let mut e = vec![0.0; self.rows];
                e[k] = 1.0;
                self.qy(&e)
            })
            .collect()
    }

    /// (XᵀX)⁻¹ for the used columns, in the order of `pivot[..rank]` (unscaled covariance of the coefficients).
    pub fn xtx_inverse(&self) -> Matrix {
        let k = self.rank;
        // Invert the upper triangle R, then R⁻¹ R⁻ᵀ.
        let mut inv = Matrix::zeros(k, k);
        for j in 0..k {
            inv.set(j, j, 1.0 / self.r[j][j]);
            for i in (0..j).rev() {
                let mut s = 0.0;
                for l in (i + 1)..=j {
                    s -= self.r[l][i] * inv.at(l, j);
                }
                inv.set(i, j, s / self.r[i][i]);
            }
        }
        let mut out = Matrix::zeros(k, k);
        for i in 0..k {
            for j in 0..k {
                let mut s = 0.0;
                for l in i.max(j)..k {
                    s += inv.at(i, l) * inv.at(j, l);
                }
                out.set(i, j, s);
            }
        }
        out
    }

    /// The upper triangle R for the used columns (rank x rank).
    pub fn r(&self) -> Matrix {
        let k = self.rank;
        let mut out = Matrix::zeros(k, k);
        for i in 0..k {
            for j in i..k {
                out.set(i, j, self.r[j][i]);
            }
        }
        out
    }
}

// ─── Cholesky and LU ──────────────────────────────────────────────────────────

/// Lower triangle L with L Lᵀ = a, for a symmetric positive definite matrix.
pub fn cholesky(a: &Matrix) -> Result<Matrix> {
    let n = a.rows;
    if a.cols != n {
        return Err(StatError::SizeMismatch("Cholesky needs a square matrix.".into()));
    }
    let mut l = Matrix::zeros(n, n);
    for j in 0..n {
        let mut d = a.at(j, j);
        for k in 0..j {
            d -= l.at(j, k) * l.at(j, k);
        }
        if d <= 0.0 || d.is_nan() {
            return Err(StatError::Singular("The matrix is not positive definite.".into()));
        }
        let d = d.sqrt();
        l.set(j, j, d);
        for i in (j + 1)..n {
            let mut s = a.at(i, j);
            for k in 0..j {
                s -= l.at(i, k) * l.at(j, k);
            }
            l.set(i, j, s / d);
        }
    }
    Ok(l)
}

/// Solves a x = b with the Cholesky factor `l` of a.
pub fn cholesky_solve(l: &Matrix, b: &[f64]) -> Vec<f64> {
    let n = l.rows;
    let mut y = b.to_vec();
    for i in 0..n {
        for k in 0..i {
            y[i] -= l.at(i, k) * y[k];
        }
        y[i] /= l.at(i, i);
    }
    for i in (0..n).rev() {
        for k in (i + 1)..n {
            y[i] -= l.at(k, i) * y[k];
        }
        y[i] /= l.at(i, i);
    }
    y
}

/// LU decomposition with row exchanges.
pub struct Lu {
    lu: Matrix,
    order: Vec<usize>,
    sign: f64,
}

pub fn lu(a: &Matrix) -> Result<Lu> {
    let n = a.rows;
    if a.cols != n {
        return Err(StatError::SizeMismatch("Needs a square matrix.".into()));
    }
    let mut lu = a.clone();
    let mut order: Vec<usize> = (0..n).collect();
    let mut sign = 1.0;
    let scale = a.data.iter().fold(0.0f64, |m, v| m.max(v.abs()));
    for k in 0..n {
        let mut best = k;
        for i in (k + 1)..n {
            if lu.at(i, k).abs() > lu.at(best, k).abs() {
                best = i;
            }
        }
        if lu.at(best, k).abs() <= scale * f64::EPSILON * n as f64 {
            return Err(StatError::Singular("The matrix is singular.".into()));
        }
        if best != k {
            for j in 0..n {
                lu.data.swap(k * n + j, best * n + j);
            }
            order.swap(k, best);
            sign = -sign;
        }
        for i in (k + 1)..n {
            let f = lu.at(i, k) / lu.at(k, k);
            lu.set(i, k, f);
            for j in (k + 1)..n {
                let v = lu.at(i, j) - f * lu.at(k, j);
                lu.set(i, j, v);
            }
        }
    }
    Ok(Lu { lu, order, sign })
}

impl Lu {
    pub fn solve(&self, b: &[f64]) -> Vec<f64> {
        let n = self.lu.rows;
        let mut x: Vec<f64> = self.order.iter().map(|i| b[*i]).collect();
        for i in 0..n {
            for k in 0..i {
                x[i] -= self.lu.at(i, k) * x[k];
            }
        }
        for i in (0..n).rev() {
            for k in (i + 1)..n {
                x[i] -= self.lu.at(i, k) * x[k];
            }
            x[i] /= self.lu.at(i, i);
        }
        x
    }

    pub fn determinant(&self) -> f64 {
        (0..self.lu.rows).fold(self.sign, |d, i| d * self.lu.at(i, i))
    }

    pub fn inverse(&self) -> Matrix {
        let n = self.lu.rows;
        let mut inv = Matrix::zeros(n, n);
        for j in 0..n {
            let mut e = vec![0.0; n];
            e[j] = 1.0;
            for (i, v) in self.solve(&e).into_iter().enumerate() {
                inv.set(i, j, v);
            }
        }
        inv
    }
}

// ─── Eigenvalues of symmetric matrices ────────────────────────────────────────

pub struct Eigen {
    /// Largest first.
    pub values: Vec<f64>,
    /// `vectors.column(k)` belongs to `values[k]`; each has length 1 and its largest entry is positive.
    pub vectors: Matrix,
}

/// Householder reduction of a symmetric matrix to tridiagonal form (EISPACK tred2).
/// On return `v` holds the transformation, `d` the diagonal and `e` the subdiagonal (e[0] unused).
fn tridiagonalize(v: &mut Matrix, d: &mut [f64], e: &mut [f64]) {
    let n = v.rows;
    for j in 0..n {
        d[j] = v.at(n - 1, j);
    }
    for i in (1..n).rev() {
        let mut scale = 0.0;
        let mut h = 0.0;
        for k in 0..i {
            scale += d[k].abs();
        }
        if scale == 0.0 {
            e[i] = d[i - 1];
            for j in 0..i {
                d[j] = v.at(i - 1, j);
                v.set(i, j, 0.0);
                v.set(j, i, 0.0);
            }
        } else {
            for k in 0..i {
                d[k] /= scale;
                h += d[k] * d[k];
            }
            let mut f = d[i - 1];
            let mut g = h.sqrt();
            if f > 0.0 {
                g = -g;
            }
            e[i] = scale * g;
            h -= f * g;
            d[i - 1] = f - g;
            for j in 0..i {
                e[j] = 0.0;
            }
            for j in 0..i {
                f = d[j];
                v.set(j, i, f);
                g = e[j] + v.at(j, j) * f;
                for k in (j + 1)..i {
                    g += v.at(k, j) * d[k];
                    e[k] += v.at(k, j) * f;
                }
                e[j] = g;
            }
            f = 0.0;
            for j in 0..i {
                e[j] /= h;
                f += e[j] * d[j];
            }
            let hh = f / (h + h);
            for j in 0..i {
                e[j] -= hh * d[j];
            }
            for j in 0..i {
                f = d[j];
                g = e[j];
                for k in j..i {
                    let x = v.at(k, j) - (f * e[k] + g * d[k]);
                    v.set(k, j, x);
                }
                d[j] = v.at(i - 1, j);
                v.set(i, j, 0.0);
            }
        }
        d[i] = h;
    }
    for i in 0..n.saturating_sub(1) {
        let x = v.at(i, i);
        v.set(n - 1, i, x);
        v.set(i, i, 1.0);
        let h = d[i + 1];
        if h != 0.0 {
            for k in 0..=i {
                d[k] = v.at(k, i + 1) / h;
            }
            for j in 0..=i {
                let mut g = 0.0;
                for k in 0..=i {
                    g += v.at(k, i + 1) * v.at(k, j);
                }
                for k in 0..=i {
                    let x = v.at(k, j) - g * d[k];
                    v.set(k, j, x);
                }
            }
        }
        for k in 0..=i {
            v.set(k, i + 1, 0.0);
        }
    }
    for j in 0..n {
        d[j] = v.at(n - 1, j);
        v.set(n - 1, j, 0.0);
    }
    v.set(n - 1, n - 1, 1.0);
    e[0] = 0.0;
}

/// Eigenvalues and vectors of a symmetric tridiagonal matrix by the implicit QL method (EISPACK tql2).
/// `d` is the diagonal, `e[i]` links rows i - 1 and i; `v` is the basis to rotate (identity for the plain problem).
fn tridiagonal_ql(v: &mut Matrix, d: &mut [f64], e: &mut [f64]) -> Result<()> {
    let n = d.len();
    for i in 1..n {
        e[i - 1] = e[i];
    }
    e[n - 1] = 0.0;
    let (mut f, mut tst1) = (0.0f64, 0.0f64);
    let eps = f64::EPSILON;
    for l in 0..n {
        tst1 = tst1.max(d[l].abs() + e[l].abs());
        let mut m = l;
        while m < n - 1 && e[m].abs() > eps * tst1 {
            m += 1;
        }
        if m > l {
            let mut rounds = 0;
            loop {
                rounds += 1;
                if rounds > 300 {
                    return Err(StatError::NotConverged("The eigenvalue iteration did not settle.".into()));
                }
                let mut g = d[l];
                let mut p = (d[l + 1] - g) / (2.0 * e[l]);
                let mut r = p.hypot(1.0);
                if p < 0.0 {
                    r = -r;
                }
                d[l] = e[l] / (p + r);
                d[l + 1] = e[l] * (p + r);
                let dl1 = d[l + 1];
                let mut h = g - d[l];
                for value in d.iter_mut().take(n).skip(l + 2) {
                    *value -= h;
                }
                f += h;
                p = d[m];
                let (mut c, mut c2, mut c3) = (1.0, 1.0, 1.0);
                let el1 = e[l + 1];
                let (mut s, mut s2) = (0.0, 0.0);
                for i in (l..m).rev() {
                    c3 = c2;
                    c2 = c;
                    s2 = s;
                    g = c * e[i];
                    h = c * p;
                    r = p.hypot(e[i]);
                    e[i + 1] = s * r;
                    s = e[i] / r;
                    c = p / r;
                    p = c * d[i] - s * g;
                    d[i + 1] = h + s * (c * g + s * d[i]);
                    for k in 0..v.rows {
                        let h = v.at(k, i + 1);
                        let w = v.at(k, i);
                        v.set(k, i + 1, s * w + c * h);
                        v.set(k, i, c * w - s * h);
                    }
                }
                p = -s * s2 * c3 * el1 * e[l] / dl1;
                e[l] = s * p;
                d[l] = c * p;
                if e[l].abs() <= eps * tst1 {
                    break;
                }
            }
        }
        d[l] += f;
        e[l] = 0.0;
    }
    Ok(())
}

/// Orders eigenpairs largest first and fixes the sign of each vector.
fn finish(values: &[f64], v: &Matrix, keep: usize) -> Eigen {
    let mut order: Vec<usize> = (0..values.len()).collect();
    order.sort_by(|a, b| values[*b].total_cmp(&values[*a]));
    order.truncate(keep);
    let mut vectors = Matrix::zeros(v.rows, order.len());
    for (k, src) in order.iter().enumerate() {
        let column = v.column(*src);
        let length = norm(&column);
        let largest = column.iter().fold(0.0f64, |m, x| if x.abs() > m.abs() { *x } else { m });
        let scale = if largest < 0.0 { -1.0 / length } else { 1.0 / length };
        for (i, x) in column.iter().enumerate() {
            vectors.set(i, k, x * scale);
        }
    }
    Eigen { values: order.iter().map(|i| values[*i]).collect(), vectors }
}

/// All eigenvalues and eigenvectors of a symmetric matrix (as R's `eigen(a, symmetric = TRUE)`).
pub fn eigen_symmetric(a: &Matrix) -> Result<Eigen> {
    let n = a.rows;
    if a.cols != n {
        return Err(StatError::SizeMismatch("Eigenvalues need a square matrix.".into()));
    }
    if n == 0 {
        return Ok(Eigen { values: vec![], vectors: Matrix::zeros(0, 0) });
    }
    let mut v = a.clone();
    let (mut d, mut e) = (vec![0.0; n], vec![0.0; n]);
    tridiagonalize(&mut v, &mut d, &mut e);
    tridiagonal_ql(&mut v, &mut d, &mut e)?;
    Ok(finish(&d, &v, n))
}

/// The `k` largest eigenvalues (by value, not by size) of a symmetric matrix and their vectors,
/// by the Lanczos method with full re-orthogonalization. Much faster than `eigen_symmetric`
/// when only a few are needed; the matrix-vector products use `threads`.
pub fn eigen_largest(a: &Matrix, k: usize, threads: usize) -> Result<Eigen> {
    let n = a.rows;
    if a.cols != n {
        return Err(StatError::SizeMismatch("Eigenvalues need a square matrix.".into()));
    }
    let k = k.min(n);
    if k == 0 {
        return Ok(Eigen { values: vec![], vectors: Matrix::zeros(n, 0) });
    }
    if n <= 64 || k * 4 >= n {
        let all = eigen_symmetric(a)?;
        let mut vectors = Matrix::zeros(n, k);
        for i in 0..n {
            for j in 0..k {
                vectors.set(i, j, all.vectors.at(i, j));
            }
        }
        return Ok(Eigen { values: all.values[..k].to_vec(), vectors });
    }
    let mut rng = Rng::new(20240611);
    let unit = |basis: &[Vec<f64>], rng: &mut Rng| -> Vec<f64> {
        // A random direction at a right angle to everything found so far.
        let mut q: Vec<f64> = (0..n).map(|_| rng.uniform() - 0.5).collect();
        for _ in 0..2 {
            for b in basis {
                let c = dot(b, &q);
                for i in 0..n {
                    q[i] -= c * b[i];
                }
            }
        }
        let len = norm(&q);
        q.iter().map(|v| v / len).collect()
    };
    let mut basis: Vec<Vec<f64>> = vec![unit(&[], &mut rng)];
    let (mut alpha, mut beta): (Vec<f64>, Vec<f64>) = (Vec::new(), Vec::new());
    let scale = a.data.iter().fold(0.0f64, |m, v| m.max(v.abs())).max(f64::MIN_POSITIVE);
    loop {
        let m = basis.len();
        let mut w = a.multiply_vec(&basis[m - 1], threads);
        alpha.push(dot(&w, &basis[m - 1]));
        // Remove everything already in the basis, twice, so the basis stays orthogonal to rounding.
        for _ in 0..2 {
            for b in &basis {
                let c = dot(b, &w);
                for i in 0..n {
                    w[i] -= c * b[i];
                }
            }
        }
        let b = norm(&w);
        let exhausted = b <= scale * n as f64 * 1e-14;
        let check = m == n || exhausted || (m >= (2 * k).max(16) && m.is_multiple_of(8));
        if check {
            // Eigenvalues of the small tridiagonal matrix approximate those of `a`.
            let mut s = Matrix::identity(m);
            let mut d = alpha.clone();
            let mut e = vec![0.0; m];
            e[1..m].copy_from_slice(&beta[..m - 1]);
            tridiagonal_ql(&mut s, &mut d, &mut e)?;
            let mut order: Vec<usize> = (0..m).collect();
            order.sort_by(|x, y| d[*y].total_cmp(&d[*x]));
            let largest = d.iter().fold(0.0f64, |mx, v| mx.max(v.abs())).max(f64::MIN_POSITIVE);
            let settled = m >= k && order[..k.min(m)].iter().all(|j| (b * s.at(m - 1, *j)).abs() <= 1e-12 * largest);
            if (settled && !(exhausted && m < k)) || m == n {
                let mut vectors = Matrix::zeros(n, m);
                let cols: Vec<Vec<f64>> = par::map(k.min(m), threads, |c| {
                    let j = order[c];
                    let mut x = vec![0.0; n];
                    for (l, q) in basis.iter().enumerate() {
                        let f = s.at(l, j);
                        for i in 0..n {
                            x[i] += f * q[i];
                        }
                    }
                    x
                });
                let mut values = vec![f64::NEG_INFINITY; m];
                for (c, x) in cols.iter().enumerate() {
                    values[c] = d[order[c]];
                    for i in 0..n {
                        vectors.set(i, c, x[i]);
                    }
                }
                return Ok(finish(&values, &vectors, k.min(m)));
            }
        }
        if exhausted {
            // The basis spans an invariant subspace; continue in a fresh direction.
            beta.push(0.0);
            basis.push(unit(&basis, &mut rng));
        } else {
            beta.push(b);
            basis.push(w.iter().map(|v| v / b).collect());
        }
    }
}

// ─── Singular values ──────────────────────────────────────────────────────────

pub struct Svd {
    /// rows x k, with k = min(rows, cols)
    pub u: Matrix,
    /// Largest first.
    pub values: Vec<f64>,
    /// cols x k
    pub v: Matrix,
}

/// Singular value decomposition a = U diag(values) Vᵀ by one-sided Jacobi rotations.
pub fn svd(a: &Matrix) -> Svd {
    if a.rows < a.cols {
        let t = svd(&a.transpose());
        return Svd { u: t.v, values: t.values, v: t.u };
    }
    let (m, n) = (a.rows, a.cols);
    let mut u: Vec<Vec<f64>> = (0..n).map(|j| a.column(j)).collect();
    let mut v: Vec<Vec<f64>> = (0..n).map(|j| (0..n).map(|i| (i == j) as u8 as f64).collect()).collect();
    for _ in 0..60 {
        let mut rotated = false;
        for p in 0..n {
            for q in (p + 1)..n {
                let (app, aqq, apq) = (dot(&u[p], &u[p]), dot(&u[q], &u[q]), dot(&u[p], &u[q]));
                if apq.abs() <= 1e-15 * (app * aqq).sqrt() || apq == 0.0 {
                    continue;
                }
                rotated = true;
                let zeta = (aqq - app) / (2.0 * apq);
                let t = zeta.signum() / (zeta.abs() + (1.0 + zeta * zeta).sqrt());
                let t = if zeta == 0.0 { 1.0 } else { t };
                let c = 1.0 / (1.0 + t * t).sqrt();
                let s = c * t;
                for cols in [&mut u, &mut v] {
                    let (left, right) = cols.split_at_mut(q);
                    let (x, y) = (&mut left[p], &mut right[0]);
                    for i in 0..x.len() {
                        let (xi, yi) = (x[i], y[i]);
                        x[i] = c * xi - s * yi;
                        y[i] = s * xi + c * yi;
                    }
                }
            }
        }
        if !rotated {
            break;
        }
    }
    let lengths: Vec<f64> = u.iter().map(|c| norm(c)).collect();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|x, y| lengths[*y].total_cmp(&lengths[*x]));
    let mut out = Svd { u: Matrix::zeros(m, n), values: Vec::with_capacity(n), v: Matrix::zeros(n, n) };
    for (k, j) in order.iter().enumerate() {
        let s = lengths[*j];
        out.values.push(s);
        for i in 0..m {
            out.u.set(i, k, if s > 0.0 { u[*j][i] / s } else { 0.0 });
        }
        for i in 0..n {
            out.v.set(i, k, v[*j][i]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn random(rows: usize, cols: usize, seed: u32) -> Matrix {
        let mut rng = Rng::new(seed);
        Matrix::from_rows(rows, cols, (0..rows * cols).map(|_| rng.uniform() - 0.5).collect())
    }

    fn symmetric(n: usize, seed: u32) -> Matrix {
        let a = random(n, n, seed);
        let t = a.transpose();
        Matrix::from_rows(n, n, a.data.iter().zip(&t.data).map(|(x, y)| x + y).collect())
    }

    fn close(a: &[f64], b: &[f64], tolerance: f64) -> bool {
        a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (x - y).abs() <= tolerance)
    }

    #[test]
    fn products() {
        let a = Matrix::from_rows(2, 3, vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0]);
        let b = a.transpose();
        assert_eq!(a.multiply(&b, 1).data, vec![14.0, 32.0, 32.0, 77.0]);
        assert_eq!(a.multiply_vec(&[1.0, 0.0, -1.0], 1), vec![-2.0, -2.0]);
        let (x, y) = (random(90, 70, 1), random(70, 80, 2));
        assert_eq!(x.multiply(&y, 1), x.multiply(&y, 5));
    }

    #[test]
    fn qr_solves_and_projects() {
        let x = random(30, 4, 3);
        let truth = [1.5, -2.0, 0.25, 4.0];
        let y = x.multiply_vec(&truth, 1);
        let d = qr(&x);
        assert_eq!(d.rank, 4);
        assert!(close(&d.solve(&y), &truth, 1e-12));
        assert!(d.residuals(&y).iter().all(|r| r.abs() < 1e-12));
        // Q has orthonormal columns
        let q = d.q_columns();
        for i in 0..4 {
            for j in 0..4 {
                assert!((dot(&q[i], &q[j]) - (i == j) as u8 as f64).abs() < 1e-13);
            }
        }
    }

    #[test]
    fn qr_drops_dependent_columns() {
        let x = random(20, 3, 4);
        // column 1 of the new matrix = 2 * column 0
        let cols = vec![x.column(0), x.column(0).iter().map(|v| 2.0 * v).collect(), x.column(1), x.column(2)];
        let d = qr(&Matrix::from_columns(&cols));
        assert_eq!(d.rank, 3);
        assert_eq!(d.pivot, vec![0, 2, 3, 1]);
        let y = x.multiply_vec(&[1.0, 2.0, 3.0], 1);
        let beta = d.solve(&y);
        assert!(beta[1].is_nan());
        assert!(close(&[beta[0], beta[2], beta[3]], &[1.0, 2.0, 3.0], 1e-12));
    }

    #[test]
    fn cholesky_and_lu_solve() {
        let x = random(12, 5, 5);
        let a = x.transpose().multiply(&x, 1);
        let truth = [1.0, -1.0, 2.0, 0.5, 3.0];
        let b = a.multiply_vec(&truth, 1);
        let l = cholesky(&a).unwrap();
        assert!(close(&cholesky_solve(&l, &b), &truth, 1e-10));
        let f = lu(&a).unwrap();
        assert!(close(&f.solve(&b), &truth, 1e-10));
        let product = a.multiply(&f.inverse(), 1);
        assert!(close(&product.data, &Matrix::identity(5).data, 1e-10));
        assert!(cholesky(&Matrix::from_rows(2, 2, vec![1.0, 2.0, 2.0, 1.0])).is_err());
        assert!(lu(&Matrix::from_rows(2, 2, vec![1.0, 2.0, 2.0, 4.0])).is_err());
        assert!((lu(&Matrix::from_rows(2, 2, vec![0.0, 2.0, 3.0, 1.0])).unwrap().determinant() + 6.0).abs() < 1e-14);
    }

    #[test]
    fn eigen_reconstructs_the_matrix() {
        let a = symmetric(25, 6);
        let e = eigen_symmetric(&a).unwrap();
        assert!(e.values.windows(2).all(|w| w[0] >= w[1]));
        for k in 0..25 {
            let v = e.vectors.column(k);
            let av = a.multiply_vec(&v, 1);
            assert!(av.iter().zip(&v).all(|(x, y)| (x - e.values[k] * y).abs() < 1e-12));
        }
    }

    #[test]
    fn largest_eigenvalues_agree_with_the_full_method() {
        // Negative eigenvalues of large size must not be picked.
        let a = symmetric(200, 7);
        let all = eigen_symmetric(&a).unwrap();
        for threads in [1, 4] {
            let top = eigen_largest(&a, 5, threads).unwrap();
            assert!(close(&top.values, &all.values[..5], 1e-10));
            for k in 0..5 {
                assert!(close(&top.vectors.column(k), &all.vectors.column(k), 1e-7), "vector {k}");
            }
        }
    }

    #[test]
    fn largest_eigenvalues_of_a_low_rank_matrix() {
        // Rank 2: the method runs out of directions early and must still return 4 pairs.
        let x = random(150, 2, 8);
        let a = x.multiply(&x.transpose(), 1);
        let top = eigen_largest(&a, 4, 1).unwrap();
        let all = eigen_symmetric(&a).unwrap();
        assert!(close(&top.values, &all.values[..4], 1e-10));
    }

    #[test]
    fn svd_reconstructs_the_matrix() {
        for (rows, cols) in [(9, 4), (4, 9), (6, 6)] {
            let a = random(rows, cols, 9);
            let s = svd(&a);
            let k = rows.min(cols);
            let mut back = Matrix::zeros(rows, cols);
            for i in 0..rows {
                for j in 0..cols {
                    back.set(i, j, (0..k).map(|l| s.u.at(i, l) * s.values[l] * s.v.at(j, l)).sum());
                }
            }
            assert!(close(&back.data, &a.data, 1e-12));
            assert!(s.values.windows(2).all(|w| w[0] >= w[1]));
        }
    }
}

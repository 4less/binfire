//! Hierarchical clustering of a distance matrix (`stats::hclust`).

use crate::error::{Result, StatError};

/// How the distance between two clusters is taken from the distances of their members.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Linkage {
    /// The mean over all pairs (UPGMA).
    Average,
    /// The largest.
    Complete,
    /// The smallest.
    Single,
}

pub struct Hclust {
    /// One row per merge, in R's notation: a negative number −(i + 1) is observation i, a positive
    /// number k is the cluster made by merge k (counted from 1).
    pub merge: Vec<(i64, i64)>,
    /// Distance at which each merge happened; never decreasing for these linkages.
    pub height: Vec<f64>,
    /// The observations from left to right in a dendrogram without crossing branches.
    pub order: Vec<usize>,
}

/// Clusters `n` observations from their full `n x n` distance matrix.
pub fn hclust(dist: &[f64], n: usize, linkage: Linkage) -> Result<Hclust> {
    if dist.len() != n * n {
        return Err(StatError::SizeMismatch("The distance matrix needs one row and one column per observation.".into()));
    }
    if n < 2 {
        return Err(StatError::TooFewObservations { needed: 2, got: n });
    }
    if dist.iter().any(|v| !v.is_finite()) {
        return Err(StatError::Invalid("The distance matrix has missing values.".into()));
    }
    let mut d = dist.to_vec();
    let mut active: Vec<bool> = vec![true; n];
    let mut size = vec![1.0; n];
    // What each row currently stands for, in R's notation.
    let mut label: Vec<i64> = (0..n).map(|i| -(i as i64 + 1)).collect();
    let mut merge = Vec::with_capacity(n - 1);
    let mut height = Vec::with_capacity(n - 1);
    for step in 0..n - 1 {
        let (mut a, mut b, mut best) = (0, 0, f64::INFINITY);
        for i in (0..n).filter(|i| active[*i]) {
            for j in (i + 1..n).filter(|j| active[*j]) {
                if d[i * n + j] < best {
                    (a, b, best) = (i, j, d[i * n + j]);
                }
            }
        }
        // Observations before clusters, then the smaller number first, as R writes them.
        let (x, y) = (label[a], label[b]);
        merge.push(match (x < 0, y < 0) {
            (true, true) => (x.max(y), x.min(y)),
            (true, false) => (x, y),
            (false, true) => (y, x),
            (false, false) => (x.min(y), x.max(y)),
        });
        height.push(best);
        for k in (0..n).filter(|k| active[*k] && *k != a && *k != b) {
            let (da, db) = (d[a * n + k], d[b * n + k]);
            let v = match linkage {
                Linkage::Average => (size[a] * da + size[b] * db) / (size[a] + size[b]),
                Linkage::Complete => da.max(db),
                Linkage::Single => da.min(db),
            };
            d[a * n + k] = v;
            d[k * n + a] = v;
        }
        size[a] += size[b];
        active[b] = false;
        label[a] = step as i64 + 1;
    }
    // Unfold the last merge into its members until only observations are left.
    let mut order: Vec<i64> = vec![merge[n - 2].0, merge[n - 2].1];
    while let Some(at) = order.iter().position(|v| *v > 0) {
        let (x, y) = merge[order[at] as usize - 1];
        order.splice(at..=at, [x, y]);
    }
    Ok(Hclust { merge, height, order: order.iter().map(|v| (-v - 1) as usize).collect() })
}

/// The group of each observation when the tree is cut at `height`: observations joined at or below it
/// share a group. Groups are numbered from 0 in the order of `order`.
pub fn cut(h: &Hclust, height: f64) -> Vec<usize> {
    let n = h.order.len();
    let mut parent: Vec<usize> = (0..2 * n).collect();
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    // Node k < n is observation k; node n + m is the cluster of merge m.
    let node = |v: i64| if v < 0 { (-v - 1) as usize } else { n + v as usize - 1 };
    for (m, (a, b)) in h.merge.iter().enumerate() {
        let (ra, rb) = (root(&mut parent, node(*a)), root(&mut parent, node(*b)));
        if h.height[m] <= height {
            parent[ra] = n + m;
            parent[rb] = n + m;
        }
    }
    let mut groups = vec![usize::MAX; n];
    let mut names: Vec<usize> = Vec::new();
    for i in &h.order {
        let r = root(&mut parent, *i);
        let g = names.iter().position(|x| *x == r).unwrap_or_else(|| {
            names.push(r);
            names.len() - 1
        });
        groups[*i] = g;
    }
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_tight_pairs() {
        // 0 and 1 are close, 2 and 3 are close, the pairs are far apart.
        let d = [0.0, 1.0, 9.0, 9.0, 1.0, 0.0, 9.0, 9.0, 9.0, 9.0, 0.0, 2.0, 9.0, 9.0, 2.0, 0.0];
        let h = hclust(&d, 4, Linkage::Average).unwrap();
        assert_eq!(h.merge, vec![(-1, -2), (-3, -4), (1, 2)]);
        assert_eq!(h.height, vec![1.0, 2.0, 9.0]);
        assert_eq!(h.order, vec![0, 1, 2, 3]);
        assert_eq!(cut(&h, 5.0), vec![0, 0, 1, 1]);
        assert_eq!(cut(&h, 0.5), vec![0, 1, 2, 3]);
        assert_eq!(cut(&h, 9.0), vec![0, 0, 0, 0]);
    }

    #[test]
    fn refuses_bad_input() {
        assert!(hclust(&[0.0], 1, Linkage::Single).is_err());
        assert!(hclust(&[0.0, f64::NAN, f64::NAN, 0.0], 2, Linkage::Single).is_err());
    }
}

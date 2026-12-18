//! Hierarchical clustering compared with `stats::hclust` and `cutree`.
//! The references are made by `tests/r/make_cluster_fixtures.R`.

use binfire_stats::cluster::{cut, hclust, Linkage};

fn read(name: &str) -> Vec<Vec<f64>> {
    let path = format!("{}/tests/fixtures/cluster/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut tokens = text.split_whitespace();
    let rows: usize = tokens.next().unwrap().parse().unwrap();
    let cols: usize = tokens.next().unwrap().parse().unwrap();
    let values: Vec<f64> = tokens.map(|t| t.parse().unwrap()).collect();
    assert_eq!(values.len(), rows * cols, "{path}");
    values.chunks(cols).map(|r| r.to_vec()).collect()
}

#[test]
fn merges_heights_order_and_groups_match_r() {
    for case in ["small", "medium", "clustered"] {
        let d = read(&format!("{case}_dist.txt"));
        let n = d.len();
        for (name, linkage) in [("average", Linkage::Average), ("complete", Linkage::Complete), ("single", Linkage::Single)] {
            let h = hclust(&d.concat(), n, linkage).unwrap();
            let r = read(&format!("{case}_{name}_merge.txt"));
            for (m, row) in r.iter().enumerate() {
                assert_eq!((h.merge[m].0 as f64, h.merge[m].1 as f64), (row[0], row[1]), "{case} {name} merge {m}");
                assert!((h.height[m] - row[2]).abs() <= 1e-12 * row[2].abs(), "{case} {name} height {m}: {} vs R {}", h.height[m], row[2]);
            }
            let order: Vec<f64> = h.order.iter().map(|v| *v as f64).collect();
            assert_eq!(order, read(&format!("{case}_{name}_order.txt"))[0], "{case} {name} order");
            // Same groups; R numbers them by first observation, here by position in the tree.
            let ours = cut(&h, median(&h.height));
            let theirs = &read(&format!("{case}_{name}_cut.txt"))[0];
            for i in 0..n {
                for j in 0..n {
                    assert_eq!(ours[i] == ours[j], theirs[i] == theirs[j], "{case} {name} groups of {i} and {j}");
                }
            }
        }
    }
}

fn median(v: &[f64]) -> f64 {
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let m = s.len();
    if m % 2 == 1 { s[m / 2] } else { (s[m / 2 - 1] + s[m / 2]) / 2.0 }
}

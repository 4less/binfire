//! Classical hypothesis tests. Defaults follow R (`t.test`, `wilcox.test`, ...), so results can be compared directly.

use crate::describe::{mean, median, rank, variance, Ties};
use crate::dist;
use crate::error::{Result, StatError};
use crate::linalg::Matrix;

/// Result of a test. Fields a test does not have are NaN.
#[derive(Clone, Debug)]
pub struct Test {
    pub statistic: f64,
    /// Degrees of freedom (numerator for F tests).
    pub df: f64,
    /// Denominator degrees of freedom of F tests.
    pub df2: f64,
    /// Two-sided unless the test has only one direction (F, chi-square).
    pub p: f64,
    /// What the test estimates: a mean difference, an odds ratio, ...
    pub estimate: f64,
    /// 95 % confidence interval of the estimate.
    pub interval: (f64, f64),
    pub method: &'static str,
}

impl Test {
    fn new(method: &'static str, statistic: f64, p: f64) -> Test {
        Test { statistic, df: f64::NAN, df2: f64::NAN, p, estimate: f64::NAN, interval: (f64::NAN, f64::NAN), method }
    }
}

fn need(got: usize, needed: usize) -> Result<()> {
    if got < needed { Err(StatError::TooFewObservations { needed, got }) } else { Ok(()) }
}

// ─── t-tests ──────────────────────────────────────────────────────────────────

fn t_result(method: &'static str, estimate: f64, null: f64, stderr: f64, df: f64) -> Result<Test> {
    if stderr == 0.0 || stderr.is_nan() {
        return Err(StatError::Constant("The data are constant, so a t-test is not possible.".into()));
    }
    let statistic = (estimate - null) / stderr;
    let half = dist::t::quantile(0.975, df) * stderr;
    Ok(Test { df, estimate, interval: (estimate - half, estimate + half), ..Test::new(method, statistic, dist::t::two_sided(statistic, df)) })
}

/// Is the mean equal to `mu`? (`t.test(x, mu = mu)`)
pub fn t_one_sample(x: &[f64], mu: f64) -> Result<Test> {
    need(x.len(), 2)?;
    let n = x.len() as f64;
    t_result("One-sample t-test", mean(x), mu, (variance(x) / n).sqrt(), n - 1.0)
}

/// Do two groups have the same mean, assuming equal variances? (`t.test(x, y, var.equal = TRUE)`)
/// The estimate is mean(x) - mean(y).
pub fn t_student(x: &[f64], y: &[f64]) -> Result<Test> {
    need(x.len().min(y.len()), 1)?;
    need(x.len() + y.len(), 3)?;
    let (nx, ny) = (x.len() as f64, y.len() as f64);
    let df = nx + ny - 2.0;
    let ss = |v: &[f64]| if v.len() > 1 { variance(v) * (v.len() as f64 - 1.0) } else { 0.0 };
    let pooled = (ss(x) + ss(y)) / df;
    t_result("Student's t-test", mean(x) - mean(y), 0.0, (pooled * (1.0 / nx + 1.0 / ny)).sqrt(), df)
}

/// Do two groups have the same mean, without assuming equal variances? (`t.test(x, y)`, R's default)
pub fn t_welch(x: &[f64], y: &[f64]) -> Result<Test> {
    need(x.len().min(y.len()), 2)?;
    let (vx, vy) = (variance(x) / x.len() as f64, variance(y) / y.len() as f64);
    let df = (vx + vy).powi(2) / (vx * vx / (x.len() as f64 - 1.0) + vy * vy / (y.len() as f64 - 1.0));
    t_result("Welch's t-test", mean(x) - mean(y), 0.0, (vx + vy).sqrt(), df)
}

/// Is the mean of the pairwise differences zero? (`t.test(x, y, paired = TRUE)`)
pub fn t_paired(x: &[f64], y: &[f64]) -> Result<Test> {
    if x.len() != y.len() {
        return Err(StatError::SizeMismatch("A paired test needs two lists of the same length.".into()));
    }
    let d: Vec<f64> = x.iter().zip(y).map(|(a, b)| a - b).collect();
    let mut r = t_one_sample(&d, 0.0)?;
    r.method = "Paired t-test";
    Ok(r)
}

// ─── Wilcoxon tests ───────────────────────────────────────────────────────────

/// How the p-value of a rank test is calculated.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Exactness {
    /// As R: exact for fewer than 50 observations (per group) without ties, the normal approximation otherwise.
    Auto,
    /// Always the normal approximation with tie and continuity correction.
    Normal,
}

type RankSumCache = std::collections::HashMap<(usize, usize), std::rc::Rc<Vec<f64>>>;

thread_local! {
    /// Null distributions of the rank-sum statistic already worked out: testing many taxa on the
    /// same two groups needs each only once.
    static RANK_SUM_COUNTS: std::cell::RefCell<RankSumCache> = std::cell::RefCell::new(std::collections::HashMap::new());
}

/// How many of the equally likely rank assignments give each value 0..=m*n of the rank-sum statistic.
fn rank_sum_counts(m: usize, n: usize) -> std::rc::Rc<Vec<f64>> {
    if let Some(known) = RANK_SUM_COUNTS.with(|c| c.borrow().get(&(m, n)).cloned()) {
        return known;
    }
    // ways[j][s]: number of ways to pick j of the ranks seen so far with rank sum s
    let total = m + n;
    let max_sum = m * total;
    let mut ways = vec![vec![0.0f64; max_sum + 1]; m + 1];
    ways[0][0] = 1.0;
    for rank in 1..=total {
        for j in (1..=m.min(rank)).rev() {
            let (lower, upper) = ways.split_at_mut(j);
            let (from, to) = (&lower[j - 1], &mut upper[0]);
            for s in (rank..=max_sum).rev() {
                to[s] += from[s - rank];
            }
        }
    }
    let offset = m * (m + 1) / 2;
    let counts = std::rc::Rc::new(ways[m][offset..=offset + m * n].to_vec());
    RANK_SUM_COUNTS.with(|c| {
        let mut cache = c.borrow_mut();
        if cache.len() >= 64 {
            cache.clear();
        }
        cache.insert((m, n), counts.clone());
    });
    counts
}

/// P(W <= q) for the rank-sum statistic of groups of size m and n without ties (R's `pwilcox`), as (lower, upper = P(W >= q)).
fn rank_sum_tails(q: f64, m: usize, n: usize) -> (f64, f64) {
    let counts = rank_sum_counts(m, n);
    let all: f64 = counts.iter().sum();
    let q = q.round() as i64;
    let lower: f64 = counts.iter().enumerate().filter(|(w, _)| (*w as i64) <= q).map(|(_, c)| c).sum();
    let upper: f64 = counts.iter().enumerate().filter(|(w, _)| (*w as i64) >= q).map(|(_, c)| c).sum();
    (lower / all, upper / all)
}

/// Wilcoxon rank-sum test (Mann-Whitney U): do values in one group tend to be larger? (`wilcox.test(x, y)`)
/// The statistic is W, the number of pairs with x > y (ties count half).
pub fn wilcoxon_rank_sum(x: &[f64], y: &[f64], exactness: Exactness) -> Result<Test> {
    need(x.len().min(y.len()), 1)?;
    let (nx, ny) = (x.len() as f64, y.len() as f64);
    let all: Vec<f64> = x.iter().chain(y).copied().collect();
    let r = rank(&all, Ties::Average);
    let w = r.ranks[..x.len()].iter().sum::<f64>() - nx * (nx + 1.0) / 2.0;
    let exact = exactness == Exactness::Auto && x.len() < 50 && y.len() < 50 && r.tie_sum == 0.0;
    let p = if exact {
        let (lower, upper) = rank_sum_tails(w, x.len(), y.len());
        (2.0 * if w > nx * ny / 2.0 { upper } else { lower }).min(1.0)
    } else {
        let n = nx + ny;
        let sigma = (nx * ny / 12.0 * ((n + 1.0) - r.tie_sum / (n * (n - 1.0)))).sqrt();
        if sigma == 0.0 {
            return Err(StatError::Constant("All values are equal, so a rank test is not possible.".into()));
        }
        let z = w - nx * ny / 2.0;
        let z = (z - 0.5 * z.signum() * (z != 0.0) as u8 as f64) / sigma;
        2.0 * dist::normal::sf(z.abs(), 0.0, 1.0)
    };
    Ok(Test::new(if exact { "Wilcoxon rank-sum test (exact)" } else { "Wilcoxon rank-sum test (normal approximation)" }, w, p))
}

/// Wilcoxon signed-rank test for paired values or for one sample against zero (`wilcox.test(x, y, paired = TRUE)`).
/// The statistic is V, the sum of the ranks of the positive differences. Differences of zero are left out.
pub fn wilcoxon_signed_rank(differences: &[f64], exactness: Exactness) -> Result<Test> {
    let d: Vec<f64> = differences.iter().copied().filter(|v| *v != 0.0).collect();
    need(d.len(), 1)?;
    let had_zeros = d.len() < differences.len();
    let n = d.len();
    let r = rank(&d.iter().map(|v| v.abs()).collect::<Vec<_>>(), Ties::Average);
    let v: f64 = d.iter().zip(&r.ranks).filter(|(x, _)| **x > 0.0).map(|(_, r)| r).sum();
    let exact = exactness == Exactness::Auto && n < 50 && r.tie_sum == 0.0 && !had_zeros;
    let nf = n as f64;
    let p = if exact {
        // ways[s]: number of sign patterns with rank sum s
        let max = n * (n + 1) / 2;
        let mut ways = vec![0.0f64; max + 1];
        ways[0] = 1.0;
        for k in 1..=n {
            for s in (k..=max).rev() {
                ways[s] += ways[s - k];
            }
        }
        let all: f64 = ways.iter().sum();
        let q = v.round() as usize;
        let lower: f64 = ways[..=q].iter().sum::<f64>() / all;
        let upper: f64 = ways[q..].iter().sum::<f64>() / all;
        (2.0 * if v > nf * (nf + 1.0) / 4.0 { upper } else { lower }).min(1.0)
    } else {
        let sigma = (nf * (nf + 1.0) * (2.0 * nf + 1.0) / 24.0 - r.tie_sum / 48.0).sqrt();
        let z = v - nf * (nf + 1.0) / 4.0;
        let z = (z - 0.5 * z.signum() * (z != 0.0) as u8 as f64) / sigma;
        2.0 * dist::normal::sf(z.abs(), 0.0, 1.0)
    };
    Ok(Test::new(if exact { "Wilcoxon signed-rank test (exact)" } else { "Wilcoxon signed-rank test (normal approximation)" }, v, p))
}

// ─── Several groups ───────────────────────────────────────────────────────────

fn check_groups(groups: &[&[f64]]) -> Result<(usize, f64)> {
    let filled = groups.iter().filter(|g| !g.is_empty()).count();
    if filled < 2 {
        return Err(StatError::Invalid("Needs at least two groups with values.".into()));
    }
    let n: usize = groups.iter().map(|g| g.len()).sum();
    need(n, filled + 1)?;
    Ok((filled, n as f64))
}

/// One-way analysis of variance: do the groups have the same mean? (`oneway.test(y ~ g, var.equal = TRUE)`, `aov`)
/// The estimate is eta², the share of the variance between groups.
pub fn anova(groups: &[&[f64]]) -> Result<Test> {
    let (k, n) = check_groups(groups)?;
    let grand = groups.iter().flat_map(|g| g.iter()).sum::<f64>() / n;
    let (mut between, mut within) = (0.0, 0.0);
    for g in groups.iter().filter(|g| !g.is_empty()) {
        let m = mean(g);
        between += g.len() as f64 * (m - grand).powi(2);
        within += g.iter().map(|v| (v - m).powi(2)).sum::<f64>();
    }
    let (df1, df2) = (k as f64 - 1.0, n - k as f64);
    if within == 0.0 {
        return Err(StatError::Constant("There is no variation within the groups.".into()));
    }
    let f = (between / df1) / (within / df2);
    Ok(Test { df: df1, df2, estimate: between / (between + within), ..Test::new("One-way ANOVA", f, dist::f::sf(f, df1, df2)) })
}

/// Welch's ANOVA, which does not assume equal variances (`oneway.test(y ~ g)`, R's default).
pub fn anova_welch(groups: &[&[f64]]) -> Result<Test> {
    let groups: Vec<&[f64]> = groups.iter().copied().filter(|g| !g.is_empty()).collect();
    if groups.len() < 2 || groups.iter().any(|g| g.len() < 2) {
        return Err(StatError::Invalid("Welch's ANOVA needs at least two groups with two values each.".into()));
    }
    let k = groups.len() as f64;
    let weights: Vec<f64> = groups.iter().map(|g| g.len() as f64 / variance(g)).collect();
    if weights.iter().any(|w| !w.is_finite()) {
        return Err(StatError::Constant("A group has no variation.".into()));
    }
    let sum: f64 = weights.iter().sum();
    let centre = groups.iter().zip(&weights).map(|(g, w)| w * mean(g)).sum::<f64>() / sum;
    let tmp = groups.iter().zip(&weights).map(|(g, w)| (1.0 - w / sum).powi(2) / (g.len() as f64 - 1.0)).sum::<f64>() / (k * k - 1.0);
    let f = groups.iter().zip(&weights).map(|(g, w)| w * (mean(g) - centre).powi(2)).sum::<f64>() / ((k - 1.0) * (1.0 + 2.0 * (k - 2.0) * tmp));
    let (df1, df2) = (k - 1.0, 1.0 / (3.0 * tmp));
    Ok(Test { df: df1, df2, ..Test::new("Welch's ANOVA", f, dist::f::sf(f, df1, df2)) })
}

/// Kruskal-Wallis rank test: do values in some group tend to be larger? (`kruskal.test`)
/// The estimate is epsilon², the rank-based share of variation between groups.
pub fn kruskal_wallis(groups: &[&[f64]]) -> Result<Test> {
    let (k, n) = check_groups(groups)?;
    let all: Vec<f64> = groups.iter().flat_map(|g| g.iter().copied()).collect();
    let r = rank(&all, Ties::Average);
    let correction = 1.0 - r.tie_sum / (n * n * n - n);
    if correction == 0.0 {
        return Err(StatError::Constant("All values are equal, so a rank test is not possible.".into()));
    }
    let (mut h, mut at) = (0.0, 0);
    for g in groups.iter().filter(|g| !g.is_empty()) {
        let sum: f64 = r.ranks[at..at + g.len()].iter().sum();
        h += sum * sum / g.len() as f64;
        at += g.len();
    }
    let h = (12.0 / (n * (n + 1.0)) * h - 3.0 * (n + 1.0)) / correction;
    let df = k as f64 - 1.0;
    Ok(Test { df, estimate: h / (n - 1.0), ..Test::new("Kruskal-Wallis test", h, dist::chi2::sf(h, df)) })
}

/// Friedman rank test for repeated measures: `blocks` has one row per subject and one column per treatment (`friedman.test`).
pub fn friedman(blocks: &Matrix) -> Result<Test> {
    let (n, k) = (blocks.rows, blocks.cols);
    if n < 2 || k < 2 {
        return Err(StatError::Invalid("Friedman's test needs at least two subjects and two treatments.".into()));
    }
    let mut sums = vec![0.0; k];
    let mut ties = 0.0;
    for i in 0..n {
        let r = rank(blocks.row(i), Ties::Average);
        ties += r.tie_sum;
        for j in 0..k {
            sums[j] += r.ranks[j];
        }
    }
    let (nf, kf) = (n as f64, k as f64);
    let denominator = nf * kf * (kf + 1.0) - ties / (kf - 1.0);
    if denominator == 0.0 {
        return Err(StatError::Constant("All values within each subject are equal.".into()));
    }
    let q = 12.0 * sums.iter().map(|s| (s - nf * (kf + 1.0) / 2.0).powi(2)).sum::<f64>() / denominator;
    Ok(Test { df: kf - 1.0, ..Test::new("Friedman test", q, dist::chi2::sf(q, kf - 1.0)) })
}

// ─── Equal variances ──────────────────────────────────────────────────────────

/// Bartlett's test of equal variances; sensitive to non-normal data (`bartlett.test`).
pub fn bartlett(groups: &[&[f64]]) -> Result<Test> {
    let groups: Vec<&[f64]> = groups.iter().copied().filter(|g| g.len() >= 2).collect();
    if groups.len() < 2 {
        return Err(StatError::Invalid("Needs at least two groups with two values each.".into()));
    }
    let k = groups.len() as f64;
    let df: Vec<f64> = groups.iter().map(|g| g.len() as f64 - 1.0).collect();
    let vars: Vec<f64> = groups.iter().map(|g| variance(g)).collect();
    let total: f64 = df.iter().sum();
    let pooled = df.iter().zip(&vars).map(|(d, v)| d * v).sum::<f64>() / total;
    if vars.contains(&0.0) {
        return Err(StatError::Constant("A group has no variation.".into()));
    }
    let stat = (total * pooled.ln() - df.iter().zip(&vars).map(|(d, v)| d * v.ln()).sum::<f64>())
        / (1.0 + (df.iter().map(|d| 1.0 / d).sum::<f64>() - 1.0 / total) / (3.0 * (k - 1.0)));
    Ok(Test { df: k - 1.0, ..Test::new("Bartlett test", stat, dist::chi2::sf(stat, k - 1.0)) })
}

/// Levene's test of equal variances in its robust form (Brown-Forsythe): ANOVA on the absolute
/// deviations from each group's median (`car::leveneTest`, default).
pub fn levene(groups: &[&[f64]]) -> Result<Test> {
    let deviations: Vec<Vec<f64>> = groups.iter().map(|g| { let m = median(g); g.iter().map(|v| (v - m).abs()).collect() }).collect();
    let mut r = anova(&deviations.iter().map(|d| d.as_slice()).collect::<Vec<_>>())?;
    r.method = "Levene test (median)";
    r.estimate = f64::NAN;
    Ok(r)
}

/// Fligner-Killeen test of equal variances, robust against non-normal data (`fligner.test`).
pub fn fligner_killeen(groups: &[&[f64]]) -> Result<Test> {
    let (k, n) = check_groups(groups)?;
    let centred: Vec<f64> = groups.iter().flat_map(|g| { let m = median(g); g.iter().map(move |v| (v - m).abs()) }).collect();
    let r = rank(&centred, Ties::Average);
    let scores: Vec<f64> = r.ranks.iter().map(|r| dist::normal::quantile((1.0 + r / (n + 1.0)) / 2.0, 0.0, 1.0)).collect();
    let v = variance(&scores);
    if v == 0.0 || v.is_nan() {
        return Err(StatError::Constant("All deviations are equal.".into()));
    }
    let grand = mean(&scores);
    let (mut stat, mut at) = (0.0, 0);
    for g in groups.iter().filter(|g| !g.is_empty()) {
        stat += g.len() as f64 * (mean(&scores[at..at + g.len()]) - grand).powi(2);
        at += g.len();
    }
    let stat = stat / v;
    Ok(Test { df: k as f64 - 1.0, ..Test::new("Fligner-Killeen test", stat, dist::chi2::sf(stat, k as f64 - 1.0)) })
}

// ─── Tables of counts ─────────────────────────────────────────────────────────

/// Pearson's chi-square test of independence for a table of counts (`chisq.test`).
/// `continuity` applies Yates' correction, which R does by default for 2 x 2 tables only.
/// The estimate is Cramér's V (from the uncorrected statistic).
pub fn chi_square(table: &Matrix, continuity: bool) -> Result<Test> {
    let (r, c) = (table.rows, table.cols);
    let rows: Vec<f64> = (0..r).map(|i| table.row(i).iter().sum()).collect();
    let cols: Vec<f64> = (0..c).map(|j| (0..r).map(|i| table.at(i, j)).sum()).collect();
    let n: f64 = rows.iter().sum();
    if r < 2 || c < 2 || rows.contains(&0.0) || cols.contains(&0.0) {
        return Err(StatError::Invalid("The table needs at least two rows and two columns, none of them empty.".into()));
    }
    let yates = continuity && r == 2 && c == 2;
    let (mut stat, mut plain) = (0.0, 0.0);
    for i in 0..r {
        for j in 0..c {
            let e = rows[i] * cols[j] / n;
            let d = (table.at(i, j) - e).abs();
            plain += d * d / e;
            let d = if yates { d - d.min(0.5) } else { d };
            stat += d * d / e;
        }
    }
    let df = ((r - 1) * (c - 1)) as f64;
    let v = (plain / (n * (r.min(c) as f64 - 1.0))).sqrt();
    Ok(Test { df, estimate: v, ..Test::new(if yates { "Chi-square test with continuity correction" } else { "Chi-square test" }, stat, dist::chi2::sf(stat, df)) })
}

/// Chi-square goodness of fit: do counts follow the given probabilities? (`chisq.test(x, p = p)`)
pub fn chi_square_fit(counts: &[f64], probabilities: &[f64]) -> Result<Test> {
    if counts.len() != probabilities.len() || counts.len() < 2 {
        return Err(StatError::SizeMismatch("Needs one probability per count, and at least two.".into()));
    }
    let n: f64 = counts.iter().sum();
    let total: f64 = probabilities.iter().sum();
    let stat: f64 = counts.iter().zip(probabilities).map(|(o, p)| { let e = n * p / total; (o - e).powi(2) / e }).sum();
    let df = counts.len() as f64 - 1.0;
    Ok(Test { df, ..Test::new("Chi-square goodness-of-fit test", stat, dist::chi2::sf(stat, df)) })
}

/// Fisher's exact test for a 2 x 2 table [[a, b], [c, d]] (`fisher.test`).
/// The estimate is the conditional maximum-likelihood odds ratio, as in R (not ad / bc).
pub fn fisher_exact(a: u64, b: u64, c: u64, d: u64) -> Result<Test> {
    let (white, black, draws) = (a + b, c + d, a + c);
    if white == 0 || black == 0 || draws == 0 || draws == white + black {
        return Err(StatError::Invalid("A row or column of the table is empty.".into()));
    }
    let (lo, hi) = dist::hypergeometric::support(white, black, draws);
    let prob: Vec<f64> = (lo..=hi).map(|k| dist::hypergeometric::pmf(k, white, black, draws)).collect();
    let observed = prob[(a - lo) as usize];
    let p: f64 = prob.iter().filter(|q| **q <= observed * (1.0 + 1e-7)).sum::<f64>().min(1.0);
    // Mean of the table's top-left cell if the odds ratio were `odds`.
    let expected = |odds: f64| {
        let weights: Vec<f64> = prob.iter().enumerate().map(|(i, q)| q.ln() + i as f64 * odds.ln()).collect();
        let max = weights.iter().fold(f64::NEG_INFINITY, |m, w| m.max(*w));
        let w: Vec<f64> = weights.iter().map(|w| (w - max).exp()).collect();
        let sum: f64 = w.iter().sum();
        w.iter().enumerate().map(|(i, w)| (lo + i as u64) as f64 * w).sum::<f64>() / sum
    };
    let estimate = if a == lo {
        0.0
    } else if a == hi {
        f64::INFINITY
    } else {
        crate::special::solve_increasing(|log_odds| expected(log_odds.exp()), a as f64, -700.0, 700.0).exp()
    };
    Ok(Test { estimate, ..Test::new("Fisher's exact test", f64::NAN, p) })
}

/// McNemar's test for paired yes/no data, from the two counts of discordant pairs (`mcnemar.test`).
pub fn mcnemar(b: f64, c: f64, continuity: bool) -> Result<Test> {
    if b + c == 0.0 {
        return Err(StatError::Invalid("There are no discordant pairs.".into()));
    }
    // No correction when the two counts are equal (as R), so the statistic is then 0.
    let d = (b - c).abs() - if continuity { (b - c).abs().min(1.0) } else { 0.0 };
    let stat = d * d / (b + c);
    Ok(Test { df: 1.0, ..Test::new("McNemar test", stat, dist::chi2::sf(stat, 1.0)) })
}

// ─── Effect sizes ─────────────────────────────────────────────────────────────

/// Cohen's d with the pooled standard deviation.
pub fn cohens_d(x: &[f64], y: &[f64]) -> f64 {
    let df = (x.len() + y.len()) as f64 - 2.0;
    let pooled = (variance(x) * (x.len() as f64 - 1.0) + variance(y) * (y.len() as f64 - 1.0)) / df;
    (mean(x) - mean(y)) / pooled.sqrt()
}

/// Hedges' g: Cohen's d corrected for small samples (exact correction factor).
pub fn hedges_g(x: &[f64], y: &[f64]) -> f64 {
    let df = (x.len() + y.len()) as f64 - 2.0;
    let j = (crate::special::ln_gamma(df / 2.0) - crate::special::ln_gamma((df - 1.0) / 2.0)).exp() / (df / 2.0).sqrt();
    cohens_d(x, y) * j
}

/// Rank-biserial correlation: P(x > y) - P(x < y), between -1 and 1.
pub fn rank_biserial(x: &[f64], y: &[f64]) -> f64 {
    let all: Vec<f64> = x.iter().chain(y).copied().collect();
    let (nx, ny) = (x.len() as f64, y.len() as f64);
    let w = rank(&all, Ties::Average).ranks[..x.len()].iter().sum::<f64>() - nx * (nx + 1.0) / 2.0;
    2.0 * w / (nx * ny) - 1.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rank_sum_distribution_is_symmetric_and_complete() {
        let (lower, upper) = rank_sum_tails(0.0, 3, 4);
        assert!((lower - 1.0 / 35.0).abs() < 1e-15 && (upper - 1.0).abs() < 1e-15);
        let (lower, _) = rank_sum_tails(6.0, 3, 4);
        let (_, upper) = rank_sum_tails(6.0, 3, 4);
        assert!((lower - upper).abs() < 1e-15); // 6 is the centre of 0..12
    }

    #[test]
    fn errors_instead_of_panics() {
        assert!(t_welch(&[1.0], &[2.0, 3.0]).is_err());
        assert!(t_one_sample(&[2.0, 2.0, 2.0], 0.0).is_err());
        assert!(anova(&[&[1.0, 2.0]]).is_err());
        assert!(kruskal_wallis(&[&[1.0, 1.0], &[1.0, 1.0]]).is_err());
        assert!(wilcoxon_rank_sum(&[], &[1.0], Exactness::Auto).is_err());
        assert!(fisher_exact(0, 0, 3, 4).is_err());
        assert!(t_paired(&[1.0, 2.0], &[1.0]).is_err());
    }

    #[test]
    fn effect_sizes() {
        let (x, y) = ([5.0, 6.0, 7.0], [1.0, 2.0, 3.0]);
        assert!((cohens_d(&x, &y) - 4.0).abs() < 1e-14);
        assert_eq!(rank_biserial(&x, &y), 1.0);
        assert_eq!(rank_biserial(&y, &x), -1.0);
        assert!(hedges_g(&x, &y) < 4.0);
    }
}

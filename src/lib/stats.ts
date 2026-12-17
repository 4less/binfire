/**
 * Small, dependency-free numerical statistics used for differential-abundance
 * testing: rank-based two/multi-group tests and Benjamini-Hochberg FDR.
 *
 * These are standard textbook implementations (rank tests with tie correction,
 * Lanczos lgamma, incomplete gamma for the chi-square and normal tails, incomplete
 * beta for the t and F tails) — accurate enough for p/q-value reporting.
 */

// ─── Distributions ─────────────────────────────────────────────────────────

/** Log-gamma via the Lanczos approximation. */
function lgamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularized lower incomplete gamma P(a,x) via series expansion (x < a+1). */
function gammaPSeries(a: number, x: number): number {
  const ITMAX = 300, EPS = 1e-14;
  let ap = a, sum = 1 / a, del = sum;
  for (let n = 0; n < ITMAX; n++) {
    ap++;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * EPS) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
}

/** Regularized upper incomplete gamma Q(a,x) via continued fraction (x ≥ a+1). */
function gammaQContinued(a: number, x: number): number {
  const ITMAX = 300, EPS = 1e-14, FPMIN = 1e-300;
  let b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
  for (let i = 1; i <= ITMAX; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

/** Upper tail of the chi-square distribution: P(χ²_df > x). */
export function chiSquareSurvival(x: number, df: number): number {
  if (x <= 0) return 1;
  if (df <= 0) return NaN;
  const a = df / 2, s = x / 2;
  return s < a + 1 ? 1 - gammaPSeries(a, s) : gammaQContinued(a, s);
}

/** Continued fraction for the incomplete beta function (modified Lentz). */
function betaContinued(a: number, b: number, x: number): number {
  const ITMAX = 500, EPS = 1e-14, FPMIN = 1e-300;
  const nonZero = (v: number) => (Math.abs(v) < FPMIN ? FPMIN : v);
  let c = 1, d = 1 / nonZero(1 - ((a + b) * x) / (a + 1)), h = d;
  for (let m = 1; m <= ITMAX; m++) {
    const m2 = 2 * m;
    const even = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 / nonZero(1 + even * d);
    c = nonZero(1 + even / c);
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 / nonZero(1 + odd * d);
    c = nonZero(1 + odd / c);
    h *= d * c;
    if (Math.abs(d * c - 1) < EPS) break;
  }
  return h;
}

/** Upper tail of the F distribution, i.e. the incomplete beta I_{d2/(d2+d1·F)}(d2/2, d1/2). */
export function fSurvival(f: number, d1: number, d2: number): number {
  const a = d2 / 2, b = d1 / 2, x = d2 / (d2 + d1 * f);
  if (!(x < 1)) return 1;
  if (x <= 0) return 0;
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2)
    ? (front * betaContinued(a, b, x)) / a
    : 1 - (front * betaContinued(b, a, 1 - x)) / b;
}

/** Two-sided p-value of a t statistic (t² follows F with 1 and df degrees of freedom). */
export const tTwoSided = (t: number, df: number): number => fSurvival(t * t, 1, df);

// ─── Rank-based tests ────────────────────────────────────────────────────────

/** Average (fractional) ranks for ties, plus Σ(tⁱ³−tⁱ) over tie groups. */
export function averageRanks(values: ArrayLike<number>): { ranks: number[]; tieSum: number } {
  const n = values.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => values[i] - values[j]);
  const ranks = new Array<number>(n);
  let tieSum = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[order[j + 1]] === values[order[i]]) j++;
    const avg = (i + j + 2) / 2; // average of 1-based ranks i+1..j+1
    for (let k = i; k <= j; k++) ranks[order[k]] = avg;
    const t = j - i + 1;
    if (t > 1) tieSum += t * t * t - t;
    i = j + 1;
  }
  return { ranks, tieSum };
}

/**
 * Two-sided Mann-Whitney U (Wilcoxon rank-sum) with tie correction and a
 * continuity-corrected normal approximation. Returns the U statistic and p.
 */
export function mannWhitneyU(a: number[], b: number[]): { statistic: number; pValue: number } {
  const n1 = a.length, n2 = b.length;
  if (n1 === 0 || n2 === 0) return { statistic: 0, pValue: 1 };
  const { ranks, tieSum } = averageRanks(a.concat(b));
  let r1 = 0;
  for (let i = 0; i < n1; i++) r1 += ranks[i];
  return mannWhitneyFromRanks(r1, n1, n2, tieSum);
}

/** The same test from the rank sum of the first group. */
export function mannWhitneyFromRanks(r1: number, n1: number, n2: number, tieSum: number): { statistic: number; pValue: number } {
  const N = n1 + n2;
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const meanU = (n1 * n2) / 2;
  const varU = (n1 * n2 / 12) * ((N + 1) - tieSum / (N * (N - 1)));
  if (varU <= 0) return { statistic: u1, pValue: 1 };
  const z = (Math.abs(u1 - meanU) - 0.5) / Math.sqrt(varU); // continuity correction
  // Two-sided normal tail, computed as a χ²(1) tail: exact also for very small p.
  const p = z > 0 ? chiSquareSurvival(z * z, 1) : 1;
  return { statistic: u1, pValue: Math.min(1, Math.max(0, p)) };
}

/**
 * Kruskal-Wallis H test (≥2 groups) with tie correction. Returns H and the
 * chi-square-approximated p with df = k−1.
 */
export function kruskalWallis(groups: number[][]): { statistic: number; pValue: number; df: number } {
  const all: number[] = [];
  for (const g of groups) for (const v of g) all.push(v);
  const N = all.length;
  const k = groups.length;
  if (N === 0 || k < 2) return { statistic: 0, pValue: 1, df: Math.max(0, k - 1) };
  const { ranks, tieSum } = averageRanks(all);
  let pos = 0;
  const sums = groups.map(g => {
    let r = 0;
    for (let i = 0; i < g.length; i++) r += ranks[pos++];
    return r;
  });
  return kruskalFromRanks(sums, groups.map(g => g.length), tieSum);
}

/** The same test from the rank sum and size of each group. */
export function kruskalFromRanks(sums: ArrayLike<number>, sizes: ArrayLike<number>, tieSum: number): { statistic: number; pValue: number; df: number } {
  const k = sums.length;
  let N = 0;
  let h = 0;
  for (let g = 0; g < k; g++) {
    N += sizes[g];
    if (sizes[g] > 0) h += (sums[g] * sums[g]) / sizes[g];
  }
  h = (12 / (N * (N + 1))) * h - 3 * (N + 1);
  const tieCorr = 1 - tieSum / (N * N * N - N);
  if (tieCorr > 0) h /= tieCorr;
  const df = k - 1;
  return { statistic: h, pValue: chiSquareSurvival(h, df), df };
}

/**
 * Spearman rank correlation: Pearson correlation of the average ranks, with the
 * t approximation for p (as R's `cor.test(method = "spearman", exact = FALSE)`).
 * The approximation needs about ten pairs. A constant input gives ρ = 0, p = 1.
 */
export function spearman(x: number[], y: number[]): { rho: number; pValue: number } {
  const n = x.length;
  const rx = averageRanks(x).ranks, ry = averageRanks(y).ranks;
  const mean = (n + 1) / 2;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - mean, dy = ry[i] - mean;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (n < 3 || sxx === 0 || syy === 0) return { rho: 0, pValue: 1 };
  const rho = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  return { rho, pValue: correlationP(rho, n) };
}

/** Two-sided p-value of a correlation of n pairs (t approximation). */
export function correlationP(rho: number, n: number): number {
  const t = rho * Math.sqrt((n - 2) / Math.max(1e-12, 1 - rho * rho));
  return Math.min(1, Math.max(0, tTwoSided(t, n - 2)));
}

// ─── Multiple-testing correction ──────────────────────────────────────────────

/** Benjamini-Hochberg FDR. Returns adjusted q-values aligned to the input order. */
export function benjaminiHochberg(pValues: number[]): number[] {
  const n = pValues.length;
  if (n === 0) return [];
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => pValues[i] - pValues[j]);
  const q = new Array<number>(n);
  let prev = 1;
  for (let rank = n; rank >= 1; rank--) {
    const idx = order[rank - 1];
    prev = Math.min(prev, (pValues[idx] * n) / rank);
    q[idx] = prev;
  }
  return q;
}

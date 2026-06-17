/**
 * Small, dependency-free numerical statistics used for differential-abundance
 * testing: rank-based two/multi-group tests and Benjamini-Hochberg FDR.
 *
 * These are standard textbook implementations (rank tests with tie correction,
 * Lanczos lgamma + incomplete-gamma for the chi-square tail, Abramowitz-Stegun
 * erf for the normal tail) — accurate enough for p/q-value reporting.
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

/** Standard-normal CDF via the Abramowitz-Stegun erf approximation. */
export function normalCdf(z: number): number {
  const x = z / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  const erf = x >= 0 ? y : -y;
  return 0.5 * (1 + erf);
}

// ─── Rank-based tests ────────────────────────────────────────────────────────

/** Average (fractional) ranks for ties, plus Σ(tⁱ³−tⁱ) over tie groups. */
function averageRanks(values: number[]): { ranks: number[]; tieSum: number } {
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
  const n1 = a.length, n2 = b.length, N = n1 + n2;
  if (n1 === 0 || n2 === 0) return { statistic: 0, pValue: 1 };
  const { ranks, tieSum } = averageRanks(a.concat(b));
  let r1 = 0;
  for (let i = 0; i < n1; i++) r1 += ranks[i];
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const meanU = (n1 * n2) / 2;
  const varU = (n1 * n2 / 12) * ((N + 1) - tieSum / (N * (N - 1)));
  if (varU <= 0) return { statistic: u1, pValue: 1 };
  const z = (Math.abs(u1 - meanU) - 0.5) / Math.sqrt(varU); // continuity correction
  const p = 2 * (1 - normalCdf(Math.max(0, z)));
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
  let h = 0;
  for (const g of groups) {
    let r = 0;
    for (let i = 0; i < g.length; i++) r += ranks[pos++];
    if (g.length > 0) h += (r * r) / g.length;
  }
  h = (12 / (N * (N + 1))) * h - 3 * (N + 1);
  const tieCorr = 1 - tieSum / (N * N * N - N);
  if (tieCorr > 0) h /= tieCorr;
  const df = k - 1;
  return { statistic: h, pValue: chiSquareSurvival(h, df), df };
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

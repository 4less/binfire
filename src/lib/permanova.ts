/**
 * Per-variable PERMANOVA: how much of the between-sample distance variation
 * does each metadata variable explain?
 *
 * Each variable is tested on its own (single-term model, equivalent to
 * `vegan::adonis2(dist ~ variable)`), on the samples that have a value for it.
 * Categorical variables are fitted as a factor, numeric ones as a linear
 * covariate. Significance comes from permuting sample labels.
 *
 * Everything works directly on squared distances, so it is valid for
 * non-Euclidean dissimilarities such as Bray-Curtis:
 *   SS_total  = (1/N) Σ_{i<j} d²ij
 *   factor:   SS_within = Σ_groups (1/n_g) Σ_{i<j in g} d²ij
 *   numeric:  SS_model  = −Σ_{i<j} x̃i x̃j d²ij / Σ x̃i²      (x̃ = centred x)
 *
 * With covariates each variable is fitted after them (as `adonis2(dist ~
 * covariates + variable)`), and the residuals of the covariate-only model are
 * permuted (Freedman-Lane).
 */
import type { DistanceMatrix, SampleMetadata, MetadataAssociation, PermanovaResult } from './types.js';
import { benjaminiHochberg } from './stats.js';
import { isMissing } from './metadata.js';
import { buildDesign, covariateColumns, variableColumns, type Design } from './design.js';

/** Deterministic PRNG (mulberry32) so p-values are stable across re-renders. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T extends { [i: number]: number; length: number }>(arr: T, rand: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

/** Squared distances restricted to `idx` (m×m, row-major). */
export function squaredSubmatrix(dist: DistanceMatrix, idx: number[]): Float64Array {
  const m = idx.length;
  const n = dist.n;
  const out = new Float64Array(m * m);
  for (let a = 0; a < m; a++) {
    const row = idx[a] * n;
    for (let b = 0; b < m; b++) {
      const d = dist.values[row + idx[b]];
      out[a * m + b] = d * d;
    }
  }
  return out;
}

export function totalSS(d2: Float64Array, m: number): number {
  let s = 0;
  for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) s += d2[a * m + b];
  return s / m;
}

/** Within-group sum of squares for a factor given as integer group codes. */
function withinSS(d2: Float64Array, m: number, codes: Int32Array, sizes: Float64Array, acc: Float64Array): number {
  // List the members of each group, so that only pairs within a group are visited.
  const members = new Int32Array(m);
  let start = 0;
  for (let g = 0; g < sizes.length; g++) { acc[g] = start; start += sizes[g]; }
  for (let a = 0; a < m; a++) members[acc[codes[a]]++] = a;
  let ss = 0;
  start = 0;
  for (let g = 0; g < sizes.length; g++) {
    const end = start + sizes[g];
    let s = 0;
    for (let i = start; i < end; i++) {
      const row = members[i] * m;
      for (let j = i + 1; j < end; j++) s += d2[row + members[j]];
    }
    ss += s / sizes[g];
    start = end;
  }
  return ss;
}

/**
 * Permutation p-value. `draw` permutes once and tells whether the result is at
 * least as extreme as the observed one. With `stopAfter`, sampling ends once that
 * many extreme results were seen (Besag & Clifford 1991): a clearly
 * non-significant test then costs few permutations, and p stays valid.
 */
function permutationP(permutations: number, stopAfter: number, draw: () => boolean): number {
  let exceed = 0;
  for (let k = 1; k <= permutations; k++) {
    if (draw() && ++exceed >= stopAfter) return exceed / k;
  }
  return (exceed + 1) / (permutations + 1);
}

/** Model sum of squares for a centred numeric covariate. */
function covariateSS(d2: Float64Array, m: number, x: Float64Array, sxx: number): number {
  let s = 0;
  for (let a = 0; a < m; a++) {
    const row = a * m;
    const xa = x[a];
    let inner = 0;
    for (let b = a + 1; b < m; b++) inner += x[b] * d2[row + b];
    s += xa * inner;
  }
  return -s / sxx;
}

/** Squared distances → Gower-centred inner products, with the base model projected out on both sides. */
function residualGower(d2: Float64Array, m: number, base: Float64Array[]): { r: Float64Array; trace: number } {
  // Projecting out the intercept is the Gower centring, so −½D² can be used directly.
  const r = d2.map(v => -v / 2);
  for (const q of base) {
    const rq = new Float64Array(m);
    let qrq = 0;
    for (let a = 0; a < m; a++) {
      let s = 0;
      for (let b = 0; b < m; b++) s += r[a * m + b] * q[b];
      rq[a] = s;
      qrq += s * q[a];
    }
    for (let a = 0; a < m; a++) {
      for (let b = 0; b < m; b++) r[a * m + b] += qrq * q[a] * q[b] - rq[a] * q[b] - q[a] * rq[b];
    }
  }
  let trace = 0;
  for (let a = 0; a < m; a++) trace += r[a * m + a];
  return { r, trace };
}

/** q'Rq for each column q and a symmetric matrix R. Row by row, so each row is read from memory only once. */
export function quadraticForms(r: Float64Array, m: number, columns: Float64Array[]): Float64Array {
  const out = new Float64Array(columns.length);
  for (let a = 0; a < m; a++) {
    const row = r.subarray(a * m, a * m + m);
    for (let c = 0; c < columns.length; c++) {
      const q = columns[c];
      let inner = 0;
      for (let b = a + 1; b < m; b++) inner += row[b] * q[b];
      out[c] += q[a] * (2 * inner + row[a] * q[a]);
    }
  }
  return out;
}

/** Partial test of the design's variable after its base columns (residuals of the base model are permuted). */
export function partialTest(d2: Float64Array, m: number, design: Pick<Design, 'base' | 'tested' | 'dfResidual'>, permutations: number, rand: () => number, stopAfter = Infinity) {
  const { r, trace } = residualGower(d2, m, design.base);
  // Variable first, then covariates: permuted residuals correlate with those again by chance.
  const columns = [...design.tested, ...design.base.slice(1)];
  const k1 = design.tested.length;
  const sum = (v: Float64Array) => v.reduce((s, x) => s + x, 0);
  const fOf = (explained: number, covariate: number) =>
    (explained / design.tested.length) / ((trace - covariate - explained) / design.dfResidual);
  const ssModel = sum(quadraticForms(r, m, design.tested));
  const observed = fOf(ssModel, 0);
  const order = Int32Array.from({ length: m }, (_, i) => i);
  const pValue = permutationP(permutations, stopAfter, () => {
    shuffle(order, rand);
    const ss = quadraticForms(r, m, columns.map(q => {
      const out = new Float64Array(m);
      for (let i = 0; i < m; i++) out[i] = q[order[i]];
      return out;
    }));
    return fOf(sum(ss.subarray(0, k1)), sum(ss.subarray(k1))) >= observed * (1 - 1e-10);
  });
  return { ssModel, ssRes: trace - ssModel, fStat: observed, pValue };
}

export interface PermanovaOptions {
  /** Metadata columns to adjust every test for. */
  covariates?: string[];
  /** Variables to test; unset = all. */
  variables?: string[];
  /** Upper bound on permutations per variable (default 999). */
  maxPermutations?: number;
  seed?: number;
  /** Cap on inner-loop operations over all variables; fewer permutations are used beyond it. */
  budget?: number;
  /** Fewest permutations the budget may lead to (default 99). */
  minPermutations?: number;
  /** Stop permuting a variable after this many results at least as extreme as the observed one. */
  stopAfter?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Rough cap on inner-loop operations, so large datasets stay responsive. */
const OP_BUDGET = 6e8;

export function computeMetadataPermanova(
  dist: DistanceMatrix,
  sampleData: SampleMetadata[],
  opts: PermanovaOptions = {}
): PermanovaResult {
  const n = dist.n;
  const variables: string[] = [];
  const seen = new Set<string>();
  for (const rec of sampleData) {
    for (const k of Object.keys(rec ?? {})) {
      if (k !== 'sample_id' && !seen.has(k)) { seen.add(k); variables.push(k); }
    }
  }

  // ── Classify each variable and decide whether it is testable ──────────────
  interface Prepared {
    variable: string;
    kind: 'categorical' | 'numeric';
    idx: number[];
    codes?: Int32Array;
    sizes?: Float64Array;
    x?: Float64Array;
    levels: number | null;
    df: number;
    /** Set when the test is adjusted for covariates. */
    design?: Design;
  }
  const prepared: Prepared[] = [];
  const skipped: PermanovaResult['skipped'] = [];

  for (const variable of variables) {
    const covariates = (opts.covariates ?? []).filter(c => c !== variable && seen.has(c));
    const idx: number[] = [];
    const raw: (string | number)[] = [];
    for (let i = 0; i < n; i++) {
      const v = sampleData[i]?.[variable];
      if (!isMissing(v) && covariates.every(c => !isMissing(sampleData[i][c]))) { idx.push(i); raw.push(v as string | number); }
    }
    const m = idx.length;
    if (m < 3) { skipped.push({ variable, reason: 'fewer than 3 samples with a value' }); continue; }

    // Column types are settled before this point: numeric columns hold numbers, all
    // others strings — so number-like codes set to categorical are tested as groups.
    const nums = raw.map(v => (typeof v === 'number' ? v : NaN));
    const numeric = nums.every(Number.isFinite);
    const distinct = new Set(raw.map(v => String(v))).size;
    if (distinct < 2) { skipped.push({ variable, reason: 'only one distinct value' }); continue; }

    if (numeric) {
      const mean = nums.reduce((s, v) => s + v, 0) / m;
      const x = Float64Array.from(nums, v => v - mean);
      prepared.push({ variable, kind: 'numeric', idx, x, levels: null, df: 1 });
    } else {
      if (distinct >= m) { skipped.push({ variable, reason: 'every sample has a unique value' }); continue; }
      const levelIndex = new Map<string, number>();
      const codes = new Int32Array(m);
      for (let a = 0; a < m; a++) {
        const key = String(raw[a]);
        let c = levelIndex.get(key);
        if (c === undefined) { c = levelIndex.size; levelIndex.set(key, c); }
        codes[a] = c;
      }
      const sizes = new Float64Array(levelIndex.size);
      for (let a = 0; a < m; a++) sizes[codes[a]]++;
      prepared.push({ variable, kind: 'categorical', idx, codes, sizes, levels: levelIndex.size, df: levelIndex.size - 1 });
    }

    if (covariates.length > 0) {
      const p = prepared[prepared.length - 1];
      const design = buildDesign(variableColumns(raw), covariateColumns(idx.map(i => sampleData[i]), covariates), m);
      if ('problem' in design) { prepared.pop(); skipped.push({ variable, reason: design.problem }); }
      else p.design = design;
    }
  }

  // ── Permutation count: as many as the budget allows, 99..maxPermutations ──
  const maxPerm = opts.maxPermutations ?? 999;
  const opsPerPermutation = prepared.reduce((s, p) =>
    s + ((p.idx.length * p.idx.length) / 2) * (p.design ? p.design.base.length - 1 + p.design.tested.length : 1), 0);
  const permutations = opsPerPermutation > 0
    ? Math.max(Math.min(opts.minPermutations ?? 99, maxPerm), Math.min(maxPerm, Math.floor((opts.budget ?? OP_BUDGET) / opsPerPermutation)))
    : maxPerm;

  const rand = mulberry32(opts.seed ?? 20240611);
  const stopAfter = opts.stopAfter ?? Infinity;
  const fullD2 = prepared.some(p => p.idx.length === n)
    ? squaredSubmatrix(dist, Array.from({ length: n }, (_, i) => i))
    : null;

  const rows: MetadataAssociation[] = [];
  for (const [done, p] of prepared.entries()) {
    opts.onProgress?.(done, prepared.length);
    const m = p.idx.length;
    const d2 = m === n && fullD2 ? fullD2 : squaredSubmatrix(dist, p.idx);
    const ssTotal = totalSS(d2, m);
    const dfRes = m - 1 - p.df;
    if (!(ssTotal > 0)) { skipped.push({ variable: p.variable, reason: 'all distances are zero' }); continue; }

    let ssModel: number;
    let pValue: number;
    if (p.design) {
      const t = partialTest(d2, m, p.design, permutations, rand, stopAfter);
      const { dfResidual } = p.design;
      rows.push({
        variable: p.variable, kind: p.kind, n: m, levels: p.levels, df: p.df,
        r2: t.ssModel / ssTotal,
        // What the variable adds to the adjusted R² of the covariate-only model.
        adjR2: ((t.ssRes + t.ssModel) / (dfResidual + p.df) - t.ssRes / dfResidual) / (ssTotal / (m - 1)),
        fStat: t.fStat,
        pValue: t.pValue,
        qValue: 1
      });
      continue;
    }
    if (p.kind === 'categorical') {
      const codes = p.codes!, sizes = p.sizes!;
      const acc = new Float64Array(sizes.length);
      ssModel = ssTotal - withinSS(d2, m, codes, sizes, acc);
      const perm = Int32Array.from(codes);
      const tol = Math.abs(ssModel) * 1e-10;
      pValue = permutationP(permutations, stopAfter, () => {
        shuffle(perm, rand);
        return ssTotal - withinSS(d2, m, perm, sizes, acc) >= ssModel - tol;
      });
    } else {
      const x = p.x!;
      let sxx = 0;
      for (let a = 0; a < m; a++) sxx += x[a] * x[a];
      ssModel = covariateSS(d2, m, x, sxx);
      const perm = Float64Array.from(x);
      const tol = Math.abs(ssModel) * 1e-10;
      pValue = permutationP(permutations, stopAfter, () => {
        shuffle(perm, rand);
        return covariateSS(d2, m, perm, sxx) >= ssModel - tol;
      });
    }

    const ssRes = ssTotal - ssModel;
    const fStat = ssRes > 0 ? (ssModel / p.df) / (ssRes / dfRes) : Infinity;
    rows.push({
      variable: p.variable,
      kind: p.kind,
      n: m,
      levels: p.levels,
      df: p.df,
      r2: ssModel / ssTotal,
      adjR2: dfRes > 0 ? 1 - (ssRes / ssTotal) * ((m - 1) / dfRes) : NaN,
      fStat,
      pValue,
      qValue: 1
    });
  }

  const q = benjaminiHochberg(rows.map(r => r.pValue));
  rows.forEach((r, i) => { r.qValue = q[i]; });
  // Strongest first by adjusted R², the measure that is comparable across variables.
  rows.sort((a, b) => (Number.isFinite(b.adjR2) ? b.adjR2 : -Infinity) - (Number.isFinite(a.adjR2) ? a.adjR2 : -Infinity));

  return { permutations, covariates: opts.covariates ?? [], rows, skipped };
}

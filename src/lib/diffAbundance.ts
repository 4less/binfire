/**
 * Differential abundance: which taxa are associated with a metadata variable?
 *
 * Each taxon is tested on its own, with one or more methods side by side. All of
 * them work on relative abundances, so no read counts are needed (unlike ALDEx2,
 * DESeq2 or ANCOM-BC). Without covariates the rank methods are the classic tests
 * (Wilcoxon, Kruskal-Wallis, Spearman); with covariates they become a linear
 * model on ranks. P-values are Benjamini-Hochberg adjusted across taxa, per
 * method and per pair of groups.
 */
import type { DAMethod, DAOptions, DifferentialAbundance, PairwiseComparison, PhyloseqData, SampleMetadata, TaxonDA } from './types.js';
import { groupLabel, isMissing, MISSING_LABEL } from './metadata.js';
import { isNumericColumn } from './columnTypes.js';
import { buildDesign, covariateColumns, variableColumns, type Design } from './design.js';
import { averageRanks, benjaminiHochberg, chiSquareSurvival, fSurvival, kruskalWallis, mannWhitneyU, spearman } from './stats.js';

/** Below this many samples the p-value approximation of a correlation is unreliable. */
export const MIN_TREND_SAMPLES = 10;
/** Presence/absence needs at least this many samples with, and without, the taxon. */
const MIN_PRESENCE_CASES = 5;

// ─── Abundance scales ─────────────────────────────────────────────────────────

function median(values: ArrayLike<number>): number {
  const s = Array.from(values).sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Centered log-ratio per sample. Zeros are replaced by half the smallest non-zero
 * value in the table, then each sample is logged and centred on its mean log.
 */
export function clr(data: PhyloseqData): Float64Array {
  const { nTaxa, nSamples, otuMatrix } = data;
  let min = Infinity;
  for (const v of otuMatrix) if (v > 0 && v < min) min = v;
  const zero = Number.isFinite(min) ? min / 2 : 1e-6;
  const out = otuMatrix.map(v => Math.log(v > 0 ? v : zero));
  for (let s = 0; s < nSamples; s++) {
    let sum = 0;
    for (let t = 0; t < nTaxa; t++) sum += out[t * nSamples + s];
    for (let t = 0; t < nTaxa; t++) out[t * nSamples + s] -= sum / nTaxa;
  }
  return out;
}

/** Percent of each sample's total. */
export function relative(data: PhyloseqData): Float64Array {
  const { nTaxa, nSamples, otuMatrix } = data;
  const total = new Float64Array(nSamples);
  for (let t = 0; t < nTaxa; t++) for (let s = 0; s < nSamples; s++) total[s] += otuMatrix[t * nSamples + s];
  return otuMatrix.map((v, i) => (total[i % nSamples] > 0 ? (100 * v) / total[i % nSamples] : 0));
}

/** log2 of one taxon's relative abundances, zeros replaced by half its smallest non-zero value. */
export function log2Abundance(y: Float64Array): Float64Array {
  let min = Infinity;
  for (const v of y) if (v > 0 && v < min) min = v;
  return y.map(v => Math.log2(v > 0 ? v : min / 2));
}

// ─── Models ───────────────────────────────────────────────────────────────────

interface Fit {
  statistic: number;
  pValue: number;
  /** Coefficient of a single-column variable (NaN when the variable has several columns). */
  coefficient: number;
  /** Partial correlation for a single-column variable. */
  correlation: number;
}

const dot = (a: Float64Array, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Linear model: F test of the variable after the covariates. */
export function linearModel(y: Float64Array, d: Design): Fit {
  let mean = 0;
  for (const v of y) mean += v / y.length;
  const c = y.map(v => v - mean);
  const total = dot(c, c);
  let reduced = total;
  for (const q of d.base) reduced -= dot(q, c) ** 2;
  let explained = 0;
  for (const q of d.tested) explained += dot(q, c) ** 2;
  const none: Fit = { statistic: 0, pValue: 1, coefficient: 0, correlation: 0 };
  if (!(reduced > 1e-12 * total) || total === 0) return none;
  const rest = Math.max(reduced - explained, 1e-12 * reduced);
  const f = explained / d.tested.length / (rest / d.dfResidual);
  const single = d.tested.length === 1 ? dot(d.tested[0], c) : NaN;
  return {
    statistic: f,
    pValue: fSurvival(f, d.tested.length, d.dfResidual),
    coefficient: single * d.scale,
    correlation: single / Math.sqrt(reduced)
  };
}

/** Deviance and coefficients of a logistic regression on orthonormal columns (Newton's method). */
function logisticFit(y: Float64Array, columns: Float64Array[]): { deviance: number; beta: Float64Array } {
  const n = y.length, k = columns.length;
  const beta = new Float64Array(k);
  const eta = new Float64Array(n);
  const devianceOf = () => {
    let dev = 0;
    for (let i = 0; i < n; i++) dev += 2 * Math.log1p(Math.exp(y[i] > 0 ? -eta[i] : eta[i]));
    return dev;
  };
  let deviance = devianceOf();
  for (let iter = 0; iter < 30; iter++) {
    const h = new Float64Array(k * k), g = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      const p = 1 / (1 + Math.exp(-eta[i]));
      const w = p * (1 - p), r = y[i] - p;
      for (let a = 0; a < k; a++) {
        const xa = columns[a][i];
        g[a] += xa * r;
        for (let b = 0; b <= a; b++) h[a * k + b] += w * xa * columns[b][i];
      }
    }
    const step = solveSymmetric(h, g, k);
    // Halve steps that overshoot, which happens when the taxon separates the groups perfectly.
    let next = Infinity, size = 1;
    for (let half = 0; half < 12; half++, size /= 2) {
      eta.fill(0);
      for (let a = 0; a < k; a++) {
        const b = beta[a] + size * step[a];
        for (let i = 0; i < n; i++) eta[i] += b * columns[a][i];
      }
      for (let i = 0; i < n; i++) eta[i] = Math.max(-30, Math.min(30, eta[i]));
      next = devianceOf();
      if (next <= deviance + 1e-9) break;
    }
    for (let a = 0; a < k; a++) beta[a] += size * step[a];
    const gain = deviance - next;
    deviance = next;
    if (gain < 1e-8) break;
  }
  return { deviance, beta };
}

/** Solve H·x = g for a symmetric positive (semi)definite H given by its lower triangle. */
function solveSymmetric(h: Float64Array, g: Float64Array, k: number): Float64Array {
  const l = Float64Array.from(h);
  let trace = 0;
  for (let i = 0; i < k; i++) trace += l[i * k + i];
  for (let i = 0; i < k; i++) l[i * k + i] += 1e-10 * trace + 1e-300;
  for (let j = 0; j < k; j++) {
    for (let c = 0; c < j; c++) l[j * k + j] -= l[j * k + c] ** 2;
    l[j * k + j] = Math.sqrt(Math.max(l[j * k + j], 1e-300));
    for (let i = j + 1; i < k; i++) {
      for (let c = 0; c < j; c++) l[i * k + j] -= l[i * k + c] * l[j * k + c];
      l[i * k + j] /= l[j * k + j];
    }
  }
  const x = Float64Array.from(g);
  for (let i = 0; i < k; i++) { for (let c = 0; c < i; c++) x[i] -= l[i * k + c] * x[c]; x[i] /= l[i * k + i]; }
  for (let i = k - 1; i >= 0; i--) { for (let c = i + 1; c < k; c++) x[i] -= l[c * k + i] * x[c]; x[i] /= l[i * k + i]; }
  return x;
}

/** Logistic regression of presence: likelihood-ratio test of the variable after the covariates. */
export function logisticModel(y: Float64Array, d: Design): Fit | null {
  let present = 0;
  for (const v of y) present += v;
  if (present < MIN_PRESENCE_CASES || y.length - present < MIN_PRESENCE_CASES) return null;
  const reduced = logisticFit(y, d.base);
  const full = logisticFit(y, [...d.base, ...d.tested]);
  const statistic = Math.max(0, reduced.deviance - full.deviance);
  return {
    statistic,
    pValue: chiSquareSurvival(statistic, d.tested.length),
    coefficient: d.tested.length === 1 ? full.beta[d.base.length] * d.scale : NaN,
    correlation: NaN
  };
}

// ─── Testing one set of samples ───────────────────────────────────────────────

interface Outcome {
  statistic: number;
  pValue: number;
  /** Signed effect; for two groups, second relative to first. NaN for three or more groups. */
  effect: number;
  /** Whether the second group is higher, or the taxon rises with the variable. */
  rises: boolean;
}

/** Tests every taxon on a fixed set of samples; null where the method cannot test the taxon. */
type Tester = (values: Float64Array) => Outcome | null;

export const ranksOf = (x: ArrayLike<number>) => Float64Array.from(averageRanks(x).ranks);

/** Set up a method for one set of samples, or explain why it cannot run there. */
function makeTester(
  method: DAMethod,
  values: (string | number)[],
  records: SampleMetadata[],
  covariates: string[]
): Tester | { problem: string } {
  const n = values.length;
  const numeric = typeof values[0] === 'number';
  const ranked = method === 'clr-rank' || method === 'rel-rank';
  const levels = numeric ? [] : [...new Set(values.map(String))];

  if (ranked && covariates.length === 0) {
    if (numeric) {
      const x = values as number[];
      return y => {
        const { rho, pValue } = spearman(x, Array.from(y));
        return { statistic: rho, pValue, effect: rho, rises: rho >= 0 };
      };
    }
    const members = levels.map(l => values.flatMap((v, i) => (String(v) === l ? [i] : [])));
    return y => {
      const groups = members.map(idx => idx.map(i => y[i]));
      if (groups.length > 2) return { ...kruskalWallis(groups), effect: NaN, rises: false };
      const { statistic, pValue } = mannWhitneyU(groups[0], groups[1]);
      const effect = median(groups[1]) - median(groups[0]);
      // Sparse taxa often have equal medians; the ranks still tell which group is higher.
      const rises = effect !== 0 ? effect > 0 : statistic < (groups[0].length * groups[1].length) / 2;
      return { statistic, pValue, effect, rises };
    };
  }

  const variable = variableColumns(values);
  const design = buildDesign(
    ranked && numeric ? variable.map(ranksOf) : variable,
    covariateColumns(records, covariates, ranked ? ranksOf : undefined),
    n
  );
  if ('problem' in design) return design;

  // Effect of a numeric variable on presence: per standard deviation, so variables are comparable.
  let perUnit = 1;
  if (numeric) {
    const x = values as number[];
    const mean = x.reduce((s, v) => s + v, 0) / n;
    perUnit = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  }
  return y => {
    const fit = method === 'presence' ? logisticModel(y, design) : linearModel(ranked ? ranksOf(y) : y, design);
    if (!fit) return null;
    const effect = method === 'presence' ? fit.coefficient * perUnit : numeric ? fit.correlation : fit.coefficient;
    return { statistic: fit.statistic, pValue: fit.pValue, effect, rises: effect >= 0 };
  };
}

function effectLabelOf(method: DAMethod, numeric: boolean, adjusted: boolean): string {
  if (method === 'presence') return 'log odds ratio';
  if (numeric) return adjusted ? 'partial correlation' : method.endsWith('rank') ? 'Spearman ρ' : 'correlation';
  if (method.endsWith('rank') && adjusted) return 'Δ mean rank';
  return { 'clr-rank': 'Δ median CLR', 'rel-rank': 'Δ median %', 'clr-lm': 'Δ mean CLR', 'rel-lm': 'log2 fold change' }[method];
}

// ─── Public entry point ───────────────────────────────────────────────────────

/** Test every taxon against `opts.groupBy`. Returns one result per method, in the order given. */
export function computeDifferentialAbundance(data: PhyloseqData, opts: DAOptions): DifferentialAbundance[] {
  const { groupBy } = opts;
  const covariates = opts.covariates.filter(c => c !== groupBy);
  const numeric = isNumericColumn(data.sampleData, groupBy);

  // ── Which samples can be tested ─────────────────────────────────────────────
  const excluded: NonNullable<DifferentialAbundance['excluded']> = [];
  const all = data.sampleData.map((_, i) => i);
  const withValue = all.filter(i => !isMissing(data.sampleData[i]?.[groupBy]));
  if (withValue.length < all.length) excluded.push({ group: MISSING_LABEL, n: all.length - withValue.length, reason: 'missing' });
  let tested = withValue.filter(i => covariates.every(c => !isMissing(data.sampleData[i]?.[c])));
  if (tested.length < withValue.length) {
    excluded.push({ group: covariates.join(', '), n: withValue.length - tested.length, reason: 'no-covariate' });
  }

  const sizes = new Map<string, number>();
  if (!numeric) {
    for (const i of tested) {
      const g = groupLabel(data.sampleData[i][groupBy]);
      sizes.set(g, (sizes.get(g) ?? 0) + 1);
    }
    for (const [g, n] of [...sizes]) {
      if (n >= 2) continue;
      excluded.push({ group: g, n, reason: 'too-small' });
      sizes.delete(g);
    }
    tested = tested.filter(i => sizes.has(groupLabel(data.sampleData[i][groupBy])));
  }
  const groups = [...sizes.keys()];
  const records = tested.map(i => data.sampleData[i]);
  const values = records.map(r => (numeric ? r[groupBy] : groupLabel(r[groupBy])));

  let problem: string | null = null;
  if (numeric && tested.length < MIN_TREND_SAMPLES) {
    problem = `A trend needs at least ${MIN_TREND_SAMPLES} samples with a value; ${groupBy} has ${tested.length}.`;
  } else if (numeric && values.every(v => v === values[0])) {
    problem = `${groupBy} has the same value in every sample.`;
  } else if (!numeric && groups.length < 2) {
    problem = excluded.some(e => e.reason === 'too-small')
      ? 'Fewer than two groups have at least two samples, so there is nothing to compare.'
      : 'Differential abundance needs at least two groups.';
  }

  // ── Which taxa are common enough ────────────────────────────────────────────
  const prevalence = data.taxaNames.map((_, t) =>
    tested.filter(s => data.otuMatrix[t * data.nSamples + s] > 0).length / Math.max(1, tested.length));
  const taxa = prevalence.flatMap((p, t) => (p > 0 && p >= opts.minPrevalence ? [t] : []));

  const pairs = groups.flatMap((_, i) => groups.slice(i + 1).map((_, k) => [i, i + 1 + k] as const));
  const scales = new Map<string, Float64Array>();
  const scale = (name: 'clr' | 'rel') => {
    if (!scales.has(name)) scales.set(name, name === 'clr' ? clr(data) : relative(data));
    return scales.get(name)!;
  };

  return opts.methods.map(method => {
    const result: DifferentialAbundance = {
      method, test: null, numeric, groups, byTaxon: new Map(), note: problem, excluded,
      effectLabel: effectLabelOf(method, numeric, covariates.length > 0),
      nTested: tested.length, nRare: data.nTaxa - taxa.length
    };
    if (problem) return result;

    const overall = makeTester(method, values, records, covariates);
    if ('problem' in overall) return { ...result, note: `${groupBy} ${overall.problem}.` };

    const matrix = scale(method.startsWith('clr') ? 'clr' : 'rel');
    const response = new Map(taxa.map(t => {
      const y = Float64Array.from(tested, s => matrix[t * data.nSamples + s]);
      return [t, method === 'rel-lm' ? log2Abundance(y) : method === 'presence' ? y.map(v => (v > 0 ? 1 : 0)) : y] as const;
    }));

    /** Run one tester over all taxa, with FDR correction across them. */
    const run = (tester: Tester, positions: number[] | null) => {
      const out = new Map<number, Outcome & { qValue: number }>();
      for (const t of taxa) {
        const y = response.get(t)!;
        const r = tester(positions ? Float64Array.from(positions, i => y[i]) : y);
        if (r) out.set(t, { ...r, qValue: 1 });
      }
      const rows = [...out.values()];
      benjaminiHochberg(rows.map(r => r.pValue)).forEach((q, i) => { rows[i].qValue = q; });
      return out;
    };

    const main = run(overall, null);
    const contrasts = pairs.map(([a, b]) => {
      if (pairs.length === 1) return main;
      const positions = values.flatMap((v, i) => (v === groups[a] || v === groups[b] ? [i] : []));
      // First group first, so that effects read "second relative to first".
      positions.sort((i, j) => Number(values[i] === groups[b]) - Number(values[j] === groups[b]));
      const tester = makeTester(method, positions.map(i => values[i]), positions.map(i => records[i]), covariates);
      return 'problem' in tester ? null : run(tester, positions);
    });

    for (const t of taxa) {
      const m = main.get(t);
      if (!m) continue;
      const y = response.get(t)!;
      const groupMedians = Object.fromEntries(groups.map(g => {
        const inGroup = y.filter((_, i) => values[i] === g);
        return [g, method === 'presence' ? inGroup.reduce((s, v) => s + v, 0) / inGroup.length : median(inGroup)];
      }));
      const pairwise = pairs.flatMap(([a, b], i): PairwiseComparison[] => {
        const c = contrasts[i]?.get(t);
        return c ? [{
          groupA: groups[a], groupB: groups[b], statistic: c.statistic, effectSize: c.effect,
          direction: c.rises ? groups[b] : groups[a], pValue: c.pValue, qValue: c.qValue
        }] : [];
      });
      const row: TaxonDA = {
        taxon: data.taxaNames[t], groupMedians, prevalence: prevalence[t],
        omnibusStatistic: numeric ? m.effect : m.statistic, omnibusP: m.pValue, omnibusQ: m.qValue, pairwise
      };
      result.byTaxon.set(row.taxon, row);
    }
    result.test = method === 'presence' ? 'logistic' : method.endsWith('lm') ? 'linear-model'
      : covariates.length ? 'rank-model' : numeric ? 'spearman' : groups.length === 2 ? 'wilcoxon' : 'kruskal-wallis';
    return result;
  });
}

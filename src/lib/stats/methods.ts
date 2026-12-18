/**
 * The app's statistics, calculated by the Rust library (see `wasm.ts`).
 *
 * This file only prepares the inputs (which samples have values, group codes
 * for categories) and names the outputs; no statistic is computed here.
 */
import type {
  AlphaDiversityResult, AlphaParams, BetaParams, DAMethod, DAOptions, DifferentialAbundance, DistanceMatrix,
  MetadataAssociation, NormalizationMethod, PairwiseComparison, PCoAResult, PermanovaResult, PhyloseqData,
  SampleMetadata, SimperResult, SimperRow, TaxonDA
} from '../types.js';
import type { PermanovaOptions } from '../permanova.js';
import type { ScreenOptions, TaxonHits, VariableScreenResult, VariableSelection } from '../variableScreen.js';
import { groupLabel, isMissing, MISSING_LABEL } from '../metadata.js';
import { isNumericColumn } from '../columnTypes.js';
import { Call, withStats } from './wasm.js';

type Value = string | number | undefined | null;

const SEED = 20240611;
const ALPHA = 0.05;
/** Fewest samples for a trend along a numeric variable. */
export const MIN_TREND_SAMPLES = 10;
/** Groups need this many samples for their spread to mean anything. */
const MIN_SPREAD_GROUP = 3;
/** A test that has seen this many permutations as extreme as the data will not become significant. */
const STOP_AFTER = 20;
const MAX_STEPS = 25;
/** An unchosen variable is called similar to a chosen one that explains this share of it. */
const SIMILAR = 0.25;

// ─── Variables ────────────────────────────────────────────────────────────────

interface Encoded {
  /** 0 = numeric, 1 = groups (codes in order of first appearance). */
  kind: 0 | 1;
  /** One number per sample; NaN where the value is missing. */
  data: Float64Array;
  levels: string[];
}

/** A metadata column as numbers: its values when numeric, group codes otherwise. */
function encode(values: Value[]): Encoded {
  const present = values.filter(v => !isMissing(v));
  if (present.length > 0 && present.every(v => typeof v === 'number')) {
    return { kind: 0, data: Float64Array.from(values, v => (isMissing(v) ? NaN : (v as number))), levels: [] };
  }
  const index = new Map<string, number>();
  const data = Float64Array.from(values, v => {
    if (isMissing(v)) return NaN;
    const key = String(v);
    if (!index.has(key)) index.set(key, index.size);
    return index.get(key)!;
  });
  return { kind: 1, data, levels: [...index.keys()] };
}

/** Several variables side by side in the module's memory. */
function putVariables(call: Call, variables: Encoded[], n: number): [values: number, kinds: number, count: number] {
  const flat = new Float64Array(variables.length * n);
  variables.forEach((v, j) => flat.set(v.data, j * n));
  return [call.put(flat), call.put(variables.map(v => v.kind)), variables.length];
}

const submatrix = (dist: DistanceMatrix, idx: number[]): Float64Array => {
  const m = idx.length;
  const out = new Float64Array(m * m);
  for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) out[a * m + b] = dist.values[idx[a] * dist.n + idx[b]];
  return out;
};

const fdr = (call: Call, p: number[]): Float64Array => call.run('fdr', call.put(p), p.length);

// ─── Tables ───────────────────────────────────────────────────────────────────

const NORMALIZATION: Record<NormalizationMethod, number> = { none: 0, relative: 1, clr: 2, rarefaction: 3 };

/** The abundance table on another scale (taxa × samples, like `otuMatrix`). Rarefaction is seeded, so it repeats. */
export function normalize(data: PhyloseqData, method: NormalizationMethod): Float64Array {
  if (method === 'none') return data.otuMatrix;
  return withStats(call => call.run('normalize', NORMALIZATION[method], call.put(data.otuMatrix), data.nSamples, data.nTaxa, SEED));
}

// ─── Alpha diversity ──────────────────────────────────────────────────────────

export function computeAlphaDiversity(data: PhyloseqData, params: AlphaParams): AlphaDiversityResult[] {
  const table = normalize(data, params.normalization);
  const out = withStats(call => call.run('alpha_diversity', call.put(table), data.nSamples, data.nTaxa));
  // An empty sample has no diversity; a single taxon has no evenness.
  const value = (i: number) => (Number.isFinite(out[i]) ? out[i] : 0);
  return data.sampleNames.map((sampleName, s) => ({
    sampleName,
    shannon: value(5 * s), simpson: value(5 * s + 1), observed: value(5 * s + 2), chao1: value(5 * s + 3), evenness: value(5 * s + 4)
  }));
}

// ─── Distances and ordination ─────────────────────────────────────────────────

const METRIC: Record<BetaParams['distanceMetric'], number> = { braycurtis: 0, jaccard: 1, aitchison: 2 };

/** Distances between all samples. `normalization` must be one of `distanceNormalizations`. */
export function computeDistanceMatrix(data: PhyloseqData, params: Pick<BetaParams, 'distanceMetric' | 'normalization'>): DistanceMatrix {
  const table = normalize(data, params.normalization);
  const values = withStats(call => call.run('distances', METRIC[params.distanceMetric], call.put(table), data.nSamples, data.nTaxa));
  return { sampleNames: data.sampleNames, values, n: data.nSamples };
}

/** Classical PCoA (metric MDS), as `cmdscale` and `ape::pcoa`. */
export function computePCoA(dist: DistanceMatrix, nAxes = 3): PCoAResult {
  const n = dist.n;
  const out = withStats(call => call.run('pcoa_whole', call.put(dist.values), n, nAxes));
  const k = out[0], total = out[1];
  return {
    coordinates: out.slice(2 + k, 2 + k + n * k), nSamples: n, nAxes: k,
    varianceExplained: Array.from(out.subarray(2, 2 + k), e => (total > 0 ? Math.max(e, 0) / total : 0))
  };
}

/**
 * PCoA of what metadata columns leave unexplained (partial PCoA, as
 * `dbrda(dist ~ 1 + Condition(covariates))` in vegan). Samples without a value
 * for every covariate are left out.
 */
export function computeAdjustedPCoA(dist: DistanceMatrix, sampleData: SampleMetadata[], covariates: string[], nAxes = 3): PCoAResult {
  const samples = Array.from({ length: dist.n }, (_, i) => i).filter(i => covariates.every(c => !isMissing(sampleData[i]?.[c])));
  const n = samples.length;
  const names = covariates.join(', ');
  if (n < 3) throw new Error(`only ${n} samples have a value for ${names}, which the PCoA is adjusted for.`);
  const variables = covariates.map(c => encode(samples.map(i => sampleData[i][c])));
  const out = withStats(call => call.run('pcoa_adjusted', call.put(submatrix(dist, samples)), n, nAxes, ...putVariables(call, variables, n)));
  const k = out[0], total = out[1], removed = out[2];
  const left = total - removed;
  return {
    coordinates: out.slice(3 + k, 3 + k + n * k), nSamples: n, nAxes: k,
    varianceExplained: Array.from(out.subarray(3, 3 + k), e => (left > 0 ? Math.max(e, 0) / left : 0)),
    adjusted: { covariates, removed: total > 0 ? removed / total : 0, samples }
  };
}

// ─── PERMANOVA per metadata variable ──────────────────────────────────────────

const SKIPPED = [
  '', 'fewer than 3 samples with a value', 'only one distinct value', 'every sample has a unique value',
  'cannot be separated from the adjustment variables', 'all distances are zero'
];

/** Rough cap on inner-loop operations, so large datasets stay responsive. */
const OP_BUDGET = 6e8;

/** Tests every metadata variable on its own against the distances (as `adonis2`, by margin when adjusted). */
export function computeMetadataPermanova(dist: DistanceMatrix, sampleData: SampleMetadata[], opts: PermanovaOptions = {}): PermanovaResult {
  const n = dist.n;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const rec of sampleData) {
    for (const k of Object.keys(rec ?? {})) if (k !== 'sample_id' && !seen.has(k)) { seen.add(k); names.push(k); }
  }
  const column = new Map(names.map(v => [v, encode(Array.from({ length: n }, (_, i) => sampleData[i]?.[v]))]));
  const adjustFor = (variable: string) => (opts.covariates ?? []).filter(c => c !== variable && seen.has(c));
  const columns = (v: Encoded) => (v.kind === 0 ? 1 : Math.max(1, v.levels.length - 1));
  const covariatesOf = (all: Encoded[]) => all.slice(1).reduce((s, v) => s + columns(v), 0);

  // As many permutations as the budget allows, between the minimum and the maximum.
  const maxPerm = opts.maxPermutations ?? 999;
  let opsPerPermutation = 0;
  for (const variable of names) {
    const all = [column.get(variable)!, ...adjustFor(variable).map(c => column.get(c)!)];
    let m = 0;
    for (let i = 0; i < n; i++) if (all.every(v => !Number.isNaN(v.data[i]))) m++;
    // Variables without groups to compare (one value, or a value per sample) are not tested.
    const own = all[0];
    if (m < 3 || (own.kind === 1 && (own.levels.length < 2 || own.levels.length >= m))) continue;
    opsPerPermutation += ((m * m) / 2) * (covariatesOf(all) + (own.kind === 0 || all.length > 1 ? columns(own) : 1));
  }
  const permutations = opsPerPermutation > 0
    ? Math.max(Math.min(opts.minPermutations ?? 99, maxPerm), Math.min(maxPerm, Math.floor((opts.budget ?? OP_BUDGET) / opsPerPermutation)))
    : maxPerm;

  return withStats(call => {
    const d = call.put(dist.values);
    const rows: MetadataAssociation[] = [];
    const skipped: PermanovaResult['skipped'] = [];
    names.forEach((variable, index) => {
      opts.onProgress?.(index, names.length);
      const v = column.get(variable)!;
      const one = new Call();
      try {
        const out = one.run('permanova_variable', d, n, one.put(v.data), v.kind,
          ...putVariables(one, adjustFor(variable).map(c => column.get(c)!), n),
          permutations, Number.isFinite(opts.stopAfter ?? Infinity) ? opts.stopAfter! : 0, (opts.seed ?? SEED) + index);
        if (out[0] !== 0) { skipped.push({ variable, reason: SKIPPED[out[0]] }); return; }
        rows.push({
          variable, kind: v.kind === 0 ? 'numeric' : 'categorical', n: out[1], levels: v.kind === 0 ? null : out[2] + 1,
          df: out[2], r2: out[3], adjR2: out[4], fStat: out[5], pValue: out[6], qValue: 1
        });
      } finally {
        one.free();
      }
    });
    const q = fdr(call, rows.map(r => r.pValue));
    rows.forEach((r, i) => { r.qValue = q[i]; });
    // Strongest first by adjusted R², the measure that is comparable across variables.
    rows.sort((a, b) => (Number.isFinite(b.adjR2) ? b.adjR2 : -Infinity) - (Number.isFinite(a.adjR2) ? a.adjR2 : -Infinity));
    return { permutations, covariates: opts.covariates ?? [], rows, skipped };
  });
}

// ─── Variable screen ──────────────────────────────────────────────────────────

/** PERMDISP per categorical variable: do its groups differ in spread? */
function groupSpreads(dist: DistanceMatrix, sampleData: SampleMetadata[], rows: MetadataAssociation[]) {
  return withStats(call => {
    const d = call.put(dist.values);
    const spreads = rows.map(r => {
      if (r.kind === 'numeric') return null;
      const codes = encode(sampleData.map(rec => (isMissing(rec[r.variable]) ? null : String(rec[r.variable]))));
      const one = new Call();
      try {
        const out = one.run('group_spread', d, dist.n, one.put(codes.data), MIN_SPREAD_GROUP);
        return out[0] === 1 ? { fStat: out[1], pValue: out[2], qValue: 1 } : null;
      } finally {
        one.free();
      }
    });
    const tested = spreads.filter(s => s !== null);
    fdr(call, tested.map(s => s.pValue)).forEach((q, i) => { tested[i].qValue = q; });
    return spreads;
  });
}

/** Forward selection (dbRDA): which of the significant variables explain variation of their own? */
function selectVariables(dist: DistanceMatrix, sampleData: SampleMetadata[], candidates: string[], covariates: string[], minComplete: number): VariableSelection {
  // One set of samples for all steps, otherwise their R² could not be compared.
  let idx = sampleData.flatMap((r, i) => (covariates.every(c => !isMissing(r[c])) ? [i] : []));
  const needed = Math.max(5, minComplete * idx.length);
  const incomplete: VariableSelection['incomplete'] = [];
  const used = candidates.filter(v => {
    const complete = idx.filter(i => !isMissing(sampleData[i][v]));
    if (complete.length < needed) { incomplete.push({ variable: v, missing: idx.length - complete.length }); return false; }
    idx = complete;
    return true;
  });
  const m = idx.length;
  const encoded = (names: string[]) => names.map(v => encode(idx.map(i => sampleData[i][v])));
  const adjust = encoded(covariates);
  const cost = ((m * m) / 2) * (1 + adjust.reduce((s, v) => s + (v.kind === 0 ? 1 : v.levels.length - 1), 0));
  const permutations = Math.max(199, Math.min(999, Math.floor(1e10 / cost)));

  const out = withStats(call => call.run('select_variables', call.put(submatrix(dist, idx)), m,
    ...putVariables(call, encoded(used), m), ...putVariables(call, adjust, m), permutations, STOP_AFTER, MAX_STEPS, SEED));
  const nSteps = out[2], nRest = out[3];
  const steps = Array.from({ length: nSteps }, (_, s) => {
    const o = 4 + 6 * s;
    return { variable: used[out[o]], df: out[o + 1], adjR2: out[o + 2], gain: out[o + 3], fStat: out[o + 4], pValue: out[o + 5] };
  });
  const rest = Array.from({ length: nRest }, (_, r) => {
    const o = 4 + 6 * nSteps + 4 * r;
    return { variable: used[out[o]], gain: out[o + 1], like: out[o + 2] >= 0 && out[o + 3] >= SIMILAR ? used[out[o + 2]] : null };
  });
  return { nSamples: m, startAdjR2: out[0], fullAdjR2: Number.isNaN(out[1]) ? null : out[1], steps, rest, incomplete };
}

const METHOD: Record<DAMethod, number> = { 'clr-rank': 0, 'rel-rank': 1, 'clr-lm': 2, 'rel-lm': 3, presence: 4 };

/** The samples a variable can be tested on, the way the differential-abundance module chooses them. */
function testable(sampleData: SampleMetadata[], variable: string, covariates: string[]): { idx: number[]; values: Value[]; numeric: boolean } | null {
  const numeric = isNumericColumn(sampleData, variable);
  let idx = sampleData.flatMap((r, i) => (!isMissing(r[variable]) && covariates.every(c => !isMissing(r[c])) ? [i] : []));
  const valueOf = (i: number) => (numeric ? sampleData[i][variable] : groupLabel(sampleData[i][variable]));
  if (numeric) {
    if (idx.length < MIN_TREND_SAMPLES) return null;
  } else {
    const count = new Map<string, number>();
    for (const i of idx) count.set(String(valueOf(i)), (count.get(String(valueOf(i))) ?? 0) + 1);
    idx = idx.filter(i => count.get(String(valueOf(i)))! >= 2);
    if (new Set(idx.map(i => String(valueOf(i)))).size < 2) return null;
  }
  return { idx, values: idx.map(valueOf), numeric };
}

/**
 * Test every taxon of `data` against every variable and count the associations
 * with q < 0.05. The false discovery rate is controlled per variable.
 */
export function countAssociatedTaxa(
  data: PhyloseqData,
  variables: string[],
  options: Pick<ScreenOptions, 'covariates' | 'method' | 'minPrevalence'>,
  onProgress: (done: number, total: number) => void = () => {}
): TaxonHits[] {
  return withStats(call => {
    const table = call.put(data.otuMatrix);
    return variables.map((variable, v): TaxonHits => {
      onProgress(v, variables.length);
      const covariates = options.covariates.filter(c => c !== variable);
      const samples = testable(data.sampleData, variable, covariates);
      if (!samples) return null;
      const m = samples.idx.length;
      const one = new Call();
      try {
        const out = one.run('differential_abundance', table, data.nSamples, data.nTaxa, one.put(samples.idx), m,
          one.put(encode(samples.values).data), samples.numeric ? 0 : 1,
          ...putVariables(one, covariates.map(c => encode(samples.idx.map(i => data.sampleData[i][c]))), m),
          METHOD[options.method], options.minPrevalence, 0);
        const tested = out[2], groups = out[4];
        let significant = 0;
        for (let t = 0; t < tested; t++) if (out[6 + groups + t * (7 + groups) + 4] < ALPHA) significant++;
        return { significant, tested };
      } catch {
        return null;
      } finally {
        one.free();
      }
    });
  });
}

export function computeVariableScreen(
  dist: DistanceMatrix,
  sampleData: SampleMetadata[],
  /** The dataset aggregated to a rank. */
  atRank: (rank: string) => PhyloseqData,
  options: ScreenOptions,
  onProgress: (message: string) => void = () => {}
): VariableScreenResult {
  const permanova = computeMetadataPermanova(dist, sampleData, {
    covariates: options.covariates,
    budget: 1.5e11,
    minPermutations: 199,
    stopAfter: STOP_AFTER,
    onProgress: (done, total) => onProgress(`PERMANOVA: variable ${done + 1} of ${total}`)
  });
  const spreads = groupSpreads(dist, sampleData, permanova.rows);

  const candidates = permanova.rows.filter(r => r.qValue < ALPHA && !options.covariates.includes(r.variable)).map(r => r.variable);
  if (candidates.length >= 2) onProgress('Independent variables');
  const selection = candidates.length >= 2 ? selectVariables(dist, sampleData, candidates, options.covariates, options.minComplete) : null;

  const variables = permanova.rows.map(r => r.variable);
  const hits = options.ranks.map(rank => {
    const label = rank || 'OTU / ASV';
    onProgress(`Associated taxa: ${label}`);
    return countAssociatedTaxa(atRank(rank), variables, options,
      (done, total) => onProgress(`Associated taxa: ${label}, variable ${done + 1} of ${total}`));
  });

  return {
    permutations: permanova.permutations,
    covariates: options.covariates,
    ranks: options.ranks,
    rows: permanova.rows.map((r, i) => ({ ...r, spread: spreads[i], hits: hits.map(h => h[i]) })),
    skipped: permanova.skipped,
    selection
  };
}

// ─── Differential abundance ───────────────────────────────────────────────────

function effectLabelOf(method: DAMethod, numeric: boolean, adjusted: boolean): string {
  if (method === 'presence') return 'log odds ratio';
  if (numeric) return adjusted ? 'partial correlation' : method.endsWith('rank') ? 'Spearman ρ' : 'correlation';
  if (method.endsWith('rank') && adjusted) return 'Δ mean rank';
  return { 'clr-rank': 'Δ median CLR', 'rel-rank': 'Δ median %', 'clr-lm': 'Δ mean CLR', 'rel-lm': 'log2 fold change' }[method];
}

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
  if (tested.length < withValue.length) excluded.push({ group: covariates.join(', '), n: withValue.length - tested.length, reason: 'no-covariate' });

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
  const values = tested.map(i => (numeric ? (data.sampleData[i][groupBy] as number) : groups.indexOf(groupLabel(data.sampleData[i][groupBy]))));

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

  const m = tested.length;
  return withStats(call => {
    const table = problem ? 0 : call.put(data.otuMatrix);
    const samples = problem ? 0 : call.put(tested);
    const variable = problem ? 0 : call.put(values);
    const adjust = problem ? ([0, 0, 0] as const) : putVariables(call, covariates.map(c => encode(tested.map(i => data.sampleData[i][c]))), m);

    return opts.methods.map(method => {
      const result: DifferentialAbundance = {
        method, test: null, numeric, groups, byTaxon: new Map(), note: problem, excluded,
        effectLabel: effectLabelOf(method, numeric, covariates.length > 0),
        nTested: m, nRare: 0
      };
      if (problem) return result;

      let out: Float64Array;
      try {
        out = call.run('differential_abundance', table, data.nSamples, data.nTaxa, samples, m, variable, numeric ? 0 : 1, ...adjust, METHOD[method], opts.minPrevalence, 1);
      } catch (e) {
        return { ...result, note: `${groupBy}: ${e instanceof Error ? e.message : String(e)}` };
      }
      const nTaxa = out[2], g = out[4], nPairs = out[5];
      result.nRare = out[3];
      let o = 6 + g;
      const pairs = Array.from({ length: nPairs }, (_, i) => [out[o + 2 * i], out[o + 2 * i + 1]] as const);
      o += 2 * nPairs;
      for (let t = 0; t < nTaxa; t++, o += 7 + g + 6 * nPairs) {
        const [taxon, prevalence, statistic, pValue, qValue, effect, rises] = out.subarray(o, o + 7);
        const comparison = (a: number, b: number, at: number): PairwiseComparison => ({
          groupA: groups[a], groupB: groups[b], statistic: out[at], effectSize: out[at + 3],
          direction: out[at + 4] ? groups[b] : groups[a], pValue: out[at + 1], qValue: out[at + 2]
        });
        const pairwise = numeric ? []
          // Two groups: the overall test is the comparison.
          : g === 2 ? [{ groupA: groups[0], groupB: groups[1], statistic, effectSize: effect, direction: rises ? groups[1] : groups[0], pValue, qValue }]
            : pairs.flatMap(([a, b], i) => {
              const at = o + 7 + g + 6 * i;
              return out[at] ? [comparison(a, b, at + 1)] : [];
            });
        const row: TaxonDA = {
          taxon: data.taxaNames[taxon],
          groupMedians: Object.fromEntries(groups.map((name, i) => [name, out[o + 7 + i]])),
          prevalence, omnibusStatistic: numeric ? effect : statistic, omnibusP: pValue, omnibusQ: qValue, pairwise
        };
        result.byTaxon.set(row.taxon, row);
      }
      result.test = method === 'presence' ? 'logistic' : method.endsWith('lm') ? 'linear-model'
        : covariates.length ? 'rank-model' : numeric ? 'spearman' : groups.length === 2 ? 'wilcoxon' : 'kruskal-wallis';
      return result;
    });
  });
}

// ─── SIMPER ───────────────────────────────────────────────────────────────────

/**
 * Which taxa make two groups differ (Clarke 1993, `vegan::simper`).
 * @param matrix  taxa × samples abundances: matrix[t * nSamples + s]
 * @param groups  group label per sample
 */
export function computeSimper(
  matrix: Float64Array, nTaxa: number, nSamples: number, taxaNames: string[], groups: string[], groupA: string, groupB: string, maxTaxa = 500
): SimperResult | null {
  const a: number[] = [], b: number[] = [];
  groups.forEach((g, s) => { if (g === groupA) a.push(s); else if (g === groupB) b.push(s); });
  if (groupA === groupB || a.length === 0 || b.length === 0) return null;
  const out = withStats(call => call.run('simper_groups', call.put(matrix), nSamples, nTaxa, call.put(a), a.length, call.put(b), b.length));
  const overall = out[0];
  const rows: SimperRow[] = [];
  for (let o = 1; o < out.length; o += 7) {
    const [taxon, average, sd, ratio, meanA, meanB, cumulative] = out.subarray(o, o + 7);
    rows.push({
      taxon: taxaNames[taxon], average, percent: overall > 0 ? (average / overall) * 100 : 0, cumulative: cumulative * 100,
      sd: Number.isFinite(sd) ? sd : 0, ratio: sd > 0 ? ratio : null, meanA, meanB,
      higherIn: meanA === meanB ? '' : meanA > meanB ? groupA : groupB
    });
  }
  const pairs = a.length * b.length;
  return { groupA, groupB, nA: a.length, nB: b.length, pairsUsed: pairs, pairsTotal: pairs, overall, nTaxaContributing: rows.length, rows: rows.slice(0, maxTaxa) };
}

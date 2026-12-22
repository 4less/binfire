/**
 * The app's statistics, calculated by the Rust library (see `wasm.ts`).
 *
 * This file only prepares the inputs (which samples have values, group codes
 * for categories) and names the outputs; no statistic is computed here.
 * Tests that are independent of each other (one per variable, one per method)
 * are spread over the workers of `pool.ts`.
 */
import { isSetColumn } from '../sampleSets.js';
import type {
  AlphaDiversityResult, AlphaParams, AssociationsResult, BetaParams, DAMethod, DAOptions, DbrdaResult, DifferentialAbundance, DistanceMatrix, EnvfitResult, EnvfitRow,
  MetadataAssociation, NormalizationMethod, PairwiseComparison, PCoAResult, PermanovaResult, PhyloseqData,
  SampleMetadata, SimperResult, SimperRow, TaxonDA
} from '../types.js';
import type { PermanovaOptions, ScreenOptions, TaxonHits, VariableScreenResult, VariableSelection } from '../types.js';
import { groupLabel, isMissing, MISSING_LABEL } from '../metadata.js';
import { isNumericColumn } from '../columnTypes.js';
import { withStats, type Call } from './wasm.js';
import { pool, withHeld, type Arg } from './pool.js';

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

/** The same, as arguments of a piece of work for the pool. */
function variableArgs(variables: Encoded[], n: number): Arg[] {
  const flat = new Float64Array(variables.length * n);
  variables.forEach((v, j) => flat.set(v.data, j * n));
  return [{ put: flat }, { put: variables.map(v => v.kind) }, variables.length];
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
export async function computeMetadataPermanova(dist: DistanceMatrix, sampleData: SampleMetadata[], opts: PermanovaOptions = {}): Promise<PermanovaResult> {
  const n = dist.n;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const rec of sampleData) {
    for (const k of Object.keys(rec ?? {})) if (k !== 'sample_id' && !seen.has(k)) { seen.add(k); if (opts.variables ? opts.variables.includes(k) || opts.covariates?.includes(k) : !isSetColumn(k) || opts.covariates?.includes(k)) names.push(k); }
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

  let done = 0;
  const outcomes = await withHeld({ dist: dist.values }, ({ dist: d }) => Promise.all(names.map(async (variable, index) => {
    const v = column.get(variable)!;
    const shared: Arg[] = [d, n, { put: v.data }, v.kind, ...variableArgs(adjustFor(variable).map(c => column.get(c)!), n), (opts.seed ?? SEED) + index];
    // The first piece of the permutations also brings the statistics (or the reason the variable is not tested).
    let out: Float64Array | null = null;
    const pValue = await permutationP(permutations, Number.isFinite(opts.stopAfter ?? Infinity) ? opts.stopAfter! : 0, async (from, to) => {
      const piece = await pool().run({ method: 'permanova_variable', args: [...shared, from, to] });
      out ??= piece.slice(0, 6);
      return piece[0] === 0 ? piece.subarray(6) : new Float64Array(to - from);
    });
    opts.onProgress?.(++done, names.length);
    return { variable, v, out: out!, pValue };
  })));

  const rows: MetadataAssociation[] = [];
  const skipped: PermanovaResult['skipped'] = [];
  for (const { variable, v, out, pValue } of outcomes) {
    if (out[0] !== 0) { skipped.push({ variable, reason: SKIPPED[out[0]] }); continue; }
    rows.push({
      variable, kind: v.kind === 0 ? 'numeric' : 'categorical', n: out[1], levels: v.kind === 0 ? null : out[2] + 1,
      df: out[2], r2: out[3], adjR2: out[4], fStat: out[5], pValue, qValue: 1
    });
  }
  const q = withStats(call => fdr(call, rows.map(r => r.pValue)));
  rows.forEach((r, i) => { r.qValue = q[i]; });
  // Strongest first by adjusted R², the measure that is comparable across variables.
  rows.sort((a, b) => (Number.isFinite(b.adjR2) ? b.adjR2 : -Infinity) - (Number.isFinite(a.adjR2) ? a.adjR2 : -Infinity));
  return { permutations, covariates: opts.covariates ?? [], rows, skipped };
}

// ─── Constrained ordination (dbRDA) and variables on the PCoA (envfit) ─────────

const PERMUTATIONS = 999;

/**
 * Ordination of what `constraints` explain after `covariates` were removed, as
 * `dbrda(dist ~ constraints + Condition(covariates))`, with a test of all
 * constraints together and of each after the others. On the samples that have every value.
 */
export async function computeDbrda(dist: DistanceMatrix, sampleData: SampleMetadata[], constraints: string[], covariates: string[], nAxes = 3): Promise<DbrdaResult> {
  const n = dist.n;
  const column = (v: string) => encode(Array.from({ length: n }, (_, i) => sampleData[i]?.[v]));
  const x = constraints.map(column), z = covariates.map(column);
  const out = withStats(call => call.run('dbrda_constrained', call.put(dist.values), n, nAxes, ...putVariables(call, x, n), ...putVariables(call, z, n), SEED, PERMUTATIONS));
  const [m, kc, ku, total, conditioned, explained, , df, dfResidual, fStat, pValue, adjR2] = out;
  let at = 12;
  const take = (len: number) => out.subarray(at, (at += len));
  const samples = Array.from(take(m)), eigen = take(kc), wa = take(m * kc), lc = take(m * kc), restEigen = take(ku), rest = take(m * ku), arrows = take(constraints.length * kc);

  // The constrained axes first; what is left fills up to the number of axes asked for.
  const fill = Math.max(0, Math.min(ku, Math.max(2, nAxes) - kc));
  const k = kc + fill;
  const coordinates = new Float64Array(m * k);
  for (let i = 0; i < m; i++) {
    for (let a = 0; a < kc; a++) coordinates[i * k + a] = wa[i * kc + a];
    for (let a = 0; a < fill; a++) coordinates[i * k + kc + a] = rest[i * ku + a];
  }
  const left = total - conditioned;
  const share = (e: number) => (left > 0 ? Math.max(e, 0) / left : 0);
  const pad = (v: number[]) => Array.from({ length: k }, (_, a) => v[a] ?? 0);

  const centroids: DbrdaResult['centroids'] = [];
  constraints.forEach((variable, j) => {
    if (x[j].kind === 0) return;
    x[j].levels.forEach((level, code) => {
      const members = samples.map((s, i) => (x[j].data[s] === code ? i : -1)).filter(i => i >= 0);
      if (members.length === 0) return;
      centroids.push({ variable, level, at: pad(Array.from({ length: kc }, (_, a) => members.reduce((sum, i) => sum + lc[i * kc + a], 0) / members.length)) });
    });
  });

  // Each constraint after all others and the covariates; with one constraint that is the test above.
  const terms = constraints.length < 2 ? [] : await withHeld({ dist: dist.values }, ({ dist: d }) => Promise.all(constraints.map(async (variable, j) => {
    const others = [...x.filter((_, o) => o !== j), ...z];
    let head: Float64Array | null = null;
    const p = await permutationP(PERMUTATIONS, 0, async (from, to) => {
      const piece = await pool().run({ method: 'permanova_variable', args: [d, n, { put: x[j].data }, x[j].kind, ...variableArgs(others, n), SEED + 1 + j, from, to] });
      head ??= piece.slice(0, 6);
      return piece[0] === 0 ? piece.subarray(6) : new Float64Array(to - from);
    });
    const h = head!;
    return h[0] === 0 ? { variable, df: h[2], r2: h[3], fStat: h[5], pValue: p } : { variable, df: 0, r2: NaN, fStat: NaN, pValue: NaN };
  })));

  return {
    pcoaResult: {
      coordinates, nSamples: m, nAxes: k,
      varianceExplained: [...Array.from(eigen, share), ...Array.from(restEigen.subarray(0, fill), share)],
      axisNames: [...Array.from({ length: kc }, (_, a) => `dbRDA${a + 1}`), ...Array.from({ length: fill }, (_, a) => `MDS${a + 1}`)],
      adjusted: { covariates, removed: total > 0 ? conditioned / total : 0, samples }
    },
    constraints, covariates, n: m,
    constrained: total > 0 ? explained / total : 0, conditioned: total > 0 ? conditioned / total : 0, constrainedAxes: kc,
    df, dfResidual, fStat, pValue, adjR2, permutations: PERMUTATIONS,
    arrows: constraints.flatMap((variable, j) => (x[j].kind === 0 ? [{ variable, direction: pad(Array.from(arrows.subarray(j * kc, (j + 1) * kc))) }] : [])),
    centroids, terms
  };
}

/** Axes the variables are fitted onto: the two a PCoA plot shows, as `vegan::envfit` does by default. */
const FIT_AXES = 2;

/** Fits every metadata variable onto the first axes of an ordination (`vegan::envfit`), each on the samples that have a value. */
export async function computeEnvfit(pcoa: PCoAResult, sampleData: SampleMetadata[], only?: string[]): Promise<EnvfitResult> {
  const samples = pcoa.adjusted?.samples ?? Array.from({ length: pcoa.nSamples }, (_, i) => i);
  const m = samples.length, k = Math.min(FIT_AXES, pcoa.nAxes);
  const scores = new Float64Array(m * k);
  for (let i = 0; i < m; i++) for (let a = 0; a < k; a++) scores[i * k + a] = pcoa.coordinates[i * pcoa.nAxes + a];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const s of samples) for (const key of Object.keys(sampleData[s] ?? {})) if (key !== 'sample_id' && !seen.has(key)) { seen.add(key); if (only ? only.includes(key) : !isSetColumn(key)) names.push(key); }

  const fits = await withHeld({ scores }, ({ scores: held }) => Promise.all(names.map(async (variable, index) => {
    const v = encode(samples.map(s => sampleData[s]?.[variable]));
    return { variable, v, out: await pool().run({ method: 'envfit_variable', args: [held, m, k, { put: v.data }, v.kind, SEED + index, PERMUTATIONS] }) };
  })));

  const rows: EnvfitRow[] = [];
  const skipped: EnvfitResult['skipped'] = [];
  for (const { variable, v, out } of fits) {
    if (out[0] !== 0) { skipped.push({ variable, reason: out[0] === 1 ? 'too few samples with a value' : SKIPPED[out[0]] }); continue; }
    const values = Array.from(out.subarray(4));
    rows.push({
      variable, kind: v.kind === 0 ? 'numeric' : 'categorical', n: out[1], r2: out[2], pValue: out[3], qValue: 1,
      ...(v.kind === 0 ? { direction: values } : {
        centroids: v.levels.map((level, code) => ({ level, at: values.slice(code * k, (code + 1) * k) })).filter(c => c.at.length === k && c.at.every(Number.isFinite))
      })
    });
  }
  const q = withStats(call => fdr(call, rows.map(r => r.pValue)));
  rows.forEach((r, i) => { r.qValue = q[i]; });
  rows.sort((a, b) => b.r2 - a.r2);
  return { axes: k, permutations: PERMUTATIONS, rows, skipped };
}

// ─── Metadata variables against each other ────────────────────────────────────

const ASSOCIATION_TESTS = ['Chi-square', "Fisher's exact", 'Chi-square (permutation)', 'Wilcoxon rank-sum', 'Kruskal-Wallis', 'Spearman'];
/** Fewest samples with both values for a pair to be tested. */
const MIN_PAIR = 5;

/**
 * Tests every pair of metadata variables on the samples that have both values, with a strength from
 * 0 to 1 that is comparable between types, and clusters the variables by it (average linkage on
 * 1 − strength, as `hclust`; a pair that could not be tested counts as unrelated).
 */
export async function computeAssociations(sampleData: SampleMetadata[], chosen: string[]): Promise<AssociationsResult> {
  const n = sampleData.length;
  const all: string[] = [];
  const seen = new Set<string>();
  for (const rec of sampleData) for (const key of Object.keys(rec ?? {})) if (key !== 'sample_id' && !seen.has(key)) { seen.add(key); if (!isSetColumn(key)) all.push(key); }
  const wanted = chosen.length > 0 ? chosen.filter(c => seen.has(c)) : all;

  const variables: string[] = [], columns: Encoded[] = [];
  const skipped: AssociationsResult['skipped'] = [];
  for (const variable of wanted) {
    const v = encode(sampleData.map(r => r?.[variable]));
    const present = Array.from(v.data).filter(x => !Number.isNaN(x));
    const distinct = new Set(present).size;
    const reason = present.length < MIN_PAIR ? `fewer than ${MIN_PAIR} samples with a value` : distinct < 2 ? 'only one distinct value'
      : v.kind === 1 && distinct >= present.length ? 'every sample has a unique value' : null;
    if (reason) skipped.push({ variable, reason });
    else { variables.push(variable); columns.push(v); }
  }
  const k = variables.length;
  const index: [number, number][] = [];
  for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) index.push([a, b]);
  const outs = await Promise.all(index.map(([a, b], i) => pool().run({
    method: 'association_pair', args: [{ put: columns[a].data }, columns[a].kind, { put: columns[b].data }, columns[b].kind, n, SEED + i]
  })));

  const pairs: AssociationsResult['pairs'] = [];
  const dist = new Float64Array(k * k).fill(1);
  for (let a = 0; a < k; a++) dist[a * k + a] = 0;
  outs.forEach((out, i) => {
    if (out[0] !== 0) return;
    const [a, b] = index[i];
    pairs.push({ a, b, n: out[1], strength: out[2], pValue: out[3], qValue: 1, test: ASSOCIATION_TESTS[out[4]] });
    dist[a * k + b] = dist[b * k + a] = 1 - out[2];
  });
  const q = withStats(call => fdr(call, pairs.map(p => p.pValue)));
  pairs.forEach((p, i) => { p.qValue = q[i]; });

  let merge: AssociationsResult['merge'] = [], order = variables.map((_, i) => i);
  if (k >= 2) {
    const tree = withStats(call => call.run('hclust_tree', call.put(dist), k, 0));
    merge = Array.from({ length: k - 1 }, (_, m) => [tree[3 * m], tree[3 * m + 1], tree[3 * m + 2]]);
    order = Array.from(tree.subarray(3 * (k - 1)));
  }
  return { variables, kinds: columns.map(c => (c.kind === 0 ? 'numeric' : 'categorical')), pairs, merge, order, skipped };
}

// ─── Variable screen ──────────────────────────────────────────────────────────

/** PERMDISP per categorical variable: do its groups differ in spread? */
async function groupSpreads(dist: DistanceMatrix, sampleData: SampleMetadata[], rows: MetadataAssociation[]) {
  const spreads = await withHeld({ dist: dist.values }, ({ dist: d }) => Promise.all(rows.map(async r => {
    if (r.kind === 'numeric') return null;
    const codes = encode(sampleData.map(rec => (isMissing(rec[r.variable]) ? null : String(rec[r.variable]))));
    const out = await pool().run({ method: 'group_spread', args: [d, dist.n, { put: codes.data }, MIN_SPREAD_GROUP] });
    return out[0] === 1 ? { fStat: out[1], pValue: out[2], qValue: 1 } : null;
  })));
  const tested = spreads.filter(s => s !== null);
  withStats(call => fdr(call, tested.map(s => s.pValue))).forEach((q, i) => { tested[i].qValue = q; });
  return spreads;
}

/** Forward selection (dbRDA): which of the significant variables explain variation of their own? */
async function selectVariables(dist: DistanceMatrix, sampleData: SampleMetadata[], candidates: string[], covariates: string[], minComplete: number): Promise<VariableSelection> {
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

  // Each step: ask which variable is next, then test it with permutations spread over the workers.
  const steps: VariableSelection['steps'] = [];
  const chosen: number[] = [];
  return withHeld({ dist: submatrix(dist, idx) }, async ({ dist: d }) => {
    const shared: Arg[] = [d, m, ...variableArgs(encoded(used), m), ...variableArgs(adjust, m)];
    for (;;) {
      const out = await pool().run({ method: 'selection_propose', args: [...shared, { put: chosen }, chosen.length, MAX_STEPS] });
      let accepted = false;
      if (out[2] === 1) {
        const p = await permutationP(permutations, STOP_AFTER, (from, to) => pool().run({
          method: 'selection_permute', args: [...shared, { put: chosen }, chosen.length, MAX_STEPS, SEED + chosen.length, from, to]
        }));
        if (p <= ALPHA) {
          steps.push({ variable: used[out[3]], df: out[4], adjR2: out[5], gain: out[6], fStat: out[7], pValue: p });
          chosen.push(out[3]);
          accepted = true;
        }
      }
      if (accepted) continue;
      const rest = Array.from({ length: out[8] }, (_, r) => {
        const o = 9 + 4 * r;
        return { variable: used[out[o]], gain: out[o + 1], like: out[o + 2] >= 0 && out[o + 3] >= SIMILAR ? used[out[o + 2]] : null };
      });
      return { nSamples: m, startAdjR2: out[0], fullAdjR2: Number.isNaN(out[1]) ? null : out[1], steps, rest, incomplete };
    }
  });
}

/** Permutations done first, on one worker: enough to end a clearly non-significant test. */
const FIRST_PIECE = 128;

/**
 * The p-value of a permutation test whose permutations are done in pieces by the pool: a first small
 * piece, which already ends most tests that stop early, then the rest spread over all workers.
 * `piece(from, to)` gives one number per permutation: 1 where it was at least as extreme as the data.
 * The result does not depend on the number of workers.
 */
async function permutationP(permutations: number, stopAfter: number, piece: (from: number, to: number) => Promise<Float64Array>): Promise<number> {
  const flags = new Float64Array(permutations);
  const read = (done: number) => withStats(call => call.run('permutation_p', call.put(flags.subarray(0, done)), done, stopAfter));
  const first = Math.min(permutations, FIRST_PIECE);
  flags.set(await piece(0, first), 0);
  const [p, , stopped] = read(first);
  if (stopped === 1 || first >= permutations) return p;
  const size = Math.ceil((permutations - first) / pool().size);
  const starts: number[] = [];
  for (let from = first; from < permutations; from += size) starts.push(from);
  const pieces = await Promise.all(starts.map(from => piece(from, Math.min(permutations, from + size))));
  pieces.forEach((flagsOfPiece, k) => flags.set(flagsOfPiece, starts[k]));
  return read(permutations)[0];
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
export async function countAssociatedTaxa(
  data: PhyloseqData,
  variables: string[],
  options: Pick<ScreenOptions, 'covariates' | 'method' | 'minPrevalence'>,
  onProgress: (done: number, total: number) => void = () => {}
): Promise<TaxonHits[]> {
  let done = 0;
  return withHeld({ table: data.otuMatrix }, ({ table }) => Promise.all(variables.map(async (variable): Promise<TaxonHits> => {
    const covariates = options.covariates.filter(c => c !== variable);
    const samples = testable(data.sampleData, variable, covariates);
    if (!samples) return null;
    const m = samples.idx.length;
    try {
      const out = await pool().run({
        method: 'differential_abundance',
        args: [table, data.nSamples, data.nTaxa, { put: samples.idx }, m, { put: encode(samples.values).data }, samples.numeric ? 0 : 1,
          ...variableArgs(covariates.map(c => encode(samples.idx.map(i => data.sampleData[i][c]))), m), METHOD[options.method], options.minPrevalence, 0]
      });
      const tested = out[2], groups = out[4];
      let significant = 0;
      for (let t = 0; t < tested; t++) if (out[6 + groups + t * (7 + groups) + 4] < ALPHA) significant++;
      return { significant, tested };
    } catch {
      return null;
    } finally {
      onProgress(++done, variables.length);
    }
  })));
}

export async function computeVariableScreen(
  dist: DistanceMatrix,
  sampleData: SampleMetadata[],
  /** The dataset aggregated to a rank. */
  atRank: (rank: string) => PhyloseqData,
  options: ScreenOptions,
  onProgress: (message: string) => void = () => {}
): Promise<VariableScreenResult> {
  const permanova = await computeMetadataPermanova(dist, sampleData, {
    covariates: options.covariates,
    variables: options.variables,
    budget: 1.5e11,
    minPermutations: 199,
    stopAfter: STOP_AFTER,
    onProgress: (done, total) => onProgress(`PERMANOVA: variable ${done} of ${total}`)
  });
  const spreads = await groupSpreads(dist, sampleData, permanova.rows);

  // The selection is one long piece of work; the taxa are counted next to it.
  const candidates = permanova.rows.filter(r => r.qValue < ALPHA && !options.covariates.includes(r.variable)).map(r => r.variable);
  const selecting = candidates.length >= 2 ? selectVariables(dist, sampleData, candidates, options.covariates, options.minComplete) : Promise.resolve(null);

  const variables = permanova.rows.map(r => r.variable);
  const hits: TaxonHits[][] = [];
  for (const rank of options.ranks) {
    const label = rank || 'OTU / ASV';
    onProgress(`Associated taxa: ${label}`);
    hits.push(await countAssociatedTaxa(atRank(rank), variables, options,
      (done, total) => onProgress(`Associated taxa: ${label}, variable ${done} of ${total}`)));
  }
  if (candidates.length >= 2) onProgress('Independent variables');
  const selection = await selecting;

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
export async function computeDifferentialAbundance(data: PhyloseqData, opts: DAOptions): Promise<DifferentialAbundance[]> {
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
  const blank = (method: DAMethod): DifferentialAbundance => ({
    method, test: null, numeric, groups, byTaxon: new Map(), note: problem, excluded,
    effectLabel: effectLabelOf(method, numeric, covariates.length > 0),
    nTested: m, nRare: 0
  });
  if (problem) return opts.methods.map(blank);

  const adjust = covariates.map(c => encode(tested.map(i => data.sampleData[i][c])));
  // One piece of work per method.
  return withHeld({ table: data.otuMatrix, samples: Float64Array.from(tested), variable: Float64Array.from(values) }, held =>
    Promise.all(opts.methods.map(async method => {
      const result = blank(method);
      let out: Float64Array;
      try {
        out = await pool().run({
          method: 'differential_abundance',
          args: [held.table, data.nSamples, data.nTaxa, held.samples, m, held.variable, numeric ? 0 : 1, ...variableArgs(adjust, m), METHOD[method], opts.minPrevalence, 1]
        });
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
    })));
}

// ─── SIMPER ───────────────────────────────────────────────────────────────────

/**
 * Which taxa make two groups differ (Clarke 1993, `vegan::simper`), with a Wilcoxon rank-sum test of each
 * taxon between the two groups. (vegan's own permutation test misleads when the groups differ in size.)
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
  for (let o = 1; o < out.length; o += 8) {
    const [taxon, average, sd, ratio, meanA, meanB, cumulative, p] = out.subarray(o, o + 8);
    rows.push({
      taxon: taxaNames[taxon], average, percent: overall > 0 ? (average / overall) * 100 : 0, cumulative: cumulative * 100,
      sd: Number.isFinite(sd) ? sd : 0, ratio: sd > 0 ? ratio : null, meanA, meanB,
      higherIn: meanA === meanB ? '' : meanA > meanB ? groupA : groupB,
      pValue: Number.isFinite(p) ? p : null, qValue: null
    });
  }
  // q over every contributing taxon, also those beyond the rows that are returned.
  const tested = rows.filter(r => r.pValue != null);
  if (tested.length > 0) withStats(call => fdr(call, tested.map(r => r.pValue!))).forEach((q, i) => { tested[i].qValue = q; });
  const pairs = a.length * b.length;
  return { groupA, groupB, nA: a.length, nB: b.length, pairsUsed: pairs, pairsTotal: pairs, overall, nTaxaContributing: rows.length, rows: rows.slice(0, maxTaxa) };
}

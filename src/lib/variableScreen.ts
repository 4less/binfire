/**
 * Which metadata variables matter for community composition? Three screens over
 * all variables at once:
 *
 *  1. PERMANOVA of each variable on its own, with a check whether its groups
 *     differ in spread (PERMDISP), which PERMANOVA can mistake for a difference
 *     in composition.
 *  2. Forward selection in a distance-based redundancy analysis: which variables
 *     still explain something once the stronger ones are accounted for (the
 *     procedure of vegan's `ordiR2step`).
 *  3. Number of taxa associated with each variable, per taxonomic rank.
 */
import type { BetaParams, DAMethod, DistanceMatrix, MetadataAssociation, PhyloseqData, SampleMetadata } from './types.js';
import { computeMetadataPermanova, mulberry32, partialTest, quadraticForms, squaredSubmatrix, totalSS } from './permanova.js';
import { clr, linearModel, log2Abundance, logisticModel, MIN_TREND_SAMPLES, ranksOf, relative } from './diffAbundance.js';
import { buildDesign, covariateColumns, dot, residual, variableColumns, type Design } from './design.js';
import { benjaminiHochberg, correlationP, fSurvival, kruskalFromRanks, mannWhitneyFromRanks } from './stats.js';
import { groupLabel, isMissing } from './metadata.js';
import { isNumericColumn } from './columnTypes.js';

export interface ScreenOptions {
  distanceMetric: BetaParams['distanceMetric'];
  normalization: BetaParams['normalization'];
  /** Metadata columns to adjust everything but the spread check for. */
  covariates: string[];
  /** Ranks to count associated taxa at; '' = OTU / ASV. */
  ranks: string[];
  method: DAMethod;
  /** Skip taxa present in a smaller share of samples (0–1). */
  minPrevalence: number;
  /** The selection keeps at least this share of samples; variables with too many gaps are left out (0–1). */
  minComplete: number;
  /** Variables to screen; unset = all. */
  variables?: string[];
}

/** Associated taxa of one variable at one rank; null when the variable cannot be tested. */
export type TaxonHits = { significant: number; tested: number } | null;

export interface ScreenRow extends MetadataAssociation {
  /** PERMDISP: do the groups differ in spread? Null for numeric variables and groups below three samples. */
  spread: { fStat: number; pValue: number; qValue: number } | null;
  /** One entry per rank, in the order of `ranks`. */
  hits: TaxonHits[];
}

export interface SelectionStep {
  variable: string;
  df: number;
  /** Adjusted R² of the model up to and including this variable, and what the variable added to it. */
  adjR2: number;
  gain: number;
  fStat: number;
  pValue: number;
}

export interface VariableSelection {
  nSamples: number;
  /** Adjusted R² of the adjustment variables alone. */
  startAdjR2: number;
  /** Adjusted R² with all candidates; null when there are too many for the number of samples. */
  fullAdjR2: number | null;
  steps: SelectionStep[];
  /** Candidates that were not chosen, with what each would still add and the chosen variable it overlaps with most. */
  rest: { variable: string; gain: number; like: string | null }[];
  /** Significant variables that would have cost too many samples because of missing values. */
  incomplete: { variable: string; missing: number }[];
}

export interface VariableScreenResult {
  permutations: number;
  covariates: string[];
  ranks: string[];
  rows: ScreenRow[];
  skipped: { variable: string; reason: string }[];
  /** Null when fewer than two variables are significant on their own. */
  selection: VariableSelection | null;
}

const ALPHA = 0.05;
/** Groups need this many samples for their spread to mean anything. */
const MIN_SPREAD_GROUP = 3;
/** A test that has seen this many permutations as extreme as the data will not become significant. */
const STOP_AFTER = 20;
const MAX_STEPS = 25;
/** An unchosen variable is called similar to a chosen one that explains this share of it. */
const SIMILAR = 0.25;

// ─── 1. Spread of the groups (PERMDISP) ───────────────────────────────────────

/**
 * Anderson's test for homogeneity of dispersions: ANOVA on each sample's
 * distance to its group centroid. As `anova(betadisper(d, group, type =
 * "centroid", bias.adjust = TRUE))`.
 */
export function groupSpread(dist: DistanceMatrix, groups: (string | null)[]): { fStat: number; pValue: number } | null {
  const members = new Map<string, number[]>();
  groups.forEach((g, i) => {
    if (g === null) return;
    if (!members.has(g)) members.set(g, []);
    members.get(g)!.push(i);
  });
  const toCentroid: number[][] = [];
  for (const idx of members.values()) {
    const n = idx.length;
    if (n < MIN_SPREAD_GROUP) continue;
    const sums = idx.map(i => {
      let s = 0;
      for (const j of idx) s += dist.values[i * dist.n + j] ** 2;
      return s;
    });
    const within = sums.reduce((s, v) => s + v, 0) / 2;
    toCentroid.push(sums.map(s => Math.sqrt(Math.abs(s / n - within / (n * n)) * (n / (n - 1)))));
  }
  const k = toCentroid.length;
  if (k < 2) return null;
  const all = toCentroid.flat();
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const grand = mean(all);
  let between = 0, within = 0;
  for (const z of toCentroid) {
    const m = mean(z);
    between += z.length * (m - grand) ** 2;
    for (const v of z) within += (v - m) ** 2;
  }
  if (!(within > 0)) return null;
  const fStat = between / (k - 1) / (within / (all.length - k));
  return { fStat, pValue: fSurvival(fStat, k - 1, all.length - k) };
}

// ─── 2. Forward selection (dbRDA) ─────────────────────────────────────────────

/** Orthonormal columns for what `columns` add to `basis`; columns that add nothing are dropped. */
function orthonormal(columns: Float64Array[], basis: Float64Array[]): Float64Array[] {
  const out: Float64Array[] = [];
  for (const c of columns) {
    const r = residual(c, [...basis, ...out]);
    if (r) out.push(r.unit);
  }
  return out;
}

const sum = (v: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  return s;
};

/**
 * Add variables one at a time, always the one that raises the adjusted R² most,
 * until the next one is not significant or the model would exceed the adjusted R²
 * of all candidates together (Blanchet et al. 2008).
 */
export function selectVariables(
  dist: DistanceMatrix,
  sampleData: SampleMetadata[],
  /** Strongest first. */
  candidates: string[],
  covariates: string[],
  minComplete: number,
  onStep: (chosen: number) => void = () => {}
): VariableSelection {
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
  const records = idx.map(i => sampleData[i]);
  const d2 = squaredSubmatrix(dist, idx);
  const total = totalSS(d2, m);
  // Every column tested below is orthogonal to the intercept, so −½D² needs no centring.
  const gower = d2.map(v => -v / 2);
  const explained = (columns: Float64Array[]) => sum(quadraticForms(gower, m, columns));
  const adjusted = (ss: number, df: number) => (m - 1 - df > 0 ? 1 - ((total - ss) / (m - 1 - df)) / (total / (m - 1)) : -Infinity);

  const intercept = new Float64Array(m).fill(1 / Math.sqrt(m));
  const base = [intercept, ...orthonormal(covariateColumns(records, covariates), [intercept])];
  const columns = new Map(used.map(v => [v, variableColumns(records.map(r => r[v]))]));

  let ss = explained(base.slice(1));
  let adjR2 = adjusted(ss, base.length - 1);
  const startAdjR2 = adjR2;
  const all = orthonormal([...columns.values()].flat(), base);
  const dfAll = base.length - 1 + all.length;
  const fullAdjR2 = m - 1 - dfAll >= 3 ? adjusted(ss + explained(all), dfAll) : null;

  const rand = mulberry32(20240611);
  const steps: SelectionStep[] = [];
  const open = new Set(used);
  const evaluate = () => [...open].map(variable => {
    const tested = orthonormal(columns.get(variable)!, base);
    const added = tested.length ? explained(tested) : 0;
    return { variable, tested, added, adjR2: tested.length ? adjusted(ss + added, base.length - 1 + tested.length) : adjR2 };
  }).sort((a, b) => b.adjR2 - a.adjR2);

  let options = evaluate();
  while (options.length > 0 && steps.length < MAX_STEPS) {
    onStep(steps.length);
    const best = options[0];
    const dfResidual = m - base.length - best.tested.length;
    if (best.tested.length === 0 || dfResidual < 3 || best.adjR2 <= adjR2) break;
    // Not for the first variable: with redundant candidates it alone can exceed all of them together,
    // and the selection would come out empty (as it does in ordiR2step) despite a clear association.
    if (steps.length > 0 && fullAdjR2 !== null && best.adjR2 > fullAdjR2 + 1e-12) break;
    const cost = ((m * m) / 2) * (base.length - 1 + best.tested.length);
    const permutations = Math.max(199, Math.min(999, Math.floor(1e10 / cost)));
    const test = partialTest(d2, m, { base, tested: best.tested, dfResidual }, permutations, rand, STOP_AFTER);
    if (test.pValue > ALPHA) break;
    steps.push({ variable: best.variable, df: best.tested.length, adjR2: best.adjR2, gain: best.adjR2 - adjR2, fStat: test.fStat, pValue: test.pValue });
    base.push(...best.tested);
    ss += best.added;
    adjR2 = best.adjR2;
    open.delete(best.variable);
    options = evaluate();
  }

  const spaces = steps.map(s => ({ variable: s.variable, space: orthonormal(columns.get(s.variable)!, [intercept]) }));
  const rest = options.map(o => {
    const own = orthonormal(columns.get(o.variable)!, [intercept]);
    let like: string | null = null, strongest = SIMILAR;
    for (const { variable, space } of spaces) {
      const shared = sum(own.map(c => sum(space.map(q => dot(c, q) ** 2)))) / Math.max(1, own.length);
      if (shared >= strongest) { strongest = shared; like = variable; }
    }
    return { variable: o.variable, gain: Math.max(0, o.adjR2 - adjR2), like };
  });
  return { nSamples: m, startAdjR2, fullAdjR2, steps, rest, incomplete };
}

// ─── 3. Associated taxa per variable ──────────────────────────────────────────

/** A variable ready to be tested against one taxon after the other. */
interface Prepared {
  n: number;
  /** Position of each sample among the tested ones, or −1. */
  position: Int32Array;
  /** Group of each tested sample and size of each group (categorical variables). */
  codes: Int32Array;
  sizes: number[];
  /** Centred ranks of a numeric variable and their sum of squares. */
  x: Float64Array | null;
  sxx: number;
  /** Set for linear models; the rank tests without covariates need none. */
  design: Design | null;
}

/** Choose a variable's samples the way the differential-abundance module does. */
function prepare(data: PhyloseqData, variable: string, options: ScreenOptions): Prepared | null {
  const covariates = options.covariates.filter(c => c !== variable);
  const numeric = isNumericColumn(data.sampleData, variable);
  let idx = data.sampleData.flatMap((r, i) => (!isMissing(r[variable]) && covariates.every(c => !isMissing(r[c])) ? [i] : []));
  const valueOf = (i: number) => (numeric ? data.sampleData[i][variable] : groupLabel(data.sampleData[i][variable]));
  const groups = new Map<string, number>();
  if (numeric) {
    if (idx.length < MIN_TREND_SAMPLES) return null;
  } else {
    const count = new Map<string, number>();
    for (const i of idx) count.set(String(valueOf(i)), (count.get(String(valueOf(i))) ?? 0) + 1);
    idx = idx.filter(i => count.get(String(valueOf(i)))! >= 2);
    for (const i of idx) if (!groups.has(String(valueOf(i)))) groups.set(String(valueOf(i)), groups.size);
    if (groups.size < 2) return null;
  }
  const values = idx.map(valueOf);
  const n = idx.length;
  const position = new Int32Array(data.nSamples).fill(-1);
  idx.forEach((i, k) => { position[i] = k; });
  const codes = numeric ? new Int32Array(0) : Int32Array.from(values, v => groups.get(String(v))!);
  const sizes = [...groups.keys()].map(() => 0);
  for (const c of codes) sizes[c]++;

  const ranked = options.method.endsWith('-rank');
  const x = numeric ? ranksOf(values as number[]).map(r => r - (n + 1) / 2) : null;
  const sxx = x ? dot(x, x) : 0;
  if (x && sxx === 0) return null;
  let design: Design | null = null;
  if (!ranked || covariates.length > 0) {
    const columns = variableColumns(values);
    const d = buildDesign(
      ranked && numeric ? columns.map(ranksOf) : columns,
      covariateColumns(idx.map(i => data.sampleData[i]), covariates, ranked ? ranksOf : undefined),
      n
    );
    if ('problem' in d) return null;
    design = d;
  }
  return { n, position, codes, sizes, x, sxx, design };
}

/** P-value of a rank test without covariates. */
function rankP(p: Prepared, ranks: Float64Array, tieSum: number): number {
  if (p.x) {
    const syy = (p.n ** 3 - p.n - tieSum) / 12;
    if (!(syy > 0)) return 1;
    return correlationP(Math.max(-1, Math.min(1, dot(ranks, p.x) / Math.sqrt(p.sxx * syy))), p.n);
  }
  const sums = p.sizes.map(() => 0);
  for (let i = 0; i < p.n; i++) sums[p.codes[i]] += ranks[i];
  return p.sizes.length === 2
    ? mannWhitneyFromRanks(sums[0], p.sizes[0], p.sizes[1], tieSum).pValue
    : kruskalFromRanks(sums, p.sizes, tieSum).pValue;
}

/**
 * Test every taxon of `data` against every variable and count the associations
 * with q < 0.05. The false discovery rate is controlled per variable.
 */
export function countAssociatedTaxa(
  data: PhyloseqData,
  variables: string[],
  options: ScreenOptions,
  onProgress: (done: number, total: number) => void = () => {}
): TaxonHits[] {
  const { method } = options;
  const { nSamples, nTaxa } = data;
  const prepared = variables.map(v => prepare(data, v, options));
  const pValues: number[][] = variables.map(() => []);
  const matrix = method.startsWith('clr') ? clr(data) : relative(data);
  const ranked = method.endsWith('-rank');

  for (let t = 0; t < nTaxa; t++) {
    if (t % 20 === 0) onProgress(t, nTaxa);
    const counts = data.otuMatrix.subarray(t * nSamples, (t + 1) * nSamples);
    const y = matrix.subarray(t * nSamples, (t + 1) * nSamples);
    // Sorted once per taxon: the ranks among any subset of samples follow in one pass.
    const order = ranked ? Int32Array.from(y, (_, i) => i).sort((a, b) => y[a] - y[b]) : null;

    prepared.forEach((p, v) => {
      if (!p) return;
      let present = 0;
      for (let s = 0; s < nSamples; s++) if (p.position[s] >= 0 && counts[s] > 0) present++;
      if (present === 0 || present / p.n < options.minPrevalence) return;

      const values = new Float64Array(p.n);
      if (order) {
        let tieSum = 0, before = 0, start = 0;
        const run = new Int32Array(p.n);
        const closeRun = () => {
          const ties = before - start;
          for (let i = start; i < before; i++) values[run[i]] = (start + 1 + before) / 2;
          tieSum += ties ** 3 - ties;
          start = before;
        };
        let last = NaN;
        for (let i = 0; i < nSamples; i++) {
          const k = p.position[order[i]];
          if (k < 0) continue;
          if (before > start && y[order[i]] !== last) closeRun();
          last = y[order[i]];
          run[before++] = k;
        }
        closeRun();
        pValues[v].push(p.design ? linearModel(values, p.design).pValue : rankP(p, values, tieSum));
        return;
      }
      for (let s = 0; s < nSamples; s++) if (p.position[s] >= 0) values[p.position[s]] = method === 'presence' ? Number(y[s] > 0) : y[s];
      const fit = method === 'presence'
        ? logisticModel(values, p.design!)
        : linearModel(method === 'rel-lm' ? log2Abundance(values) : values, p.design!);
      if (fit) pValues[v].push(fit.pValue);
    });
  }
  return prepared.map((p, v) => p && {
    significant: benjaminiHochberg(pValues[v]).filter(q => q < ALPHA).length,
    tested: pValues[v].length
  });
}

// ─── All together ─────────────────────────────────────────────────────────────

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

  const spreads = permanova.rows.map(r => (r.kind === 'numeric' ? null
    : groupSpread(dist, sampleData.map(rec => (isMissing(rec[r.variable]) ? null : String(rec[r.variable]))))));
  const tested = spreads.filter(s => s !== null);
  const q = benjaminiHochberg(tested.map(s => s.pValue));
  const spreadQ = new Map(tested.map((s, i) => [s, q[i]]));

  const candidates = permanova.rows.filter(r => r.qValue < ALPHA && !options.covariates.includes(r.variable)).map(r => r.variable);
  const selection = candidates.length >= 2
    ? selectVariables(dist, sampleData, candidates, options.covariates, options.minComplete,
      chosen => onProgress(`Independent variables: ${chosen} chosen so far`))
    : null;

  const variables = permanova.rows.map(r => r.variable);
  const hits = options.ranks.map(rank => {
    const label = rank || 'OTU / ASV';
    onProgress(`Associated taxa: ${label}`);
    return countAssociatedTaxa(atRank(rank), variables, options,
      (done, total) => onProgress(`Associated taxa: ${label}, ${done} of ${total}`));
  });

  return {
    permutations: permanova.permutations,
    covariates: options.covariates,
    ranks: options.ranks,
    rows: permanova.rows.map((r, i) => ({
      ...r,
      spread: spreads[i] && { ...spreads[i], qValue: spreadQ.get(spreads[i])! },
      hits: hits.map(h => h[i])
    })),
    skipped: permanova.skipped,
    selection
  };
}

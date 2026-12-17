/**
 * High-performance TypeScript implementations of diversity metrics.
 * All functions operate on raw Float64Array data to avoid allocation overhead.
 */

import { clr } from './diffAbundance.js';
import { mulberry32 } from './permanova.js';
import type {
  PhyloseqData,
  SampleView,
  SampleMetadata,
  TaxonomyRow,
  SampleQCMetrics,
  AlphaDiversityResult,
  DistanceMatrix,
  PCoAResult,
  NormalizationMethod,
  AlphaParams,
  BetaParams,
  SavedFilter,
  FilterCondition,
  RankLevel
} from './types.js';
import { groupLabel, isMissing } from './metadata.js';
import { covariateColumns, dot, residual } from './design.js';
import { toLogical } from './columnTypes.js';

// ─── Normalization ────────────────────────────────────────────────────────────

/** Get a column (sample) from OTU matrix as a Float64Array view copy */
function getSampleVector(data: PhyloseqData, sampleIdx: number): Float64Array {
  const vec = new Float64Array(data.nTaxa);
  for (let t = 0; t < data.nTaxa; t++) {
    vec[t] = data.otuMatrix[t * data.nSamples + sampleIdx];
  }
  return vec;
}

/** Relative abundance normalization: divide each count by column sum */
export function normalizeRelative(data: PhyloseqData): Float64Array {
  const normalized = new Float64Array(data.nTaxa * data.nSamples);
  for (let s = 0; s < data.nSamples; s++) {
    let colSum = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      colSum += data.otuMatrix[t * data.nSamples + s];
    }
    if (colSum === 0) continue;
    for (let t = 0; t < data.nTaxa; t++) {
      normalized[t * data.nSamples + s] = data.otuMatrix[t * data.nSamples + s] / colSum;
    }
  }
  return normalized;
}

/**
 * Rarefaction: subsample each sample to `depth` reads (without replacement).
 * Uses Vitter's algorithm D approximation for speed.
 */
export function rarefy(data: PhyloseqData, depth?: number): Float64Array {
  // Find minimum library size
  const libSizes = new Float64Array(data.nSamples);
  for (let s = 0; s < data.nSamples; s++) {
    let sum = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      sum += data.otuMatrix[t * data.nSamples + s];
    }
    libSizes[s] = sum;
  }
  const minLib = depth ?? Math.min(...Array.from(libSizes));
  const rarefied = new Float64Array(data.nTaxa * data.nSamples);

  for (let s = 0; s < data.nSamples; s++) {
    const vec = getSampleVector(data, s);
    const libSize = libSizes[s];
    if (libSize <= minLib) {
      // Already at or below depth, use as-is
      for (let t = 0; t < data.nTaxa; t++) {
        rarefied[t * data.nSamples + s] = vec[t];
      }
      continue;
    }
    // Build cumulative distribution
    const cumulative = new Float64Array(data.nTaxa);
    cumulative[0] = vec[0];
    for (let t = 1; t < data.nTaxa; t++) {
      cumulative[t] = cumulative[t - 1] + vec[t];
    }
    // Sample minLib reads
    const counts = new Float64Array(data.nTaxa);
    for (let i = 0; i < minLib; i++) {
      const r = Math.random() * libSize;
      // Binary search
      let lo = 0, hi = data.nTaxa - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cumulative[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      counts[lo]++;
    }
    for (let t = 0; t < data.nTaxa; t++) {
      rarefied[t * data.nSamples + s] = counts[t];
    }
  }
  return rarefied;
}

function applyNormalization(data: PhyloseqData, method: NormalizationMethod): Float64Array {
  switch (method) {
    case 'relative': return normalizeRelative(data);
    case 'rarefaction': return rarefy(data);
    case 'clr': return clr(data);
    default: return data.otuMatrix;
  }
}

// ─── Quality Control ──────────────────────────────────────────────────────────

export function computeSampleQC(data: PhyloseqData): SampleQCMetrics[] {
  const results: SampleQCMetrics[] = [];
  for (let s = 0; s < data.nSamples; s++) {
    let totalReads = 0;
    let nObservedTaxa = 0;
    let maxReads = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      const val = data.otuMatrix[t * data.nSamples + s];
      totalReads += val;
      if (val > 0) nObservedTaxa++;
      if (val > maxReads) maxReads = val;
    }
    results.push({
      sampleName: data.sampleNames[s],
      totalReads,
      nObservedTaxa,
      meanReadPerTaxon: nObservedTaxa > 0 ? totalReads / nObservedTaxa : 0,
      dominance: totalReads > 0 ? maxReads / totalReads : 0
    });
  }
  return results.sort((a, b) => b.totalReads - a.totalReads);
}

// ─── Alpha Diversity ──────────────────────────────────────────────────────────

/** Shannon entropy H' = -∑(p_i * ln(p_i)) */
function shannon(counts: Float64Array): number {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i];
  if (total === 0) return 0;
  let h = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) {
      const p = counts[i] / total;
      h -= p * Math.log(p);
    }
  }
  return h;
}

/**
 * Gini-Simpson index: D = 1 - ∑(p_i²), the probability that two individuals
 * drawn at random (with replacement) belong to different taxa. Uses proportions
 * rather than the finite-sample n_i(n_i-1)/(N(N-1)) estimator, so it is valid
 * for both raw counts and relative-abundance (compositional) input.
 */
function simpson(counts: Float64Array): number {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i];
  if (total <= 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < counts.length; i++) {
    const p = counts[i] / total;
    sumSquares += p * p;
  }
  return 1 - sumSquares;
}

/** Observed species richness */
function observedRichness(counts: Float64Array): number {
  let obs = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) obs++;
  }
  return obs;
}

/**
 * Chao1 estimator: S_obs + (n1^2)/(2*n2) where n1=singletons, n2=doubletons
 * Falls back to observed richness when n2=0.
 */
function chao1(counts: Float64Array): number {
  let obs = 0, n1 = 0, n2 = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) obs++;
    if (counts[i] === 1) n1++;
    if (counts[i] === 2) n2++;
  }
  if (n2 === 0) return obs + (n1 * (n1 - 1)) / 2;
  return obs + (n1 * n1) / (2 * n2);
}

/** Pielou's evenness J' = H'/ln(S) */
function evenness(counts: Float64Array): number {
  const s = observedRichness(counts);
  if (s <= 1) return 0;
  return shannon(counts) / Math.log(s);
}

export function computeAlphaDiversity(
  data: PhyloseqData,
  params: AlphaParams
): AlphaDiversityResult[] {
  const matrix = applyNormalization(data, params.normalization);
  const results: AlphaDiversityResult[] = [];

  for (let s = 0; s < data.nSamples; s++) {
    const vec = new Float64Array(data.nTaxa);
    for (let t = 0; t < data.nTaxa; t++) {
      vec[t] = matrix[t * data.nSamples + s];
    }
    results.push({
      sampleName: data.sampleNames[s],
      shannon: shannon(vec),
      simpson: simpson(vec),
      observed: observedRichness(vec),
      chao1: chao1(vec),
      evenness: evenness(vec)
    });
  }
  return results;
}

// ─── Beta Diversity ───────────────────────────────────────────────────────────

/** Bray-Curtis dissimilarity: sum|xi-yi| / sum(xi+yi) */
function brayCurtis(a: Float64Array, b: Float64Array): number {
  let num = 0, denom = 0;
  for (let i = 0; i < a.length; i++) {
    num += Math.abs(a[i] - b[i]);
    denom += a[i] + b[i];
  }
  return denom === 0 ? 0 : num / denom;
}

/** Jaccard dissimilarity on binary presence/absence */
function jaccard(a: Float64Array, b: Float64Array): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i] > 0 ? 1 : 0;
    const bi = b[i] > 0 ? 1 : 0;
    if (ai && bi) both++;
    if (ai || bi) either++;
  }
  return either === 0 ? 0 : 1 - both / either;
}

/** Euclidean distance (used for Aitchison after CLR) */
function euclidean(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * The normalizations a distance may be combined with, the preferred fallback first:
 *  - Aitchison is defined on CLR values.
 *  - Bray-Curtis needs samples of equal total, and cannot use CLR values, which can be negative.
 *  - Jaccard only sees which taxa are present. With counts that depends on the
 *    sequencing depth, which only rarefaction evens out.
 * Rarefaction needs counts. Relative abundances are scaled to the same total, also after a taxon filter.
 */
export function distanceNormalizations(metric: BetaParams['distanceMetric'], isRawCounts: boolean): NormalizationMethod[] {
  if (metric === 'aitchison') return ['clr'];
  if (!isRawCounts) return ['relative'];
  return metric === 'jaccard' ? ['rarefaction'] : ['relative', 'rarefaction'];
}

/**
 * The normalizations alpha diversity may be computed on. Proportions are not among
 * them: they change nothing for Shannon, Simpson and richness, and Chao1 needs counts.
 */
export const alphaNormalizations = (isRawCounts: boolean): NormalizationMethod[] => (isRawCounts ? ['none', 'rarefaction'] : ['none']);

/** The chosen normalization if it is valid, else the first that is. */
export const validNormalization = (valid: NormalizationMethod[], chosen: NormalizationMethod | undefined): NormalizationMethod =>
  chosen && valid.includes(chosen) ? chosen : valid[0];

/** Distances between all samples. `normalization` must be one of `distanceNormalizations`. */
export function computeDistanceMatrix(
  data: PhyloseqData,
  params: Pick<BetaParams, 'distanceMetric' | 'normalization'>
): DistanceMatrix {
  const matrix = applyNormalization(data, params.normalization);

  const n = data.nSamples;
  const dist = new Float64Array(n * n);

  const distFn =
    params.distanceMetric === 'jaccard'
      ? jaccard
      : params.distanceMetric === 'aitchison'
        ? euclidean
        : brayCurtis;

  const samples = Array.from({ length: n }, (_, s) => {
    const v = new Float64Array(data.nTaxa);
    for (let t = 0; t < data.nTaxa; t++) v[t] = matrix[t * n + s];
    return v;
  });

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = distFn(samples[i], samples[j]);
      dist[i * n + j] = d;
      dist[j * n + i] = d;
    }
  }

  return { sampleNames: data.sampleNames, values: dist, n };
}

// ─── PCoA ─────────────────────────────────────────────────────────────────────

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
  const basis: Float64Array[] = [new Float64Array(n).fill(1 / Math.sqrt(n))];
  for (const column of covariateColumns(samples.map(i => sampleData[i]), covariates)) {
    const r = residual(column, basis);
    if (r) basis.push(r.unit);
    if (n - basis.length < 3) throw new Error(`${names} ${covariates.length > 1 ? 'have' : 'has'} too many different values for ${n} samples, so nothing would be left for the adjusted PCoA.`);
  }
  const values = new Float64Array(n * n);
  samples.forEach((s, i) => samples.forEach((t, j) => { values[i * n + j] = dist.values[s * dist.n + t]; }));
  const { removed, ...result } = pcoaOf({ sampleNames: samples.map(i => dist.sampleNames[i]), values, n }, nAxes, basis.slice(1));
  return { ...result, adjusted: { covariates, removed, samples } };
}

/** Classical PCoA (metric MDS). */
export function computePCoA(distMatrix: DistanceMatrix, nAxes = 3): PCoAResult {
  const { removed: _, ...result } = pcoaOf(distMatrix, nAxes, []);
  return result;
}

/** Remove orthonormal, centered columns from both sides of a symmetric matrix: (I − QQᵀ) B (I − QQᵀ). */
function projectOut(B: Float64Array, n: number, basis: Float64Array[]): void {
  for (const q of basis) {
    const Bq = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) Bq[i] += B[i * n + j] * q[j];
    const qBq = dot(q, Bq);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) B[i * n + j] += q[i] * q[j] * qBq - q[i] * Bq[j] - Bq[i] * q[j];
  }
}

/**
 * PCoA via double-centering and power iteration.
 * D → A (squared distances) → double-centered B → eigen decomposition.
 * The columns of `conditioned` are removed from B first.
 */
function pcoaOf(distMatrix: DistanceMatrix, nAxes: number, conditioned: Float64Array[]): PCoAResult & { removed: number } {
  const n = distMatrix.n;

  // Step 1: Double-center the squared distance matrix
  const D2 = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) {
    D2[i] = -(distMatrix.values[i] * distMatrix.values[i]) / 2;
  }

  // Row and column means
  const rowMean = new Float64Array(n);
  const colMean = new Float64Array(n);
  let grandMean = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      rowMean[i] += D2[i * n + j];
      colMean[j] += D2[i * n + j];
    }
    rowMean[i] /= n;
  }
  for (let j = 0; j < n; j++) {
    colMean[j] /= n;
    grandMean += colMean[j];
  }
  grandMean /= n;

  // Build double-centered matrix B
  const B = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      B[i * n + j] = D2[i * n + j] - rowMean[i] - colMean[j] + grandMean;
    }
  }

  let total = 0;
  for (let i = 0; i < n; i++) total += B[i * n + i];
  projectOut(B, n, conditioned);

  // Power iteration to find top nAxes eigenpairs
  const actualAxes = Math.min(nAxes, n - 1 - conditioned.length);
  const eigenvalues: number[] = [];
  const eigenvectors: Float64Array[] = [];

  const Bcopy = new Float64Array(B);
  // Sum of all eigenvalues: the total variation the axes are a share of.
  let trace = 0;
  for (let i = 0; i < n; i++) trace += B[i * n + i];
  // Seeded, so that the axes do not flip from one run to the next.
  const rand = mulberry32(20240611);

  for (let k = 0; k < actualAxes; k++) {
    // Initialize random vector
    let vec = new Float64Array(n);
    for (let i = 0; i < n; i++) vec[i] = rand() - 0.5;

    // Power iteration
    for (let iter = 0; iter < 500; iter++) {
      const newVec = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          newVec[i] += Bcopy[i * n + j] * vec[j];
        }
      }
      // Normalize
      let norm = 0;
      for (let i = 0; i < n; i++) norm += newVec[i] * newVec[i];
      norm = Math.sqrt(norm);
      if (norm < 1e-12) break;
      let change = 0;
      for (let i = 0; i < n; i++) {
        const v = newVec[i] / norm;
        change = Math.max(change, Math.abs(v - vec[i]));
        vec[i] = v;
      }
      if (change < 1e-10) break;
    }

    // Compute eigenvalue: lambda = v^T B v
    let lambda = 0;
    for (let i = 0; i < n; i++) {
      let bv = 0;
      for (let j = 0; j < n; j++) bv += Bcopy[i * n + j] * vec[j];
      lambda += vec[i] * bv;
    }

    eigenvalues.push(lambda);
    eigenvectors.push(vec);

    // Deflate: B = B - lambda * v * v^T
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        Bcopy[i * n + j] -= lambda * vec[i] * vec[j];
      }
    }
  }

  // Compute coordinates: X_ik = sqrt(max(lambda_k, 0)) * v_ik
  const coordinates = new Float64Array(n * actualAxes);
  const varianceExplained: number[] = [];

  for (let k = 0; k < actualAxes; k++) {
    const scale = Math.sqrt(Math.max(eigenvalues[k], 0));
    const varExp = trace > 0 ? Math.max(eigenvalues[k], 0) / trace : 0;
    varianceExplained.push(varExp);
    for (let i = 0; i < n; i++) {
      coordinates[i * actualAxes + k] = scale * eigenvectors[k][i];
    }
  }

  return { coordinates, nSamples: n, nAxes: actualAxes, varianceExplained, removed: total > 0 ? 1 - trace / total : 0 };
}

// ─── Taxonomy aggregation ─────────────────────────────────────────────────────

export interface TaxonAbundance {
  name: string;
  abundances: number[]; // one per sample
  totalAbundance: number;
}

/** Aggregate OTU table by taxonomic rank (e.g. 'Phylum') */
export function aggregateByRank(data: PhyloseqData, rank: string): TaxonAbundance[] {
  const groups = new Map<string, Float64Array>();

  for (let t = 0; t < data.nTaxa; t++) {
    const taxon = data.taxonomy[t];
    const name = (taxon?.[rank] as string | undefined) ?? 'Unknown';
    if (!groups.has(name)) {
      groups.set(name, new Float64Array(data.nSamples));
    }
    const arr = groups.get(name)!;
    for (let s = 0; s < data.nSamples; s++) {
      arr[s] += data.otuMatrix[t * data.nSamples + s];
    }
  }

  const results: TaxonAbundance[] = [];
  for (const [name, abundances] of groups) {
    const arr = Array.from(abundances);
    const total = arr.reduce((a, b) => a + b, 0);
    results.push({ name, abundances: arr, totalAbundance: total });
  }

  // Sort by total abundance descending, move Unknown to end
  results.sort((a, b) => {
    if (a.name === 'Unknown') return 1;
    if (b.name === 'Unknown') return -1;
    return b.totalAbundance - a.totalAbundance;
  });

  return results;
}

// ─── Taxonomic barplot series (pure, Plotly-free — runs in the worker) ────────

export interface BarplotSeries {
  name: string;
  /** Relative abundance per ordered sample (parallel to orderedNames). */
  y: number[];
  kind: 'focus' | 'top' | 'other';
  /** Index into the categorical palette (ignored for 'other', which is grey). */
  colorIndex: number;
}

export interface BarplotResult {
  orderedNames: string[];
  groupBlocks: { name: string; start: number; end: number }[];
  /** Stacking order: focus taxa, then top-N, then a single "Other". */
  series: BarplotSeries[];
  nSamples: number;
  nTaxa: number;
}

export interface BarplotOptions {
  groupBy?: string | null;
  topN?: number;
  focusTaxa?: string[];
  summarizeOther?: boolean;
}

/**
 * Build the stacked relative-abundance series for the taxonomic barplot —
 * sample ordering, per-sample totals, taxon ranking and the focus/top/other
 * split — without touching Plotly, so it can run off the main thread. The
 * caller maps each series to a coloured trace.
 */
export function computeBarplotSeries(data: PhyloseqData, opts: BarplotOptions): BarplotResult {
  const { nTaxa, nSamples, otuMatrix, sampleData, sampleNames, taxaNames } = data;
  const groupBy = opts.groupBy ?? null;
  const topN = opts.topN ?? 9;
  const focusTaxa = opts.focusTaxa ?? [];
  const summarizeOther = opts.summarizeOther ?? false;

  // Sample order: optionally clustered so each group reads as a contiguous block.
  const order = Array.from({ length: nSamples }, (_, s) => s);
  if (groupBy) {
    order.sort((a, b) => {
      const ga = sampleData[a]?.[groupBy]?.toString() ?? '';
      const gb = sampleData[b]?.[groupBy]?.toString() ?? '';
      return ga < gb ? -1 : ga > gb ? 1 : 0;
    });
  }
  const orderedNames = order.map(s => sampleNames[s]);

  const groupBlocks: { name: string; start: number; end: number }[] = [];
  if (groupBy) {
    order.forEach((s, i) => {
      const g = groupLabel(sampleData[s]?.[groupBy]);
      const last = groupBlocks[groupBlocks.length - 1];
      if (last && last.name === g) last.end = i;
      else groupBlocks.push({ name: g, start: i, end: i });
    });
  }

  if (nTaxa === 0 || nSamples === 0) return { orderedNames, groupBlocks, series: [], nSamples, nTaxa };

  const sampleTotals = new Float64Array(nSamples);
  for (let t = 0; t < nTaxa; t++) {
    for (let s = 0; s < nSamples; s++) sampleTotals[s] += otuMatrix[t * nSamples + s];
  }

  const taxaSums = new Float64Array(nTaxa);
  for (let t = 0; t < nTaxa; t++) {
    let sum = 0;
    for (let s = 0; s < nSamples; s++) sum += otuMatrix[t * nSamples + s];
    taxaSums[t] = sum;
  }
  const ranked = Array.from({ length: nTaxa }, (_, t) => t).sort((a, b) => taxaSums[b] - taxaSums[a]);

  const relOf = (t: number) => order.map(s => (sampleTotals[s] > 0 ? otuMatrix[t * nSamples + s] / sampleTotals[s] : 0));
  const relSum = (taxa: number[]) => order.map(s => {
    if (sampleTotals[s] <= 0) return 0;
    let sum = 0;
    for (const t of taxa) sum += otuMatrix[t * nSamples + s];
    return sum / sampleTotals[s];
  });
  const nameOf = (t: number) => taxaNames[t] || `Taxon ${t + 1}`;

  const focusSet = new Set(focusTaxa);
  const series: BarplotSeries[] = [];

  if (focusSet.size > 0) {
    const focusIdxs = ranked.filter(t => focusSet.has(taxaNames[t]));
    const nonFocus = ranked.filter(t => !focusSet.has(taxaNames[t]));
    focusIdxs.forEach((t, i) => series.push({ name: nameOf(t), y: relOf(t), kind: 'focus', colorIndex: i }));
    if (summarizeOther) {
      if (nonFocus.length) series.push({ name: 'Other', y: relSum(nonFocus), kind: 'other', colorIndex: 0 });
    } else {
      const top = nonFocus.slice(0, topN);
      const rest = nonFocus.slice(topN);
      top.forEach((t, i) => series.push({ name: nameOf(t), y: relOf(t), kind: 'top', colorIndex: i + focusIdxs.length }));
      if (rest.length) series.push({ name: 'Other', y: relSum(rest), kind: 'other', colorIndex: 0 });
    }
  } else {
    const top = ranked.slice(0, topN);
    const rest = ranked.slice(topN);
    top.forEach((t, i) => series.push({ name: nameOf(t), y: relOf(t), kind: 'top', colorIndex: i }));
    if (rest.length) series.push({ name: 'Other', y: relSum(rest), kind: 'other', colorIndex: 0 });
  }

  return { orderedNames, groupBlocks, series, nSamples, nTaxa };
}

/** Taxa names ordered by total abundance (descending) — feeds the taxon/focus pickers. */
export function computeTaxaByAbundance(data: PhyloseqData): string[] {
  const { nTaxa, nSamples, otuMatrix, taxaNames } = data;
  const sums = Array.from({ length: nTaxa }, (_, t) => {
    let s = 0;
    for (let j = 0; j < nSamples; j++) s += otuMatrix[t * nSamples + j];
    return { name: taxaNames[t], sum: s };
  });
  return sums.sort((a, b) => b.sum - a.sum).map(x => x.name);
}

// ─── Filtering & view derivation ────────────────────────────────────────────

/** Evaluate a single condition against a record value. String/number coerced as needed. */
function evalCondition(raw: string | number | undefined, cond: FilterCondition): boolean {
  const s = raw === undefined ? '' : String(raw);
  // Logical columns hold TRUE/FALSE but also match 1/0, true/false, yes/no, as typed in a filter.
  const logical = s === 'TRUE' || s === 'FALSE';
  const same = (v: string | number) => s === String(v) || (logical && toLogical(v) === s);
  const num = logical ? Number(s === 'TRUE') : Number(raw);
  switch (cond.op) {
    case 'eq': return same(String(cond.value));
    case 'neq': return !same(String(cond.value));
    case 'in': return Array.isArray(cond.value) && cond.value.some(same);
    case 'nin': return Array.isArray(cond.value) && !cond.value.some(same);
    case 'gt': return num > Number(cond.value);
    case 'gte': return num >= Number(cond.value);
    case 'lt': return num < Number(cond.value);
    case 'lte': return num <= Number(cond.value);
    default: return true;
  }
}

/** Evaluate a whole saved filter against one record (sample metadata or taxonomy row). */
function matchesFilter(record: Record<string, string | number | undefined>, filter: SavedFilter): boolean {
  if (!filter.conditions.length) return true;
  const results = filter.conditions.map(c => evalCondition(record[c.field], c));
  return filter.combine === 'or' ? results.some(Boolean) : results.every(Boolean);
}

/** Indices of samples passing a sample filter. */
export function applySampleFilter(data: PhyloseqData, filter: SavedFilter): number[] {
  const idx: number[] = [];
  for (let s = 0; s < data.nSamples; s++) {
    if (matchesFilter(data.sampleData[s] ?? {}, filter)) idx.push(s);
  }
  return idx;
}

/** Indices of taxa (OTU rows) passing a taxon filter. Evaluated against the full per-OTU taxonomy. */
export function applyTaxonFilter(data: PhyloseqData, filter: SavedFilter): number[] {
  const idx: number[] = [];
  for (let t = 0; t < data.nTaxa; t++) {
    if (matchesFilter(data.taxonomy[t] ?? {}, filter)) idx.push(t);
  }
  return idx;
}

export interface ViewSpec {
  sampleFilter?: SavedFilter | null;
  taxonFilter?: SavedFilter | null;
  /** Aggregate surviving taxa to this rank. `null`/undefined = keep OTU level. */
  rankLevel?: RankLevel;
}

/** What `deriveView` returns apart from the abundances: cheap enough for the UI thread. */
export function deriveSampleView(data: PhyloseqData, spec: ViewSpec): SampleView {
  const taxonIdx = spec.taxonFilter ? applyTaxonFilter(data, spec.taxonFilter) : null;
  const sCols = spec.sampleFilter ? applySampleFilter(data, spec.sampleFilter) : null;
  const rank = spec.rankLevel ?? null;
  let nTaxa = taxonIdx?.length ?? data.nTaxa;
  if (rank) {
    const names = new Set<string>();
    for (const t of taxonIdx ?? data.taxonomy.keys()) names.add((data.taxonomy[t]?.[rank] as string | undefined) ?? 'Unknown');
    nTaxa = names.size;
  }
  return {
    nTaxa,
    nSamples: sCols?.length ?? data.nSamples,
    sampleNames: sCols ? sCols.map(s => data.sampleNames[s]) : data.sampleNames,
    sampleData: sCols ? sCols.map(s => data.sampleData[s]) : data.sampleData,
    isRawCounts: data.isRawCounts
  };
}

const rangeArr = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/**
 * Build a self-contained PhyloseqData view for one report block:
 *   1. taxon filter (against full per-OTU taxonomy),
 *   2. optional aggregation to a rank level,
 *   3. sample filter.
 * The result plugs into every existing compute function unchanged.
 */
export function deriveView(data: PhyloseqData, spec: ViewSpec): PhyloseqData {
  const taxonIdx = spec.taxonFilter ? applyTaxonFilter(data, spec.taxonFilter) : rangeArr(data.nTaxa);
  const sCols = spec.sampleFilter ? applySampleFilter(data, spec.sampleFilter) : rangeArr(data.nSamples);
  const nSamples = sCols.length;
  const sampleNames = sCols.map(s => data.sampleNames[s]);
  const sampleData = sCols.map(s => data.sampleData[s]);

  const rank = spec.rankLevel ?? null;

  if (!rank) {
    // Subset taxa rows × sample cols, no aggregation.
    const nTaxa = taxonIdx.length;
    const otuMatrix = new Float64Array(nTaxa * nSamples);
    for (let ti = 0; ti < nTaxa; ti++) {
      const t = taxonIdx[ti];
      for (let si = 0; si < nSamples; si++) {
        otuMatrix[ti * nSamples + si] = data.otuMatrix[t * data.nSamples + sCols[si]];
      }
    }
    return {
      otuMatrix,
      nTaxa,
      nSamples,
      sampleNames,
      taxaNames: taxonIdx.map(t => data.taxaNames[t]),
      taxonomy: taxonIdx.map(t => data.taxonomy[t]),
      ranks: data.ranks,
      sampleData,
      isRawCounts: data.isRawCounts
    };
  }

  // Aggregate surviving taxa by rank value, summing into the selected sample columns.
  const groups = new Map<string, Float64Array>();
  const order: string[] = [];
  for (const t of taxonIdx) {
    const name = (data.taxonomy[t]?.[rank] as string | undefined) ?? 'Unknown';
    let arr = groups.get(name);
    if (!arr) {
      arr = new Float64Array(nSamples);
      groups.set(name, arr);
      order.push(name);
    }
    for (let si = 0; si < nSamples; si++) {
      arr[si] += data.otuMatrix[t * data.nSamples + sCols[si]];
    }
  }

  const nTaxa = order.length;
  const otuMatrix = new Float64Array(nTaxa * nSamples);
  const taxaNames: string[] = [];
  const taxonomy: TaxonomyRow[] = [];
  order.forEach((name, ti) => {
    otuMatrix.set(groups.get(name)!, ti * nSamples);
    taxaNames.push(name);
    taxonomy.push({ [rank]: name === 'Unknown' ? undefined : name });
  });

  return { otuMatrix, nTaxa, nSamples, sampleNames, taxaNames, taxonomy, ranks: [rank], sampleData, isRawCounts: data.isRawCounts };
}

// ─── Multi-rank collapse ────────────────────────────────────────────────────

const LINEAGE_SEP = '';

/**
 * Build a taxon's lineage as the contiguous prefix of filled ranks, in the
 * data's own rank order (e.g. Domain → … → Strain for MetaPhlAn), stopping at
 * the first empty rank.
 */
function lineageOf(row: TaxonomyRow, ranks: string[]): string[] {
  const lin: string[] = [];
  for (const r of ranks) {
    const v = row[r];
    if (v == null || v === '' || v === 'NA') break;
    lin.push(String(v));
  }
  return lin;
}

/**
 * Cumulative taxonomic profiles (sylph/sylph-tax, MetaPhlAn, …) store the
 * composition redundantly at every rank — one complete set of rows per
 * Domain/Phylum/.../Strain, where a parent's value equals the sum of its
 * children. Summing those rows multiply-counts each sample (e.g. 8 levels × 100%
 * = 800), and aggregating to a deeper rank dumps every shallower-rank row into
 * "Unknown".
 *
 * This keeps only the LEAF taxa: a row is dropped when a deeper row extends its
 * lineage (i.e. it is merely an aggregate of finer taxa). Datasets that are
 * already leaf-only are unaffected — no row is a prefix of another, so nothing
 * is removed. Uses the data's own rank column order so it works for sylph/
 * MetaPhlAn (Domain..Strain) as well as 16S (Kingdom..Species).
 */
export function collapseToLeafTaxa(data: PhyloseqData): PhyloseqData {
  if (data.nTaxa === 0) return data;

  const lineages = data.taxonomy.map(row => lineageOf(row, data.ranks));

  // Every ancestor key that has at least one deeper descendant.
  const hasChild = new Set<string>();
  for (const lin of lineages) {
    for (let d = 1; d < lin.length; d++) {
      hasChild.add(lin.slice(0, d).join(LINEAGE_SEP));
    }
  }

  const keep: number[] = [];
  for (let t = 0; t < data.nTaxa; t++) {
    const lin = lineages[t];
    // Rows with no taxonomy can't be classified as aggregates — keep them.
    if (lin.length === 0) { keep.push(t); continue; }
    if (!hasChild.has(lin.join(LINEAGE_SEP))) keep.push(t);
  }

  if (keep.length === data.nTaxa) return data; // already leaf-only

  const nTaxa = keep.length;
  const nSamples = data.nSamples;
  const otuMatrix = new Float64Array(nTaxa * nSamples);
  const taxaNames: string[] = [];
  const taxonomy: TaxonomyRow[] = [];
  keep.forEach((t, ti) => {
    for (let s = 0; s < nSamples; s++) {
      otuMatrix[ti * nSamples + s] = data.otuMatrix[t * nSamples + s];
    }
    taxaNames.push(data.taxaNames[t]);
    taxonomy.push(data.taxonomy[t]);
  });

  return {
    otuMatrix, nTaxa, nSamples,
    sampleNames: data.sampleNames,
    taxaNames, taxonomy,
    ranks: data.ranks,
    sampleData: data.sampleData,
    isRawCounts: data.isRawCounts
  };
}

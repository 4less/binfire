/**
 * Views of the dataset (filters, ranks), sample quality figures and the abundance series for the
 * bar plots. The statistics themselves are in rust/binfire-stats, reached through `stats/methods.ts`.
 */

import type {
  PhyloseqData,
  SampleView,
  TaxonomyRow,
  SampleQCMetrics,
  NormalizationMethod,
  BetaParams,
  SavedFilter,
  FilterCondition,
  RankLevel
} from './types.js';
import { groupLabel } from './metadata.js';
import { toLogical } from './columnTypes.js';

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

// ─── Which normalizations go with what ────────────────────────────────────────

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

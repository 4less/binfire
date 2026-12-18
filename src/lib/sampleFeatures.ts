/**
 * Per-sample values the report plots or lists, read from the abundance matrix.
 * Runs in the compute worker; the page only ever receives these small results.
 */
import type { PhyloseqData, TaxonScale } from './types.js';
import { computeSampleQC } from './computations.js';
import { computeAlphaDiversity } from './stats/methods.js';
import { clr, relative } from './diffAbundance.js';

/** Computed diversity / QC features: field key → one value per sample, in the view's sample order. */
export type SampleFeatures = Record<string, (number | null)[]>;

export function computeSampleFeatures(view: PhyloseqData): SampleFeatures {
  const qcBy = new Map(computeSampleQC(view).map(m => [m.sampleName, m]));
  const alpha = computeAlphaDiversity(view, { metrics: ['shannon'], groupBy: null, normalization: 'none' });
  const qc = view.sampleNames.map(name => qcBy.get(name));
  return {
    totalReads: qc.map(m => m?.totalReads ?? null),
    observedTaxa: qc.map(m => m?.nObservedTaxa ?? null),
    meanReadsPerTaxon: qc.map(m => m?.meanReadPerTaxon ?? null),
    dominance: qc.map(m => m?.dominance ?? null),
    shannon: alpha.map(a => a.shannon),
    simpson: alpha.map(a => a.simpson),
    evenness: alpha.map(a => a.evenness),
    chao1: alpha.map(a => a.chao1)
  };
}

/** Abundance of one taxon in every sample of a view. */
export interface TaxonValues {
  taxon: string;
  /** Values on the requested scale; null when the view does not contain the taxon. */
  values: Float64Array | null;
  /** The same as loaded, where an absent taxon is zero. */
  loaded: Float64Array | null;
}

export function computeTaxonValues(view: PhyloseqData, taxa: string[], scale: TaxonScale): TaxonValues[] {
  if (taxa.length === 0) return [];
  const n = view.nSamples;
  const matrix = scale === 'clr' ? clr(view) : scale === 'relative' ? relative(view) : view.otuMatrix;
  return taxa.map(taxon => {
    const i = view.taxaNames.indexOf(taxon);
    if (i < 0) return { taxon, values: null, loaded: null };
    return { taxon, values: matrix.slice(i * n, (i + 1) * n), loaded: view.otuMatrix.slice(i * n, (i + 1) * n) };
  });
}

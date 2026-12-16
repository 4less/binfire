/**
 * Off-main-thread compute worker.
 *
 * Holds a copy of the parsed dataset and runs the expensive pipelines
 * (beta-diversity ordination, differential abundance, taxonomic-barplot
 * aggregation, taxon ranking) so the UI thread stays free for rendering.
 * Plain TypeScript — no WASM threads needed; a dedicated Worker is enough.
 *
 * Derived views (filter + rank-aggregate) are cached by spec, so several
 * requests sharing the same view (e.g. a barplot and its taxon picker) only
 * pay the matrix copy once.
 */
import type { DAOptions, PhyloseqData, BetaParams, SavedFilter, RankLevel, PermanovaResult, SampleMetadata } from './types.js';
import { computeMetadataPermanova } from './permanova.js';
import { computeSimper } from './simper.js';
import { computeDifferentialAbundance } from './diffAbundance.js';
import { groupLabel } from './metadata.js';
import {
  deriveView,
  computeDistanceMatrix,
  computePCoA,
  computeBarplotSeries,
  computeTaxaByAbundance,
  rarefy,
  normalizeRelative,
  type BarplotOptions
} from './computations.js';

interface ViewSpec {
  sampleFilter: SavedFilter | null;
  taxonFilter: SavedFilter | null;
  rankLevel: RankLevel;
}

type InMsg =
  | { type: 'setData'; id: number; data: PhyloseqData }
  | { type: 'setSampleData'; id: number; sampleData: SampleMetadata[] }
  | { type: 'beta'; id: number; viewSpec: ViewSpec; betaParams: BetaParams }
  | { type: 'simper'; id: number; viewSpec: ViewSpec; betaParams: BetaParams; groupBy: string; groupA: string; groupB: string }
  | { type: 'diff'; id: number; viewSpec: ViewSpec; options: DAOptions }
  | { type: 'barplot'; id: number; viewSpec: ViewSpec; options: BarplotOptions }
  | { type: 'taxaList'; id: number; viewSpec: ViewSpec };

let dataset: PhyloseqData | null = null;

/** Small LRU-ish cache of derived views keyed by spec JSON. */
const viewCache = new Map<string, PhyloseqData>();
const VIEW_CACHE_MAX = 12;

function getView(spec: ViewSpec): PhyloseqData {
  const key = JSON.stringify(spec);
  const cached = viewCache.get(key);
  if (cached) {
    // Refresh recency.
    viewCache.delete(key);
    viewCache.set(key, cached);
    return cached;
  }
  const view = deriveView(dataset!, spec);
  viewCache.set(key, view);
  if (viewCache.size > VIEW_CACHE_MAX) {
    const oldest = viewCache.keys().next().value;
    if (oldest !== undefined) viewCache.delete(oldest);
  }
  return view;
}

/**
 * PERMANOVA results keyed by view + distance settings. Colour-by changes re-run
 * the beta request but leave the distances untouched, so this avoids repeating
 * the permutations.
 */
const permanovaCache = new Map<string, PermanovaResult>();
const PERMANOVA_CACHE_MAX = 12;

const post = (msg: Record<string, unknown>, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = (e: MessageEvent<InMsg>) => {
  const msg = e.data;

  if (msg.type === 'setData') {
    dataset = msg.data;
    viewCache.clear();
    permanovaCache.clear();
    post({ id: msg.id, ok: true });
    return;
  }

  // Metadata-only update (value recodes): keep the abundance matrix, drop caches.
  if (msg.type === 'setSampleData') {
    if (dataset) dataset = { ...dataset, sampleData: msg.sampleData };
    viewCache.clear();
    permanovaCache.clear();
    post({ id: msg.id, ok: true });
    return;
  }

  if (!dataset) {
    post({ id: msg.id, result: null });
    return;
  }

  try {
    switch (msg.type) {
      case 'beta': {
        const view = getView(msg.viewSpec);
        if (view.nSamples < 3) { post({ id: msg.id, result: null }); return; }
        const dist = computeDistanceMatrix(view, msg.betaParams);
        const pcoa = computePCoA(dist, msg.betaParams.nAxes);
        const permKey = JSON.stringify([msg.viewSpec, msg.betaParams.distanceMetric, msg.betaParams.normalization, msg.betaParams.covariates]);
        let permanova = permanovaCache.get(permKey);
        if (!permanova) {
          permanova = computeMetadataPermanova(dist, view.sampleData, { covariates: msg.betaParams.covariates });
          permanovaCache.set(permKey, permanova);
          if (permanovaCache.size > PERMANOVA_CACHE_MAX) {
            const oldest = permanovaCache.keys().next().value;
            if (oldest !== undefined) permanovaCache.delete(oldest);
          }
        }
        const result = {
          sampleNames: view.sampleNames,
          n: dist.n,
          distanceValues: dist.values,
          coordinates: pcoa.coordinates,
          nAxes: pcoa.nAxes,
          varianceExplained: pcoa.varianceExplained,
          permanova
        };
        post({ id: msg.id, result }, [dist.values.buffer, pcoa.coordinates.buffer]);
        return;
      }
      case 'simper': {
        const view = getView(msg.viewSpec);
        // SIMPER decomposes Bray-Curtis, so use the abundances Bray-Curtis is
        // computed on for this block (same normalization choice as the distances).
        const norm = msg.betaParams.normalization;
        const matrix = norm === 'rarefaction' ? rarefy(view) : norm === 'relative' ? normalizeRelative(view) : view.otuMatrix;
        const groups = view.sampleData.map(rec => groupLabel(rec?.[msg.groupBy]));
        post({ id: msg.id, result: computeSimper(matrix, view.nTaxa, view.nSamples, view.taxaNames, groups, msg.groupA, msg.groupB) });
        return;
      }
      case 'diff': {
        const view = getView(msg.viewSpec);
        post({ id: msg.id, result: computeDifferentialAbundance(view, msg.options) });
        return;
      }
      case 'barplot': {
        const view = getView(msg.viewSpec);
        post({ id: msg.id, result: computeBarplotSeries(view, msg.options) });
        return;
      }
      case 'taxaList': {
        const view = getView(msg.viewSpec);
        post({ id: msg.id, result: computeTaxaByAbundance(view) });
        return;
      }
    }
  } catch (err) {
    post({ id: msg.id, error: String(err) });
  }
};

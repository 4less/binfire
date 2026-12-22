/**
 * Off-main-thread compute worker.
 *
 * Holds a copy of the parsed dataset and runs the expensive pipelines
 * (beta-diversity ordination, differential abundance, taxonomic-barplot
 * aggregation, taxon ranking) so the UI thread stays free for rendering.
 * The statistics themselves are calculated by the Rust library in `stats/`.
 *
 * Derived views (filter + rank-aggregate) are cached by spec, so several
 * requests sharing the same view (e.g. a barplot and its taxon picker) only
 * pay the matrix copy once.
 *
 * Two of these run side by side, see `Lane` in compute.ts.
 */
import type { DAOptions, PhyloseqData, AlphaParams, TaxonScale, BetaParams, SavedFilter, RankLevel, DistanceMatrix, SampleMetadata, PCoAResult } from './types.js';
import { cutLabel, groupLabel } from './metadata.js';
import type { ScreenOptions } from './types.js';
import { computeSampleFeatures, computeTaxonValues } from './sampleFeatures.js';
import { deriveView, deriveSampleView, computeSampleQC, computeBarplotSeries, computeTaxaByAbundance, type BarplotOptions } from './computations.js';
import {
  computeAdjustedPCoA, computeAlphaDiversity, computeAssociations, computeDbrda, computeDifferentialAbundance, computeDistanceMatrix, computeEnvfit, computeMetadataPermanova,
  computePCoA, computeSimper, computeVariableScreen, normalize
} from './stats/methods.js';
import { statsReady } from './stats/wasm.js';
import { setPoolLimit, setPoolWorkers } from './stats/pool.js';
import statsUrl from './stats/binfire_stats.wasm?url';

/** The statistics library; every request waits for it. */
void statsReady(statsUrl).catch(() => {});
// Independent tests run on several cores, in workers of this worker.
setPoolWorkers(() => new Worker(new URL('./stats/pool.worker.ts', import.meta.url), { type: 'module' }));

interface ViewSpec {
  sampleFilter: SavedFilter | null;
  taxonFilter: SavedFilter | null;
  rankLevel: RankLevel;
}

type InMsg =
  | { type: 'setData'; id: number; data: PhyloseqData }
  | { type: 'threads'; id: number; threads: number }
  | { type: 'setSampleData'; id: number; sampleData: SampleMetadata[] }
  | { type: 'setTaxonomy'; id: number; taxonomy: PhyloseqData['taxonomy'] }
  | { type: 'distances'; id: number; viewSpec: ViewSpec; distanceMetric: BetaParams['distanceMetric']; normalization: BetaParams['normalization'] }
  | { type: 'pcoa'; id: number; viewSpec: ViewSpec; dist: DistanceMatrix; nAxes: number; covariates: string[] }
  | { type: 'permanova'; id: number; viewSpec: ViewSpec; dist: DistanceMatrix; covariates: string[]; variables?: string[] }
  | { type: 'associations'; id: number; viewSpec: ViewSpec; variables: string[] }
  | { type: 'dbrda'; id: number; viewSpec: ViewSpec; dist: DistanceMatrix; nAxes: number; constraints: string[]; covariates: string[] }
  | { type: 'envfit'; id: number; viewSpec: ViewSpec; pcoa: PCoAResult; variables?: string[] }
  | { type: 'simper'; id: number; viewSpec: ViewSpec; betaParams: BetaParams; groupBy: string; groupA: string; groupB: string; cut?: number }
  | { type: 'diff'; id: number; viewSpec: ViewSpec; options: DAOptions }
  | { type: 'screen'; id: number; viewSpec: ViewSpec; dist: DistanceMatrix; options: ScreenOptions }
  | { type: 'barplot'; id: number; viewSpec: ViewSpec; options: BarplotOptions }
  | { type: 'taxaList'; id: number; viewSpec: ViewSpec }
  | { type: 'qc'; id: number; viewSpec: ViewSpec }
  | { type: 'alpha'; id: number; viewSpec: ViewSpec; params: AlphaParams }
  | { type: 'features'; id: number; viewSpec: ViewSpec }
  | { type: 'taxa'; id: number; viewSpec: ViewSpec; taxa: string[]; scale: TaxonScale };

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

const post = (msg: Record<string, unknown>, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const msg = e.data;

  if (msg.type === 'setData') {
    dataset = msg.data;
    viewCache.clear();
    post({ id: msg.id, ok: true });
    return;
  }

  // How many cores the statistics may use (0 = automatic).
  if (msg.type === 'threads') {
    setPoolLimit(msg.threads);
    return;
  }

  // Metadata-only update (value recodes): keep the abundance matrix, drop caches.
  if (msg.type === 'setSampleData') {
    if (dataset) dataset = { ...dataset, sampleData: msg.sampleData };
    viewCache.clear();
    post({ id: msg.id, ok: true });
    return;
  }

  // Taxonomy-only update (taxon sets): the abundances stay.
  if (msg.type === 'setTaxonomy') {
    if (dataset) dataset = { ...dataset, taxonomy: msg.taxonomy };
    viewCache.clear();
    post({ id: msg.id, ok: true });
    return;
  }

  if (!dataset) {
    post({ id: msg.id, result: null });
    return;
  }

  try {
    await statsReady(statsUrl);
    switch (msg.type) {
      case 'distances': {
        const view = getView(msg.viewSpec);
        if (view.nSamples < 3) { post({ id: msg.id, result: null }); return; }
        const dist = computeDistanceMatrix(view, msg);
        if (typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated) {
          // The other workers then read this matrix instead of copying it.
          const values = new Float64Array(new SharedArrayBuffer(dist.values.byteLength));
          values.set(dist.values);
          post({ id: msg.id, result: { ...dist, values } });
        } else post({ id: msg.id, result: dist }, [dist.values.buffer]);
        return;
      }
      case 'pcoa': {
        const { sampleData } = deriveSampleView(dataset, msg.viewSpec);
        // A column can be gone after the dataset was replaced; the PERMANOVA ignores it as well.
        const covariates = msg.covariates.filter(c => sampleData.some(r => c in r));
        post({ id: msg.id, result: covariates.length > 0 ? computeAdjustedPCoA(msg.dist, sampleData, covariates, msg.nAxes) : computePCoA(msg.dist, msg.nAxes) });
        return;
      }
      case 'permanova': {
        const { sampleData } = deriveSampleView(dataset, msg.viewSpec);
        post({ id: msg.id, result: await computeMetadataPermanova(msg.dist, sampleData, { covariates: msg.covariates, variables: msg.variables }) });
        return;
      }
      case 'associations': {
        const { sampleData } = deriveSampleView(dataset, msg.viewSpec);
        post({ id: msg.id, result: await computeAssociations(sampleData, msg.variables) });
        return;
      }
      case 'dbrda': {
        const { sampleData } = deriveSampleView(dataset, msg.viewSpec);
        const known = (c: string) => sampleData.some(r => c in r);
        post({ id: msg.id, result: await computeDbrda(msg.dist, sampleData, msg.constraints.filter(known), msg.covariates.filter(known), msg.nAxes) });
        return;
      }
      case 'envfit': {
        const { sampleData } = deriveSampleView(dataset, msg.viewSpec);
        post({ id: msg.id, result: await computeEnvfit(msg.pcoa, sampleData, msg.variables) });
        return;
      }
      case 'simper': {
        const view = getView(msg.viewSpec);
        // SIMPER decomposes Bray-Curtis: the block passes a normalization valid for it.
        const matrix = normalize(view, msg.betaParams.normalization === 'rarefaction' ? 'rarefaction' : 'relative');
        // A numeric variable is split into the samples up to a cut-off and those above it.
        const cut = msg.cut;
        const groups = view.sampleData.map(rec => (cut === undefined ? groupLabel(rec?.[msg.groupBy]) : cutLabel(rec?.[msg.groupBy], cut)));
        post({ id: msg.id, result: computeSimper(matrix, view.nTaxa, view.nSamples, view.taxaNames, groups, msg.groupA, msg.groupB) });
        return;
      }
      case 'diff': {
        const view = getView(msg.viewSpec);
        post({ id: msg.id, result: await computeDifferentialAbundance(view, msg.options) });
        return;
      }
      case 'screen': {
        let last = 0;
        const report = (progress: string) => {
          if (performance.now() - last < 150) return;
          last = performance.now();
          post({ id: msg.id, progress });
        };
        const { sampleData } = deriveSampleView(dataset, msg.viewSpec);
        const atRank = (rank: string) => getView({ ...msg.viewSpec, rankLevel: rank || null });
        post({ id: msg.id, result: await computeVariableScreen(msg.dist, sampleData, atRank, msg.options, report) });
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
      case 'qc':
        post({ id: msg.id, result: computeSampleQC(getView(msg.viewSpec)) });
        return;
      case 'alpha':
        post({ id: msg.id, result: computeAlphaDiversity(getView(msg.viewSpec), msg.params) });
        return;
      case 'features':
        post({ id: msg.id, result: computeSampleFeatures(getView(msg.viewSpec)) });
        return;
      case 'taxa':
        post({ id: msg.id, result: computeTaxonValues(getView(msg.viewSpec), msg.taxa, msg.scale) });
        return;
    }
  } catch (err) {
    post({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
};

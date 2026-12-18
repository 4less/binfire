/**
 * Analyses: named sets of statistics settings that blocks refer to. Everything
 * that changes a number belongs here; a block keeps only what changes its look.
 * Blocks that use the same analysis therefore always show the same statistics.
 */
import type { Analysis, AlphaAnalysis, CompareAnalysis, MetadataAnalysis, TaxaAnalysis, DAMethod, PlotBlock, PlotParams, PlotType, ReportBlock, SavedFilter } from './types.js';
import { alphaNormalizations, distanceNormalizations, validNormalization } from './computations.js';
import { blockMethods, DEFAULT_DA_METHODS } from './report/daMethods.js';

/** New values for some settings of an analysis of any kind. */
export type AnalysisChanges = Partial<Omit<CompareAnalysis, 'id' | 'kind'>> & Partial<Omit<TaxaAnalysis, 'id' | 'kind'>> & Partial<Omit<MetadataAnalysis, 'id' | 'kind'>>;

/** Plot types that show an analysis, and which kind. */
export const ANALYSIS_KIND: Partial<Record<PlotType, Analysis['kind']>> = {
  'beta-diversity': 'compare',
  'variable-screen': 'compare',
  'differential-abundance': 'taxa',
  'abundance-plot': 'taxa',
  'alpha-diversity': 'alpha',
  'metadata-associations': 'metadata'
};

/** An abundance plot also works without a test. */
export const needsAnalysis = (plotType: PlotType) => ANALYSIS_KIND[plotType] !== undefined && plotType !== 'abundance-plot';

export function newAnalysis(kind: Analysis['kind']): Omit<CompareAnalysis, 'id'> | Omit<TaxaAnalysis, 'id'> | Omit<AlphaAnalysis, 'id'> | Omit<MetadataAnalysis, 'id'> {
  const base = { name: '', sampleFilter: null, taxonFilter: null };
  if (kind === 'metadata') return { kind, ...base, ranks: [''], variables: [] };
  if (kind === 'alpha') return { kind, ...base, ranks: [''], normalization: 'rarefaction' };
  return kind === 'taxa'
    ? { kind, ...base, covariates: [], minPrevalence: 10, variable: null, ranks: [], methods: [...DEFAULT_DA_METHODS] }
    : { kind, ...base, covariates: [], minPrevalence: 10, ranks: [''], distances: ['braycurtis'], normalization: 'rarefaction', adjustPcoa: true, screenMethod: 'clr-rank', minComplete: 70 };
}

/** The settings of an analysis that a plot type depends on, as plot parameters. `own` holds the block's choice among several ranks or distances. */
export function analysisParams(a: Analysis, plotType: PlotType, own: Pick<PlotParams, 'rankLevel' | 'distanceMetric'> = {}): PlotParams {
  const rank = own.rankLevel;
  const { sampleFilter, taxonFilter } = a;
  // The block shows one of the analysis' ranks.
  const rankLevel = (a.ranks.includes(rank ?? '') ? rank : a.ranks[0]) || null;
  if (a.kind === 'metadata') return { sampleFilter, taxonFilter: null, rankLevel: null, variables: a.variables };
  if (a.kind === 'alpha') return { sampleFilter, taxonFilter, rankLevel, normalization: a.normalization };
  const { covariates, minPrevalence } = a;
  if (plotType === 'abundance-plot' && a.kind === 'taxa') {
    // The test decides the samples and groups; the plot shows one of its ranks.
    return { sampleFilter, taxonFilter, groupBy: a.variable, rankLevel };
  }
  if (a.kind === 'taxa') return { sampleFilter, taxonFilter, groupBy: a.variable, ranks: a.ranks, daMethods: a.methods, covariates, minPrevalence };
  const { normalization } = a;
  const distanceMetric = own.distanceMetric && a.distances.includes(own.distanceMetric) ? own.distanceMetric : a.distances[0];
  return {
    sampleFilter, taxonFilter, rankLevel, distanceMetric, normalization, covariates,
    ...(plotType === 'variable-screen'
      ? { daMethods: [a.screenMethod], minPrevalence, minComplete: a.minComplete }
      : { adjustPcoa: a.adjustPcoa, constrainBy: a.constrainBy ?? [] })
  };
}

const DISTANCE_NAMES = { braycurtis: 'Bray-Curtis', jaccard: 'Jaccard', aitchison: 'Aitchison' };

/** One line that says what is compared, e.g. "IBD only · Genus · Bray-Curtis · adjusted for age". */
export function describeSettings(p: Pick<PlotParams, 'covariates' | 'rankLevel' | 'distanceMetric' | 'adjustPcoa'> & { distances?: CompareAnalysis['distances'] }, sampleFilter: SavedFilter | null, taxonFilter: SavedFilter | null): string {
  const covariates = p.covariates ?? [];
  return [
    sampleFilter?.name ?? 'All samples',
    ...(taxonFilter ? [`taxa: ${taxonFilter.name}`] : []),
    p.rankLevel || 'OTU / ASV',
    (p.distances ?? [p.distanceMetric ?? 'braycurtis']).map(d => DISTANCE_NAMES[d]).join(', '),
    ...(covariates.length > 0 ? [`${p.adjustPcoa === false ? 'PERMANOVA ' : ''}adjusted for ${covariates.join(', ')}`] : [])
  ].join(' · ');
}

/** One line that says what alpha diversity is calculated from. */
export function describeAlpha(p: Pick<PlotParams, 'rankLevel' | 'normalization'>, sampleFilter: SavedFilter | null, taxonFilter: SavedFilter | null, isRawCounts: boolean): string {
  return [
    sampleFilter?.name ?? 'All samples',
    ...(taxonFilter ? [`taxa: ${taxonFilter.name}`] : []),
    p.rankLevel || 'OTU / ASV',
    ...(isRawCounts ? [validNormalization(alphaNormalizations(isRawCounts), p.normalization) === 'rarefaction' ? 'rarefied' : 'not rarefied'] : [])
  ].join(' · ');
}

/** One line that says what is tested, e.g. "calprotectin · IBD only · Genus · 4 methods · adjusted for age". */
export function describeTaxaAnalysis(a: TaxaAnalysis, sampleFilter: SavedFilter | null, taxonFilter: SavedFilter | null): string {
  if (!a.variable) return 'No variable chosen yet';
  const covariates = a.covariates.filter(c => c !== a.variable);
  return [
    a.variable,
    sampleFilter?.name ?? 'All samples',
    ...(taxonFilter ? [`taxa: ${taxonFilter.name}`] : []),
    a.ranks.map(r => r || 'OTU / ASV').join(', ') || 'no rank chosen',
    `${a.methods.length} ${a.methods.length === 1 ? 'method' : 'methods'}`,
    ...(covariates.length > 0 ? [`adjusted for ${covariates.join(', ')}`] : [])
  ].join(' · ');
}

// ─── Reports from before analyses existed ─────────────────────────────────────

/** Settings of either kind without the parts every analysis has. */
type Settings = AnalysisChanges;

const MOVED: (keyof PlotParams)[] = ['sampleFilter', 'taxonFilter', 'normalization', 'covariates', 'adjustPcoa', 'daMethods', 'minPrevalence', 'minComplete'];

/** The statistics settings stored in a block. Those that do not affect what it shows are left out. */
function settingsOf(block: PlotBlock): Settings {
  const p = block.params;
  if (block.plotType === 'differential-abundance') {
    return {
      sampleFilter: p.sampleFilter ?? null, taxonFilter: p.taxonFilter ?? null, variable: p.groupBy ?? null, ranks: p.ranks ?? [],
      methods: blockMethods(p.daMethods), covariates: p.covariates ?? [], minPrevalence: p.minPrevalence ?? 0
    };
  }
  if (block.plotType === 'abundance-plot') {
    // The test these plots ran themselves.
    return {
      sampleFilter: p.sampleFilter ?? null, taxonFilter: p.taxonFilter ?? null, variable: p.groupBy ?? null, ranks: [p.rankLevel ?? ''],
      methods: ['clr-rank'], covariates: [], minPrevalence: 0
    };
  }
  if (block.plotType === 'alpha-diversity') {
    return { sampleFilter: p.sampleFilter ?? null, taxonFilter: p.taxonFilter ?? null, ranks: [p.rankLevel ?? ''], normalization: p.normalization };
  }
  const common = {
    sampleFilter: p.sampleFilter ?? null,
    taxonFilter: p.taxonFilter ?? null,
    ranks: [p.rankLevel ?? ''],
    distances: [p.distanceMetric ?? 'braycurtis'],
    normalization: p.normalization ?? 'rarefaction'
  } satisfies Settings;
  const covariates = p.covariates ?? [];
  if (block.plotType === 'variable-screen') {
    return { ...common, covariates, screenMethod: (p.daMethods?.[0] ?? 'clr-rank') as DAMethod, minPrevalence: p.minPrevalence ?? 0, minComplete: p.minComplete ?? 70 };
  }
  const view = p.betaView ?? 'all';
  const table = view === 'all' || view === 'drivers';
  const pcoa = view !== 'drivers' && view !== 'simper' && view !== 'heatmap';
  const adjustPcoa = !!p.adjustPcoa && covariates.length > 0;
  return {
    ...common,
    ...(table || (pcoa && adjustPcoa) ? { covariates } : {}),
    ...(pcoa ? { adjustPcoa } : {})
  };
}

/** Whether one analysis can serve both without changing a number in either. */
function compatible(kind: Analysis['kind'], a: Settings, b: Settings, isRawCounts: boolean): boolean {
  const comparable = (s: Settings) => ({
    ...s,
    // Two saved choices can stand for the same normalization, e.g. where only one is valid.
    normalization: kind === 'alpha' ? validNormalization(alphaNormalizations(isRawCounts), s.normalization)
      : s.distances && validNormalization(distanceNormalizations(s.distances[0], isRawCounts), s.normalization)
  });
  const x = comparable(a) as Record<string, unknown>, y = comparable(b) as Record<string, unknown>;
  // Blocks that differ only in rank share an analysis with several ranks. A test of taxa runs for all its ranks, so it stays apart.
  return Object.keys(x).every(k => (k === 'ranks' && kind !== 'taxa') || x[k] === undefined || y[k] === undefined || JSON.stringify(x[k]) === JSON.stringify(y[k]));
}

/**
 * Give every block without an analysis one made from its own settings. Blocks
 * with the same settings share it.
 */
export function migrateBlocks(blocks: ReportBlock[], analyses: Analysis[], isRawCounts: boolean, newId: () => string): { blocks: ReportBlock[]; analyses: Analysis[] } {
  analyses = analyses.map(saved => {
    // Before several ranks were possible, these analyses had one `rankLevel`.
    const { rankLevel, distanceMetric, ...a } = { ...saved, kind: saved.kind ?? 'compare' } as Analysis & { rankLevel?: string | null; distanceMetric?: CompareAnalysis['distances'][number] };
    return {
      ...a,
      ...(a.ranks ? {} : { ranks: [rankLevel ?? ''] }),
      ...(a.kind === 'compare' && !a.distances ? { distances: [distanceMetric ?? 'braycurtis'] } : {})
    } as Analysis;
  });
  const known = new Set(analyses.map(a => a.id));
  const made: { id: string; kind: Analysis['kind']; settings: Settings }[] = [];
  const next = blocks.map(b => {
    const kind = b.kind === 'plot' ? ANALYSIS_KIND[b.plotType] : undefined;
    if (b.kind !== 'plot' || !kind || (b.params.analysis && known.has(b.params.analysis))) return b;
    if (b.plotType === 'abundance-plot' && (b.params.analysis === null || b.params.diffAbundance === false || !b.params.groupBy)) {
      const { diffAbundance: _, ...params } = b.params;
      return { ...b, params: { ...params, analysis: null } };
    }
    const settings = settingsOf(b);
    let match = made.find(m => m.kind === kind && compatible(kind, m.settings, settings, isRawCounts));
    if (match) match.settings = { ...settings, ...match.settings, ranks: [...new Set([...(match.settings.ranks ?? []), ...(settings.ranks ?? [])])] };
    else made.push(match = { id: newId(), kind, settings });
    const params: PlotParams = { ...b.params, analysis: match.id };
    // Rank and distance stay: they say which of the analysis' ranks and distances the block shows.
    for (const key of MOVED) delete params[key];
    if (kind === 'taxa') { delete params.groupBy; delete params.ranks; delete params.diffAbundance; }
    return { ...b, params };
  });
  return {
    blocks: next,
    analyses: [...analyses, ...made.map(({ id, kind, settings }) => {
      const a = { ...newAnalysis(kind), ...settings, id } as Analysis;
      if (a.kind === 'alpha') a.normalization ??= 'none';
      // Without covariates this choice had no effect yet.
      if (a.kind === 'compare' && a.covariates.length === 0) a.adjustPcoa = true;
      return a;
    })]
  };
}

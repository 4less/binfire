/**
 * Analyses: named sets of statistics settings that blocks refer to. Everything
 * that changes a number belongs here; a block keeps only what changes its look.
 * Blocks that use the same analysis therefore always show the same statistics.
 */
import type { Analysis, CompareAnalysis, TaxaAnalysis, DAMethod, PlotBlock, PlotParams, PlotType, ReportBlock, SavedFilter } from './types.js';
import { distanceNormalizations, validNormalization } from './computations.js';
import { blockMethods, DEFAULT_DA_METHODS } from './report/daMethods.js';

/** New values for some settings of an analysis of either kind. */
export type AnalysisChanges = Partial<Omit<CompareAnalysis, 'id' | 'kind'>> & Partial<Omit<TaxaAnalysis, 'id' | 'kind'>>;

/** Plot types that show an analysis, and which kind. */
export const ANALYSIS_KIND: Partial<Record<PlotType, Analysis['kind']>> = {
  'beta-diversity': 'compare',
  'variable-screen': 'compare',
  'differential-abundance': 'taxa'
};

export function newAnalysis(kind: Analysis['kind']): Omit<CompareAnalysis, 'id'> | Omit<TaxaAnalysis, 'id'> {
  const base = { name: '', sampleFilter: null, taxonFilter: null, covariates: [], minPrevalence: 10 };
  return kind === 'taxa'
    ? { kind, ...base, variable: null, ranks: [], methods: [...DEFAULT_DA_METHODS] }
    : { kind, ...base, rankLevel: null, distanceMetric: 'braycurtis', normalization: 'rarefaction', adjustPcoa: true, screenMethod: 'clr-rank', minComplete: 70 };
}

/** The settings of an analysis that a plot type depends on, as plot parameters. */
export function analysisParams(a: Analysis, plotType: PlotType): PlotParams {
  const { sampleFilter, taxonFilter, covariates, minPrevalence } = a;
  if (a.kind === 'taxa') return { sampleFilter, taxonFilter, groupBy: a.variable, ranks: a.ranks, daMethods: a.methods, covariates, minPrevalence };
  const { rankLevel, distanceMetric, normalization } = a;
  return {
    sampleFilter, taxonFilter, rankLevel, distanceMetric, normalization, covariates,
    ...(plotType === 'variable-screen'
      ? { daMethods: [a.screenMethod], minPrevalence, minComplete: a.minComplete }
      : { adjustPcoa: a.adjustPcoa })
  };
}

const DISTANCE_NAMES = { braycurtis: 'Bray-Curtis', jaccard: 'Jaccard', aitchison: 'Aitchison' };

/** One line that says what is compared, e.g. "IBD only · Genus · Bray-Curtis · adjusted for age". */
export function describeSettings(p: Pick<PlotParams, 'covariates' | 'rankLevel' | 'distanceMetric' | 'adjustPcoa'>, sampleFilter: SavedFilter | null, taxonFilter: SavedFilter | null): string {
  const covariates = p.covariates ?? [];
  return [
    sampleFilter?.name ?? 'All samples',
    ...(taxonFilter ? [`taxa: ${taxonFilter.name}`] : []),
    p.rankLevel || 'OTU / ASV',
    DISTANCE_NAMES[p.distanceMetric ?? 'braycurtis'],
    ...(covariates.length > 0 ? [`${p.adjustPcoa === false ? 'PERMANOVA ' : ''}adjusted for ${covariates.join(', ')}`] : [])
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

const MOVED: (keyof PlotParams)[] = ['sampleFilter', 'taxonFilter', 'rankLevel', 'distanceMetric', 'normalization', 'covariates', 'adjustPcoa', 'daMethods', 'minPrevalence', 'minComplete'];

/** The statistics settings stored in a block. Those that do not affect what it shows are left out. */
function settingsOf(block: PlotBlock): Settings {
  const p = block.params;
  if (block.plotType === 'differential-abundance') {
    return {
      sampleFilter: p.sampleFilter ?? null, taxonFilter: p.taxonFilter ?? null, variable: p.groupBy ?? null, ranks: p.ranks ?? [],
      methods: blockMethods(p.daMethods), covariates: p.covariates ?? [], minPrevalence: p.minPrevalence ?? 0
    };
  }
  const common = {
    sampleFilter: p.sampleFilter ?? null,
    taxonFilter: p.taxonFilter ?? null,
    rankLevel: p.rankLevel || null,
    distanceMetric: p.distanceMetric ?? 'braycurtis',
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
function compatible(a: Settings, b: Settings, isRawCounts: boolean): boolean {
  const comparable = (s: Settings) => ({
    ...s,
    // Two saved choices can stand for the same normalization, e.g. where only one is valid.
    normalization: s.distanceMetric && validNormalization(distanceNormalizations(s.distanceMetric, isRawCounts), s.normalization)
  });
  const x = comparable(a) as Record<string, unknown>, y = comparable(b) as Record<string, unknown>;
  return Object.keys(x).every(k => x[k] === undefined || y[k] === undefined || JSON.stringify(x[k]) === JSON.stringify(y[k]));
}

/**
 * Give every block without an analysis one made from its own settings. Blocks
 * with the same settings share it.
 */
export function migrateBlocks(blocks: ReportBlock[], analyses: Analysis[], isRawCounts: boolean, newId: () => string): { blocks: ReportBlock[]; analyses: Analysis[] } {
  analyses = analyses.map(a => ({ ...a, kind: a.kind ?? 'compare' }) as Analysis);
  const known = new Set(analyses.map(a => a.id));
  const made: { id: string; kind: Analysis['kind']; settings: Settings }[] = [];
  const next = blocks.map(b => {
    const kind = b.kind === 'plot' ? ANALYSIS_KIND[b.plotType] : undefined;
    if (b.kind !== 'plot' || !kind || (b.params.analysis && known.has(b.params.analysis))) return b;
    const settings = settingsOf(b);
    let match = made.find(m => m.kind === kind && compatible(m.settings, settings, isRawCounts));
    if (match) match.settings = { ...settings, ...match.settings };
    else made.push(match = { id: newId(), kind, settings });
    const params = { ...b.params, analysis: match.id };
    for (const key of MOVED) delete params[key];
    if (kind === 'taxa') { delete params.groupBy; delete params.ranks; }
    return { ...b, params };
  });
  return {
    blocks: next,
    analyses: [...analyses, ...made.map(({ id, kind, settings }) => {
      const a = { ...newAnalysis(kind), ...settings, id } as Analysis;
      // Without covariates this choice had no effect yet.
      if (a.kind === 'compare' && a.covariates.length === 0) a.adjustPcoa = true;
      return a;
    })]
  };
}

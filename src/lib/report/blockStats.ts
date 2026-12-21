/**
 * The statistics a block shows, as requests to the compute workers. An analysis
 * runs them; the block only reads their results.
 */
import type { BlockInput } from '$lib/store.svelte.js';
import type { StatRequest } from '$lib/compute.js';
import { distanceNormalizations, validNormalization } from '$lib/computations.js';
import type { BetaStatistic, BetaView, ScreenOptions } from '$lib/types.js';
import { blockMethods } from './daMethods.js';

/** Options of the variable screen a block shows. */
export function screenOptionsOf(input: BlockInput, isRawCounts: boolean): ScreenOptions {
  const p = input.params;
  const distanceMetric = p.distanceMetric ?? 'braycurtis';
  return {
    distanceMetric,
    normalization: validNormalization(distanceNormalizations(distanceMetric, isRawCounts), p.normalization),
    covariates: p.covariates ?? [],
    // Taxa are counted at the rank the samples are compared at.
    ranks: [p.rankLevel ?? ''],
    method: blockMethods(p.daMethods)[0] ?? 'clr-rank',
    minPrevalence: (p.minPrevalence ?? 0) / 100,
    minComplete: (p.minComplete ?? 70) / 100,
    ...(p.variables ? { variables: p.variables } : {})
  };
}

/** What a Beta Diversity or Variable Screen block needs before it can draw. */
export function blockStatRequests(input: BlockInput, isRawCounts: boolean): StatRequest[] {
  const p = input.params;
  const viewSpec = { sampleFilter: input.sampleFilter, taxonFilter: input.taxonFilter, rankLevel: p.rankLevel ?? null };
  if (input.plotType === 'metadata-associations') {
    return [{ type: 'associations', viewSpec: { sampleFilter: input.sampleFilter, taxonFilter: null, rankLevel: null }, variables: p.variables ?? [] }];
  }
  if (input.plotType === 'variable-screen') return [{ type: 'screen', viewSpec, options: screenOptionsOf(input, isRawCounts) }];
  if (input.plotType !== 'beta-diversity') return [];
  const distanceMetric = p.distanceMetric ?? 'braycurtis';
  const normalization = validNormalization(distanceNormalizations(distanceMetric, isRawCounts), p.normalization);
  const covariates = p.covariates ?? [];
  const view = p.betaView ?? 'all';
  const requests: StatRequest[] = [];
  // Set by a variable filter of the analysis.
  const only = p.variables ? { variables: p.variables } : {};
  const ordination = { distanceMetric, normalization, nAxes: p.nAxes ?? 3, ...(p.adjustPcoa ? { covariates } : {}) };
  if (view === 'dbrda') {
    const constraints = (p.constrainBy ?? []).filter(c => !covariates.includes(c));
    return constraints.length > 0 ? [{ type: 'dbrda', viewSpec, params: { distanceMetric, normalization, nAxes: p.nAxes ?? 3, constraints, covariates } }] : [];
  }
  if (view !== 'drivers' && view !== 'simper') {
    requests.push({ type: 'ordination', viewSpec, params: ordination });
    // The variables are fitted onto the PCoA the block shows.
    if (view === 'envfit' || ((view === 'all' || view === 'ordination') && (p.fitShow?.length ?? 0) > 0)) requests.push({ type: 'envfit', viewSpec, params: { ...ordination, ...only } });
  }
  if (view === 'all' || view === 'drivers') requests.push({ type: 'permanova', viewSpec, params: { distanceMetric, normalization, covariates, ...only } });
  return requests;
}

/** What a beta diversity analysis can calculate, in the order of the settings. */
export const BETA_STATISTICS: { key: BetaStatistic; label: string; help: string; type: StatRequest['type']; plotType: 'beta-diversity' | 'variable-screen'; betaView?: BetaView }[] = [
  { key: 'pcoa', label: 'PCoA', type: 'ordination', plotType: 'beta-diversity', betaView: 'ordination', help: 'Ordination of the samples. Shown by the PCoA plots, the scree plot and the distance heatmap.' },
  { key: 'permanova', label: 'PERMANOVA', type: 'permanova', plotType: 'beta-diversity', betaView: 'drivers', help: 'Every variable tested on its own against the composition (adonis2). Shown by the PERMANOVA table.' },
  { key: 'envfit', label: 'envfit', type: 'envfit', plotType: 'beta-diversity', betaView: 'envfit', help: 'Every variable fitted onto the first two PCoA axes: arrows and centroids with permutation p-values.' },
  { key: 'screen', label: 'Variable screen', type: 'screen', plotType: 'variable-screen', help: 'PERMANOVA and spread per variable, the independent variables, and the number of associated taxa. The slowest part.' },
  { key: 'dbrda', label: 'dbRDA', type: 'dbrda', plotType: 'beta-diversity', betaView: 'dbrda', help: 'Constrained ordination. Needs at least one variable under “Constrain by”.' }
];

export const STAT_NAMES: Record<StatRequest['type'], string> = { ordination: 'PCoA', permanova: 'PERMANOVA', screen: 'Variable screen', dbrda: 'dbRDA', envfit: 'Variable fit (envfit)', associations: 'Metadata associations' };

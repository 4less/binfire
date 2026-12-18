/**
 * The statistics a block shows, as requests to the compute workers. An analysis
 * runs them; the block only reads their results.
 */
import type { BlockInput } from '$lib/store.svelte.js';
import type { StatRequest } from '$lib/compute.js';
import { distanceNormalizations, validNormalization } from '$lib/computations.js';
import type { ScreenOptions } from '$lib/variableScreen.js';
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
    minComplete: (p.minComplete ?? 70) / 100
  };
}

/** What a Beta Diversity or Variable Screen block needs before it can draw. */
export function blockStatRequests(input: BlockInput, isRawCounts: boolean): StatRequest[] {
  const p = input.params;
  const viewSpec = { sampleFilter: input.sampleFilter, taxonFilter: input.taxonFilter, rankLevel: p.rankLevel ?? null };
  if (input.plotType === 'variable-screen') return [{ type: 'screen', viewSpec, options: screenOptionsOf(input, isRawCounts) }];
  if (input.plotType !== 'beta-diversity') return [];
  const distanceMetric = p.distanceMetric ?? 'braycurtis';
  const normalization = validNormalization(distanceNormalizations(distanceMetric, isRawCounts), p.normalization);
  const covariates = p.covariates ?? [];
  const view = p.betaView ?? 'all';
  const requests: StatRequest[] = [];
  if (view !== 'drivers' && view !== 'simper') {
    requests.push({ type: 'ordination', viewSpec, params: { distanceMetric, normalization, nAxes: p.nAxes ?? 3, ...(p.adjustPcoa ? { covariates } : {}) } });
  }
  if (view === 'all' || view === 'drivers') requests.push({ type: 'permanova', viewSpec, params: { distanceMetric, normalization, covariates } });
  return requests;
}

export const STAT_NAMES: Record<StatRequest['type'], string> = { ordination: 'PCoA', permanova: 'PERMANOVA', screen: 'Variable screen' };

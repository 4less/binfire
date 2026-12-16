/** Names and plain-language descriptions of the differential-abundance methods. */
import type { DAMethod, DifferentialAbundance, DifferentialAbundanceRun } from '$lib/types.js';

export const DA_METHODS: Record<DAMethod, { label: string; short: string; prepares: string }> = {
  'rel-rank': {
    label: 'Rank test on relative abundance', short: 'Rank · rel.',
    prepares: 'relative abundances (each sample scaled to 100%)'
  },
  'clr-rank': {
    label: 'Rank test on CLR', short: 'Rank · CLR',
    prepares: 'centred log-ratios (zeros replaced by half the smallest non-zero value in the table)'
  },
  'rel-lm': {
    label: 'Linear model on log abundance', short: 'LM · log',
    prepares: 'log2 relative abundances (zeros replaced by half the taxon’s smallest non-zero value)'
  },
  'clr-lm': {
    label: 'Linear model on CLR', short: 'LM · CLR',
    prepares: 'centred log-ratios (zeros replaced by half the smallest non-zero value in the table)'
  },
  presence: {
    label: 'Presence / absence (logistic)', short: 'Presence',
    prepares: 'presence or absence of the taxon'
  }
};

export const DA_METHOD_KEYS = Object.keys(DA_METHODS) as DAMethod[];

/** Methods of a newly added block: both scales, each with a rank test and a model. */
export const DEFAULT_DA_METHODS: DAMethod[] = ['rel-rank', 'clr-rank', 'rel-lm', 'clr-lm'];

/** Methods of a block; reports from before the choice existed used the CLR rank test. */
export const blockMethods = (chosen: DAMethod[] | undefined): DAMethod[] =>
  chosen ? DA_METHOD_KEYS.filter(m => chosen.includes(m)) : ['clr-rank'];

const TEST_NAMES: Record<NonNullable<DifferentialAbundance['test']>, string> = {
  wilcoxon: 'Wilcoxon rank-sum test',
  'kruskal-wallis': 'Kruskal–Wallis test, with Wilcoxon rank-sum tests for pairs of groups',
  spearman: 'Spearman correlation',
  'rank-model': 'linear model (F test) on the ranks',
  'linear-model': 'linear model (F test)',
  logistic: 'logistic regression (likelihood-ratio test)'
};

/** Methods paragraph for a finished run, worded so it can go into a manuscript. */
export function describeRun(run: DifferentialAbundanceRun): string {
  const results = run.ranks.flatMap(r => r.results).filter(r => r.test);
  const first = results[0];
  if (!first) return '';
  const perMethod = run.methods.flatMap(m => {
    const r = results.find(x => x.method === m);
    return r ? [`${TEST_NAMES[r.test!]} ${r.test === 'rank-model' ? 'of' : 'on'} ${DA_METHODS[m].prepares}`] : [];
  });
  const ranks = run.ranks.map(r => r.rankLabel).join(', ');
  const prevalence = run.minPrevalence > 0
    ? ` Only taxa present in at least ${Math.round(run.minPrevalence * 100)}% of the tested samples were included.`
    : '';
  const adjusted = run.covariates.length ? `, adjusted for ${run.covariates.join(', ')}` : ', without adjustment for other variables';
  return `Taxa were aggregated to ${ranks} and each taxon was tested separately for an association with ${run.groupBy}${adjusted} ` +
    `(${first.nTested} samples).${prevalence} ${perMethod.length > 1 ? 'Methods' : 'Method'}: ${perMethod.join('; ')}. ` +
    `P-values were corrected for multiple testing with the Benjamini–Hochberg procedure across taxa, separately for each rank${perMethod.length > 1 ? ' and method' : ''}${first.groups.length > 2 ? ' and pair of groups' : ''}. ` +
    `Taxa with q < 0.05 were considered significant.`;
}

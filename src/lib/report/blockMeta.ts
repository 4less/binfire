/** Static metadata for report blocks: labels, icons, and per-plot-type capabilities. */
import type { PlotType } from '$lib/types.js';

export interface PlotTypeMeta {
  type: PlotType;
  label: string;
  icon: string;
  desc: string;
  /** Param panel features this plot type exposes. */
  rank: boolean;
  groupBy: boolean;
  metrics: boolean;
  distance: boolean;
  topN: boolean;
  /** Exposes a focus-taxon selector + "summarize other" toggle. */
  focus: boolean;
  /** Exposes a bar-vs-box display toggle (+ "sort by group" for the barplot). */
  chartStyle?: boolean;
  /** Exposes the single-taxon picker + abundance display options (violin/log/exclude-absent). */
  abundance?: boolean;
  /** Differential-abundance module: multi-rank picker + run-to-queue, no live plot. */
  da?: boolean;
  /** Custom plot: ggplot-style geom + aesthetic mapping panel. */
  custom?: boolean;
  /** Can be split into panels by metadata variables (the custom plot has its own picker). */
  facet?: boolean;
  /** Screens all metadata variables at once; tables only. */
  screen?: boolean;
  /** Metadata variables against each other. */
  assoc?: boolean;
  /** Data Table: a sortable/filterable table over the dataset's per-sample feature columns. */
  dataTable?: boolean;
}

export const PLOT_TYPES: PlotTypeMeta[] = [
  {
    type: 'sequencing-depth',
    label: 'Sequencing Depth',
    icon: 'bar_chart',
    desc: 'Total reads per sample, from the counts or a metadata column.',
    rank: false, groupBy: false, metrics: false, distance: false, topN: false, focus: false, facet: true
  },
  {
    type: 'observed-taxa',
    label: 'Observed Taxa',
    icon: 'insights',
    desc: 'Number of taxa with at least one read per sample.',
    rank: true, groupBy: true, metrics: false, distance: false, topN: false, focus: false, chartStyle: true, facet: true
  },
  {
    type: 'taxonomic-barplot',
    label: 'Taxonomic Composition',
    icon: 'stacked_bar_chart',
    desc: 'Stacked relative-abundance bars at a chosen rank.',
    rank: true, groupBy: true, metrics: false, distance: false, topN: true, focus: true, facet: true
  },
  {
    type: 'alpha-diversity',
    label: 'Alpha Diversity',
    icon: 'query_stats',
    desc: 'Within-sample diversity metrics, optionally grouped.',
    rank: true, groupBy: true, metrics: true, distance: false, topN: false, focus: false, facet: true
  },
  {
    type: 'beta-diversity',
    label: 'Beta Diversity',
    icon: 'scatter_plot',
    desc: 'Differences between samples: PCoA, PERMANOVA and SIMPER.',
    rank: true, groupBy: true, metrics: false, distance: true, topN: false, focus: false, facet: true
  },
  {
    type: 'abundance-plot',
    label: 'Abundance Plot',
    icon: 'candlestick_chart',
    desc: 'Abundance of a single taxon across groups, or against a numeric variable.',
    rank: true, groupBy: true, metrics: false, distance: false, topN: false, focus: false, abundance: true, facet: true
  },
  {
    type: 'differential-abundance',
    label: 'Differential Abundance',
    icon: 'science',
    desc: 'Test every taxon against a variable at one or more ranks with several methods side by side, optionally adjusted for other variables.',
    rank: false, groupBy: false, metrics: false, distance: false, topN: false, focus: false, da: true
  },
  {
    type: 'variable-screen',
    label: 'Variable Screen',
    icon: 'checklist',
    desc: 'Which metadata variables relate to composition: variance explained, independent variables, and number of associated taxa.',
    rank: true, groupBy: false, metrics: false, distance: false, topN: false, focus: false, screen: true
  },
  {
    type: 'metadata-associations',
    label: 'Metadata Associations',
    icon: 'hub',
    desc: 'Which metadata variables are related to each other: every pair tested, shown as a clustered heatmap with groups of redundant variables.',
    rank: false, groupBy: false, metrics: false, distance: false, topN: false, focus: false, assoc: true
  },
  {
    type: 'custom',
    label: 'Custom Plot',
    icon: 'tune',
    desc: 'Build a plot from metadata, diversity and taxon abundances, e.g. a scatter plot of a taxon against a numeric variable (ggplot-style).',
    rank: false, groupBy: false, metrics: false, distance: false, topN: false, focus: false, custom: true
  },
  {
    type: 'data-table',
    label: 'Data Table',
    icon: 'table_rows',
    desc: 'Tabulate the dataset per sample: pick columns, filter and sort rows, select and export.',
    rank: false, groupBy: false, metrics: false, distance: false, topN: false, focus: false, dataTable: true
  }
];

export const PLOT_META: Record<PlotType, PlotTypeMeta> = Object.fromEntries(
  PLOT_TYPES.map(p => [p.type, p])
) as Record<PlotType, PlotTypeMeta>;

export const NORMALIZATION_LABELS: Record<string, string> = {
  none: 'None (raw counts)',
  rarefaction: 'Rarefaction',
  relative: 'Relative Abundance',
  clr: 'CLR'
};

export const DISTANCE_LABELS: Record<string, string> = {
  braycurtis: 'Bray-Curtis',
  jaccard: 'Jaccard (binary)',
  aitchison: 'Aitchison (CLR)'
};

/** What each distance compares. Shown under the picker. */
export const DISTANCE_HINTS: Record<string, string> = {
  braycurtis: 'Bray-Curtis dissimilarity. Compares how much there is of each taxon. Abundant taxa count most.',
  jaccard: 'Jaccard distance. Compares only which taxa are present. Rare taxa count as much as common ones.',
  aitchison: 'Aitchison distance (Euclidean on CLR). Compares ratios between taxa. Large relative changes count most, also in less abundant taxa.'
};

/** Labels for the beta-diversity sub-plots (the "pull apart" views). */
export const BETA_VIEW_LABELS: Record<string, string> = {
  all: 'All views',
  ordination: 'PCoA (2D)',
  drivers: 'Metadata drivers (PERMANOVA)',
  simper: 'Taxa contributions (SIMPER)',
  ordination3d: 'PCoA (3D)',
  scree: 'Scree plot',
  heatmap: 'Distance heatmap',
  dbrda: 'Constrained ordination (dbRDA)',
  envfit: 'Variables on the PCoA (envfit)'
};

export const ALPHA_METRIC_LABELS: Record<string, string> = {
  shannon: "Shannon H'",
  simpson: 'Simpson 1-D',
  observed: 'Observed Richness',
  chao1: 'Chao1'
};

/** What each normalization does to the alpha-diversity metrics. Shown under the picker. */
export const ALPHA_NORMALIZATION_EFFECTS: Record<string, string> = {
  none: 'Metrics are computed on the values exactly as loaded.',
  rarefaction:
    'Each sample is randomly subsampled to the smallest library size to equalize sequencing depth. Affects every metric — most strongly Observed richness and Chao1; Shannon and Simpson shift as rare taxa drop out.'
};

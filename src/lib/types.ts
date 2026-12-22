/** Core data extracted from phyloseq object (or CSV import) */
export interface PhyloseqData {
  /** OTU/ASV table: rows = taxa, cols = samples. Row-major Float64Array for perf. */
  otuMatrix: Float64Array;
  nTaxa: number;
  nSamples: number;
  sampleNames: string[];
  taxaNames: string[];
  /** Taxonomic ranks per taxon. Keys come from `ranks` (e.g. Domain..Strain or Kingdom..Species). */
  taxonomy: TaxonomyRow[];
  /** Tax-table rank column names in hierarchical order (e.g. ['Domain','Phylum',...,'Strain']). */
  ranks: string[];
  /** Sample metadata. Keys = column names, values = string | number */
  sampleData: SampleMetadata[];
  /** Are read counts integers (16S/WGS) or normalized? */
  isRawCounts: boolean;
}

/** The samples of a (filtered) dataset without its abundances: all the page itself needs to draw a block. */
export type SampleView = Pick<PhyloseqData, 'nTaxa' | 'nSamples' | 'sampleNames' | 'sampleData' | 'isRawCounts'>;

export interface TaxonomyRow {
  Kingdom?: string;
  Phylum?: string;
  Class?: string;
  Order?: string;
  Family?: string;
  Genus?: string;
  Species?: string;
  [key: string]: string | undefined;
}

export type SampleMetadata = Record<string, string | number>;

/** How a metadata column is treated; `text` means categorical. */
export type ColumnType = 'numeric' | 'logical' | 'text';

/** Computed quality metrics per sample */
export interface SampleQCMetrics {
  sampleName: string;
  totalReads: number;
  nObservedTaxa: number;
  meanReadPerTaxon: number;
  /** Proportion of reads attributed to top taxon */
  dominance: number;
}

/**
 * A way of testing taxa: how abundances are prepared (CLR, relative abundance,
 * presence/absence) combined with the kind of test.
 */
export type DAMethod = 'clr-rank' | 'rel-rank' | 'clr-lm' | 'rel-lm' | 'presence';

/** What a differential-abundance request tests, and how. */
export interface DAOptions {
  groupBy: string;
  methods: DAMethod[];
  /** Metadata columns to adjust for. */
  covariates: string[];
  /** Only test taxa present in at least this fraction (0–1) of the tested samples. */
  minPrevalence: number;
}

/** One pairwise (group-vs-group) contrast for a taxon. */
export interface PairwiseComparison {
  groupA: string;
  groupB: string;
  /** Test statistic (U for the Wilcoxon test). */
  statistic: number;
  /** Effect, group B relative to group A; its scale is the result's `effectLabel`. */
  effectSize: number;
  /** Group with the higher abundance. */
  direction: string;
  pValue: number;
  /** Benjamini-Hochberg FDR across taxa, within this contrast. */
  qValue: number;
}

/** Differential-abundance test result for a single taxon. */
export interface TaxonDA {
  taxon: string;
  /** Median per group on the method's scale (presence/absence: share of samples with the taxon). */
  groupMedians: Record<string, number>;
  /** Fraction of tested samples (0–1) where the taxon is present (abundance > 0). */
  prevalence: number;
  /** Overall test statistic; for a numeric variable the effect itself (e.g. Spearman's ρ). */
  omnibusStatistic: number;
  /** Omnibus two-sided p-value. */
  omnibusP: number;
  /** Omnibus Benjamini-Hochberg FDR across taxa. */
  omnibusQ: number;
  /** All pairwise contrasts (one entry for 2 groups; every pair for 3+; none for a numeric variable). */
  pairwise: PairwiseComparison[];
}

/** Differential-abundance result of one method across all taxa, for one variable. */
export interface DifferentialAbundance {
  method: DAMethod;
  /** Test used, or null when it could not run (see `note`). */
  test: 'wilcoxon' | 'kruskal-wallis' | 'spearman' | 'rank-model' | 'linear-model' | 'logistic' | null;
  /** The variable is numeric: taxa are tested for a trend, without groups. */
  numeric: boolean;
  /** What the effect sizes measure. */
  effectLabel: string;
  /** Samples in the test. */
  nTested?: number;
  /** Group labels in the order tested. */
  groups: string[];
  byTaxon: Map<string, TaxonDA>;
  /** Set when the test could not run (too few groups/samples). */
  note: string | null;
  /** Left out of the test: samples without a value or without an adjustment variable, and groups with fewer than two samples. */
  excluded?: { group: string; n: number; reason: 'missing' | 'too-small' | 'no-covariate' }[];
  /** Taxa skipped because too few samples contain them. */
  nRare?: number;
}

/** Differential abundance computed at one taxonomic rank. */
export interface RankDAResult {
  /** Rank aggregated to before testing; null = leaf/OTU level. */
  rank: RankLevel;
  /** Display label for the rank ("Genus", "OTU / ASV", …). */
  rankLabel: string;
  /** One result per selected method, in the same order for every rank. */
  results: DifferentialAbundance[];
}

/**
 * A completed differential-abundance run of one analysis: the test across every
 * selected rank, plus the input snapshot it was computed from (to flag staleness).
 */
export interface DifferentialAbundanceRun extends DAOptions {
  ranks: RankDAResult[];
  computedAt: number;
  /** `blockInputKey` at compute time — when the live params drift from this, the run is stale. */
  inputKey: string;
}

/** A long-running compute job tracked for the global activity indicator. */
export interface RunningTask {
  id: string;
  /** Analysis being run (so its blocks can show a spinner). */
  analysisId: string;
  label: string;
  /** Sub-steps completed / total (e.g. ranks processed). */
  done: number;
  total: number;
}

/** Alpha diversity results per sample */
export interface AlphaDiversityResult {
  sampleName: string;
  shannon: number;
  simpson: number;
  observed: number;
  chao1: number;
  evenness: number;
}

/** Distance matrix (lower triangle, row-major) */
export interface DistanceMatrix {
  sampleNames: string[];
  /** Full n×n matrix as Float64Array */
  values: Float64Array;
  n: number;
}

/** PCoA result */
export interface PCoAResult {
  /** n×k matrix: n samples × k axes. Row-major. */
  coordinates: Float64Array;
  nSamples: number;
  nAxes: number;
  /** Each axis' share of the total variation (its eigenvalue over the sum of all, as in ape::pcoa) */
  varianceExplained: number[];
  /** Names of the axes when they are not principal coordinates, e.g. dbRDA1, dbRDA2, MDS1. */
  axisNames?: string[];
  /** Set when the effect of metadata columns was removed; `varianceExplained` is then a share of what is left. */
  adjusted?: {
    covariates: string[];
    /** Share of the total variation that was removed. */
    removed: number;
    /** Positions in the view of the samples used: those with a value for every covariate. */
    samples: number[];
  };
}

/** One metadata variable's single-term PERMANOVA against the distance matrix. */
export interface MetadataAssociation {
  variable: string;
  /** Fitted as a factor (categorical) or a linear covariate (numeric). */
  kind: 'categorical' | 'numeric';
  /** Samples with a non-missing value (the test runs on these only). */
  n: number;
  /** Number of groups for a categorical variable; null for numeric. */
  levels: number | null;
  df: number;
  /** Share of total distance variation explained (SS_model / SS_total). */
  r2: number;
  /**
   * R² corrected for the number of groups and samples (Ezekiel):
   * 1 − (1 − R²)(n − 1)/(n − 1 − df). Comparable across variables; raw R² is
   * not, because it grows by chance with more groups and fewer samples.
   * Around zero (or negative) = nothing beyond chance.
   */
  adjR2: number;
  fStat: number;
  /** Permutation p-value. */
  pValue: number;
  /** Benjamini–Hochberg FDR across the tested variables. */
  qValue: number;
}

/** A metadata variable fitted onto the axes of an ordination (`vegan::envfit`). */
export interface EnvfitRow {
  variable: string;
  kind: 'categorical' | 'numeric';
  n: number;
  /** How much of the variable (numeric) or of the spread of the points (groups) the axes account for. */
  r2: number;
  pValue: number;
  qValue: number;
  /** Numeric: direction of the arrow, length 1; draw it scaled by √r². */
  direction?: number[];
  /** Groups: mean position of each. */
  centroids?: { level: string; at: number[] }[];
}

export interface EnvfitResult {
  /** Number of axes the variables were fitted onto (the first ones). */
  axes: number;
  permutations: number;
  /** Strongest first. */
  rows: EnvfitRow[];
  skipped: { variable: string; reason: string }[];
}

/** Constrained ordination: `dbrda(dist ~ constraints + Condition(covariates))`. */
export interface DbrdaResult {
  /** Sample positions: the constrained axes first, then axes of what is left. */
  pcoaResult: PCoAResult;
  constraints: string[];
  covariates: string[];
  n: number;
  /** Shares of the total variation: explained by the constraints, and removed by the covariates. */
  constrained: number;
  conditioned: number;
  constrainedAxes: number;
  df: number;
  dfResidual: number;
  fStat: number;
  pValue: number;
  adjR2: number;
  permutations: number;
  /** Numeric constraints: correlation with each constrained axis. */
  arrows: { variable: string; direction: number[] }[];
  /** Groups of categorical constraints: their fitted position. */
  centroids: { variable: string; level: string; at: number[] }[];
  /** Each constraint tested after all others (by margin); empty for a single constraint. */
  terms: { variable: string; df: number; r2: number; fStat: number; pValue: number }[];
}

export interface PermanovaResult {
  /** Permutations used per variable. */
  permutations: number;
  /** Variables every test was adjusted for (a covariate's own test uses only the others). */
  covariates?: string[];
  /** Tested variables, sorted by adjusted R² (highest first). */
  rows: MetadataAssociation[];
  /** Variables that could not be tested, with the reason. */
  skipped: { variable: string; reason: string }[];
}

/** One taxon's share of the Bray-Curtis dissimilarity between two groups (SIMPER). */
export interface SimperRow {
  taxon: string;
  /** Average contribution to the between-group dissimilarity (0–1 scale). */
  average: number;
  /** Contribution as a percentage of the overall dissimilarity. */
  percent: number;
  /** Running total of `percent` in order of contribution. */
  cumulative: number;
  /** Standard deviation of the contribution across sample pairs. */
  sd: number;
  /** average / sd — high = contributes consistently across pairs. */
  ratio: number | null;
  /** Mean abundance in each group (on the scale the distances were computed on). */
  meanA: number;
  meanB: number;
  /** Group with the higher mean abundance. */
  higherIn: string;
  /** Wilcoxon rank-sum test of the taxon between the two groups. */
  pValue: number | null;
  /** p corrected over all contributing taxa (Benjamini-Hochberg). */
  qValue: number | null;
}

export interface SimperResult {
  groupA: string;
  groupB: string;
  nA: number;
  nB: number;
  /** Between-group sample pairs averaged over (a random subset when there are very many). */
  pairsUsed: number;
  pairsTotal: number;
  /** Average Bray-Curtis dissimilarity between the two groups (0–1). */
  overall: number;
  /** Taxa with a non-zero contribution (rows may be capped to the top ones). */
  nTaxaContributing: number;
  rows: SimperRow[];
}

/** Module types shown in the main analysis page sidebar */
export type ModuleId = 'qc' | 'alpha' | 'beta';

/** Sidebar module configuration (main analysis page) */
export interface ModuleConfig {
  id: ModuleId;
  label: string;
  icon: string;
  enabled: boolean;
  order: number;
}

// ─── Report builder: blocks & filters ──────────────────────────────────────

/**
 * Taxonomic rank to aggregate to — a tax_table column name, or `null` for no
 * aggregation (leaf/OTU level). Rank names are data-driven (e.g. MetaPhlAn uses
 * Domain..Strain; 16S often uses Kingdom..Species), so this is a plain string.
 */
export type RankLevel = string | null;

/** Canonical fallback rank order, used when a source provides no tax_table columns (e.g. CSV). */
export const RANK_LEVELS: string[] = [
  'Kingdom', 'Phylum', 'Class', 'Order', 'Family', 'Genus', 'Species'
];

/** A single filter condition: `field op value`. */
export interface FilterCondition {
  /** Metadata column (sample filter) or taxonomy rank (taxon filter). */
  field: string;
  op: 'eq' | 'neq' | 'in' | 'nin' | 'gt' | 'gte' | 'lt' | 'lte';
  value: string | number | string[];
}

/** Named, saved filter over samples (metadata) or taxa (taxonomy). */
export interface SavedFilter {
  id: string;
  name: string;
  conditions: FilterCondition[];
  /** How conditions combine. */
  combine: 'and' | 'or';
}
/** A named choice of metadata variables for the analyses that look at every variable. */
export interface VariableFilter {
  id: string;
  name: string;
  /** Use only the listed variables, or all but the listed ones. */
  mode: 'include' | 'exclude';
  variables: string[];
}
export type SampleFilter = SavedFilter;
export type TaxonFilter = SavedFilter;

interface AnalysisBase {
  id: string;
  /** Given by the user; empty = described by its settings. */
  name: string;
  sampleFilter: string | null;
  taxonFilter: string | null;
  /** Which metadata variables are looked at, where an analysis looks at all of them; none = all. */
  variableFilter?: string | null;
}

/** A comparison of samples, shown by Beta Diversity and Variable Screen blocks. */
/** What a beta diversity analysis can calculate. */
export type BetaStatistic = 'pcoa' | 'permanova' | 'envfit' | 'screen' | 'dbrda';

export interface CompareAnalysis extends AnalysisBase {
  kind: 'compare';
  /** What "Run statistics" calculates, besides what the blocks in the report show. Not set = everything while no block shows the analysis. */
  statistics?: BetaStatistic[];
  /** Metadata columns to adjust for. */
  covariates: string[];
  /** Ranks that blocks can show; '' = OTU / ASV. Each block shows one. */
  ranks: string[];
  /** Distances that blocks can show. Each block shows one. */
  distances: ('braycurtis' | 'jaccard' | 'aitchison')[];
  normalization: NormalizationMethod;
  /** Also remove the effect of the covariates from the PCoA. */
  adjustPcoa: boolean;
  /** Variables whose effect the constrained ordination (dbRDA) shows. */
  constrainBy?: string[];
  /** Variable screen: test and prevalence filter for single taxa, and samples to keep for the independent variables. */
  screenMethod: DAMethod;
  minPrevalence: number;
  minComplete: number;
}

/** A test of every taxon against one variable, shown by Differential Abundance and Abundance Plot blocks. Runs on request. */
export interface TaxaAnalysis extends AnalysisBase {
  kind: 'taxa';
  /** Metadata column the taxa are tested against. */
  variable: string | null;
  /** Metadata columns to adjust for. */
  covariates: string[];
  /** Ranks tested independently; an empty string is the leaf/OTU level. */
  ranks: string[];
  methods: DAMethod[];
  /** Percentage of samples a taxon has to be present in. */
  minPrevalence: number;
}

/** Diversity within samples, shown by Alpha Diversity blocks, which pick the metric. */
export interface AlphaAnalysis extends AnalysisBase {
  kind: 'alpha';
  /** Ranks that blocks can show; '' = OTU / ASV. Each block shows one. */
  ranks: string[];
  normalization: NormalizationMethod;
}

/** Statistics settings that blocks refer to by id (see analyses.ts). */
/** How metadata variables relate to each other, shown by Metadata Associations blocks. */
export interface MetadataAnalysis extends AnalysisBase {
  kind: 'metadata';
  /** Unused: metadata has no ranks. Kept so that every analysis has the field. */
  ranks: string[];
}

export type Analysis = CompareAnalysis | TaxaAnalysis | AlphaAnalysis | MetadataAnalysis;

/** Every pair of metadata variables tested against each other, and the variables clustered by it. */
export interface AssociationsResult {
  variables: string[];
  kinds: ('numeric' | 'categorical')[];
  /** Tested pairs; `a` < `b` are positions in `variables`. */
  pairs: { a: number; b: number; n: number; strength: number; pValue: number; qValue: number; test: string }[];
  /** Average-linkage clustering on 1 − strength, as `hclust` gives it: two parts (negative = −(variable + 1), positive = number of an earlier merge) and the height. */
  merge: [number, number, number][];
  /** The variables in the order of the tree. */
  order: number[];
  skipped: { variable: string; reason: string }[];
}

export type BlockKind = 'text' | 'plot' | 'table';

/** Plot module a Plot block can render. */
export type PlotType =
  | 'sequencing-depth'
  | 'observed-taxa'
  | 'taxonomic-barplot'
  | 'alpha-diversity'
  | 'beta-diversity'
  | 'abundance-plot'
  | 'differential-abundance'
  | 'variable-screen'
  | 'metadata-associations'
  | 'custom'
  | 'data-table';

/** Custom-plot geoms (ggplot2 grammar). */
export type Geom = 'point' | 'line' | 'boxplot' | 'violin' | 'density' | 'bar' | 'col';

/** How geom_col turns several values at one X position into a bar. */
export type BarStat = 'sum' | 'mean' | 'median';
/** Bars of several fill groups: on top of each other, side by side, or as shares of 100%. */
export type BarPosition = 'stack' | 'dodge' | 'fill';
export type BarOrder = 'name' | 'height';

/** Axis scale transform (ggplot: scale_*_log10 / scale_*_reverse). */
export type AxisTransform = 'linear' | 'log' | 'reverse';

/** Where the legend sits (bottom by default so it clears the plot toolbar). */
export type LegendPos = 'bottom' | 'right' | 'top' | 'hidden';

/** Where Plotly's own toolbar (zoom / pan / download…) sits relative to the chart. */
export type ModebarPos = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'above' | 'hidden';

/**
 * Per-block appearance settings (the ggplot `theme()` of a block). Every key is
 * optional; unset = the plot's own default. Applied on top of the finished
 * Plotly figure, so they work for every plot type.
 */
export interface PlotStyle {
  /** X tick label angle in degrees (0 = horizontal, -45 = slanted, -90 = vertical). */
  xTickAngle?: number;
  /** Hide x tick labels entirely (e.g. hundreds of sample names). */
  hideXLabels?: boolean;
  /** Truncate x tick labels and legend entries to this many characters. */
  labelMax?: number;
  /** Base font size in px for tick labels and legend (axis titles are +1). */
  fontSize?: number;
  /** Show gridlines. */
  showGrid?: boolean;
  /** Categorical colour palette key (see PALETTES in plotTheme). */
  palette?: string;
  /** Axis title overrides. */
  xTitle?: string;
  yTitle?: string;
}

/**
 * Rename the values of a metadata column (e.g. long questionnaire answers →
 * short labels). Applied to the dataset itself, so every plot, filter and test
 * sees the new values. With `target` set the result goes into a new column and
 * the source column is left untouched.
 */
export interface ValueRecode {
  id: string;
  column: string;
  /** New column name; empty/undefined = replace values in `column`. */
  target?: string;
  /** Original value (as text) → new value. Unlisted / empty entries keep the original. */
  map: Record<string, string>;
}

/**
 * Which sub-plot a beta-diversity block shows. `all` renders every view stacked
 * (default); the others isolate one view so a composite block can be "pulled
 * apart" into separate, independently-placeable blocks.
 */
export type BetaView = 'all' | 'ordination' | 'drivers' | 'simper' | 'ordination3d' | 'scree' | 'heatmap' | 'dbrda' | 'envfit';

/** Scale of taxon abundances used as custom-plot variables. `raw` = the values as loaded. */
export type TaxonScale = 'relative' | 'clr' | 'raw';

/** Custom-plot aesthetic mapping: each aesthetic → a dataset field key (or null). */
export interface PlotAes {
  x?: string | null;
  y?: string | null;
  color?: string | null;
  fill?: string | null;
  shape?: string | null;
  size?: string | null;
  group?: string | null;
}

/** Several numeric columns stacked into one value column plus one that names the source (tidyr's pivot_longer). */
export interface ColumnCombination {
  columns: string[];
  /** Names shown for the two new variables; empty = derived from the columns. */
  valueName?: string;
  labelName?: string;
}

/** Per-block plot parameters. Only the keys relevant to `plotType` are used. */
export interface PlotParams {
  /** Id of the analysis that holds the statistics settings. Null for an abundance plot without a test. */
  analysis?: string | null;
  /** Metadata column for grouping / coloring. */
  groupBy?: string | null;
  /** Taxonomic rank to aggregate to before computing. */
  rankLevel?: RankLevel;
  /**
   * Differential abundance: one or more ranks to test at. Each is aggregated and
   * tested independently. An empty string denotes the leaf/OTU level.
   */
  ranks?: string[];
  /** Differential abundance: methods to run and compare (default: CLR + rank test only). */
  daMethods?: DAMethod[];
  /** Differential abundance: skip taxa present in less than this percentage of samples. */
  minPrevalence?: number;
  /** Variable screen: percentage of samples the selection of independent variables has to keep. */
  minComplete?: number;
  /** Differential abundance and PERMANOVA: metadata columns to adjust for. */
  covariates?: string[];
  normalization?: NormalizationMethod;
  /** Alpha only. */
  metrics?: ('shannon' | 'simpson' | 'observed' | 'chao1')[];
  /** Beta only. */
  distanceMetric?: 'braycurtis' | 'jaccard' | 'aitchison';
  ordinationMethod?: 'pcoa' | 'nmds' | 'tsne';
  nAxes?: number;
  /** Beta only: which sub-plot to show (default 'all' = every view stacked). */
  betaView?: BetaView;
  /** From the analysis' variable filter: the metadata variables looked at (unset = all). */
  variables?: string[];
  /** Metadata associations: variables at least this strongly related (0 to 1) form a group. */
  cutoff?: number;
  /** Metadata associations: pairs with q ≥ 0.05 are drawn in grey, or left out of heatmap and table; unset = shown like the others. */
  notSignificant?: 'grey' | 'remove';
  /** Beta diversity: variables whose fit (envfit) is drawn onto the PCoA as arrows and centroids. */
  fitShow?: string[];
  /** From the analysis: variables the dbRDA is constrained by. */
  constrainBy?: string[];
  /** Taxonomic barplot: number of top taxa to show before collapsing to "Other". */
  topN?: number;
  /** Taxonomic barplot: names (at the current rank) of taxa to highlight at the base of each bar. */
  focusTaxa?: string[];
  /** Taxonomic barplot: collapse every non-focus taxon into a single grey "Other" bar. */
  summarizeOther?: boolean;
  /** Observed-taxa: render as one bar per sample, or a box per group. */
  chartStyle?: 'bar' | 'box';
  /** Observed-taxa barplot: cluster bars from the same group together. */
  sortByGroup?: boolean;
  /** Abundance plot: the single taxon (at the current rank) to compare across groups. */
  taxon?: string | null;
  /** Abundance plot: overlay a violin behind the box + points. */
  showViolin?: boolean;
  /** Abundance plot: log10 y-axis (zeros replaced by a pseudocount). */
  logScale?: boolean;
  /** Abundance plot: drop samples where the taxon is absent (no pseudocount). */
  excludeAbsent?: boolean;
  /** Abundance plot in reports from before version 3: whether it ran a test of its own. */
  diffAbundance?: boolean;
  /** Custom plot: chosen geom (ggplot-style). */
  geom?: Geom;
  /** Custom plot, bars: what a bar's height is, how groups are placed, and the order along X. */
  barStat?: BarStat;
  barPosition?: BarPosition;
  barOrder?: BarOrder;
  /** Sequencing depth: numeric metadata column with the total reads (default: sums of the abundance table). */
  readsColumn?: string | null;
  /** Custom plot: aesthetic → field mapping. */
  aes?: PlotAes;
  /** Custom plot: Y-axis scale transform. */
  yTrans?: AxisTransform;
  /** Custom plot: X-axis scale transform, for a numeric X of points and lines. */
  xTrans?: AxisTransform;
  /** Custom plot: taxa (at `rankLevel`) whose abundance can be mapped to an aesthetic. */
  taxa?: string[];
  /** Custom plot: scale of those abundances (default: relative). */
  taxonScale?: TaxonScale;
  /** Custom plot, points: straight trend line and Spearman correlation of two numeric variables. */
  trendLine?: boolean;
  /** Custom plot: categorical fields to split into panels by, one panel per combination of their values. */
  facetBy?: string[];
  /** Give every panel a Y axis range of its own (default: shared). */
  facetFreeY?: boolean;
  /** Custom plot: columns combined into one variable, for this plot only. */
  combine?: ColumnCombination;
  /** Legend placement. Unset = the plot's own default (custom plot: bottom). */
  legendPos?: LegendPos;
  /** Placement of the Plotly toolbar. Unset = top right, shown on hover. */
  modebarPos?: ModebarPos;
  /** Beta diversity: draw a 95% ellipse around each colour group in the 2D ordination. */
  ellipses?: boolean;
  /** Samples marked in the plot with the box or lasso tool. */
  selection?: string[];
  /** The marked samples were compared with the others, so the table is shown again on opening. */
  selectionCompared?: boolean;
  /** Beta diversity: also remove the effect of `covariates` from the PCoA. */
  adjustPcoa?: boolean;
  /** Appearance overrides (label angle, font size, palette…). */
  style?: PlotStyle;
  /**
   * Data Table: dataset feature columns (field keys) to display, in order.
   * Undefined or empty = every available column. The Sample column is always shown.
   */
  tableColumns?: string[];
  /** Plot height scale (1 = intrinsic). Set by dragging the plot's bottom edge. */
  plotScale?: number;
  /** Id of a saved sample filter, or null = all samples. */
  sampleFilter?: string | null;
  /** Id of a saved taxon filter, or null = all taxa. */
  taxonFilter?: string | null;
}

export interface TextBlock {
  id: string;
  kind: 'text';
  order: number;
  style: 'heading' | 'body';
  content: string;
  /** Level of a heading (1 = top). A heading owns the blocks up to the next heading of its level or higher. */
  level?: 1 | 2 | 3;
  /** A collapsed heading hides the blocks it owns. */
  collapsed?: boolean;
}

/** The settings of the export window, kept per plot so that the next export starts from them. */
export interface PlotExportSettings {
  name: string;
  format: 'svg' | 'pdf' | 'png' | 'jpg';
  width: number;
  height: number;
  scale: number;
  /** Text size in percent. */
  font: number;
  light: boolean;
  transparent: boolean;
  margin: { l: number | null; r: number | null; t: number | null; b: number | null };
}

export interface PlotBlock {
  id: string;
  kind: 'plot';
  order: number;
  plotType: PlotType;
  /** Given by the user; shown before the name of the plot type. Empty = only the type. */
  title?: string;
  params: PlotParams;
  /** How each plot of the block was last exported, by its position in the block. */
  exports?: Record<number, PlotExportSettings>;
  /** Recompute live on every change (default). When false, only on a manual Apply. */
  autoApply?: boolean;
}

export interface TableBlock {
  id: string;
  kind: 'table';
  order: number;
  tableType: 'top-taxa' | 'sample-metadata' | 'summary-stats';
  params: {
    rankLevel?: RankLevel;
    sampleFilter?: string | null;
    taxonFilter?: string | null;
    topN?: number;
  };
}

export type ReportBlock = TextBlock | PlotBlock | TableBlock;

/** Parameters for normalization */
export type NormalizationMethod = 'none' | 'rarefaction' | 'relative' | 'clr';

/** Alpha diversity parameters */
export interface AlphaParams {
  metrics: ('shannon' | 'simpson' | 'observed' | 'chao1')[];
  groupBy: string | null;
  normalization: NormalizationMethod;
}

/** Beta diversity parameters */
export interface BetaParams {
  distanceMetric: 'braycurtis' | 'jaccard' | 'aitchison';
  ordinationMethod: 'pcoa' | 'nmds' | 'tsne';
  colorBy: string | null;
  normalization: NormalizationMethod;
  nAxes: number;
  /** Metadata columns the PERMANOVA (and optionally the PCoA) adjusts for. */
  covariates?: string[];
  adjustPcoa?: boolean;
}

/** Full persisted report configuration (URL-serializable) */
/** How much space the report leaves in and between blocks. */
export type ReportSpacing = 'tight' | 'normal' | 'roomy';

/** Page layout of the PDF export. */
export interface PdfOptions {
  paper: 'a4' | 'a3' | 'letter';
  landscape: boolean;
  /** Margins in mm. */
  marginX: number;
  marginY: number;
  /** Blocks one after another, one per page, or plots side by side. */
  layout: 'continuous' | 'pages' | 'columns';
  spacing: ReportSpacing;
  theme: 'light' | 'dark';
  /** Sizes in percent of the normal size. */
  textScale: number;
  chartTextScale: number;
  chartHeight: number;
  /** Report title; null or empty = none. */
  title: string | null;
  /** Print sample counts and date at the top. */
  details: boolean;
  pageNumbers: boolean;
}

/** Samples marked in a plot and saved under a name; see sampleSets.ts. */
export interface SampleSet {
  id: string;
  name: string;
  /** Names of the samples in the set. */
  samples: string[];
}

/** Taxa of one rank saved under a name; see sampleSets.ts. */
export interface TaxonSet {
  id: string;
  name: string;
  /** Rank the names belong to; '' = the taxa as loaded (OTU / ASV). */
  rank: string;
  taxa: string[];
}

export interface ReportConfig {
  /** Name of the report: shown above it, and the base of the names of saved files. Missing in older reports. */
  title?: string;
  blocks: ReportBlock[];
  /** Missing in reports saved before version 3, where blocks held these settings. */
  analyses?: Analysis[];
  sampleFilters: SampleFilter[];
  taxonFilters: TaxonFilter[];
  variableFilters?: VariableFilter[];
  sampleSets?: SampleSet[];
  taxonSets?: TaxonSet[];
  /** Metadata value remappings, applied to the dataset in order. */
  recodes?: ValueRecode[];
  /** Column types set by the user, by column name; all other columns are inferred. */
  columnTypes?: Record<string, ColumnType>;
  spacing?: ReportSpacing;
  pdf?: PdfOptions;
  version: number;
}

export type AppStatus = 'idle' | 'loading_webr' | 'parsing' | 'computing' | 'ready' | 'error';

export interface WebRStatus {
  status: AppStatus;
  message: string;
  memoryMB?: number;
}

// ─── Options and results of the statistics that look at every metadata variable ───

/** Options of the PERMANOVA over all metadata variables. */
export interface PermanovaOptions {
  /** Metadata columns to adjust every test for. */
  covariates?: string[];
  /** Variables to test; unset = all. */
  variables?: string[];
  /** Upper bound on permutations per variable (default 999). */
  maxPermutations?: number;
  seed?: number;
  /** Cap on inner-loop operations over all variables; fewer permutations are used beyond it. */
  budget?: number;
  /** Fewest permutations the budget may lead to (default 99). */
  minPermutations?: number;
  /** Stop permuting a variable after this many results at least as extreme as the observed one. */
  stopAfter?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Options of the Variable Screen. */
export interface ScreenOptions {
  distanceMetric: BetaParams['distanceMetric'];
  normalization: BetaParams['normalization'];
  /** Metadata columns to adjust everything but the spread check for. */
  covariates: string[];
  /** Ranks to count associated taxa at; '' = OTU / ASV. */
  ranks: string[];
  method: DAMethod;
  /** Skip taxa present in a smaller share of samples (0–1). */
  minPrevalence: number;
  /** The selection keeps at least this share of samples; variables with too many gaps are left out (0–1). */
  minComplete: number;
  /** Variables to screen; unset = all. */
  variables?: string[];
}

/** Associated taxa of one variable at one rank; null when the variable cannot be tested. */
export type TaxonHits = { significant: number; tested: number } | null;

export interface ScreenRow extends MetadataAssociation {
  /** PERMDISP: do the groups differ in spread? Null for numeric variables and groups below three samples. */
  spread: { fStat: number; pValue: number; qValue: number } | null;
  /** One entry per rank, in the order of `ranks`. */
  hits: TaxonHits[];
}

export interface SelectionStep {
  variable: string;
  df: number;
  /** Adjusted R² of the model up to and including this variable, and what the variable added to it. */
  adjR2: number;
  gain: number;
  fStat: number;
  pValue: number;
}

export interface VariableSelection {
  nSamples: number;
  /** Adjusted R² of the adjustment variables alone. */
  startAdjR2: number;
  /** Adjusted R² with all candidates; null when there are too many for the number of samples. */
  fullAdjR2: number | null;
  steps: SelectionStep[];
  /** Candidates that were not chosen, with what each would still add and the chosen variable it overlaps with most. */
  rest: { variable: string; gain: number; like: string | null }[];
  /** Significant variables that would have cost too many samples because of missing values. */
  incomplete: { variable: string; missing: number }[];
}

export interface VariableScreenResult {
  permutations: number;
  covariates: string[];
  ranks: string[];
  rows: ScreenRow[];
  skipped: { variable: string; reason: string }[];
  /** Null when fewer than two variables are significant on their own. */
  selection: VariableSelection | null;
}

/**
 * Global app state using Svelte 5 runes.
 * Single source of truth for parsed data and the modular report (blocks + filters).
 */
import type {
  PhyloseqData,
  ReportConfig,
  AppStatus,
  ReportBlock,
  TextBlock,
  PlotBlock,
  PlotType,
  PlotParams,
  Analysis,
  TaxaAnalysis,
  BetaView,
  SampleFilter,
  TaxonFilter,
  VariableFilter,
  SampleSet,
  TaxonSet,
  SavedFilter,
  RankLevel,
  RunningTask,
  RankDAResult,
  DifferentialAbundance,
  DifferentialAbundanceRun,
  ValueRecode,
  ColumnType,
  DAOptions,
  ReportSpacing,
  PdfOptions
} from './types.js';
import { visibleUnits } from './report/sections.js';
import { ANALYSIS_KIND, needsAnalysis, analysisParams, describeAlpha, describeSettings, describeTaxaAnalysis, migrateBlocks, newAnalysis, type AnalysisChanges } from './analyses.js';
import { applyRecodes, recodeSourceValues } from './recode.js';
import { applyColumnTypes, type ColumnInfo } from './columnTypes.js';
import { applySampleSets, applyTaxonSets, isSetColumn, setColumn } from './sampleSets.js';

import { collapseToLeafTaxa } from './computations.js';
import { compute, statKey, STOPPED, type StatRequest, type ViewSpec } from './compute.js';
import { blockStatRequests, STAT_NAMES, BETA_STATISTICS } from './report/blockStats.js';
import type { BetaStatistic, CompareAnalysis } from './types.js';
import { DISTANCE_LABELS } from './report/blockMeta.js';
import { HEATMAP_MAX_SAMPLES, type CacheEntry } from './resultCache.js';
import { blockMethods } from './report/daMethods.js';
import { DEFAULT_PDF_OPTIONS } from './report/exportPdf.js';
import { packBundle, unpackBundle, type BundleStats } from './report/bundle.js';

/** The full computation input for a plot block (params + resolved filters). */
export interface BlockInput {
  plotType: PlotType;
  params: PlotParams;
  sampleFilter: SavedFilter | null;
  taxonFilter: SavedFilter | null;
}

let idCounter = 0;
function uid(prefix = 'b'): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${prefix}_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;
}

/** Default params for a freshly-added plot block of a given type. */
function defaultPlotParams(plotType: PlotType): PlotParams {
  const base: PlotParams = { groupBy: null, sampleFilter: null, taxonFilter: null };
  switch (plotType) {
    case 'alpha-diversity':
      return { groupBy: null, metrics: ['shannon'] };
    case 'beta-diversity':
      return { groupBy: null, ordinationMethod: 'pcoa', nAxes: 3 };
    case 'taxonomic-barplot':
      return { ...base, rankLevel: 'Phylum', topN: 9, focusTaxa: [], summarizeOther: false };
    case 'observed-taxa':
      return { ...base, rankLevel: null, chartStyle: 'bar', sortByGroup: false };
    case 'abundance-plot':
      return { ...base, rankLevel: null, taxon: null, showViolin: false, logScale: false, excludeAbsent: false, analysis: null };
    case 'differential-abundance':
      return { topN: 20 };
    case 'variable-screen':
    case 'metadata-associations':
      return {};
    case 'custom':
      return { ...base, geom: 'point', aes: { x: null, y: null, color: null, fill: null, shape: null, size: null, group: null }, yTrans: 'linear', legendPos: 'bottom' };
    case 'data-table':
      return { ...base, tableColumns: undefined };
    case 'sequencing-depth':
    default:
      return base;
  }
}

const DEFAULT_TITLE = 'Analysis Report';

export class AppStore {
  // ─── Status ───────────────────────────────────────────────────────────────
  status = $state<AppStatus>('idle');
  statusMessage = $state('Ready');
  webrReady = $state(false);

  // ─── Data ─────────────────────────────────────────────────────────────────
  /** The dataset every plot reads: the loaded data with value recodes and column types applied. */
  // Raw: only ever replaced as a whole. Deep reactivity would make every value read slow.
  phyloseqData = $state.raw<PhyloseqData | null>(null);
  /** The dataset as loaded, before recodes (what a saved .binfire stores). */
  private rawData: PhyloseqData | null = null;
  fileName = $state<string | null>(null);

  // ─── Report model ───────────────────────────────────────────────────────────
  /** Name of the report, shown above it; saved files are named after it. */
  title = $state(DEFAULT_TITLE);
  blocks = $state<ReportBlock[]>([]);
  /** Statistics settings that blocks refer to. */
  analyses = $state<Analysis[]>([]);
  sampleFilters = $state<SampleFilter[]>([]);
  taxonFilters = $state<TaxonFilter[]>([]);
  variableFilters = $state<VariableFilter[]>([]);
  /** Samples marked in a plot and named; each is the metadata variable `Set: <name>`. */
  sampleSets = $state<SampleSet[]>([]);
  /** Taxa of one rank under a name; each is the taxonomy column `Set: <name>` for taxon filters. */
  taxonSets = $state<TaxonSet[]>([]);
  /** Metadata value remappings, applied to the dataset in order. */
  recodes = $state<ValueRecode[]>([]);
  /** Column types set by the user; columns not listed are inferred from their values. */
  columnTypes = $state<Record<string, ColumnType>>({});
  /** Type in use for every metadata column of the working dataset. */
  columnInfo = $state<ColumnInfo[]>([]);

  /** Space in and between blocks; saved with the report. */
  spacing = $state<ReportSpacing>('normal');
  /** Page layout of the PDF export; saved with the report. */
  pdf = $state<PdfOptions>({ ...DEFAULT_PDF_OPTIONS });

  // ─── Apply mode (per block) ──────────────────────────────────────────────────
  /** Committed input snapshot per plot block (JSON), used when its autoApply is off. */
  appliedInputs = $state<Record<string, string>>({});

  // ─── Compute queue (off-main-thread, submit-to-run) ───────────────────────────
  /** Currently-running compute jobs, surfaced by the global activity indicator. */
  tasks = $state<RunningTask[]>([]);
  /** Last completed run per differential-abundance analysis. */
  daResults = $state.raw<Record<string, DifferentialAbundanceRun>>({});
  /** Monotonic run token per analysis so a superseded run discards its (late) result. */
  private daRunToken: Record<string, number> = {};
  /** Increases whenever statistics were added or dropped, so that what depends on them is looked at again. */
  statsVersion = $state(0);
  /** What went wrong in the last run of an analysis. */
  runErrors = $state<Record<string, string>>({});
  /** The statistic each running analysis is calculating. */
  private running: Record<string, StatRequest | null> = {};

  constructor() {
    compute.onChange = () => { this.statsVersion++; };
  }

  // ─── Derived ──────────────────────────────────────────────────────────────
  get hasData(): boolean {
    return this.phyloseqData !== null;
  }

  /**
   * Whether the loaded matrix holds raw integer counts. False for
   * relative-abundance input, which makes rarefaction and Chao1 invalid.
   * Defaults to true when no data is loaded.
   */
  get isRawCounts(): boolean {
    return this.phyloseqData?.isRawCounts ?? true;
  }

  /** Metadata columns usable for grouping / sample filters (excludes the id column). */
  get metadataColumns(): string[] {
    const data = this.phyloseqData;
    if (!data || data.sampleData.length === 0) return [];
    return Object.keys(data.sampleData[0]).filter(k => k !== 'sample_id');
  }

  /** Taxonomy ranks available for aggregation — the tax_table columns that hold values. */
  get taxonomyRanks(): string[] {
    const data = this.phyloseqData;
    if (!data) return [];
    return data.ranks.filter(r => data.taxonomy.some(row => row[r] != null && row[r] !== ''));
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  setData(data: PhyloseqData, fileName: string) {
    // Collapse multi-rank (redundant per-rank) tables to leaf taxa so abundances
    // aren't multiply-counted across ranks. No-op for already leaf-only data.
    this.rawData = collapseToLeafTaxa(data);
    this.phyloseqData = this.workingData(this.rawData);
    this.fileName = fileName;
    // Differential abundance only runs on request: after a dataset swap keep its
    // tables visible but flagged as outdated, and discard runs still in flight.
    this.daResults = Object.fromEntries(Object.entries(this.daResults).map(([id, run]) => [id, { ...run, inputKey: '' }]));
    for (const id of Object.keys(this.daRunToken)) this.daRunToken[id]++;
    // The compute workers keep their own copy; blocks only ask them for results.
    compute.setData(this.phyloseqData);
    if (this.blocks.length === 0) this.blocks = this.defaultBlocks();
    this.status = 'ready';
    this.statusMessage = `Loaded ${data.nSamples} samples × ${data.nTaxa} taxa`;
  }

  // ─── Apply mode (per block) ──────────────────────────────────────────────────

  /** Resolve a plot block's full computation input (params + filter definitions). */
  blockInput(block: PlotBlock): BlockInput {
    // Marked samples are no input: they change no result and need no Apply.
    const { analysis: id, selection: _marked, selectionCompared: _compared, ...own } = block.params;
    const analysis = this.getAnalysis(id);
    // Only the settings count, not which analysis they come from.
    // A variable filter is passed on as the variables it leaves, so that a changed filter changes the request.
    const variables = analysis ? this.filteredVariables(analysis.variableFilter) : null;
    const params = analysis ? { ...own, ...analysisParams(analysis, block.plotType, own), ...(variables ? { variables } : {}) } : own;
    return {
      plotType: block.plotType,
      params,
      sampleFilter: this.getSampleFilter(params.sampleFilter),
      taxonFilter: this.getTaxonFilter(params.taxonFilter)
    };
  }

  blockInputKey(block: PlotBlock): string {
    return JSON.stringify(this.blockInput(block));
  }

  isAutoApply(block: PlotBlock): boolean {
    // Blocks of a beta diversity analysis only draw what the analysis calculated, so there is nothing to hold back.
    const kind = this.getAnalysis(block.params.analysis)?.kind;
    return block.autoApply !== false || kind === 'compare' || kind === 'metadata';
  }

  // ─── Beta diversity: statistics are run by the analysis, blocks only show them ──

  /**
   * What a beta diversity analysis calculates: `chosen` in its settings, and `shown` by blocks in
   * the report, which are always calculated.
   */
  betaStatistics(a: CompareAnalysis): { chosen: BetaStatistic[]; shown: BetaStatistic[] } {
    const types = new Set<string>();
    for (const block of this.analysisBlocks(a.id)) {
      for (const r of blockStatRequests(JSON.parse(this.blockInputKey(block)) as BlockInput, this.isRawCounts)) types.add(r.type);
      // A dbRDA block asks for nothing until a variable is set to constrain by.
      if (block.plotType === 'beta-diversity' && block.params.betaView === 'dbrda') types.add('dbrda');
    }
    const shown = BETA_STATISTICS.filter(s => types.has(s.type)).map(s => s.key);
    // Before the setting existed, an analysis without blocks calculated everything.
    return { chosen: a.statistics ?? (this.analysisBlocks(a.id).length > 0 ? [] : BETA_STATISTICS.map(s => s.key)), shown };
  }

  /** Every statistic an analysis calculates, at every rank and distance: what its settings name and what its blocks show. */
  analysisRequests(a: Analysis): { request: StatRequest; label: string }[] {
    if ((a.kind !== 'compare' && a.kind !== 'metadata') || !this.phyloseqData) return [];
    const found = new Map<string, { request: StatRequest; label: string }>();
    const shown = this.analysisBlocks(a.id);
    // A block that is not in the report, standing for a statistic chosen in the settings.
    const standIn = (plotType: PlotType, betaView?: BetaView): PlotBlock => (
      { id: '', kind: 'plot', order: 0, plotType, params: { ...defaultPlotParams(plotType), analysis: a.id, ...(betaView ? { betaView } : {}) } });
    const blocks = a.kind === 'metadata' ? (shown.length > 0 ? shown : [standIn('metadata-associations')])
      : [...shown, ...BETA_STATISTICS.filter(s => this.betaStatistics(a).chosen.includes(s.key)).map(s => standIn(s.plotType, s.betaView))];
    for (const block of blocks) {
      for (const rankLevel of a.ranks) {
        for (const distanceMetric of a.kind === 'compare' ? a.distances : (['braycurtis'] as const)) {
          const input = JSON.parse(this.blockInputKey({ ...block, params: { ...block.params, rankLevel, distanceMetric } })) as BlockInput;
          for (const request of blockStatRequests(input, this.isRawCounts)) {
            const adjusted = request.type === 'ordination' && request.params.covariates?.length ? ' (adjusted)' : '';
            found.set(statKey(request), { request, label: a.kind === 'metadata' ? STAT_NAMES[request.type] : `${STAT_NAMES[request.type]}${adjusted} · ${rankLevel || 'OTU / ASV'} · ${DISTANCE_LABELS[distanceMetric]}` });
          }
        }
      }
    }
    return [...found.values()];
  }

  /**
   * The Metadata associations that were already run: of one analysis, else the run over the most
   * variables of any analysis. Null when nothing was run; nothing is calculated here.
   */
  associationsRun(analysisId?: string | null): Extract<StatRequest, { type: 'associations' }> | null {
    void this.statsVersion;
    let best: Extract<StatRequest, { type: 'associations' }> | null = null;
    const size = (r: { variables: string[] }) => (r.variables.length === 0 ? Infinity : r.variables.length);
    for (const a of this.analyses) {
      if (a.kind !== 'metadata' || (analysisId && a.id !== analysisId)) continue;
      for (const { request } of this.analysisRequests(a)) {
        if (request.type === 'associations' && compute.has(request) && (!best || size(request) > size(best))) best = request;
      }
    }
    return best;
  }

  /** The statistics of an analysis that were not calculated yet. */
  analysisMissing(a: Analysis): { request: StatRequest; label: string }[] {
    void this.statsVersion;
    return this.analysisRequests(a).filter(r => !compute.has(r.request));
  }

  /** Calculate what is missing, one statistic after the other. Only ever started by the user. */
  async runAnalysis(a: Analysis): Promise<void> {
    if (a.kind === 'taxa') return this.runDifferentialAbundance(a);
    const id = a.id;
    if (this.analysisIsRunning(id)) return;
    const all = this.claimRuns(a);
    const missing = all.filter(r => !compute.has(r.request));
    if (missing.length === 0) return;
    const token = (this.daRunToken[id] ?? 0) + 1;
    this.daRunToken[id] = token;
    const { [id]: _, ...errors } = this.runErrors;
    this.runErrors = errors;
    const taskId = uid('t');
    const update = (changes: Partial<RunningTask>) => { this.tasks = this.tasks.map(t => (t.id === taskId ? { ...t, ...changes } : t)); };
    this.tasks = [...this.tasks, { id: taskId, analysisId: id, label: missing[0].label, done: 0, total: missing.length }];
    const failed: string[] = [];
    try {
      for (const [i, { request, label }] of missing.entries()) {
        if (this.daRunToken[id] !== token) break;
        update({ label, done: i });
        this.running[id] = request;
        try {
          await compute.run(request, id, progress => update({ label: `${label}: ${progress}` }));
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          if (message !== STOPPED) failed.push(`${label}: ${message}`);
        }
      }
    } finally {
      this.running[id] = null;
      this.tasks = this.tasks.filter(t => t.id !== taskId);
      if (failed.length > 0) this.runErrors = { ...this.runErrors, [id]: failed.join('; ') };
    }
  }

  /** Results that are still around from earlier settings belong to the analysis again; others of its results are dropped. */
  private claimRuns(a: Analysis): { request: StatRequest; label: string }[] {
    const all = this.analysisRequests(a);
    compute.keepRuns(a.id, all.map(r => r.request));
    for (const { request } of all) if (compute.has(request)) void compute.run(request, a.id, () => {});
    return all;
  }

  /** Stop a run at once, in the middle of the statistic it is calculating. */
  stopAnalysis(id: string) {
    if (!this.analysisIsRunning(id)) return;
    this.daRunToken[id] = (this.daRunToken[id] ?? 0) + 1;
    compute.stopRun(this.running[id] ?? null, id);
  }

  // ─── Auto-render heuristics ───────────────────────────────────────────────────
  // Above these sizes, or for inherently expensive plot types, new blocks default
  // to manual render so a big dataset doesn't jank the UI computing every plot at
  // once. The user can flip "Auto-apply changes" on per block.
  static readonly HEAVY_SAMPLE_COUNT = 200;
  static readonly HEAVY_TAXA_COUNT = 8000;
  /** Plot types whose compute is expensive regardless of dataset size. */
  static readonly HEAVY_PLOT_TYPES: PlotType[] = ['beta-diversity', 'taxonomic-barplot', 'variable-screen'];

  /** Whether the current dataset is large enough to defer auto-render by default. */
  get isLargeDataset(): boolean {
    const d = this.phyloseqData;
    return !!d && (d.nSamples > AppStore.HEAVY_SAMPLE_COUNT || d.nTaxa > AppStore.HEAVY_TAXA_COUNT);
  }

  /**
   * Default auto-apply for a freshly-added plot of this type: off (manual render)
   * when the dataset is large or the plot type is heavy, on otherwise.
   * Differential abundance has its own explicit Run, so it's always left on.
   */
  autoRenderDefault(plotType: PlotType): boolean {
    if (plotType === 'differential-abundance') return true;
    return !(this.isLargeDataset || AppStore.HEAVY_PLOT_TYPES.includes(plotType));
  }

  /** True when a plot block should compute now: auto-apply, or a manual block already rendered once. */
  shouldRender(block: PlotBlock): boolean {
    return this.isAutoApply(block) || this.appliedInputs[block.id] !== undefined;
  }

  /** True when a manual block is waiting for the user to hit Render (never computed yet). */
  blockAwaitingRender(block: PlotBlock): boolean {
    return !this.isAutoApply(block) && this.appliedInputs[block.id] === undefined;
  }

  /** True when a manual block's live input differs from what's currently applied. */
  blockIsDirty(block: PlotBlock): boolean {
    if (this.isAutoApply(block)) return false;
    const applied = this.appliedInputs[block.id];
    return applied !== undefined && applied !== this.blockInputKey(block);
  }

  /** Commit a single block's current input, triggering its recompute. */
  applyBlock(id: string) {
    const block = this.blocks.find(b => b.id === id);
    if (block && block.kind === 'plot') {
      this.appliedInputs = { ...this.appliedInputs, [id]: this.blockInputKey(block) };
    }
  }

  // ─── Differential abundance: explicit submit-to-queue run ─────────────────────

  /** The differential-abundance analysis a block shows. */
  taxaAnalysis(block: PlotBlock): TaxaAnalysis | null {
    const a = this.getAnalysis(block.params.analysis);
    return a?.kind === 'taxa' ? a : null;
  }

  analysisIsRunning(id: string): boolean {
    return this.tasks.some(t => t.analysisId === id);
  }

  /** True while the test a block shows is running. */
  blockIsRunning(id: string): boolean {
    const block = this.blocks.find(b => b.id === id);
    return block?.kind === 'plot' && !!block.params.analysis && this.analysisIsRunning(block.params.analysis);
  }

  /** Whether the choices a differential-abundance run needs are made. */
  canRunDifferentialAbundance(a: TaxaAnalysis | null): boolean {
    return !!a?.variable && a.ranks.length > 0 && blockMethods(a.methods).length > 0;
  }

  /** The completed run of an analysis, or null if it hasn't been run yet. */
  daRun(a: TaxaAnalysis | null): DifferentialAbundanceRun | null {
    return a ? this.daResults[a.id] ?? null : null;
  }

  /** Signature of everything a run depends on. */
  daComputeKey(a: TaxaAnalysis): string {
    const sampleFilter = this.getSampleFilter(a.sampleFilter);
    const columns = [a.variable, ...a.covariates, ...(sampleFilter?.conditions.map(c => c.field) ?? [])];
    return JSON.stringify({
      groupBy: a.variable,
      ranks: [...a.ranks].sort(),
      methods: blockMethods(a.methods),
      covariates: [...a.covariates].sort(),
      minPrevalence: a.minPrevalence,
      sampleFilter,
      taxonFilter: this.getTaxonFilter(a.taxonFilter),
      // Remapped or retyped values change the groups being compared.
      types: columns.map(c => this.columnInfo.find(i => i.name === c)?.type ?? null),
      recodes: this.recodes.filter(r => r.column && Object.keys(r.map).length > 0).map(r => [r.column, r.target ?? '', r.map])
    });
  }

  /** True when an analysis has a result, but its settings or the data changed since. */
  daIsStale(a: TaxaAnalysis): boolean {
    const run = this.daResults[a.id];
    return run !== undefined && run.inputKey !== this.daComputeKey(a);
  }

  /**
   * Run a differential-abundance analysis at every selected rank, off the main
   * thread. Registers a task for the activity indicator and stores the result
   * when done. Never runs by itself, only on the user's request.
   */
  async runDifferentialAbundance(a: TaxaAnalysis): Promise<void> {
    const groupBy = a.variable;
    if (!this.phyloseqData || !groupBy || !this.canRunDifferentialAbundance(a)) return;
    const { id, ranks, covariates, methods } = $state.snapshot(a) as TaxaAnalysis;
    const options: DAOptions = {
      groupBy, methods: blockMethods(methods),
      covariates: covariates.filter(c => c !== groupBy),
      minPrevalence: a.minPrevalence / 100
    };

    const inputKey = this.daComputeKey(a);
    const token = (this.daRunToken[id] ?? 0) + 1;
    this.daRunToken[id] = token;

    // Resolve filters to plain snapshots so they survive the structured-clone postMessage.
    const sampleFilter = $state.snapshot(this.getSampleFilter(a.sampleFilter)) as SavedFilter | null;
    const taxonFilter = $state.snapshot(this.getTaxonFilter(a.taxonFilter)) as SavedFilter | null;

    const taskId = uid('t');
    this.tasks = [
      ...this.tasks,
      { id: taskId, analysisId: id, label: `Differential abundance · ${groupBy}`, done: 0, total: ranks.length }
    ];

    const collected: RankDAResult[] = [];
    try {
      for (const rank of ranks) {
        const rankLevel = (rank === '' ? null : rank) as RankLevel;
        let results;
        try {
          results = await compute.diff({ sampleFilter, taxonFilter, rankLevel }, options);
        } catch (e) {
          if (e instanceof Error && e.message === STOPPED) return;
          throw e;
        }
        if (this.daRunToken[id] !== token) return; // superseded by a newer run
        if (results) collected.push({ rank: rankLevel, rankLabel: rank === '' ? 'OTU / ASV' : rank, results });
        this.tasks = this.tasks.map(t => (t.id === taskId ? { ...t, done: collected.length } : t));
      }
      this.daResults = {
        ...this.daResults,
        [id]: { ...options, ranks: collected, computedAt: Date.now(), inputKey }
      };
    } finally {
      this.tasks = this.tasks.filter(t => t.id !== taskId);
    }
  }

  setBlockAutoApply(id: string, value: boolean) {
    const block = this.blocks.find(b => b.id === id);
    if (block && block.kind === 'plot') {
      block.autoApply = value;
      // Capture the current state as the baseline so nothing is instantly "dirty".
      if (!value) this.applyBlock(id);
    }
  }


  /** A sensible starter report so users see something on first load. */
  private defaultBlocks(): ReportBlock[] {
    const make = (b: Partial<ReportBlock> & { kind: ReportBlock['kind'] }): ReportBlock => b as ReportBlock;
    const blocks: ReportBlock[] = [
      make({ id: uid(), kind: 'plot', order: 1, plotType: 'observed-taxa', params: defaultPlotParams('observed-taxa'), autoApply: this.autoRenderDefault('observed-taxa') } as PlotBlock),
      make({ id: uid(), kind: 'plot', order: 2, plotType: 'taxonomic-barplot', params: defaultPlotParams('taxonomic-barplot'), autoApply: this.autoRenderDefault('taxonomic-barplot') } as PlotBlock),
      make({ id: uid(), kind: 'plot', order: 3, plotType: 'alpha-diversity', params: { ...defaultPlotParams('alpha-diversity'), analysis: this.analysisForNewBlock('alpha-diversity') }, autoApply: this.autoRenderDefault('alpha-diversity') } as PlotBlock),
      make({ id: uid(), kind: 'plot', order: 4, plotType: 'beta-diversity', params: { ...defaultPlotParams('beta-diversity'), analysis: this.analysisForNewBlock('beta-diversity') }, autoApply: this.autoRenderDefault('beta-diversity') } as PlotBlock)
    ];
    return blocks;
  }

  // ─── Block CRUD ───────────────────────────────────────────────────────────

  private renumber() {
    this.blocks.forEach((b, i) => (b.order = i));
  }

  /** Insert a new text block at `index` (default: append). */
  addTextBlock(index?: number, style: 'heading' | 'body' = 'body') {
    const block: TextBlock = {
      id: uid(),
      kind: 'text',
      order: 0,
      style,
      content: ''
    };
    this.insertBlock(block, index);
  }

  /** Insert a new plot block at `index` (default: append). */
  addPlotBlock(plotType: PlotType, index?: number, preset: Partial<PlotParams> = {}) {
    const block: PlotBlock = {
      id: uid(),
      kind: 'plot',
      order: 0,
      plotType,
      params: { ...defaultPlotParams(plotType), ...preset, ...(needsAnalysis(plotType) ? { analysis: this.analysisForNewBlock(plotType, index) } : {}) },
      autoApply: this.autoRenderDefault(plotType)
    };
    // The usual starting rank may not exist in this dataset: start at a rank that does.
    const ranks = this.taxonomyRanks;
    if (block.params.rankLevel && ranks.length > 0 && !ranks.includes(block.params.rankLevel)) block.params.rankLevel = ranks[Math.min(1, ranks.length - 1)];
    this.insertBlock(block, index);
  }

  private insertBlock(block: ReportBlock, index?: number) {
    const at = index === undefined ? this.blocks.length : Math.max(0, Math.min(index, this.blocks.length));
    this.blocks.splice(at, 0, block);
    this.renumber();
    // New plot blocks default to auto-apply (live), so no baseline snapshot needed.
  }

  /**
   * Insert a copy right after a block and return its id. The copy shows the same
   * settings and results, and is independent from then on.
   */
  duplicateBlock(id: string): string | null {
    const idx = this.blocks.findIndex(b => b.id === id);
    if (idx < 0) return null;
    const copy = { ...($state.snapshot(this.blocks[idx]) as ReportBlock), id: uid() };
    // Before the block appears, so that it renders with these right away.
    if (this.appliedInputs[id] !== undefined) this.appliedInputs = { ...this.appliedInputs, [copy.id]: this.appliedInputs[id] };
    this.insertBlock(copy, idx + 1);
    return copy.id;
  }

  removeBlock(id: string) {
    this.blocks = this.blocks.filter(b => b.id !== id);
    compute.forgetResults(id);
    this.renumber();
  }

  /**
   * "Pull apart" a combined beta-diversity block into one block per sub-plot.
   * The source block keeps the first view (ordination); the remaining applicable
   * views (metadata drivers, SIMPER, 3D, scree, heatmap) become sibling blocks right after it, so each can
   * be reordered, resized, and filtered independently. Views that can't render
   * for the current dataset (3D without enough axes/samples, heatmap for n > 80)
   * are skipped.
   */
  splitBetaViews(id: string) {
    const idx = this.blocks.findIndex(b => b.id === id);
    if (idx < 0) return;
    const block = this.blocks[idx];
    if (block.kind !== 'plot' || block.plotType !== 'beta-diversity') return;

    const data = this.phyloseqData;
    const nAxes = block.params.nAxes ?? 3;
    const views: BetaView[] = ['ordination'];
    if (this.metadataColumns.length > 0) views.push('drivers');
    if (block.params.groupBy) views.push('simper');
    if (data && nAxes >= 3 && data.nSamples >= 4) views.push('ordination3d');
    views.push('scree');
    if (data && data.nSamples <= HEATMAP_MAX_SAMPLES) views.push('heatmap');

    const wasRendered = this.appliedInputs[id] !== undefined;

    // First view stays on the existing block (preserves its id / applied state).
    block.params = { ...$state.snapshot(block.params), betaView: views[0] } as PlotParams;

    // Remaining views become sibling blocks, cloning the source params + filters.
    const clones: PlotBlock[] = views.slice(1).map(v => ({
      id: uid(),
      kind: 'plot',
      order: 0,
      plotType: 'beta-diversity',
      params: { ...$state.snapshot(block.params), betaView: v } as PlotParams,
      autoApply: block.autoApply
    }));
    this.blocks.splice(idx + 1, 0, ...clones);
    this.renumber();

    // Keep everything rendered if the source was: re-baseline it and seed clones.
    if (wasRendered) {
      this.applyBlock(id);
      for (const c of clones) {
        this.appliedInputs = { ...this.appliedInputs, [c.id]: this.blockInputKey(c) };
      }
    }
  }

  /** Move a block up (-1) or down (+1). */
  moveBlock(id: string, dir: -1 | 1) {
    // A collapsed section moves as one piece, and other blocks jump over it.
    const units = visibleUnits(this.blocks);
    const i = units.findIndex(u => u[0].id === id);
    const j = i + dir;
    if (i === -1 || j < 0 || j >= units.length) return;
    [units[i], units[j]] = [units[j], units[i]];
    this.blocks = units.flat();
    this.renumber();
  }

  updateBlock(id: string, updates: Partial<ReportBlock>) {
    const block = this.blocks.find(b => b.id === id);
    if (block) Object.assign(block, updates);
  }

  /** Shallow-merge into a plot block's params. */
  updatePlotParams(id: string, changes: Partial<PlotParams>) {
    const block = this.blocks.find(b => b.id === id);
    if (block && block.kind === 'plot') {
      block.params = { ...block.params, ...changes };
    }
  }

  /** Copy one block's appearance (style, legend, toolbar placement) to every plot block. */
  applyStyleToAll(id: string) {
    const src = this.blocks.find(b => b.id === id);
    if (!src || src.kind !== 'plot') return;
    const look = $state.snapshot({ style: src.params.style, legendPos: src.params.legendPos, modebarPos: src.params.modebarPos });
    for (const b of this.blocks) {
      if (b.kind !== 'plot' || b.id === id) continue;
      // A custom plot keeps its own legend default (bottom) when the source has none.
      const legendPos = look.legendPos ?? (b.plotType === 'custom' ? b.params.legendPos : undefined);
      b.params = { ...b.params, style: look.style ? { ...look.style } : undefined, legendPos, modebarPos: look.modebarPos };
    }
  }

  // ─── Value recodes (metadata remapping) ───────────────────────────────────

  /** The loaded data with recodes applied, then every column converted to its type. */
  private workingData(raw: PhyloseqData): PhyloseqData {
    const withSets = applyTaxonSets(raw, $state.snapshot(this.taxonSets) as TaxonSet[]);
    const data = applySampleSets(applyRecodes(withSets, $state.snapshot(this.recodes) as ValueRecode[]), $state.snapshot(this.sampleSets) as SampleSet[]);
    const { sampleData, columns } = applyColumnTypes(data.sampleData, $state.snapshot(this.columnTypes));
    this.columnInfo = columns;
    return { ...data, sampleData };
  }

  /** Set a column's type; null = infer it from the values. */
  setColumnType(column: string, type: ColumnType | null) {
    const { [column]: _, ...rest } = this.columnTypes;
    this.columnTypes = type ? { ...rest, [column]: type } : rest;
    this.refreshMetadata();
  }

  /** Re-derive the working dataset after metadata edits and sync the worker's metadata. */
  private refreshMetadata() {
    if (!this.rawData) return;
    const next = this.workingData(this.rawData);
    this.phyloseqData = next;
    compute.setSampleData(next.sampleData);
    if (this.taxonSets.length > 0) compute.updateTaxonomyColumns(next.taxonomy, []);
  }

  // ─── Sample sets ───────────────────────────────────────────────────────────

  /** The dataset with the sets as they are now; only results that use one of `changed` are forgotten. */
  private refreshSets(changed: string[], taxa = false) {
    if (!this.rawData) return;
    const next = this.workingData(this.rawData);
    this.phyloseqData = next;
    if (taxa) compute.updateTaxonomyColumns(next.taxonomy, changed);
    else compute.updateSampleColumns(next.sampleData, changed);
    // Differential abundance keeps its tables; those that used a changed set are marked as outdated.
    this.daResults = Object.fromEntries(Object.entries(this.daResults).map(([id, run]) =>
      [id, changed.some(c => JSON.stringify(run).includes(JSON.stringify(c).slice(1, -1))) ? { ...run, inputKey: '' } : run]));
  }

  /** Swap one name for another in everything that can refer to a set. */
  private renameSetColumn(before: string, after: string) {
    const swap = <T,>(v: T): T => JSON.parse(JSON.stringify(v).split(JSON.stringify(before)).join(JSON.stringify(after))) as T;
    this.blocks = swap($state.snapshot(this.blocks) as ReportBlock[]);
    this.analyses = swap($state.snapshot(this.analyses) as Analysis[]);
    this.sampleFilters = swap($state.snapshot(this.sampleFilters) as SampleFilter[]);
    this.taxonFilters = swap($state.snapshot(this.taxonFilters) as TaxonFilter[]);
    this.variableFilters = swap($state.snapshot(this.variableFilters) as VariableFilter[]);
  }

  private setUsers(column: string): string[] {
    const name = JSON.stringify(column);
    const uses = (v: unknown) => JSON.stringify(v).includes(name);
    return [
      ...this.blocks.filter(uses).map(b => (b.kind === 'plot' ? b.title || 'a plot block' : 'a block')),
      ...this.analyses.filter(uses).map(a => `analysis “${a.name}”`),
      ...[...this.sampleFilters, ...this.taxonFilters].filter(uses).map(f => `filter “${f.name}”`)
    ];
  }

  /** Save samples under a name; a set of that name is replaced. Returns the name of its variable. */
  saveSampleSet(name: string, samples: string[]): string | null {
    const clean = name.trim();
    if (!clean || samples.length === 0) return null;
    const old = this.sampleSets.find(s => s.name === clean);
    const set: SampleSet = { id: old?.id ?? uid('s'), name: clean, samples: [...samples] };
    this.sampleSets = old ? this.sampleSets.map(s => (s === old ? set : s)) : [...this.sampleSets, set];
    this.refreshSets([setColumn(clean)]);
    return setColumn(clean);
  }

  /** False when another set has the name already. */
  renameSampleSet(id: string, name: string): boolean {
    const clean = name.trim();
    const set = this.sampleSets.find(s => s.id === id);
    if (!set || !clean || clean === set.name) return !!set && !!clean;
    if (this.sampleSets.some(s => s.name === clean)) return false;
    const before = setColumn(set.name), after = setColumn(clean);
    this.sampleSets = this.sampleSets.map(s => (s.id === id ? { ...s, name: clean } : s));
    // What used the set under its old name keeps using it.
    this.renameSetColumn(before, after);
    this.refreshSets([before, after]);
    return true;
  }

  /** New members for a set, e.g. from an edited list of names. */
  setSampleSetMembers(id: string, samples: string[]) {
    const set = this.sampleSets.find(s => s.id === id);
    if (!set) return;
    this.sampleSets = this.sampleSets.map(s => (s.id === id ? { ...s, samples: [...samples] } : s));
    this.refreshSets([setColumn(set.name)]);
  }

  removeSampleSet(id: string) {
    const set = this.sampleSets.find(s => s.id === id);
    if (!set) return;
    this.sampleSets = this.sampleSets.filter(s => s.id !== id);
    this.refreshSets([setColumn(set.name)]);
  }

  /** Blocks, analyses and filters that use a set, by what they are; empty = safe to delete. */
  sampleSetUsers(id: string): string[] {
    const set = this.sampleSets.find(s => s.id === id);
    return set ? this.setUsers(setColumn(set.name)) : [];
  }

  // ─── Taxon sets ────────────────────────────────────────────────────────────

  /** Save taxa of one rank ('' = as loaded) under a name; a set of that name is replaced. */
  saveTaxonSet(name: string, rank: string, taxa: string[]): string | null {
    const clean = name.trim();
    if (!clean || taxa.length === 0) return null;
    const old = this.taxonSets.find(s => s.name === clean);
    const set: TaxonSet = { id: old?.id ?? uid('t'), name: clean, rank, taxa: [...taxa] };
    this.taxonSets = old ? this.taxonSets.map(s => (s === old ? set : s)) : [...this.taxonSets, set];
    this.refreshSets([setColumn(clean)], true);
    return setColumn(clean);
  }

  /** False when another taxon set has the name already. */
  renameTaxonSet(id: string, name: string): boolean {
    const clean = name.trim();
    const set = this.taxonSets.find(s => s.id === id);
    if (!set || !clean || clean === set.name) return !!set && !!clean;
    if (this.taxonSets.some(s => s.name === clean)) return false;
    const before = setColumn(set.name), after = setColumn(clean);
    this.taxonSets = this.taxonSets.map(s => (s.id === id ? { ...s, name: clean } : s));
    // Only taxon filters ask for a taxon set, and they keep the value they compare with.
    const swap = (f: TaxonFilter): TaxonFilter => ({ ...f, conditions: f.conditions.map(c => (c.field === before ? { ...c, field: after, value: c.value === set.name ? clean : c.value } : c)) });
    this.taxonFilters = ($state.snapshot(this.taxonFilters) as TaxonFilter[]).map(swap);
    this.refreshSets([before, after], true);
    return true;
  }

  setTaxonSetMembers(id: string, rank: string, taxa: string[]) {
    const set = this.taxonSets.find(s => s.id === id);
    if (!set) return;
    this.taxonSets = this.taxonSets.map(s => (s.id === id ? { ...s, rank, taxa: [...taxa] } : s));
    this.refreshSets([setColumn(set.name)], true);
  }

  removeTaxonSet(id: string) {
    const set = this.taxonSets.find(s => s.id === id);
    if (!set) return;
    this.taxonSets = this.taxonSets.filter(s => s.id !== id);
    this.refreshSets([setColumn(set.name)], true);
  }

  /** Taxon filters that ask for the set. */
  taxonSetUsers(id: string): string[] {
    const set = this.taxonSets.find(s => s.id === id);
    if (!set) return [];
    const column = setColumn(set.name);
    return this.taxonFilters.filter(f => f.conditions.some(c => c.field === column)).map(f => `filter “${f.name}”`);
  }

  /** A taxon filter that keeps only the taxa of a set (or, `keep` false, all others); the same one when it exists. */
  taxonFilterForSet(id: string, keep = true): string | null {
    const set = this.taxonSets.find(s => s.id === id);
    if (!set) return null;
    const name = keep ? `Only ${set.name}` : `Without ${set.name}`;
    const old = this.taxonFilters.find(f => f.name === name);
    if (old) return old.id;
    const f = { ...this.newFilter(name), conditions: [{ field: setColumn(set.name), op: keep ? 'eq' : 'neq', value: set.name }] } as TaxonFilter;
    this.taxonFilters.push(f);
    return f.id;
  }

  /** What a taxon filter can ask for: the ranks, and the taxon sets. */
  get taxonFilterFields(): string[] {
    return [...this.taxonomyRanks, ...this.taxonSets.map(s => setColumn(s.name))];
  }

  /** Names of the taxa at a rank ('' = as loaded), for checking a list of names. */
  taxaAtRank(rank: string): Set<string> {
    const data = this.phyloseqData;
    if (!data) return new Set();
    return new Set(rank ? data.taxonomy.map(r => String((r as Record<string, unknown>)[rank] ?? '')).filter(Boolean) : data.taxaNames);
  }

  addRecode(column = '') {
    this.recodes = [...this.recodes, { id: uid('r'), column, map: {} }];
    this.refreshMetadata();
  }

  updateRecode(id: string, changes: Partial<Omit<ValueRecode, 'id'>>) {
    this.recodes = this.recodes.map(r => {
      if (r.id !== id) return r;
      // A different source column has different values: start its mapping afresh.
      const columnChanged = changes.column !== undefined && changes.column !== r.column;
      return { ...r, ...changes, map: changes.map ?? (columnChanged ? {} : r.map) };
    });
    this.refreshMetadata();
  }

  /** Map one original value to a new label (empty = keep the original). */
  setRecodeValue(id: string, from: string, to: string) {
    const r = this.recodes.find(x => x.id === id);
    if (!r) return;
    const map = { ...r.map };
    if (to.trim() === '') delete map[from];
    else map[from] = to.trim();
    this.updateRecode(id, { map });
  }

  removeRecode(id: string) {
    this.recodes = this.recodes.filter(r => r.id !== id);
    this.refreshMetadata();
  }

  /** Distinct values of a recode's source column (after earlier recodes), with sample counts. */
  recodeValues(id: string): { value: string; count: number }[] {
    if (!this.rawData) return [];
    return recodeSourceValues(this.rawData.sampleData, $state.snapshot(this.recodes) as ValueRecode[], id);
  }

  /** Columns a recode can read from: the loaded columns plus targets of other recodes. */
  recodeColumns(id: string): string[] {
    const cols = new Set<string>();
    for (const k of Object.keys(this.rawData?.sampleData[0] ?? {})) if (k !== 'sample_id') cols.add(k);
    for (const r of this.recodes) {
      if (r.id === id) break;
      if (r.target?.trim()) cols.add(r.target.trim());
    }
    return [...cols];
  }

  // ─── Analyses ─────────────────────────────────────────────────────────────

  getAnalysis(id: string | null | undefined): Analysis | null {
    return id ? this.analyses.find(a => a.id === id) ?? null : null;
  }

  analysesOf(kind: Analysis['kind']): Analysis[] {
    return this.analyses.filter(a => a.kind === kind);
  }

  describeAnalysis(a: Analysis): string {
    const sampleFilter = this.getSampleFilter(a.sampleFilter), taxonFilter = this.getTaxonFilter(a.taxonFilter);
    if (a.kind === 'taxa') return describeTaxaAnalysis(a, sampleFilter, taxonFilter);
    if (a.kind === 'metadata') return [sampleFilter?.name ?? 'All samples', this.getVariableFilter(a.variableFilter)?.name ?? 'all variables'].join(' · ');
    const shown = { ...a, rankLevel: a.ranks.map(r => r || 'OTU / ASV').join(', ') };
    return a.kind === 'alpha' ? describeAlpha(shown, sampleFilter, taxonFilter, this.isRawCounts) : describeSettings(shown, sampleFilter, taxonFilter);
  }

  /** The user's name for an analysis, or what it does. */
  analysisLabel(a: Analysis): string {
    return a.name.trim() || this.describeAnalysis(a);
  }

  analysisBlocks(id: string): PlotBlock[] {
    return this.blocks.filter((b): b is PlotBlock => b.kind === 'plot' && b.params.analysis === id);
  }

  /** A new block joins the analysis used closest above it, so that it fits its surroundings. */
  private analysisForNewBlock(plotType: PlotType, index = this.blocks.length): string {
    const kind = ANALYSIS_KIND[plotType]!;
    const fitting = this.analysesOf(kind).map(a => a.id);
    const above = this.blocks.slice(0, index).findLast(b => b.kind === 'plot' && fitting.includes(b.params.analysis ?? ''));
    const existing = (above?.kind === 'plot' && above.params.analysis) || fitting[0];
    return existing ?? this.addAnalysis(kind, plotType === 'variable-screen' && this.taxonomyRanks.includes('Genus') ? { ranks: ['Genus'] } : {}).id;
  }

  addAnalysis(kind: Analysis['kind'], settings: AnalysisChanges = {}): Analysis {
    const analysis = { ...newAnalysis(kind), ...settings, id: uid('a') } as Analysis;
    this.analyses.push(analysis);
    return analysis;
  }

  /** Copy an analysis with its results. With `blockId`, that block uses the copy from now on. Returns the new id. */
  copyAnalysis(id: string, blockId?: string): string | null {
    const source = $state.snapshot(this.getAnalysis(id)) as Analysis | null;
    if (!source) return null;
    const copy = this.addAnalysis(source.kind, { ...source, name: source.name.trim() ? `${source.name.trim()} (copy)` : '' });
    if (this.daResults[id]) this.daResults = { ...this.daResults, [copy.id]: this.daResults[id] };
    if (blockId) this.updatePlotParams(blockId, { analysis: copy.id });
    return copy.id;
  }

  updateAnalysis(id: string, changes: AnalysisChanges) {
    const a = this.getAnalysis(id);
    if (!a) return;
    if (changes.ranks) {
      // Every block keeps the rank it shows, as far as that rank is still there.
      for (const b of this.analysisBlocks(id)) b.params.rankLevel = this.blockInput(b).params.rankLevel ?? '';
    }
    if (changes.distances) {
      for (const b of this.analysisBlocks(id)) b.params.distanceMetric = this.blockInput(b).params.distanceMetric;
    }
    Object.assign(a, changes);
  }

  /** Only an analysis no block uses can be removed. */
  removeAnalysis(id: string) {
    if (this.analysisBlocks(id).length > 0) return;
    this.analyses = this.analyses.filter(a => a.id !== id);
    this.daRunToken[id] = (this.daRunToken[id] ?? 0) + 1;
    const { [id]: _, ...rest } = this.daResults;
    this.daResults = rest;
  }

  /** Move settings of older reports from the blocks into analyses. */
  private adoptBlocks(blocks: ReportBlock[], analyses: Analysis[] = [], isRawCounts = this.isRawCounts) {
    const migrated = migrateBlocks(blocks, analyses, isRawCounts, () => uid('a'));
    this.analyses = migrated.analyses;
    this.blocks = migrated.blocks;
  }

  /** Reports from before they had a name: a heading at the very top was the title, and becomes the name. */
  private adoptTitle(saved: string | undefined) {
    const first = this.blocks[0];
    if (saved === undefined && first?.kind === 'text' && first.style === 'heading' && first.content.trim()) {
      this.title = first.content.trim();
      this.blocks = this.blocks.slice(1);
      this.renumber();
    } else this.title = saved ?? DEFAULT_TITLE;
  }

  /** Assign saved runs to analyses. Older reports stored one per block; of several, an up-to-date one is kept. */
  private adoptRuns(saved: Record<string, DifferentialAbundanceRun>) {
    const runs: Record<string, DifferentialAbundanceRun> = {};
    for (const [key, run] of Object.entries(saved)) {
      const block = this.blocks.find(b => b.id === key);
      const a = this.getAnalysis(block?.kind === 'plot' ? block.params.analysis : key);
      if (a?.kind === 'taxa' && (!runs[a.id] || run.inputKey === this.daComputeKey(a))) runs[a.id] = run;
    }
    this.daResults = runs;
  }

  /** The tests abundance plots ran themselves in older reports, as runs of the analyses that replaced them. */
  private adoptPlotTests(results: CacheEntry[]) {
    for (const { owner, slot, key, value } of results) {
      const block = this.blocks.find(b => b.id === owner);
      const a = slot === 'diff' && block?.kind === 'plot' ? this.taxaAnalysis(block) : null;
      if (!a || !value || this.daResults[a.id]) continue;
      const [, view, options] = JSON.parse(key) as [string, ViewSpec, DAOptions];
      const rank = a.ranks[0] ?? '';
      const current = { sampleFilter: this.getSampleFilter(a.sampleFilter), taxonFilter: this.getTaxonFilter(a.taxonFilter), rankLevel: rank || null };
      if (options.groupBy !== a.variable || a.ranks.length > 1 || JSON.stringify(view) !== JSON.stringify(current)) continue;
      const ranks = [{ rank: view.rankLevel, rankLabel: rank || 'OTU / ASV', results: value as DifferentialAbundance[] }];
      this.daResults = { ...this.daResults, [a.id]: { ...options, ranks, computedAt: Date.now(), inputKey: this.daComputeKey(a) } };
    }
  }

  // ─── Filter CRUD ──────────────────────────────────────────────────────────

  private newFilter(name: string): SavedFilter {
    return { id: uid('f'), name, conditions: [], combine: 'and' };
  }

  addSampleFilter(): SampleFilter {
    const f = this.newFilter(`Sample filter ${this.sampleFilters.length + 1}`);
    this.sampleFilters.push(f);
    return f;
  }

  addTaxonFilter(): TaxonFilter {
    const f = this.newFilter(`Taxon filter ${this.taxonFilters.length + 1}`);
    this.taxonFilters.push(f);
    return f;
  }

  updateSampleFilter(id: string, updates: Partial<SavedFilter>) {
    const f = this.sampleFilters.find(x => x.id === id);
    if (f) Object.assign(f, updates);
  }

  updateTaxonFilter(id: string, updates: Partial<SavedFilter>) {
    const f = this.taxonFilters.find(x => x.id === id);
    if (f) Object.assign(f, updates);
  }

  removeSampleFilter(id: string) {
    this.sampleFilters = this.sampleFilters.filter(x => x.id !== id);
    // Detach from any block referencing it.
    for (const b of this.blocks) {
      if (b.kind === 'plot' && b.params.sampleFilter === id) b.params.sampleFilter = null;
    }
    for (const a of this.analyses) if (a.sampleFilter === id) a.sampleFilter = null;
  }

  removeTaxonFilter(id: string) {
    this.taxonFilters = this.taxonFilters.filter(x => x.id !== id);
    for (const b of this.blocks) {
      if (b.kind === 'plot' && b.params.taxonFilter === id) b.params.taxonFilter = null;
    }
    for (const a of this.analyses) if (a.taxonFilter === id) a.taxonFilter = null;
  }

  addVariableFilter(): VariableFilter {
    const f: VariableFilter = { id: uid('f'), name: `Variable filter ${this.variableFilters.length + 1}`, mode: 'exclude', variables: [] };
    this.variableFilters.push(f);
    return f;
  }

  updateVariableFilter(id: string, updates: Partial<VariableFilter>) {
    const f = this.variableFilters.find(x => x.id === id);
    if (f) Object.assign(f, updates);
  }

  removeVariableFilter(id: string) {
    this.variableFilters = this.variableFilters.filter(x => x.id !== id);
    for (const a of this.analyses) if (a.variableFilter === id) a.variableFilter = null;
  }

  getVariableFilter(id: string | null | undefined): VariableFilter | null {
    return id ? this.variableFilters.find(f => f.id === id) ?? null : null;
  }

  /** The metadata variables a filter leaves, in the order of the dataset; null without a filter. */
  filteredVariables(id: string | null | undefined): string[] | null {
    const f = this.getVariableFilter(id);
    if (!f) return null;
    const listed = new Set(f.variables);
    // A sample set is only looked at when the filter names it.
    return this.metadataColumns.filter(c => (f.mode === 'include' ? listed.has(c) : !listed.has(c) && !isSetColumn(c)));
  }

  getSampleFilter(id: string | null | undefined): SampleFilter | null {
    return id ? this.sampleFilters.find(f => f.id === id) ?? null : null;
  }

  getTaxonFilter(id: string | null | undefined): TaxonFilter | null {
    return id ? this.taxonFilters.find(f => f.id === id) ?? null : null;
  }

  // ─── Misc ─────────────────────────────────────────────────────────────────

  setStatus(status: AppStatus, message: string) {
    this.status = status;
    this.statusMessage = message;
  }

  reset() {
    compute.forgetResults();
    this.phyloseqData = null;
    this.rawData = null;
    this.fileName = null;
    this.title = DEFAULT_TITLE;
    this.blocks = [];
    this.analyses = [];
    this.recodes = [];
    this.columnTypes = {};
    this.columnInfo = [];
    this.sampleFilters = [];
    this.taxonFilters = [];
    this.variableFilters = [];
    this.sampleSets = [];
    this.taxonSets = [];
    this.appliedInputs = {};
    this.tasks = [];
    this.daResults = {};
    this.daRunToken = {};
    this.status = this.webrReady ? 'idle' : 'loading_webr';
    this.statusMessage = this.webrReady ? 'Ready' : 'Loading WebR...';
  }

  /** Serialize config to URL-safe base64 */
  serializeConfig(): string {
    const config = this.currentConfig();
    return btoa(encodeURIComponent(JSON.stringify(config)));
  }

  /** Restore config from URL-safe base64 */
  loadConfig(encoded: string) {
    try {
      const config: ReportConfig = JSON.parse(decodeURIComponent(atob(encoded)));
      if (config.blocks) this.adoptBlocks(config.blocks, config.analyses);
      if (config.blocks) this.adoptTitle(config.title);
      if (config.sampleFilters) this.sampleFilters = config.sampleFilters;
      if (config.taxonFilters) this.taxonFilters = config.taxonFilters;
      if (config.variableFilters) this.variableFilters = config.variableFilters;
      if (config.sampleSets) this.sampleSets = config.sampleSets;
      if (config.taxonSets) this.taxonSets = config.taxonSets;
      if (config.recodes) this.recodes = config.recodes;
      if (config.columnTypes) this.columnTypes = config.columnTypes;
      if (config.spacing) this.spacing = config.spacing;
      if (config.pdf) this.pdf = { ...DEFAULT_PDF_OPTIONS, ...config.pdf };
      this.refreshMetadata();
    } catch {
      // Ignore malformed config
    }
  }

  // ─── Shared bundle (data + report in one .binfire file) ───────────────────────

  /** Current report config (blocks + filters), the same shape a share link uses. */
  private currentConfig(): ReportConfig {
    return {
      title: this.title,
      blocks: this.blocks,
      analyses: this.analyses,
      sampleFilters: this.sampleFilters,
      taxonFilters: this.taxonFilters,
      variableFilters: this.variableFilters,
      sampleSets: this.sampleSets,
      taxonSets: this.taxonSets,
      recodes: this.recodes,
      columnTypes: this.columnTypes,
      spacing: this.spacing,
      pdf: this.pdf,
      version: 3
    };
  }

  /** The computed results currently shown in the report. */
  private currentStats(): BundleStats {
    for (const a of this.analyses) if (!this.analysisIsRunning(a.id)) this.claimRuns(a);
    const ids = new Set([...this.blocks.map(b => b.id), ...this.analyses.map(a => a.id)]);
    const pick = <T>(rec: Record<string, T>, keep: (id: string) => boolean) => Object.fromEntries(Object.entries(rec).filter(([id]) => keep(id)));
    return {
      appliedInputs: pick($state.snapshot(this.appliedInputs), id => ids.has(id)),
      daResults: pick($state.snapshot(this.daResults) as Record<string, DifferentialAbundanceRun>, id => this.getAnalysis(id) !== null),
      results: compute.exportResults(ids)
    };
  }

  /** What a save with statistics would contain right now, for the save dialog. */
  statsSummary(): { available: boolean; pending: boolean } {
    const s = this.currentStats();
    return {
      available: s.results.length > 0 || Object.keys(s.daResults).length > 0,
      pending: compute.isBusy || this.tasks.length > 0
    };
  }

  /**
   * Pack the loaded dataset + current report into a downloadable .binfire blob,
   * optionally with the computed statistics so opening it recomputes nothing.
   */
  exportBundle(includeStats = false): Blob | null {
    if (!this.phyloseqData) return null;
    // Store the data as loaded; the recodes travel in the config and stay editable.
    const bytes = packBundle(this.rawData ?? this.phyloseqData, this.currentConfig(), this.fileName, includeStats ? this.currentStats() : null);
    return new Blob([bytes as unknown as BlobPart], { type: 'application/zip' });
  }

  /** Restore a full session (dataset + report) from a .binfire bundle's bytes. */
  loadBundle(bytes: Uint8Array) {
    const { data, config, fileName, stats } = unpackBundle(bytes);
    // Seed the report first so setData keeps these blocks instead of defaulting.
    const saved = config.blocks ?? [];
    this.sampleFilters = config.sampleFilters ?? [];
    this.taxonFilters = config.taxonFilters ?? [];
    this.variableFilters = config.variableFilters ?? [];
    this.analyses = config.analyses ?? [];
    // Blocks whose saved results belong to their saved settings stay up to date when those move.
    const current = saved.filter(b => b.kind === 'plot' && stats?.appliedInputs[b.id] === this.blockInputKey(b)).map(b => b.id);
    this.adoptBlocks(saved, config.analyses, data.isRawCounts);
    this.adoptTitle(config.title);
    this.recodes = config.recodes ?? [];
    this.columnTypes = config.columnTypes ?? {};
    this.sampleSets = config.sampleSets ?? [];
    this.taxonSets = config.taxonSets ?? [];
    this.spacing = config.spacing ?? 'normal';
    this.pdf = { ...DEFAULT_PDF_OPTIONS, ...config.pdf };
    this.appliedInputs = {};
    this.daResults = {};
    this.setData(data, fileName ?? 'shared-bundle');
    if (stats) {
      // Before any block renders: their first requests are then answered from these results.
      compute.importResults(stats.results.filter(r => r.slot !== 'diff'));
      this.appliedInputs = stats.appliedInputs;
      for (const id of current) this.applyBlock(id);
      this.adoptRuns(stats.daResults);
      this.adoptPlotTests(stats.results);
      this.statusMessage += ' · saved statistics restored';
    }
  }
}

export const store = new AppStore();

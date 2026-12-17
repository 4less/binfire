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
  BetaView,
  SampleFilter,
  TaxonFilter,
  SavedFilter,
  RankLevel,
  RunningTask,
  RankDAResult,
  DifferentialAbundanceRun,
  ValueRecode,
  ColumnType,
  DAOptions,
  ReportSpacing,
  PdfOptions
} from './types.js';
import { applyRecodes, recodeSourceValues } from './recode.js';
import { applyColumnTypes, type ColumnInfo } from './columnTypes.js';

import { collapseToLeafTaxa } from './computations.js';
import { compute } from './compute.js';
import { HEATMAP_MAX_SAMPLES } from './resultCache.js';
import { blockMethods, DEFAULT_DA_METHODS } from './report/daMethods.js';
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
      return { ...base, rankLevel: null, normalization: 'rarefaction', metrics: ['shannon'] };
    case 'beta-diversity':
      return { ...base, rankLevel: null, normalization: 'rarefaction', distanceMetric: 'braycurtis', ordinationMethod: 'pcoa', nAxes: 3 };
    case 'taxonomic-barplot':
      return { ...base, rankLevel: 'Phylum', topN: 9, focusTaxa: [], summarizeOther: false };
    case 'observed-taxa':
      return { ...base, rankLevel: null, chartStyle: 'bar', sortByGroup: false };
    case 'abundance-plot':
      return { ...base, rankLevel: null, taxon: null, showViolin: false, logScale: false, excludeAbsent: false, diffAbundance: true };
    case 'differential-abundance':
      return { ...base, ranks: [], topN: 20, daMethods: [...DEFAULT_DA_METHODS], minPrevalence: 10, covariates: [] };
    case 'variable-screen':
      return { ...base, rankLevel: 'Genus', normalization: 'rarefaction', distanceMetric: 'braycurtis', covariates: [], daMethods: ['clr-rank'], minPrevalence: 10, minComplete: 70 };
    case 'custom':
      return { ...base, geom: 'point', aes: { x: null, y: null, color: null, fill: null, shape: null, size: null, group: null }, yTrans: 'linear', legendPos: 'bottom' };
    case 'data-table':
      return { ...base, tableColumns: undefined };
    case 'sequencing-depth':
    default:
      return base;
  }
}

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
  blocks = $state<ReportBlock[]>([]);
  sampleFilters = $state<SampleFilter[]>([]);
  taxonFilters = $state<TaxonFilter[]>([]);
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
  /** Last completed differential-abundance run per block (runtime only; not serialized). */
  daResults = $state.raw<Record<string, DifferentialAbundanceRun>>({});
  /** Monotonic run token per block so a superseded run discards its (late) result. */
  private daRunToken: Record<string, number> = {};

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
    return {
      plotType: block.plotType,
      params: block.params,
      sampleFilter: this.getSampleFilter(block.params.sampleFilter),
      taxonFilter: this.getTaxonFilter(block.params.taxonFilter)
    };
  }

  blockInputKey(block: PlotBlock): string {
    return JSON.stringify(this.blockInput(block));
  }

  isAutoApply(block: PlotBlock): boolean {
    return block.autoApply !== false;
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

  /** True while any compute job for this block is in flight. */
  blockIsRunning(id: string): boolean {
    return this.tasks.some(t => t.blockId === id);
  }

  /** Whether the choices a differential-abundance run needs are made. */
  canRunDifferentialAbundance(block: PlotBlock): boolean {
    const p = block.params;
    return !!p.groupBy && (p.ranks?.length ?? 0) > 0 && blockMethods(p.daMethods).length > 0;
  }

  /** The completed run for a block, or null if it hasn't been run yet. */
  daRun(id: string): DifferentialAbundanceRun | null {
    return this.daResults[id] ?? null;
  }

  /** Signature of the compute-relevant inputs only (so display tweaks like row count don't flag staleness). */
  daComputeKey(block: PlotBlock): string {
    const columns = [block.params.groupBy, ...(block.params.covariates ?? []), ...(this.getSampleFilter(block.params.sampleFilter)?.conditions.map(c => c.field) ?? [])];
    return JSON.stringify({
      groupBy: block.params.groupBy ?? null,
      ranks: [...(block.params.ranks ?? [])].sort(),
      methods: blockMethods(block.params.daMethods),
      covariates: [...(block.params.covariates ?? [])].sort(),
      minPrevalence: block.params.minPrevalence ?? 0,
      sampleFilter: this.getSampleFilter(block.params.sampleFilter),
      taxonFilter: this.getTaxonFilter(block.params.taxonFilter),
      // Remapped or retyped values change the groups being compared.
      types: columns.map(c => this.columnInfo.find(i => i.name === c)?.type ?? null),
      recodes: this.recodes.filter(r => r.column && Object.keys(r.map).length > 0).map(r => [r.column, r.target ?? '', r.map])
    });
  }

  /** True when a block has a result but the live compute inputs have drifted from it. */
  daIsStale(block: PlotBlock): boolean {
    const run = this.daResults[block.id];
    return run !== undefined && run.inputKey !== this.daComputeKey(block);
  }

  /**
   * Run the differential-abundance test for a block across every selected rank,
   * off the main thread. Registers a task for the activity indicator, streams
   * progress per rank, and stores the result when done. Never auto-runs — the
   * module's "Run" button is the only caller.
   */
  async runDifferentialAbundance(block: PlotBlock): Promise<void> {
    const data = this.phyloseqData;
    const groupBy = block.params.groupBy;
    const ranks = block.params.ranks ?? [];
    const methods = blockMethods($state.snapshot(block.params.daMethods));
    if (!data || !groupBy || ranks.length === 0 || methods.length === 0) return;
    const options: DAOptions = {
      groupBy, methods,
      covariates: ($state.snapshot(block.params.covariates) ?? []).filter(c => c !== groupBy),
      minPrevalence: (block.params.minPrevalence ?? 0) / 100
    };

    const inputKey = this.daComputeKey(block);
    const token = (this.daRunToken[block.id] ?? 0) + 1;
    this.daRunToken[block.id] = token;

    // Resolve filters to plain snapshots so they survive the structured-clone postMessage.
    const sampleFilter = $state.snapshot(this.getSampleFilter(block.params.sampleFilter)) as SavedFilter | null;
    const taxonFilter = $state.snapshot(this.getTaxonFilter(block.params.taxonFilter)) as SavedFilter | null;

    const taskId = uid('t');
    this.tasks = [
      ...this.tasks,
      { id: taskId, blockId: block.id, label: `Differential abundance · ${groupBy}`, done: 0, total: ranks.length }
    ];

    const collected: RankDAResult[] = [];
    try {
      for (const rank of ranks) {
        const rankLevel = (rank === '' ? null : rank) as RankLevel;
        const results = await compute.diff({ sampleFilter, taxonFilter, rankLevel }, options);
        if (this.daRunToken[block.id] !== token) return; // superseded by a newer run
        if (results) collected.push({ rank: rankLevel, rankLabel: rank === '' ? 'OTU / ASV' : rank, results });
        this.tasks = this.tasks.map(t => (t.id === taskId ? { ...t, done: collected.length } : t));
      }
      this.daResults = {
        ...this.daResults,
        [block.id]: { ...options, ranks: collected, computedAt: Date.now(), inputKey }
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
      make({ id: uid(), kind: 'text', order: 0, style: 'heading', content: 'Analysis Report' } as TextBlock),
      make({ id: uid(), kind: 'plot', order: 1, plotType: 'observed-taxa', params: defaultPlotParams('observed-taxa'), autoApply: this.autoRenderDefault('observed-taxa') } as PlotBlock),
      make({ id: uid(), kind: 'plot', order: 2, plotType: 'taxonomic-barplot', params: defaultPlotParams('taxonomic-barplot'), autoApply: this.autoRenderDefault('taxonomic-barplot') } as PlotBlock),
      make({ id: uid(), kind: 'plot', order: 3, plotType: 'alpha-diversity', params: defaultPlotParams('alpha-diversity'), autoApply: this.autoRenderDefault('alpha-diversity') } as PlotBlock),
      make({ id: uid(), kind: 'plot', order: 4, plotType: 'beta-diversity', params: defaultPlotParams('beta-diversity'), autoApply: this.autoRenderDefault('beta-diversity') } as PlotBlock)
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
  addPlotBlock(plotType: PlotType, index?: number) {
    const block: PlotBlock = {
      id: uid(),
      kind: 'plot',
      order: 0,
      plotType,
      params: defaultPlotParams(plotType),
      autoApply: this.autoRenderDefault(plotType)
    };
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
    if (this.daResults[id]) this.daResults = { ...this.daResults, [copy.id]: this.daResults[id] };
    this.insertBlock(copy, idx + 1);
    return copy.id;
  }

  removeBlock(id: string) {
    this.blocks = this.blocks.filter(b => b.id !== id);
    compute.forgetResults(id);
    if (this.daResults[id]) {
      const { [id]: _, ...rest } = this.daResults;
      this.daResults = rest;
    }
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
    const i = this.blocks.findIndex(b => b.id === id);
    if (i === -1) return;
    const j = i + dir;
    if (j < 0 || j >= this.blocks.length) return;
    [this.blocks[i], this.blocks[j]] = [this.blocks[j], this.blocks[i]];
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
    const data = applyRecodes(raw, $state.snapshot(this.recodes) as ValueRecode[]);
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
  }

  removeTaxonFilter(id: string) {
    this.taxonFilters = this.taxonFilters.filter(x => x.id !== id);
    for (const b of this.blocks) {
      if (b.kind === 'plot' && b.params.taxonFilter === id) b.params.taxonFilter = null;
    }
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
    this.blocks = [];
    this.recodes = [];
    this.columnTypes = {};
    this.columnInfo = [];
    this.sampleFilters = [];
    this.taxonFilters = [];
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
      if (config.blocks) this.blocks = config.blocks;
      if (config.sampleFilters) this.sampleFilters = config.sampleFilters;
      if (config.taxonFilters) this.taxonFilters = config.taxonFilters;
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
      blocks: this.blocks,
      sampleFilters: this.sampleFilters,
      taxonFilters: this.taxonFilters,
      recodes: this.recodes,
      columnTypes: this.columnTypes,
      spacing: this.spacing,
      pdf: this.pdf,
      version: 2
    };
  }

  /** The computed results currently shown in the report. */
  private currentStats(): BundleStats {
    const ids = new Set(this.blocks.map(b => b.id));
    const ofReport = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([id]) => ids.has(id)));
    return {
      appliedInputs: ofReport($state.snapshot(this.appliedInputs)),
      daResults: ofReport($state.snapshot(this.daResults) as Record<string, DifferentialAbundanceRun>),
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
    this.blocks = config.blocks ?? [];
    this.sampleFilters = config.sampleFilters ?? [];
    this.taxonFilters = config.taxonFilters ?? [];
    this.recodes = config.recodes ?? [];
    this.columnTypes = config.columnTypes ?? {};
    this.spacing = config.spacing ?? 'normal';
    this.pdf = { ...DEFAULT_PDF_OPTIONS, ...config.pdf };
    this.appliedInputs = {};
    this.daResults = {};
    this.setData(data, fileName ?? 'shared-bundle');
    if (stats) {
      // Before any block renders: their first requests are then answered from these results.
      compute.importResults(stats.results);
      this.appliedInputs = stats.appliedInputs;
      this.daResults = stats.daResults;
      this.statusMessage += ' · saved statistics restored';
    }
  }
}

export const store = new AppStore();

<script lang="ts">
  import type { PlotBlock, AlphaParams, BetaParams, PhyloseqData, DifferentialAbundance } from '$lib/types.js';
  import type { AppStore, BlockInput } from '$lib/store.svelte.js';
  import { deriveView, computeSampleQC, computeAlphaDiversity, applySampleFilter, applyTaxonFilter } from '$lib/computations.js';
  import type { BarplotResult } from '$lib/computations.js';
  import { compute, type BetaResult } from '$lib/compute.js';
  import { PLOT_META, BETA_VIEW_LABELS } from './blockMeta.js';

  import SequencingDepthPlot from './SequencingDepthPlot.svelte';
  import ObservedTaxaPlot from './ObservedTaxaPlot.svelte';
  import AlphaDiversity from '$lib/plots/AlphaDiversity.svelte';
  import BetaDiversity from '$lib/plots/BetaDiversity.svelte';
  import AbundancePlot from '$lib/plots/AbundancePlot.svelte';
  import TaxonomicBarplot from './TaxonomicBarplot.svelte';
  import DifferentialAbundanceModule from './DifferentialAbundanceModule.svelte';
  import CustomPlot from './CustomPlot.svelte';
  import DataTable from './DataTable.svelte';
  import type { CustomPlotSpec } from './customPlot.js';
  import ResizablePlot from '$lib/plots/ResizablePlot.svelte';
  import PlotParamsPanel from './PlotParamsPanel.svelte';
  import { setPlotDisplayCtx } from '$lib/plots/plotDisplay.js';

  interface Props {
    block: PlotBlock;
    store: AppStore;
    showParams: boolean;
  }

  let { block, store, showParams }: Props = $props();

  const meta = $derived(PLOT_META[block.plotType]);

  /** Persist a new height scale after the user drags a plot's bottom edge. */
  const onScale = (s: number) => store.updatePlotParams(block.id, { plotScale: s });

  /**
   * The committed computation input. In auto-apply mode this tracks the live
   * block params; in manual mode it reads the applied snapshot so edits don't
   * recompute until the user hits Apply.
   */
  const input = $derived<BlockInput>(
    store.isAutoApply(block)
      ? store.blockInput(block)
      : (store.appliedInputs[block.id] != null
          ? (JSON.parse(store.appliedInputs[block.id]) as BlockInput)
          : store.blockInput(block))
  );
  const params = $derived(input.params);

  // Legend / toolbar placement for every chart in this block.
  setPlotDisplayCtx(() => ({ legendPos: params.legendPos, modebarPos: params.modebarPos, style: params.style }));

  /**
   * Whether this block should compute/render now. Manual blocks on a large
   * dataset (or a heavy plot type) default to off and stay un-rendered until the
   * user hits "Render" — avoids janking the UI computing every plot at once.
   */
  const shouldRender = $derived(store.shouldRender(block));
  const awaitingRender = $derived(store.blockAwaitingRender(block));

  /**
   * Plot types whose heavy compute runs entirely in the worker
   * (taxonomic-barplot via `compute.barplot`, differential-abundance via
   * `compute.diff` on Run) never need the main-thread `view` — deriving it would
   * copy the full OTU matrix (~tens of MB) on every param change and jank the UI.
   */
  const usesSyncView = $derived(block.plotType !== 'taxonomic-barplot' && block.plotType !== 'differential-abundance');

  /** Self-contained, filtered + rank-aggregated dataset for this block, derived on the main thread. */
  const view = $derived<PhyloseqData | null>((() => {
    const data = store.phyloseqData;
    if (!data || !usesSyncView || !shouldRender) return null;
    return deriveView(data, {
      sampleFilter: input.sampleFilter,
      taxonFilter: input.taxonFilter,
      rankLevel: meta.rank ? (params.rankLevel ?? null) : null
    });
  })());

  /**
   * Cheap sample/taxa counts (filter index scans only — no matrix copy) for plot
   * types that skip the sync `view` but still want a header count.
   */
  const cheapCounts = $derived<{ nSamples: number; nTaxa: number } | null>((() => {
    const data = store.phyloseqData;
    if (!data || usesSyncView || block.plotType === 'taxonomic-barplot') return null;
    const nSamples = input.sampleFilter ? applySampleFilter(data, input.sampleFilter).length : data.nSamples;
    const nTaxa = input.taxonFilter ? applyTaxonFilter(data, input.taxonFilter).length : data.nTaxa;
    return { nSamples, nTaxa };
  })());

  // Taxonomic barplot result (computed off-thread below) — declared early so the
  // header can read its sample/taxa counts when the sync `view` is skipped.
  let barplotResult = $state<BarplotResult | null>(null);
  let barplotComputing = $state(false);

  /** Sample/taxa counts for the header — from the sync view, async barplot result, or cheap filter scan. */
  const headerCounts = $derived<{ nSamples: number; nTaxa: number } | null>(
    view ? { nSamples: view.nSamples, nTaxa: view.nTaxa }
      : barplotResult ? { nSamples: barplotResult.nSamples, nTaxa: barplotResult.nTaxa }
      : cheapCounts
  );

  /** Source data is relative-abundance, not integer counts. */
  const isRawCounts = $derived(view?.isRawCounts ?? true);

  const alphaParams = $derived<AlphaParams>((() => {
    let metrics = params.metrics ?? ['shannon'];
    let normalization = params.normalization ?? 'none';
    // Guardrails for relative-abundance input: rarefaction and Chao1 require
    // raw counts, so fall back rather than computing meaningless values.
    if (!isRawCounts) {
      metrics = metrics.filter(m => m !== 'chao1');
      if (metrics.length === 0) metrics = ['shannon'];
      if (normalization === 'rarefaction') normalization = 'none';
    }
    // CLR degenerates the alpha metrics (compositional distance transform, not
    // an alpha normalization) — never feed it to computeAlphaDiversity.
    if (normalization === 'clr') normalization = 'none';
    return { metrics, groupBy: params.groupBy ?? null, normalization };
  })());

  const betaParams = $derived<BetaParams>({
    distanceMetric: params.distanceMetric ?? 'braycurtis',
    ordinationMethod: params.ordinationMethod ?? 'pcoa',
    colorBy: params.groupBy ?? null,
    // Rarefaction needs raw counts; fall back to none for relative-abundance input.
    normalization: (!isRawCounts && (params.normalization ?? 'none') === 'rarefaction')
      ? 'none'
      : (params.normalization ?? 'none'),
    nAxes: params.nAxes ?? 3,
    covariates: params.covariates ?? []
  });

  const customSpec = $derived<CustomPlotSpec>({
    geom: params.geom ?? 'point',
    x: params.aes?.x ?? null,
    y: params.aes?.y ?? null,
    color: params.aes?.color ?? null,
    fill: params.aes?.fill ?? null,
    shape: params.aes?.shape ?? null,
    size: params.aes?.size ?? null,
    group: params.aes?.group ?? null,
    yTrans: params.yTrans ?? 'linear',
    legendPos: params.legendPos ?? 'bottom'
  });

  /** The block's filters + rank: identifies its data in result-cache keys. */
  const viewSpec = $derived({
    sampleFilter: input.sampleFilter,
    taxonFilter: input.taxonFilter,
    rankLevel: meta.rank ? (params.rankLevel ?? null) : null
  });

  const qcMetrics = $derived(view && (block.plotType === 'sequencing-depth' || block.plotType === 'observed-taxa') ? compute.cachedSync(block.id, 'qc', [viewSpec], () => computeSampleQC(view)) : []);
  const alphaResults = $derived(view && block.plotType === 'alpha-diversity' 
    ? compute.cachedSync(block.id, 'alpha', [viewSpec, alphaParams.metrics, alphaParams.normalization], () => computeAlphaDiversity(view, alphaParams))
    : []);

  // ─── Beta diversity: off-main-thread via the compute worker ─────────────────
  let betaResult = $state<BetaResult | null>(null);
  let betaComputing = $state(false);

  $effect(() => {
    if (block.plotType !== 'beta-diversity' || !store.phyloseqData || !shouldRender) {
      betaResult = null;
      return;
    }
    const spec = $state.snapshot({
      sampleFilter: input.sampleFilter,
      taxonFilter: input.taxonFilter,
      rankLevel: meta.rank ? params.rankLevel ?? null : null
    });
    const bp = $state.snapshot(betaParams) as BetaParams;
    let cancelled = false;
    betaComputing = true;
    compute.beta(spec, bp, block.id)
      .then(r => { if (!cancelled) { betaResult = r; betaComputing = false; } })
      .catch(() => { if (!cancelled) { betaResult = null; betaComputing = false; } });
    return () => { cancelled = true; };
  });

  /** SIMPER for two groups of this block's colour-by variable, on the block's view + settings. */
  function runSimper(groupA: string, groupB: string) {
    const groupBy = betaParams.colorBy;
    if (!groupBy) return Promise.resolve(null);
    const spec = $state.snapshot({
      sampleFilter: input.sampleFilter,
      taxonFilter: input.taxonFilter,
      rankLevel: meta.rank ? params.rankLevel ?? null : null
    });
    return compute.simper(spec, $state.snapshot(betaParams) as BetaParams, groupBy, groupA, groupB, block.id);
  }

  // ─── Abundance plot: differential-abundance test via the compute worker ──────
  let daResult = $state<DifferentialAbundance | null>(null);
  let daComputing = $state(false);

  $effect(() => {
    if (block.plotType !== 'abundance-plot' || !store.phyloseqData || !shouldRender || !(params.diffAbundance ?? true) || !params.groupBy) {
      daResult = null;
      daComputing = false;
      return;
    }
    const spec = $state.snapshot({
      sampleFilter: input.sampleFilter,
      taxonFilter: input.taxonFilter,
      rankLevel: meta.rank ? params.rankLevel ?? null : null
    });
    const groupBy = params.groupBy;
    let cancelled = false;
    daComputing = true;
    compute.diff(spec, { groupBy, methods: ['clr-rank'], covariates: [], minPrevalence: 0 }, block.id)
      .then(r => { if (!cancelled) { daResult = r?.[0] ?? null; daComputing = false; } })
      .catch(() => { if (!cancelled) { daResult = null; daComputing = false; } });
    return () => { cancelled = true; };
  });

  // ─── Taxonomic barplot: aggregation off-main-thread via the compute worker ───
  $effect(() => {
    if (block.plotType !== 'taxonomic-barplot' || !store.phyloseqData || !shouldRender) {
      barplotResult = null;
      barplotComputing = false;
      return;
    }
    const spec = $state.snapshot({
      sampleFilter: input.sampleFilter,
      taxonFilter: input.taxonFilter,
      rankLevel: meta.rank ? params.rankLevel ?? null : null
    });
    const options = $state.snapshot({
      groupBy: params.groupBy ?? null,
      topN: params.topN ?? 9,
      focusTaxa: params.focusTaxa ?? [],
      summarizeOther: params.summarizeOther ?? false
    });
    let cancelled = false;
    barplotComputing = true;
    compute.barplot(spec, options, block.id)
      .then(r => { if (!cancelled) { barplotResult = r; barplotComputing = false; } })
      .catch(() => { if (!cancelled) { barplotResult = null; barplotComputing = false; } });
    return () => { cancelled = true; };
  });

  // ─── Taxon / focus picker options: ranked taxa list, computed in the worker ──
  // Keyed on the *live* (pending) filters/rank so the picker reflects in-progress
  // edits even in manual-apply mode, without re-scanning the matrix on the UI thread.
  let focusOptions = $state<string[]>([]);

  $effect(() => {
    const data = store.phyloseqData;
    if (!data || (block.plotType !== 'taxonomic-barplot' && block.plotType !== 'abundance-plot')) {
      focusOptions = [];
      return;
    }
    const live = store.blockInput(block);
    const spec = $state.snapshot({
      sampleFilter: live.sampleFilter,
      taxonFilter: live.taxonFilter,
      rankLevel: meta.rank ? (live.params.rankLevel ?? null) : null
    });
    let cancelled = false;
    compute.taxaList(spec)
      .then(list => { if (!cancelled) focusOptions = list; })
      .catch(() => { if (!cancelled) focusOptions = []; });
    return () => { cancelled = true; };
  });

  // Short subtitle summarizing active (committed) params.
  const subtitle = $derived((() => {
    const parts: string[] = [];
    if (meta.rank && params.rankLevel) parts.push(params.rankLevel);
    if (meta.chartStyle && params.chartStyle === 'box') parts.push('box plot');
    if (meta.abundance && params.taxon) parts.push(params.taxon);
    if (meta.abundance && params.logScale) parts.push('log10');
    if (meta.groupBy && params.groupBy) parts.push(`grouped by ${params.groupBy}`);
    // Name what is really applied: rarefaction is skipped for data without counts.
    const normalization = meta.distance ? betaParams.normalization : alphaParams.normalization;
    if (meta.normalization && normalization !== 'none') parts.push(normalization);
    if (meta.distance && params.distanceMetric) parts.push(params.distanceMetric);
    if (block.plotType === 'beta-diversity' && params.betaView && params.betaView !== 'all') parts.push(BETA_VIEW_LABELS[params.betaView]);
    if (input.sampleFilter) parts.push(`samples: ${input.sampleFilter.name}`);
    if (input.taxonFilter) parts.push(`taxa: ${input.taxonFilter.name}`);
    return parts.join(' · ');
  })());
</script>

<div>
  <div class="flex items-start justify-between mb-1">
    <div class="flex items-center gap-2">
      <span class="material-symbols-outlined text-tertiary text-base" style="font-variation-settings:'FILL' 1">{meta.icon}</span>
      <h3 class="text-base font-headline font-bold text-on-surface">{meta.label}</h3>
    </div>
    <div class="flex items-center gap-3">
      {#if store.blockIsDirty(block)}
        <button onclick={() => store.applyBlock(block.id)}
          class="apply-pill flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded">
          <span class="material-symbols-outlined" style="font-size:13px">refresh</span>
          Apply changes
        </button>
      {/if}
      {#if headerCounts}
        <span class="text-[9px] font-mono text-on-surface-variant/60 mt-1">
          {headerCounts.nSamples} samples · {headerCounts.nTaxa} taxa
        </span>
      {/if}
    </div>
  </div>
  {#if subtitle}
    <p class="text-[11px] text-on-surface-variant mb-4 italic">{subtitle}</p>
  {:else}
    <div class="mb-3"></div>
  {/if}

  {#if showParams}
    <PlotParamsPanel {block} {store} {focusOptions} />
  {/if}

  {#if awaitingRender && block.plotType !== 'differential-abundance'}
    <div class="flex flex-col items-center justify-center gap-3 p-10 text-center">
      <span class="material-symbols-outlined text-tertiary/70" style="font-size:34px">bolt</span>
      <p class="text-sm text-on-surface-variant max-w-xs">
        Auto-render is off{' '}{#if store.isLargeDataset}for this large dataset ({store.phyloseqData?.nSamples} samples × {store.phyloseqData?.nTaxa} taxa){:else}for this plot type{/if}.
      </p>
      <button onclick={() => store.applyBlock(block.id)}
        class="btn-primary text-xs py-1.5 px-4 flex items-center gap-1.5">
        <span class="material-symbols-outlined text-sm">play_arrow</span>Render plot
      </button>
      <p class="text-[10px] text-on-surface-variant/60">Enable “Auto-apply changes” in the params panel to render live.</p>
    </div>
  {:else if block.plotType === 'taxonomic-barplot'}
    {#if barplotResult && barplotResult.nSamples > 0}
      <div class="relative">
        {#if barplotComputing}
          <div class="compute-overlay"><span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span> Recomputing…</div>
        {/if}
        <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
          <TaxonomicBarplot result={barplotResult} groupBy={params.groupBy} />
        </ResizablePlot>
      </div>
    {:else if barplotComputing}
      <div class="flex items-center justify-center gap-2 p-10 text-on-surface-variant text-sm">
        <span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span>
        Aggregating taxa…
      </div>
    {:else if !store.phyloseqData}
      <p class="text-on-surface-variant text-sm p-4 text-center italic">No data loaded.</p>
    {:else}
      <p class="text-on-surface-variant text-sm p-4 text-center italic">No samples match the current filters.</p>
    {/if}
  {:else if block.plotType === 'differential-abundance'}
    <!-- Worker-backed (runs on submit); manages its own data/empty states. -->
    <DifferentialAbundanceModule {block} {store} />
  {:else if !view}
    <p class="text-on-surface-variant text-sm p-4 text-center italic">No data loaded.</p>
  {:else if view.nSamples === 0}
    <p class="text-on-surface-variant text-sm p-4 text-center italic">No samples match the current filters.</p>
  {:else if block.plotType === 'sequencing-depth'}
    <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
      <SequencingDepthPlot {qcMetrics} isRawCounts={view.isRawCounts} />
    </ResizablePlot>
  {:else if block.plotType === 'observed-taxa'}
    <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
      <ObservedTaxaPlot {qcMetrics} groupBy={params.groupBy} phyloseqData={view}
        chartStyle={params.chartStyle ?? 'bar'} sortByGroup={params.sortByGroup ?? false} />
    </ResizablePlot>
  {:else if block.plotType === 'abundance-plot'}
    <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
      <AbundancePlot data={view} groupBy={params.groupBy} taxon={params.taxon}
        showViolin={params.showViolin ?? false} logScale={params.logScale ?? false}
        excludeAbsent={params.excludeAbsent ?? false}
        da={daResult} daComputing={daComputing} />
    </ResizablePlot>
  {:else if block.plotType === 'custom'}
    <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
      <CustomPlot data={view} spec={customSpec} />
    </ResizablePlot>
  {:else if block.plotType === 'data-table'}
    <DataTable data={view} columns={params.tableColumns} fileName={store.fileName} />
  {:else if block.plotType === 'alpha-diversity'}
    <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
      <AlphaDiversity results={alphaResults} params={alphaParams} phyloseqData={view} />
    </ResizablePlot>
  {:else if block.plotType === 'beta-diversity'}
    {#if betaResult}
      <div class="relative">
        {#if betaComputing}
          <div class="compute-overlay"><span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span> Recomputing…</div>
        {/if}
        <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
          <BetaDiversity pcoaResult={betaResult.pcoaResult} distanceMatrix={betaResult.distanceMatrix} params={betaParams} phyloseqData={view} betaView={params.betaView ?? 'all'}
            permanova={betaResult.permanova} ellipses={params.ellipses ?? false} simper={runSimper} onColorBy={(v) => store.updatePlotParams(block.id, { groupBy: v })} />
        </ResizablePlot>
      </div>
    {:else if betaComputing}
      <div class="flex items-center justify-center gap-2 p-10 text-on-surface-variant text-sm">
        <span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span>
        Computing ordination ({view.nSamples} samples)…
      </div>
    {:else}
      <p class="text-on-surface-variant text-sm p-4 text-center italic">
        Beta diversity needs at least 3 samples after filtering.
      </p>
    {/if}
  {/if}
</div>

<style>
  .text-on-surface { color: var(--md-sys-color-on-surface); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .text-tertiary { color: var(--md-sys-color-tertiary); }
  .apply-pill {
    color: var(--md-sys-color-primary);
    background: color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent);
    border: 1px solid color-mix(in srgb, var(--md-sys-color-primary) 40%, transparent);
    transition: background 0.15s;
  }
  .apply-pill:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 28%, transparent); }
  .compute-overlay {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    color: var(--md-sys-color-on-surface-variant);
    background: color-mix(in srgb, var(--md-sys-color-surface-container) 70%, transparent);
    backdrop-filter: blur(1px);
  }
</style>

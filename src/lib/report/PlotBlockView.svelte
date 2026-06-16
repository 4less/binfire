<script lang="ts">
  import type { PlotBlock, AlphaParams, BetaParams, PhyloseqData, DifferentialAbundance } from '$lib/types.js';
  import type { AppStore, BlockInput } from '$lib/store.svelte.js';
  import { deriveView, computeSampleQC, computeAlphaDiversity } from '$lib/computations.js';
  import { compute, type BetaResult } from '$lib/compute.js';
  import { PLOT_META } from './blockMeta.js';

  import SequencingDepthPlot from './SequencingDepthPlot.svelte';
  import ObservedTaxaPlot from './ObservedTaxaPlot.svelte';
  import AlphaDiversity from '$lib/plots/AlphaDiversity.svelte';
  import BetaDiversity from '$lib/plots/BetaDiversity.svelte';
  import AbundancePlot from '$lib/plots/AbundancePlot.svelte';
  import TaxonomicBarplot from './TaxonomicBarplot.svelte';
  import PlotParamsPanel from './PlotParamsPanel.svelte';

  interface Props {
    block: PlotBlock;
    store: AppStore;
    showParams: boolean;
  }

  let { block, store, showParams }: Props = $props();

  const meta = $derived(PLOT_META[block.plotType]);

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

  /** Self-contained, filtered + rank-aggregated dataset for this block. */
  const view = $derived<PhyloseqData | null>((() => {
    const data = store.phyloseqData;
    if (!data) return null;
    return deriveView(data, {
      sampleFilter: input.sampleFilter,
      taxonFilter: input.taxonFilter,
      rankLevel: meta.rank ? (params.rankLevel ?? null) : null
    });
  })());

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
    nAxes: params.nAxes ?? 3
  });

  const qcMetrics = $derived(view && (block.plotType === 'sequencing-depth' || block.plotType === 'observed-taxa') ? computeSampleQC(view) : []);
  const alphaResults = $derived(view && block.plotType === 'alpha-diversity' ? computeAlphaDiversity(view, alphaParams) : []);

  // ─── Beta diversity: off-main-thread via the compute worker ─────────────────
  let betaResult = $state<BetaResult | null>(null);
  let betaComputing = $state(false);

  $effect(() => {
    if (block.plotType !== 'beta-diversity' || !store.phyloseqData) {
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
    compute.beta(spec, bp)
      .then(r => { if (!cancelled) { betaResult = r; betaComputing = false; } })
      .catch(() => { if (!cancelled) { betaResult = null; betaComputing = false; } });
    return () => { cancelled = true; };
  });

  // ─── Abundance plot: differential-abundance test via the compute worker ──────
  let daResult = $state<DifferentialAbundance | null>(null);
  let daComputing = $state(false);

  $effect(() => {
    if (block.plotType !== 'abundance-plot' || !store.phyloseqData || !(params.diffAbundance ?? true) || !params.groupBy) {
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
    compute.diff(spec, groupBy)
      .then(r => { if (!cancelled) { daResult = r; daComputing = false; } })
      .catch(() => { if (!cancelled) { daResult = null; daComputing = false; } });
    return () => { cancelled = true; };
  });

  /**
   * View built from the *live* (pending) params — not the applied snapshot — so
   * the taxon picker reflects the rank/filters currently being edited even in
   * manual-apply mode. (The plot itself still uses the applied `view`.)
   */
  const pickerView = $derived<PhyloseqData | null>((() => {
    const data = store.phyloseqData;
    if (!data || (block.plotType !== 'taxonomic-barplot' && block.plotType !== 'abundance-plot')) return null;
    const live = store.blockInput(block);
    return deriveView(data, {
      sampleFilter: live.sampleFilter,
      taxonFilter: live.taxonFilter,
      rankLevel: meta.rank ? (live.params.rankLevel ?? null) : null
    });
  })());

  /** Taxa names at the (pending) rank, ordered by total abundance — feeds the focus/taxon pickers. */
  const focusOptions = $derived<string[]>((() => {
    if (!pickerView) return [];
    const { nTaxa, nSamples, otuMatrix } = pickerView;
    const sums = Array.from({ length: nTaxa }, (_, t) => {
      let s = 0;
      for (let j = 0; j < nSamples; j++) s += otuMatrix[t * nSamples + j];
      return { name: pickerView.taxaNames[t], sum: s };
    });
    return sums.sort((a, b) => b.sum - a.sum).map(x => x.name);
  })());

  // Short subtitle summarizing active (committed) params.
  const subtitle = $derived((() => {
    const parts: string[] = [];
    if (meta.rank && params.rankLevel) parts.push(params.rankLevel);
    if (meta.chartStyle && params.chartStyle === 'box') parts.push('box plot');
    if (meta.abundance && params.taxon) parts.push(params.taxon);
    if (meta.abundance && params.logScale) parts.push('log10');
    if (meta.groupBy && params.groupBy) parts.push(`grouped by ${params.groupBy}`);
    if (meta.normalization && params.normalization && params.normalization !== 'none') parts.push(params.normalization);
    if (meta.distance && params.distanceMetric) parts.push(params.distanceMetric);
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
      {#if view}
        <span class="text-[9px] font-mono text-on-surface-variant/60 mt-1">
          {view.nSamples} samples · {view.nTaxa} taxa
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

  {#if !view}
    <p class="text-on-surface-variant text-sm p-4 text-center italic">No data loaded.</p>
  {:else if view.nSamples === 0}
    <p class="text-on-surface-variant text-sm p-4 text-center italic">No samples match the current filters.</p>
  {:else if block.plotType === 'sequencing-depth'}
    <SequencingDepthPlot {qcMetrics} isRawCounts={view.isRawCounts} />
  {:else if block.plotType === 'observed-taxa'}
    <ObservedTaxaPlot {qcMetrics} groupBy={params.groupBy} phyloseqData={view}
      chartStyle={params.chartStyle ?? 'bar'} sortByGroup={params.sortByGroup ?? false} />
  {:else if block.plotType === 'taxonomic-barplot'}
    <TaxonomicBarplot
      data={view}
      groupBy={params.groupBy}
      topN={params.topN ?? 9}
      focusTaxa={params.focusTaxa}
      summarizeOther={params.summarizeOther} />
  {:else if block.plotType === 'abundance-plot'}
    <AbundancePlot data={view} groupBy={params.groupBy} taxon={params.taxon}
      showViolin={params.showViolin ?? false} logScale={params.logScale ?? false}
      excludeAbsent={params.excludeAbsent ?? false}
      da={daResult} daComputing={daComputing} />
  {:else if block.plotType === 'alpha-diversity'}
    <AlphaDiversity results={alphaResults} params={alphaParams} phyloseqData={view} />
  {:else if block.plotType === 'beta-diversity'}
    {#if betaResult}
      <div class="relative">
        {#if betaComputing}
          <div class="compute-overlay"><span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span> Recomputing…</div>
        {/if}
        <BetaDiversity pcoaResult={betaResult.pcoaResult} distanceMatrix={betaResult.distanceMatrix} params={betaParams} phyloseqData={view} />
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

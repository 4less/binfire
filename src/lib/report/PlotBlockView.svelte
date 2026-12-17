<script lang="ts">
  import type { PlotBlock, AlphaParams, AlphaDiversityResult, BetaParams, SampleQCMetrics, SampleView, DifferentialAbundance, PermanovaResult } from '$lib/types.js';
  import type { AppStore, BlockInput } from '$lib/store.svelte.js';
  import { deriveSampleView, effectiveNormalization, type BarplotOptions, type BarplotResult } from '$lib/computations.js';
  import { compute, STOPPED, type OrdinationResult, type ViewSpec } from '$lib/compute.js';
  import type { ScreenOptions, VariableScreenResult } from '$lib/variableScreen.js';
  import { blockMethods } from './daMethods.js';
  import VariableScreen from './VariableScreen.svelte';
  import type { SampleFeatures, TaxonValues } from '$lib/sampleFeatures.js';
  import { trackRender } from '$lib/plots/chartTheme.js';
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
  import { GEOM_AES, taxonOf, combinedNames, COMBINED_LABEL, type CustomPlotSpec } from './customPlot.js';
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
   * The committed computation input, as JSON. In auto-apply mode this tracks the
   * live block params; in manual mode it reads the applied snapshot so edits
   * don't recompute until the user hits Apply. Being a string, it stays equal
   * when only the mode changes, and nothing below is recomputed or redrawn.
   */
  const inputKey = $derived(store.isAutoApply(block)
    ? store.blockInputKey(block)
    : store.appliedInputs[block.id] ?? store.blockInputKey(block));
  const input = $derived(JSON.parse(inputKey) as BlockInput);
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

  // ─── What the block shows ───────────────────────────────────────────────────
  // The abundance matrix stays in the compute workers. The page derives which
  // samples a block covers and asks for per-sample results. The `…Key` strings
  // make sure a request is repeated only when something it depends on changed.

  /** The block's filters + rank: identifies its data in requests and result-cache keys. */
  const viewKey = $derived(JSON.stringify({
    sampleFilter: input.sampleFilter,
    taxonFilter: input.taxonFilter,
    rankLevel: meta.rank ? (params.rankLevel ?? null) : null
  }));
  const viewSpec = $derived(JSON.parse(viewKey) as ViewSpec);
  /** The block's samples after filtering, without abundances. */
  const view = $derived<SampleView | null>(store.phyloseqData ? deriveSampleView(store.phyloseqData, viewSpec) : null);

  /** Variables to split the block's plots into panels by. */
  const facetKey = $derived(JSON.stringify(params.facetBy ?? []));
  const facetBy = $derived(JSON.parse(facetKey) as string[]);
  const freeY = $derived(params.facetFreeY ?? false);

  /** Source data is relative-abundance, not integer counts. */
  const isRawCounts = $derived(store.isRawCounts);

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

  const betaKey = $derived(JSON.stringify({
    distanceMetric: params.distanceMetric ?? 'braycurtis',
    ordinationMethod: params.ordinationMethod ?? 'pcoa',
    colorBy: params.groupBy ?? null,
    // Rarefaction needs raw counts; fall back to none for relative-abundance input.
    normalization: (!isRawCounts && (params.normalization ?? 'none') === 'rarefaction')
      ? 'none'
      : (params.normalization ?? 'none'),
    nAxes: params.nAxes ?? 3,
    covariates: params.covariates ?? []
  } satisfies BetaParams));
  const betaParams = $derived(JSON.parse(betaKey) as BetaParams);
  const betaView = $derived(params.betaView ?? 'all');

  const screenKey = $derived(JSON.stringify({
    distanceMetric: betaParams.distanceMetric,
    normalization: effectiveNormalization(betaParams.distanceMetric, betaParams.normalization),
    covariates: betaParams.covariates ?? [],
    // Taxa are counted at the rank the samples are compared at.
    ranks: [params.rankLevel ?? ''],
    method: blockMethods(params.daMethods)[0] ?? 'clr-rank',
    minPrevalence: (params.minPrevalence ?? 0) / 100,
    minComplete: (params.minComplete ?? 70) / 100
  } satisfies ScreenOptions));
  const screenOptions = $derived(JSON.parse(screenKey) as ScreenOptions);

  const customKey = $derived(JSON.stringify({
    geom: params.geom ?? 'point',
    x: params.aes?.x ?? null,
    y: params.aes?.y ?? null,
    color: params.aes?.color ?? null,
    fill: params.aes?.fill ?? null,
    shape: params.aes?.shape ?? null,
    size: params.aes?.size ?? null,
    group: params.aes?.group ?? null,
    yTrans: params.yTrans ?? 'linear',
    legendPos: params.legendPos ?? 'bottom',
    trendLine: params.trendLine ?? false,
    facetBy: params.facetBy ?? [],
    freeY: params.facetFreeY ?? false
  } satisfies CustomPlotSpec));
  const customSpec = $derived(JSON.parse(customKey) as CustomPlotSpec);

  /** A block's results together with the samples they belong to, so that the two always match. */
  interface Loaded {
    view: SampleView;
    qc?: SampleQCMetrics[];
    alpha?: AlphaDiversityResult[];
    ordination?: OrdinationResult | null;
    features?: SampleFeatures;
    taxa?: TaxonValues[];
    screen?: { result: VariableScreenResult | null; options: ScreenOptions };
  }
  let loaded = $state.raw<Loaded | null>(null);
  let loading = $state(false);
  let loadError = $state<string | null>(null);
  /** What a running variable screen is doing. */
  let progress = $state('');
  /** Increased to repeat a stopped calculation. */
  let attempt = $state(0);

  /** What this block needs from the workers, besides its view. */
  const requestKey = $derived.by(() => {
    switch (block.plotType) {
      case 'alpha-diversity': return JSON.stringify({ ...alphaParams, groupBy: null });
      // Only what the points depend on: colours, ellipses and the PERMANOVA settings change nothing here.
      case 'beta-diversity': return JSON.stringify(betaView === 'drivers' || betaView === 'simper' ? null : {
        distanceMetric: betaParams.distanceMetric,
        normalization: effectiveNormalization(betaParams.distanceMetric, betaParams.normalization),
        nAxes: betaParams.nAxes
      });
      case 'variable-screen': return screenKey;
      case 'abundance-plot': return JSON.stringify({ taxa: params.taxon ? [params.taxon] : [] });
      case 'custom': {
        const mapped = GEOM_AES[customSpec.geom].map(a => taxonOf(customSpec[a])).filter(t => t !== null);
        return JSON.stringify({ taxa: [...new Set([...(params.taxa ?? []), ...mapped])], scale: params.taxonScale ?? 'relative', rankLevel: params.rankLevel ?? null });
      }
      default: return '{}';
    }
  });

  async function load(spec: ViewSpec, key: string): Promise<Omit<Loaded, 'view'>> {
    const request = JSON.parse(key);
    const id = block.id;
    switch (block.plotType) {
      case 'sequencing-depth':
      case 'observed-taxa': return { qc: await compute.qc(spec, id) };
      case 'alpha-diversity': return { alpha: await compute.alpha(spec, request, id) };
      case 'beta-diversity': return { ordination: request && await compute.ordination(spec, request, id) };
      case 'variable-screen': return { screen: { result: await compute.screen(spec, request, id, p => { progress = p; }), options: request } };
      case 'abundance-plot': return { taxa: await compute.taxa(spec, request.taxa, 'raw', id) };
      case 'data-table': return { features: await compute.features(spec, id) };
      case 'custom': {
        // Diversity features come from the OTU level, taxa from the rank they were picked at.
        const [features, taxa] = await Promise.all([
          compute.features(spec, id),
          compute.taxa({ ...spec, rankLevel: request.rankLevel }, request.taxa, request.scale, id)
        ]);
        return { features, taxa };
      }
      default: return {};
    }
  }

  $effect(() => {
    const v = view;
    // The barplot has its own request below; differential abundance runs on demand.
    if (!v || !shouldRender || block.plotType === 'taxonomic-barplot' || block.plotType === 'differential-abundance') {
      loaded = null;
      loading = false;
      return;
    }
    void attempt;
    let cancelled = false;
    loading = true;
    loadError = null;
    progress = '';
    const job = load(viewSpec, requestKey).then(
      r => { if (!cancelled) { loaded = { view: v, ...r }; loadError = null; loading = false; } },
      e => { if (!cancelled) { loaded = null; loadError = e instanceof Error ? e.message : String(e); loading = false; } }
    );
    // A PDF export waits for quick results, not for an ordination of many samples.
    if (block.plotType !== 'beta-diversity' && block.plotType !== 'variable-screen') trackRender(job);
    return () => { cancelled = true; };
  });

  // ─── PERMANOVA: requested only where its table is shown, and apart from the PCoA ─
  let permanova = $state.raw<PermanovaResult | null>(null);
  let permanovaBusy = $state(false);
  let permanovaError = $state<string | null>(null);
  const permanovaKey = $derived(block.plotType === 'beta-diversity' && shouldRender && (betaView === 'all' || betaView === 'drivers')
    ? JSON.stringify({
      distanceMetric: betaParams.distanceMetric,
      normalization: effectiveNormalization(betaParams.distanceMetric, betaParams.normalization),
      covariates: betaParams.covariates
    }) : null);

  $effect(() => {
    if (!view || !permanovaKey) {
      permanova = null;
      permanovaBusy = false;
      return;
    }
    let cancelled = false;
    permanovaBusy = true;
    permanovaError = null;
    compute.permanova(viewSpec, JSON.parse(permanovaKey), block.id)
      .then(r => { if (!cancelled) { permanova = r; permanovaBusy = false; } })
      .catch(e => { if (!cancelled) { permanova = null; permanovaError = e instanceof Error ? e.message : String(e); permanovaBusy = false; } });
    return () => { cancelled = true; };
  });

  /** SIMPER for two groups of this block's colour-by variable, on the block's view + settings. */
  function runSimper(groupA: string, groupB: string) {
    const groupBy = betaParams.colorBy;
    if (!groupBy) return Promise.resolve(null);
    return compute.simper(viewSpec, betaParams, groupBy, groupA, groupB, block.id);
  }

  // ─── Abundance plot: differential-abundance test via the compute worker ──────
  let daResult = $state.raw<DifferentialAbundance | null>(null);
  let daComputing = $state(false);
  const daGroup = $derived(block.plotType === 'abundance-plot' && shouldRender && (params.diffAbundance ?? true) ? params.groupBy ?? null : null);

  $effect(() => {
    const groupBy = daGroup;
    if (!store.phyloseqData || !groupBy) {
      daResult = null;
      daComputing = false;
      return;
    }
    let cancelled = false;
    daComputing = true;
    compute.diff(viewSpec, { groupBy, methods: ['clr-rank'], covariates: [], minPrevalence: 0 }, block.id)
      .then(r => { if (!cancelled) { daResult = r?.[0] ?? null; daComputing = false; } })
      .catch(() => { if (!cancelled) { daResult = null; daComputing = false; } });
    return () => { cancelled = true; };
  });

  // ─── Taxonomic barplot: aggregation off-main-thread via the compute worker ───
  let barplotResult = $state.raw<BarplotResult | null>(null);
  /** Grouping that `barplotResult` was made for. */
  let barplotGroup = $state<string | null>(null);
  let barplotComputing = $state(false);
  const barplotKey = $derived(JSON.stringify({
    groupBy: params.groupBy ?? null,
    topN: params.topN ?? 9,
    focusTaxa: params.focusTaxa ?? [],
    summarizeOther: params.summarizeOther ?? false
  } satisfies BarplotOptions));

  $effect(() => {
    if (block.plotType !== 'taxonomic-barplot' || !store.phyloseqData || !shouldRender) {
      barplotResult = null;
      barplotComputing = false;
      return;
    }
    let cancelled = false;
    barplotComputing = true;
    const options = JSON.parse(barplotKey) as BarplotOptions;
    trackRender(compute.barplot(viewSpec, options, block.id)
      .then(r => { if (!cancelled) { barplotResult = r; barplotGroup = options.groupBy ?? null; barplotComputing = false; } })
      .catch(() => { if (!cancelled) { barplotResult = null; barplotComputing = false; } }));
    return () => { cancelled = true; };
  });

  // ─── Taxon / focus picker options: ranked taxa list, computed in the worker ──
  // Keyed on the *live* (pending) filters/rank so the picker reflects in-progress
  // edits even in manual-apply mode, without re-scanning the matrix on the UI thread.
  let focusOptions = $state.raw<string[]>([]);
  const pickerKey = $derived.by(() => {
    if (block.plotType !== 'taxonomic-barplot' && block.plotType !== 'abundance-plot' && block.plotType !== 'custom') return null;
    const live = store.blockInput(block);
    return JSON.stringify({
      sampleFilter: live.sampleFilter,
      taxonFilter: live.taxonFilter,
      rankLevel: meta.rank || meta.custom ? (live.params.rankLevel ?? null) : null
    });
  });

  $effect(() => {
    if (!store.phyloseqData || !pickerKey) {
      focusOptions = [];
      return;
    }
    let cancelled = false;
    compute.taxaList(JSON.parse(pickerKey))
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
    if ((meta.facet || meta.custom) && facetBy.length) parts.push(`split by ${facetBy.map(k => (k === COMBINED_LABEL && params.combine ? combinedNames(params.combine).label : k)).join(' and ')}`);
    // Name what is really applied: rarefaction is skipped for data without counts.
    const normalization = meta.distance || meta.screen ? effectiveNormalization(betaParams.distanceMetric, betaParams.normalization) : alphaParams.normalization;
    if (meta.normalization && normalization !== 'none') parts.push(normalization);
    if ((meta.distance || meta.screen) && params.distanceMetric) parts.push(params.distanceMetric);
    if (block.plotType === 'beta-diversity' && params.betaView && params.betaView !== 'all') parts.push(BETA_VIEW_LABELS[params.betaView]);
    if (input.sampleFilter) parts.push(`samples: ${input.sampleFilter.name}`);
    if (input.taxonFilter) parts.push(`taxa: ${input.taxonFilter.name}`);
    return parts.join(' · ');
  })());
  /** Nothing to show yet: a PDF leaves such a block out. */
  const notReady = $derived(
    block.plotType === 'differential-abundance' ? !store.daRun(block.id)
      : awaitingRender || (block.plotType === 'taxonomic-barplot' ? barplotComputing && !barplotResult : (loading && !loaded) || (permanovaBusy && !permanova))
  );
</script>

{#snippet stopButton()}
  <button onclick={() => compute.stopScreen(block.id)} class="text-[11px] px-2 py-0.5 rounded border border-outline-variant/40 hover:text-primary">Stop</button>
{/snippet}

<div data-not-ready={notReady || undefined}>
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
    <p class="block-subtitle text-[11px] text-on-surface-variant italic">{subtitle}</p>
  {:else}
    <div class="block-subtitle"></div>
  {/if}

  {#if showParams}
    <PlotParamsPanel {block} {store} {focusOptions} />
  {/if}

  {#if awaitingRender && block.plotType !== 'differential-abundance'}
    <div class="flex flex-col items-center justify-center gap-3 p-10 text-center">
      <span class="material-symbols-outlined text-tertiary/70" style="font-size:34px">bolt</span>
      <p class="text-sm text-on-surface-variant max-w-xs">
        {#if meta.screen}Tests every metadata variable. With many variables and samples this takes minutes; it runs in the background.
        {:else}Auto-render is off{' '}{#if store.isLargeDataset}for this large dataset ({store.phyloseqData?.nSamples} samples × {store.phyloseqData?.nTaxa} taxa){:else}for this plot type{/if}.{/if}
      </p>
      <button onclick={() => store.applyBlock(block.id)}
        class="btn-primary text-xs py-1.5 px-4 flex items-center gap-1.5">
        <span class="material-symbols-outlined text-sm">play_arrow</span>{meta.screen ? 'Run screen' : 'Render plot'}
      </button>
      <p class="text-[10px] text-on-surface-variant/60">Enable “Auto-apply changes” in the params panel to render live.</p>
    </div>
  {:else if block.plotType === 'taxonomic-barplot'}
    {#if view && barplotResult && barplotResult.nSamples > 0}
      <div class="relative">
        {#if barplotComputing}
          <div class="compute-overlay slow-only"><span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span> Recomputing…</div>
        {/if}
        <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
          <TaxonomicBarplot result={barplotResult} groupBy={barplotGroup} {view} {facetBy} />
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
  {:else if loadError === STOPPED}
    <div class="flex flex-col items-center gap-3 p-10 text-center text-sm text-on-surface-variant">
      Stopped.
      <button onclick={() => attempt++} class="btn-primary text-xs py-1.5 px-4 flex items-center gap-1.5">
        <span class="material-symbols-outlined text-sm">play_arrow</span>Run screen
      </button>
    </div>
  {:else if loadError}
    <p class="text-on-surface-variant text-sm p-4 text-center italic">This block could not be computed: {loadError}</p>
  {:else if !loaded}
    <div class="slow-only flex items-center justify-center gap-2 p-10 text-on-surface-variant text-sm">
      <span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span>
      {block.plotType === 'beta-diversity' ? `Computing PCoA (${view.nSamples} samples)…` : progress ? `${progress}…` : 'Computing…'}
      {#if meta.screen}{@render stopButton()}{/if}
    </div>
  {:else}
    <div class="relative">
      {#if loading}
        <div class="compute-overlay slow-only">
          <span class="material-symbols-outlined animate-spin text-tertiary">progress_activity</span> {progress ? `${progress}…` : 'Recomputing…'}
          {#if meta.screen}{@render stopButton()}{/if}
        </div>
      {/if}
      {#if loaded.screen}
        {#if loaded.screen.result}
          <VariableScreen result={loaded.screen.result} method={loaded.screen.options.method} minPrevalence={loaded.screen.options.minPrevalence} />
        {:else}
          <p class="text-on-surface-variant text-sm p-4 text-center italic">The variable screen needs at least 5 samples after filtering.</p>
        {/if}
      {:else if block.plotType === 'data-table'}
        {#if loaded.features}
          <DataTable data={loaded.view} features={loaded.features} columns={params.tableColumns} fileName={store.fileName} />
        {/if}
      {:else if block.plotType === 'beta-diversity' && loaded.view.nSamples < 3}
        <p class="text-on-surface-variant text-sm p-4 text-center italic">
          Beta diversity needs at least 3 samples after filtering.
        </p>
      {:else}
        <ResizablePlot scale={params.plotScale ?? 1} targetScale={block.params.plotScale ?? 1} onScaleChange={onScale}>
          {#if block.plotType === 'sequencing-depth' && loaded.qc}
            <SequencingDepthPlot qcMetrics={loaded.qc} isRawCounts={loaded.view.isRawCounts} view={loaded.view} {facetBy} {freeY} />
          {:else if block.plotType === 'observed-taxa' && loaded.qc}
            <ObservedTaxaPlot qcMetrics={loaded.qc} groupBy={params.groupBy} phyloseqData={loaded.view}
              chartStyle={params.chartStyle ?? 'bar'} sortByGroup={params.sortByGroup ?? false} {facetBy} {freeY} />
          {:else if block.plotType === 'abundance-plot' && loaded.taxa}
            <AbundancePlot data={loaded.view} values={loaded.taxa[0]?.values ?? null} groupBy={params.groupBy} taxon={loaded.taxa[0]?.taxon ?? null}
              showViolin={params.showViolin ?? false} logScale={params.logScale ?? false}
              excludeAbsent={params.excludeAbsent ?? false}
              da={daResult} daComputing={daComputing} {facetBy} {freeY} />
          {:else if block.plotType === 'custom' && loaded.features}
            <CustomPlot data={loaded.view} features={loaded.features} spec={customSpec} taxa={loaded.taxa} taxonScale={params.taxonScale ?? 'relative'}
              excludeAbsent={params.excludeAbsent ?? false} combine={params.combine} />
          {:else if block.plotType === 'alpha-diversity' && loaded.alpha}
            <AlphaDiversity results={loaded.alpha} params={alphaParams} phyloseqData={loaded.view} {facetBy} {freeY} />
          {:else if block.plotType === 'beta-diversity' && (loaded.ordination || betaView === 'drivers' || betaView === 'simper')}
            <BetaDiversity ordination={loaded.ordination ?? null} params={betaParams} phyloseqData={loaded.view} {betaView}
              {permanova} {permanovaBusy} {permanovaError} ellipses={params.ellipses ?? false} {facetBy} simper={runSimper} onColorBy={(v) => store.updatePlotParams(block.id, { groupBy: v })} />
          {/if}
        </ResizablePlot>
      {/if}
    </div>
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
  /* Most results arrive within a moment: show progress only when they don't. */
  .slow-only { animation: slow-only 0.15s 0.25s both; }
  @keyframes slow-only { from { opacity: 0; } }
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

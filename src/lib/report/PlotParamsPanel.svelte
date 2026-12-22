<script lang="ts">
  import type { PlotBlock, RankLevel, Geom, PlotAes, AxisTransform, BarStat, BarPosition, BarOrder, LegendPos, ModebarPos, BetaView, PlotStyle, TaxonScale } from '$lib/types.js';
  import { PALETTES } from '$lib/plotTheme.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { PLOT_META, DISTANCE_LABELS, ALPHA_METRIC_LABELS, BETA_VIEW_LABELS } from './blockMeta.js';
  import { featureFields, SAMPLE_FIELD, SAMPLE_GEOMS, barsStack, combinedFields, combinedNames, COMBINED_VALUE, COMBINED_LABEL, taxonFields, taxonOf, taxonKey, scalesX, GEOM_AES, GEOM_LABELS, type FieldType } from './customPlot.js';
  import TaxonMultiSelect from './TaxonMultiSelect.svelte';
  import SearchSelect from './SearchSelect.svelte';
  import HelpTip from './HelpTip.svelte';
  import { ANALYSIS_KIND } from '$lib/analyses.js';
  import { analysisView } from './analysisView.svelte.js';
  import { DA_METHODS, DA_METHOD_KEYS, blockMethods } from './daMethods.js';
  import type { DAMethod } from '$lib/types.js';

  interface Props {
    block: PlotBlock;
    store: AppStore;
    /** Taxa names (current rank) for the focus-taxon picker, ordered by abundance. */
    focusOptions?: string[];
  }

  let { block, store, focusOptions = [] }: Props = $props();

  const meta = $derived(PLOT_META[block.plotType]);
  const p = $derived(block.params);
  type Metric = 'shannon' | 'simpson' | 'observed' | 'chao1';

  function set(changes: Parameters<AppStore['updatePlotParams']>[1]) {
    store.updatePlotParams(block.id, changes);
  }

  const selectedMetric = $derived((p.metrics?.[0] ?? 'shannon') as Metric);

  // Relative-abundance input can't support rarefaction or Chao1 (both need raw
  // counts). Hide those options and coerce any stale selection to a valid one.
  const isRawCounts = $derived(store.isRawCounts);

  const metricEntries = $derived(
    Object.entries(ALPHA_METRIC_LABELS).filter(([k]) => isRawCounts || k !== 'chao1')
  );
  const metricValue = $derived(!isRawCounts && selectedMetric === 'chao1' ? 'shannon' : selectedMetric);

  // ─── Custom plot: ggplot-style geom + aesthetic mapping ───────────────────────
  const customFields = $derived(store.phyloseqData ? featureFields(store.phyloseqData) : []);
  const geom = $derived((p.geom ?? 'point') as Geom);
  const aes = $derived((p.aes ?? {}) as PlotAes);

  type AesKey = keyof PlotAes;
  const AES_LABELS: Record<AesKey, string> = {
    x: 'X', y: 'Y', color: 'Color', fill: 'Fill', shape: 'Shape (pch)', size: 'Size', group: 'Group'
  };
  /** Which field types an aesthetic accepts; undefined = any. */
  function allowedTypes(a: AesKey): FieldType[] | undefined {
    if (a === 'size') return ['numeric'];
    if (a === 'shape' || a === 'fill' || a === 'group') return ['categorical'];
    if (a === 'y' && (geom === 'boxplot' || geom === 'violin' || geom === 'col')) return ['numeric'];
    if (a === 'x' && geom === 'density') return ['numeric'];
    return undefined;
  }
  function fieldsFor(a: AesKey) {
    if (a === 'x' && SAMPLE_GEOMS.includes(geom)) return [SAMPLE_FIELD, ...plotFields];
    const allow = allowedTypes(a);
    return allow ? plotFields.filter(f => allow.includes(f.type)) : plotFields;
  }

  function setGeom(next: Geom) {
    set({ geom: next, ...(aes.x === SAMPLE_FIELD.key && !SAMPLE_GEOMS.includes(next) ? { aes: { ...aes, x: null } } : {}) });
  }

  // Taxa become mappable variables once picked.
  const taxonScale = $derived<TaxonScale>(p.taxonScale ?? 'relative');
  const plotFields = $derived([...combinedFields(p.combine), ...customFields, ...taxonFields(p.taxa ?? [], taxonScale)]);
  const facetOptions = $derived(plotFields.filter(f => f.type === 'categorical'));
  const isNumeric = (key: string | null | undefined) => plotFields.find(f => f.key === key)?.type === 'numeric';

  /** Change the picked taxa: unmap those that went, and put a new one on a free Y. */
  function setTaxa(taxa: string[], changes: { rankLevel?: RankLevel } = {}) {
    const next = Object.fromEntries(Object.entries(aes).map(([a, key]) => {
      const taxon = taxonOf(key);
      return [a, taxon !== null && !taxa.includes(taxon) ? null : key];
    })) as PlotAes;
    const added = taxa.find(t => !(p.taxa ?? []).includes(t));
    if (added && !next.y && GEOM_AES[geom].includes('y')) next.y = taxonKey(added);
    set({ taxa, aes: next, ...changes });
  }
  /** Numeric columns that can be combined into one variable. */
  const combinable = $derived(customFields.filter(f => f.type === 'numeric'));
  const combineNames = $derived(p.combine ? combinedNames({ columns: p.combine.columns }) : null);

  /** Change the combined columns; a new combination goes where its values and names are usually wanted. */
  function setCombined(columns: string[]) {
    const had = combinedFields(p.combine).length > 0;
    const combine = columns.length ? { ...p.combine, columns } : undefined;
    const has = combinedFields(combine).length > 0;
    const next: PlotAes = { ...aes };
    let facetBy = p.facetBy;
    if (has && !had) {
      const axis = geom === 'density' ? 'x' : 'y';
      if (!next[axis] || columns.includes(next[axis]!)) next[axis] = COMBINED_VALUE;
      const group = GEOM_AES[geom].includes('color') ? 'color' : 'fill';
      if (!next[group]) next[group] = COMBINED_LABEL;
    } else if (had && !has) {
      for (const a of Object.keys(next) as AesKey[]) if (next[a] === COMBINED_VALUE || next[a] === COMBINED_LABEL) next[a] = null;
      facetBy = facetBy?.filter(k => k !== COMBINED_LABEL);
    }
    set({ combine, aes: next, facetBy });
  }

  /** Holds this block's statistics settings. */
  const kind = $derived(ANALYSIS_KIND[block.plotType]);
  const analysis = $derived(kind ? store.getAnalysis(p.analysis) : null);
  const HOLDS = { metadata: 'and variables', compare: 'rank, distance and adjustment', taxa: 'tested variable, ranks, methods and adjustment', alpha: 'rank and normalization' };

  function pickAnalysis(select: HTMLSelectElement) {
    const id = select.value;
    if (id === 'new') {
      const { sampleFilter = null, taxonFilter = null } = p;
      const a = store.addAnalysis('taxa', { sampleFilter, taxonFilter, variable: p.groupBy ?? null, ranks: [p.rankLevel ?? ''] });
      set({ analysis: a.id });
    } else if (id) {
      set({ analysis: id });
    } else {
      // Without the test, the plot keeps showing the same samples and groups.
      const { sampleFilter, taxonFilter, groupBy, rankLevel } = store.blockInput(block).params;
      set({ analysis: null, sampleFilter, taxonFilter, groupBy, rankLevel });
    }
  }
  const sharedBy = $derived(analysis ? store.analysisBlocks(analysis.id).length : 0);

  /** Beta-diversity sub-view of this block (irrelevant for other plot types). */
  const betaView = $derived(p.betaView ?? 'all');
  /** Colour-by only matters where points are drawn: not for the scree plot, heatmap or PERMANOVA table. */
  const flat = $derived(betaView === 'all' || betaView === 'ordination' || betaView === 'dbrda' || betaView === 'envfit');
  const usesGroup = $derived(!meta.distance || flat || betaView === 'ordination3d' || betaView === 'simper');

  // ─── Tabs ───────────────────────────────────────────────────────────────────
  type Tab = 'data' | 'text' | 'legend' | 'filters';
  let tab = $state<Tab>('data');
  /** Appearance tabs only make sense for blocks that draw charts. */
  const hasLookTabs = $derived(!meta.da && !meta.dataTable && !meta.screen && !meta.assoc && !(meta.distance && (betaView === 'drivers' || betaView === 'simper')));
  // A tab can disappear (e.g. switching a beta block to the table view): fall back to Data.
  $effect(() => { if (!hasLookTabs && (tab === 'text' || tab === 'legend')) tab = 'data'; });
  const tabs = $derived<{ key: Tab; label: string; icon: string; count?: number }[]>([
    { key: 'data', label: 'Data', icon: 'database' },
    ...(hasLookTabs
      ? [
          { key: 'text' as Tab, label: 'Axes & text', icon: 'format_size', count: Object.keys(p.style ?? {}).filter(k => k !== 'palette').length },
          { key: 'legend' as Tab, label: 'Legend & colours', icon: 'palette', count: (p.style?.palette ? 1 : 0) + (p.modebarPos ? 1 : 0) + (!meta.custom && p.legendPos ? 1 : 0) }
        ]
      : []),
    // An analysis brings its own filters.
    ...(analysis ? [] : [{ key: 'filters' as Tab, label: 'Filters', icon: 'filter_alt', count: (p.sampleFilter ? 1 : 0) + (p.taxonFilter ? 1 : 0) }])
  ]);

  // ─── Appearance ─────────────────────────────────────────────────────────────
  const st = $derived<PlotStyle>(p.style ?? {});
  /** Merge style changes; keys set to undefined are dropped so an untouched block stays clean. */
  function setStyle(changes: Partial<PlotStyle>) {
    const next = { ...st, ...changes } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    set({ style: Object.keys(next).length ? (next as PlotStyle) : undefined });
  }
  const hasLook = $derived(!!p.style || !!p.modebarPos || (!meta.custom && !!p.legendPos));
  function resetLook() {
    set({ style: undefined, modebarPos: undefined, ...(meta.custom ? {} : { legendPos: undefined }) });
  }

  function setAes(a: AesKey, value: string | null) {
    set({ aes: { ...aes, [a]: value } });
  }

  // ─── Data Table: which per-sample feature columns to display ──────────────────
  // `tableColumns` undefined/empty = show every column.
  const tableCols = $derived(p.tableColumns ?? []);
  const showingAllCols = $derived(tableCols.length === 0);
  function toggleColumn(key: string) {
    // Materialize "all" into an explicit list on first deselect, so unchecking one
    // column keeps the rest visible instead of collapsing back to the all-columns
    // default. Drop the "none" sentinel so it never lingers in the saved list.
    const base = (tableCols.length ? tableCols : customFields.map(f => f.key)).filter(k => k !== '__none__');
    const next = base.includes(key) ? base.filter(k => k !== key) : [...base, key];
    set({ tableColumns: next });
  }
</script>

{#snippet rankLevel()}
    <div class="field">
      <label for="rank-{block.id}">Rank level</label>
      <select id="rank-{block.id}" class="select-field"
        value={p.rankLevel ?? ''}
        onchange={(e) => set({ rankLevel: ((e.target as HTMLSelectElement).value || null) as RankLevel })}>
        <option value="">OTU / ASV (no aggregation)</option>
        {#each store.taxonomyRanks as rank}<option value={rank}>{rank}</option>{/each}
      </select>
    </div>
{/snippet}

{#snippet facetPicker()}
      <div class="field sm:col-span-2" data-testid="facet-by">
        <div class="name"><span class="label">Split into panels by</span><HelpTip about="Split into panels by" text={`One panel per value, or per combination of values with several variables. Categorical columns only; a column of number codes can be set to Categorical in Edit Data.${meta.distance ? ' Splits the 2D PCoA; the other views stay whole.' : ''}`} /></div>
        <TaxonMultiSelect noun="variables" options={facetOptions.map(f => f.key)}
          labels={Object.fromEntries(facetOptions.map(f => [f.key, f.label]))}
          selected={(p.facetBy ?? []).filter(k => facetOptions.some(f => f.key === k))} onChange={(v) => set({ facetBy: v })}
          placeholder="Nothing (one plot)" />
        {#if (p.facetBy ?? []).some(k => facetOptions.some(f => f.key === k)) && !meta.distance && block.plotType !== 'taxonomic-barplot'}
          <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant mt-2" for="freey-{block.id}">
            <input id="freey-{block.id}" type="checkbox" checked={p.facetFreeY ?? false}
              onchange={(e) => set({ facetFreeY: e.currentTarget.checked || undefined })} />
            Own Y axis scale for each panel
          </label>
        {/if}
      </div>
{/snippet}

<div class="params-panel grid grid-cols-1 sm:grid-cols-2 gap-x-6
            bg-surface-container-low rounded-lg border border-outline-variant/20">

  <!-- Apply mode for this block (DA module is run-on-submit; no live apply) -->
  {#if !meta.da && analysis?.kind !== 'compare' && analysis?.kind !== 'metadata'}
  <div class="apply-row sm:col-span-2 flex items-center justify-between pb-3 border-b border-outline-variant/20">
    <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="auto-{block.id}">
      <input id="auto-{block.id}" type="checkbox"
        checked={store.isAutoApply(block)}
        onchange={(e) => store.setBlockAutoApply(block.id, (e.target as HTMLInputElement).checked)} />
      Auto-apply changes
    </label>
    {#if !store.isAutoApply(block)}
      <button onclick={() => store.applyBlock(block.id)} disabled={!store.blockIsDirty(block)}
        class="text-[11px] px-3 py-1 rounded flex items-center gap-1 transition-all
               {store.blockIsDirty(block)
                 ? 'bg-primary/20 text-primary border border-primary/40 hover:bg-primary/30'
                 : 'text-on-surface-variant/40 border border-outline-variant/30 cursor-default'}">
        <span class="material-symbols-outlined" style="font-size:14px">refresh</span>Apply
      </button>
    {/if}
  </div>
  {/if}

  <div class="tabs sm:col-span-2" role="tablist">
    {#each tabs as t}
      <button type="button" role="tab" aria-selected={tab === t.key} class="tab" class:on={tab === t.key}
        onclick={() => (tab = t.key)}>
        <span class="material-symbols-outlined" style="font-size:15px">{t.icon}</span>{t.label}
        {#if t.count}<span class="tab-count">{t.count}</span>{/if}
      </button>
    {/each}
  </div>

  {#if tab === 'data'}
  {#if kind}
    <div class="field sm:col-span-2" data-testid="analysis-picker">
      <div class="name">
        <label for="analysis-{block.id}">{meta.abundance ? 'Test' : 'Analysis'}</label>
        <HelpTip about="Analysis" text={meta.abundance
          ? 'Shows the result of a differential abundance analysis for this taxon. The analysis then also decides the samples and the grouping variable.'
          : `Holds everything that changes the numbers: samples, ${HOLDS[kind]}. The settings below only change what is shown.`} />
      </div>
      <select id="analysis-{block.id}" class="select-field" value={analysis?.id ?? ''} onchange={(e) => pickAnalysis(e.currentTarget)}>
        {#if meta.abundance}<option value="">No test</option>{/if}
        {#each store.analysesOf(kind) as a, i}<option value={a.id}>{i + 1}. {store.analysisLabel(a)}</option>{/each}
        {#if meta.abundance && !analysis}<option value="new">+ New test{p.groupBy ? ` for ${p.groupBy}` : ''}</option>{/if}
      </select>
      {#if analysis}
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" class="col-link" onclick={() => analysisView.show(analysis.id)}>
            {sharedBy > 1 ? `Change for all ${sharedBy} blocks` : 'Change settings'}
          </button>
          {#if sharedBy > 1}
            <button type="button" class="col-link" onclick={() => { const id = store.copyAnalysis(analysis.id, block.id); if (id) analysisView.show(id); }}>
              Make a copy for this block
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  {#if meta.da}
    <div class="field">
      <label for="rows-{block.id}">Rows in summary table</label>
      <input id="rows-{block.id}" type="number" min="5" max="200" class="select-field"
        value={p.topN ?? 20}
        oninput={(e) => set({ topN: Math.max(5, Number((e.target as HTMLInputElement).value) || 20) })} />
    </div>
  {/if}

  {#if block.plotType === 'sequencing-depth'}
    <div class="field sm:col-span-2" data-testid="reads-column">
      <div class="name"><label for="reads-{block.id}">Total reads from</label><HelpTip about="Total reads from" text={`A numeric metadata column with the number of reads per sample, e.g. from the sequencing run or before filtering.${isRawCounts ? '' : ' This dataset holds relative abundances, so binfire cannot calculate reads from it.'}`} /></div>
      <SearchSelect id="reads-{block.id}" value={p.readsColumn} onChange={(v) => set({ readsColumn: v || null })}
        options={store.metadataColumns.filter(c => customFields.some(f => f.key === c && f.type === 'numeric'))} clearable
        placeholder={isRawCounts ? 'Abundance table (sum per sample)' : 'Pick a metadata column'} />
    </div>
  {/if}

  {#if meta.facet && facetOptions.length > 0 && (!meta.distance || flat)}
    {@render facetPicker()}
  {/if}

  {#if meta.custom}
    <div class="field sm:col-span-2">
      <label for="geom-{block.id}">Geom</label>
      <select id="geom-{block.id}" class="select-field"
        value={geom}
        onchange={(e) => setGeom(e.currentTarget.value as Geom)}>
        {#each Object.entries(GEOM_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>

    {#if customFields.length === 0}
      <p class="hint sm:col-span-2">No dataset loaded — aesthetics become available once data is imported.</p>
    {:else}
      <div class="field">
        <label for="taxrank-{block.id}">Taxa: rank level</label>
        <select id="taxrank-{block.id}" class="select-field"
          value={p.rankLevel ?? ''}
          onchange={(e) => setTaxa([], { rankLevel: ((e.target as HTMLSelectElement).value || null) as RankLevel })}>
          <option value="">OTU / ASV (no aggregation)</option>
          {#each store.taxonomyRanks as rank}<option value={rank}>{rank}</option>{/each}
        </select>
      </div>
      <div class="field">
        <label for="taxscale-{block.id}">Taxa: abundance as</label>
        <select id="taxscale-{block.id}" class="select-field"
          value={taxonScale}
          onchange={(e) => set({ taxonScale: (e.target as HTMLSelectElement).value as TaxonScale })}>
          <option value="relative">Relative abundance (%)</option>
          <option value="clr">CLR (as in Differential Abundance)</option>
          <option value="raw">{isRawCounts ? 'Read counts' : 'Values as loaded'}</option>
        </select>
      </div>
      <div class="field sm:col-span-2">
        <div class="name"><span class="label">Taxa to plot</span><HelpTip about="Taxa to plot" text="Picked taxa appear in the lists below, e.g. a taxon on Y against a numeric metadata column on X." /></div>
        <TaxonMultiSelect options={focusOptions} selected={p.taxa ?? []} onChange={(v) => setTaxa(v)}
          placeholder="Search for taxa to use as variables…" />
      </div>
      {#if p.taxa?.length}
        <div class="checkbox-row sm:col-span-2 flex items-center">
          <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="absent-{block.id}">
            <input id="absent-{block.id}" type="checkbox"
              checked={p.excludeAbsent ?? false}
              onchange={(e) => set({ excludeAbsent: (e.target as HTMLInputElement).checked })} />
            Exclude samples where the plotted taxon is absent
          </label>
        </div>
      {/if}

      <div class="field sm:col-span-2" data-testid="combine">
        <div class="name"><span class="label">Combine columns into one variable</span><HelpTip about="Combine columns" text="Stacks numeric columns in the same unit, e.g. CAL600 and CAL1800, for this plot only. Their values and their names become two variables in the lists below." /></div>
        <TaxonMultiSelect noun="columns" options={combinable.map(f => f.key)}
          labels={Object.fromEntries(combinable.map(f => [f.key, f.label]))}
          selected={p.combine?.columns ?? []} onChange={setCombined}
          placeholder="Nothing combined" />
        {#if p.combine?.columns.length === 1}<p class="hint">Pick at least one more column.</p>{/if}
      </div>
      {#if p.combine && p.combine.columns.length > 1}
        <div class="field">
          <label for="cvalue-{block.id}">Name of the values</label>
          <input id="cvalue-{block.id}" type="text" class="select-field" placeholder={combineNames?.value} value={p.combine.valueName ?? ''}
            onchange={(e) => set({ combine: { ...p.combine!, valueName: (e.target as HTMLInputElement).value.trim() || undefined } })} />
        </div>
        <div class="field">
          <label for="cname-{block.id}">Name of the column names</label>
          <input id="cname-{block.id}" type="text" class="select-field" placeholder={combineNames?.label} value={p.combine.labelName ?? ''}
            onchange={(e) => set({ combine: { ...p.combine!, labelName: (e.target as HTMLInputElement).value.trim() || undefined } })} />
        </div>
      {/if}

      {#each GEOM_AES[geom] as a}
        <div class="field">
          <label for="aes-{a}-{block.id}">{AES_LABELS[a]}</label>
          <SearchSelect id="aes-{a}-{block.id}" value={aes[a]} onChange={(v) => setAes(a, v || null)}
            options={fieldsFor(a).map(f => ({ value: f.key, label: f.label }))} clearable placeholder="None" />
        </div>
      {/each}

      {#if geom === 'col'}
        <div class="field">
          <label for="barstat-{block.id}">Bar height</label>
          <select id="barstat-{block.id}" class="select-field" value={p.barStat ?? 'sum'}
            onchange={(e) => set({ barStat: e.currentTarget.value as BarStat })}>
            <option value="sum">Sum (as geom_col)</option>
            <option value="mean">Mean</option>
            <option value="median">Median</option>
          </select>
        </div>
      {/if}
      {#if geom === 'bar' || geom === 'col'}
        {#if aes.fill && barsStack({ geom, barStat: p.barStat })}
          <div class="field">
            <label for="barpos-{block.id}">Fill groups</label>
            <select id="barpos-{block.id}" class="select-field" value={p.barPosition ?? 'stack'}
              onchange={(e) => set({ barPosition: e.currentTarget.value as BarPosition })}>
              <option value="stack">Stacked</option>
              <option value="dodge">Side by side</option>
              <option value="fill">Stacked to 100%</option>
            </select>
          </div>
        {/if}
        {#if !isNumeric(aes.x)}
          <div class="field">
            <label for="barorder-{block.id}">Order of bars</label>
            <select id="barorder-{block.id}" class="select-field" value={p.barOrder ?? 'name'}
              onchange={(e) => set({ barOrder: e.currentTarget.value as BarOrder })}>
              <option value="name">By name</option>
              <option value="height">Highest first</option>
            </select>
          </div>
        {/if}
      {/if}

      {@render facetPicker()}

      {#if scalesX(plotFields, { geom, x: p.aes?.x ?? null })}
        <div class="field">
          <label for="xtrans-{block.id}">X axis scale</label>
          <select id="xtrans-{block.id}" class="select-field" data-testid="x-scale"
            value={p.xTrans ?? 'linear'}
            onchange={(e) => set({ xTrans: (e.target as HTMLSelectElement).value as AxisTransform })}>
            <option value="linear">Linear</option>
            <option value="log">Log₁₀</option>
            <option value="reverse">Reversed</option>
          </select>
        </div>
      {/if}

      {#if GEOM_AES[geom].includes('y') || geom === 'bar'}
        <div class="field">
          <label for="ytrans-{block.id}">Y axis scale</label>
          <select id="ytrans-{block.id}" class="select-field"
            value={p.yTrans ?? 'linear'}
            onchange={(e) => set({ yTrans: (e.target as HTMLSelectElement).value as AxisTransform })}>
            <option value="linear">Linear</option>
            <option value="log">Log₁₀</option>
            <option value="reverse">Reversed</option>
          </select>
        </div>
      {/if}

      <div class="field">
        <label for="legend-{block.id}">Legend position</label>
        <select id="legend-{block.id}" class="select-field"
          value={p.legendPos ?? 'bottom'}
          onchange={(e) => set({ legendPos: (e.target as HTMLSelectElement).value as LegendPos })}>
          <option value="bottom">Bottom</option>
          <option value="right">Right</option>
          <option value="top">Top</option>
          <option value="hidden">Hidden (no legend)</option>
        </select>
      </div>

      {#if geom === 'point'}
        <div class="checkbox-row sm:col-span-2 flex items-center">
          <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="trend-{block.id}">
            <input id="trend-{block.id}" type="checkbox"
              checked={p.trendLine ?? false}
              disabled={!isNumeric(aes.x) || !isNumeric(aes.y)}
              onchange={(e) => set({ trendLine: (e.target as HTMLInputElement).checked })} />
            Trend line and Spearman correlation{isNumeric(aes.x) && isNumeric(aes.y) ? '' : ' (needs numeric X and Y)'}
          </label>
        </div>
      {/if}
    {/if}
  {/if}

  {#if meta.dataTable}
    <div class="field sm:col-span-2">
      <div class="flex items-center justify-between">
        <div class="name"><span class="label">Columns</span><HelpTip about="Columns" text="The Sample column is always shown. Sorting, filters, row selection and CSV export are on the table itself." /></div>
        <div class="flex gap-3">
          <button type="button" class="col-link" onclick={() => set({ tableColumns: [] })}>All</button>
          <button type="button" class="col-link" onclick={() => set({ tableColumns: ['__none__'] })}>None</button>
        </div>
      </div>
      {#if customFields.length === 0}
        <p class="hint">No dataset loaded — columns become available once data is imported.</p>
      {:else}
        <div class="rank-grid">
          {#each customFields as f}
            {@const checked = showingAllCols || tableCols.includes(f.key)}
            <label class="rank-chip {checked ? 'on' : ''}" for="col-{block.id}-{f.key}">
              <input id="col-{block.id}-{f.key}" type="checkbox" {checked}
                onchange={() => toggleColumn(f.key)} />
              {f.label}
            </label>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if meta.groupBy && usesGroup && !(meta.abundance && analysis)}
    <div class="field">
      <label for="grp-{block.id}">Group / color by</label>
      <SearchSelect id="grp-{block.id}" value={p.groupBy} onChange={(v) => set({ groupBy: v || null })}
        options={store.metadataColumns} clearable placeholder="None (all samples)" />
    </div>
  {/if}


  {#if meta.rank && !analysis}
    {@render rankLevel()}
  {:else if meta.rank && analysis && analysis.ranks.length > 1}
    <div class="field">
      <div class="name"><label for="rank-{block.id}">Rank level</label><HelpTip about="Rank level" text="The ranks of the analysis. Add more under Ranks in its settings." /></div>
      <select id="rank-{block.id}" class="select-field" value={store.blockInput(block).params.rankLevel ?? ''}
        onchange={(e) => set({ rankLevel: e.currentTarget.value })}>
        {#each analysis.ranks as rank}<option value={rank}>{rank || 'OTU / ASV'}</option>{/each}
      </select>
    </div>
  {/if}

  {#if analysis?.kind === 'compare' && analysis.distances.length > 1}
    <div class="field">
      <div class="name"><label for="dist-{block.id}">Distance</label><HelpTip about="Distance" text="The distances of the analysis. Add more under Distances in its settings." /></div>
      <select id="dist-{block.id}" class="select-field" value={store.blockInput(block).params.distanceMetric}
        onchange={(e) => set({ distanceMetric: e.currentTarget.value as (typeof analysis.distances)[number] })}>
        {#each analysis.distances as d}<option value={d}>{DISTANCE_LABELS[d]}</option>{/each}
      </select>
    </div>
  {/if}

  {#if meta.assoc}
    <div class="field">
      <div class="name"><label for="cutoff-{block.id}">Group cut-off</label><HelpTip about="Group cut-off" text="Variables related at least this strongly (0 to 1) are listed and framed as one group. 0.7 to 0.8 is common for spotting redundant variables. This only changes what is marked, not the statistics." /></div>
      <input id="cutoff-{block.id}" type="number" min="0.05" max="1" step="0.05" class="select-field" value={p.cutoff ?? 0.7}
        onchange={(e) => set({ cutoff: Math.min(1, Math.max(0.05, Number(e.currentTarget.value) || 0.7)) })} />
    </div>
    <div class="field">
      <div class="name"><label for="notsig-{block.id}">Pairs that are not significant</label><HelpTip about="Pairs that are not significant" text="Pairs with q of 0.05 or more can be drawn in grey, or removed: their cells stay empty and they are left out of the table. The tree and the groups stay as they are, since they use the strength of every pair." /></div>
      <select id="notsig-{block.id}" class="select-field" value={p.notSignificant ?? 'show'} data-testid="not-significant"
        onchange={(e) => set({ notSignificant: e.currentTarget.value === 'show' ? undefined : (e.currentTarget.value as 'grey' | 'remove') })}>
        <option value="show">Show</option>
        <option value="grey">Grey out</option>
        <option value="remove">Remove</option>
      </select>
    </div>
  {/if}

  {#if meta.distance}
    <div class="field">
      <div class="name"><label for="betaview-{block.id}">View</label>{#if betaView === 'drivers'}<HelpTip about="View" text="The PERMANOVA table tests every metadata variable, so there is no grouping variable to pick." />{/if}</div>
      <select id="betaview-{block.id}" class="select-field"
        value={p.betaView ?? 'all'}
        onchange={(e) => set({ betaView: (e.target as HTMLSelectElement).value as BetaView })}>
        {#each Object.entries(BETA_VIEW_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>

    {#if betaView === 'all' || betaView === 'ordination' || betaView === 'envfit'}
      <div class="field sm:col-span-2">
        <div class="name"><span>Variables on the plot</span><HelpTip about="Variables on the plot" text="Fits metadata variables onto the PCoA (envfit in vegan) and draws them: an arrow for a numeric variable, centroids for groups. The PCoA itself does not change. The fit is a statistic of the analysis, so run the analysis after choosing variables here for the first time. The view “Variables on the PCoA (envfit)” lists the fit of every variable." /></div>
        <TaxonMultiSelect noun="variables" options={store.metadataColumns} selected={p.fitShow ?? []} onChange={(v) => set({ fitShow: v })}
          placeholder={betaView === 'envfit' && p.fitShow === undefined ? 'The 5 best-fitting significant variables' : 'None'} />
      </div>
    {/if}
    {#if flat}
    <div class="checkbox-row sm:col-span-2 flex items-center">
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="ellipse-{block.id}">
        <input id="ellipse-{block.id}" type="checkbox"
          checked={p.ellipses ?? false}
          disabled={!p.groupBy}
          onchange={(e) => set({ ellipses: (e.target as HTMLInputElement).checked })} />
        Draw 95% ellipses around groups{p.groupBy ? '' : ' (pick a “Group / color by” first)'}
      </label>
    </div>
    {/if}

    {#if (p.betaView ?? 'all') === 'all'}
      <div class="field sm:col-span-2 flex items-end">
        <button type="button" onclick={() => store.splitBetaViews(block.id)}
          class="text-[11px] px-3 py-2 rounded border border-outline-variant/40 text-on-surface-variant hover:text-primary hover:border-primary/40 flex items-center gap-1.5 transition-all">
          <span class="material-symbols-outlined" style="font-size:15px">call_split</span>
          Pull apart into separate blocks
        </button>
      </div>
    {/if}
  {/if}

  {#if meta.topN}
    <div class="field">
      <label for="topn-{block.id}">Top taxa shown</label>
      <input id="topn-{block.id}" type="number" min="1" max="30" class="select-field"
        value={p.topN ?? 9}
        oninput={(e) => set({ topN: Math.max(1, Number((e.target as HTMLInputElement).value) || 9) })} />
    </div>
  {/if}

  {#if meta.chartStyle}
    <div class="field">
      <label for="style-{block.id}">Display as</label>
      <select id="style-{block.id}" class="select-field"
        value={p.chartStyle ?? 'bar'}
        onchange={(e) => set({ chartStyle: (e.target as HTMLSelectElement).value as 'bar' | 'box' })}>
        <option value="bar">Bar plot (per sample)</option>
        <option value="box">Box plot (per group)</option>
      </select>
    </div>

    {#if (p.chartStyle ?? 'bar') === 'bar' && p.groupBy}
      <div class="checkbox-row flex items-center">
        <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="sortgrp-{block.id}">
          <input id="sortgrp-{block.id}" type="checkbox"
            checked={p.sortByGroup ?? false}
            onchange={(e) => set({ sortByGroup: (e.target as HTMLInputElement).checked })} />
          Sort by group
        </label>
      </div>
    {/if}
  {/if}

  {#if meta.abundance}
    <div class="field sm:col-span-2">
      <span class="label">Taxon</span>
      <TaxonMultiSelect
        options={focusOptions}
        selected={p.taxon ? [p.taxon] : []}
        onChange={(v) => set({ taxon: v.length ? v[v.length - 1] : null })}
        placeholder="Search for a taxon to plot…" />
    </div>

    <div class="checkbox-row sm:col-span-2 flex flex-wrap gap-x-6 gap-y-2">
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="violin-{block.id}">
        <input id="violin-{block.id}" type="checkbox"
          checked={p.showViolin ?? false}
          onchange={(e) => set({ showViolin: (e.target as HTMLInputElement).checked })} />
        Overlay violin plot
      </label>
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="log-{block.id}">
        <input id="log-{block.id}" type="checkbox"
          checked={p.logScale ?? false}
          onchange={(e) => set({ logScale: (e.target as HTMLInputElement).checked })} />
        Log10 y-axis
      </label>
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="absent-{block.id}">
        <input id="absent-{block.id}" type="checkbox"
          checked={p.excludeAbsent ?? false}
          onchange={(e) => set({ excludeAbsent: (e.target as HTMLInputElement).checked })} />
        Exclude absent taxa
      </label>
    </div>
  {/if}

  {#if meta.metrics}
    <div class="field">
      <div class="name"><label for="metric-{block.id}">Metric</label>{#if !isRawCounts}<HelpTip about="Metric" text="Chao1 needs read counts and is not available for relative abundances. Shannon and Simpson are calculated from proportions." />{/if}</div>
      <select id="metric-{block.id}" class="select-field"
        value={metricValue}
        onchange={(e) => set({ metrics: [(e.target as HTMLSelectElement).value as Metric] })}>
        {#each metricEntries as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>
  {/if}

  {#if meta.focus}
    {@const focusTaxa = p.focusTaxa ?? []}
    <div class="field sm:col-span-2">
      <span class="label">Focus taxa</span>
      <TaxonMultiSelect
        options={focusOptions}
        selected={focusTaxa}
        onChange={(v) => set({ focusTaxa: v })}
        placeholder="None — search to highlight taxa" />
    </div>

    <div class="checkbox-row sm:col-span-2 flex items-center">
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant"
        for="sumother-{block.id}">
        <input id="sumother-{block.id}" type="checkbox"
          checked={p.summarizeOther ?? false}
          disabled={focusTaxa.length === 0}
          onchange={(e) => set({ summarizeOther: (e.target as HTMLInputElement).checked })} />
        Summarize other taxa as one grey bar
      </label>
    </div>
  {/if}
  {/if}

  <!-- Axes & text tab: tick labels, text size, axis titles, gridlines -->
  {#if tab === 'text' && hasLookTabs}
    <div class="field">
      <label for="xangle-{block.id}">X-label angle</label>
      <select id="xangle-{block.id}" class="select-field"
        value={st.xTickAngle === undefined ? '' : String(st.xTickAngle)}
        onchange={(e) => { const v = (e.target as HTMLSelectElement).value; setStyle({ xTickAngle: v === '' ? undefined : Number(v) }); }}>
        <option value="">Default</option>
        <option value="0">Horizontal (0°)</option>
        <option value="-30">Slanted (30°)</option>
        <option value="-45">Slanted (45°)</option>
        <option value="-60">Steep (60°)</option>
        <option value="-90">Vertical (90°)</option>
      </select>
    </div>

    <div class="field">
      <label for="labelmax-{block.id}">Shorten labels to</label>
      <select id="labelmax-{block.id}" class="select-field"
        value={st.labelMax ? String(st.labelMax) : ''}
        onchange={(e) => { const v = (e.target as HTMLSelectElement).value; setStyle({ labelMax: v === '' ? undefined : Number(v) }); }}>
        <option value="">Full length</option>
        <option value="10">10 characters</option>
        <option value="15">15 characters</option>
        <option value="20">20 characters</option>
        <option value="30">30 characters</option>
        <option value="40">40 characters</option>
      </select>
    </div>

    <div class="field">
      <label for="fontsize-{block.id}">Text size</label>
      <select id="fontsize-{block.id}" class="select-field"
        value={st.fontSize ? String(st.fontSize) : ''}
        onchange={(e) => { const v = (e.target as HTMLSelectElement).value; setStyle({ fontSize: v === '' ? undefined : Number(v) }); }}>
        <option value="">Default</option>
        <option value="9">Small (9 px)</option>
        <option value="11">Normal (11 px)</option>
        <option value="13">Large (13 px)</option>
        <option value="15">Larger (15 px)</option>
        <option value="18">Huge (18 px)</option>
      </select>
    </div>

    <div class="checkbox-row flex items-center">
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="hidex-{block.id}">
        <input id="hidex-{block.id}" type="checkbox"
          checked={st.hideXLabels ?? false}
          onchange={(e) => setStyle({ hideXLabels: (e.target as HTMLInputElement).checked || undefined })} />
        Hide x-axis labels
      </label>
    </div>

    <div class="field">
      <label for="xtitle-{block.id}">X-axis title</label>
      <input id="xtitle-{block.id}" type="text" class="select-field" placeholder="Default"
        value={st.xTitle ?? ''}
        onchange={(e) => setStyle({ xTitle: (e.target as HTMLInputElement).value.trim() || undefined })} />
    </div>

    <div class="field">
      <label for="ytitle-{block.id}">Y-axis title</label>
      <input id="ytitle-{block.id}" type="text" class="select-field" placeholder="Default"
        value={st.yTitle ?? ''}
        onchange={(e) => setStyle({ yTitle: (e.target as HTMLInputElement).value.trim() || undefined })} />
    </div>

    <div class="checkbox-row flex items-center">
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="grid-{block.id}">
        <input id="grid-{block.id}" type="checkbox"
          checked={st.showGrid ?? true}
          onchange={(e) => setStyle({ showGrid: (e.target as HTMLInputElement).checked ? undefined : false })} />
        Show gridlines
      </label>
    </div>

    <div class="look-actions sm:col-span-2">
      {#if hasLook}
        <button type="button" class="col-link" onclick={resetLook}
          title="Clear every appearance setting of this plot">Reset appearance</button>
      {/if}
      <button type="button" class="col-link" onclick={() => store.applyStyleToAll(block.id)}
        title="Copy this plot's appearance settings to every plot in the report">Apply to all plots</button>
    </div>
  {/if}

  <!-- Legend & colours tab: legend, Plotly toolbar, palette -->
  {#if tab === 'legend' && hasLookTabs}
    {#if !meta.custom}
      <div class="field">
        <label for="legendpos-{block.id}">Legend</label>
        <select id="legendpos-{block.id}" class="select-field"
          value={p.legendPos ?? ''}
          onchange={(e) => set({ legendPos: ((e.target as HTMLSelectElement).value || undefined) as LegendPos | undefined })}>
          <option value="">Default</option>
          <option value="right">Right</option>
          <option value="bottom">Bottom</option>
          <option value="top">Top</option>
          <option value="hidden">Hidden (no legend)</option>
        </select>
      </div>
    {/if}

    <div class="field">
      <label for="modebar-{block.id}">Plot toolbar</label>
      <select id="modebar-{block.id}" class="select-field"
        value={p.modebarPos ?? ''}
        onchange={(e) => set({ modebarPos: ((e.target as HTMLSelectElement).value || undefined) as ModebarPos | undefined })}>
        <option value="">Top right (default)</option>
        <option value="top-left">Top left</option>
        <option value="bottom-right">Bottom right</option>
        <option value="bottom-left">Bottom left</option>
        <option value="above">Above the plot</option>
        <option value="hidden">Hidden</option>
      </select>
    </div>

    <div class="field">
      <label for="palette-{block.id}">Colours</label>
      <select id="palette-{block.id}" class="select-field"
        value={st.palette ?? 'default'}
        onchange={(e) => { const v = (e.target as HTMLSelectElement).value; setStyle({ palette: v === 'default' ? undefined : v }); }}>
        {#each Object.entries(PALETTES) as [key, pal]}<option value={key}>{pal.label}</option>{/each}
      </select>
    </div>

    <div class="look-actions sm:col-span-2">
      {#if hasLook}
        <button type="button" class="col-link" onclick={resetLook}
          title="Clear every appearance setting of this plot">Reset appearance</button>
      {/if}
      <button type="button" class="col-link" onclick={() => store.applyStyleToAll(block.id)}
        title="Copy this plot's appearance settings to every plot in the report">Apply to all plots</button>
    </div>
  {/if}

  {#if tab === 'filters'}
  <!-- Filters: available on every plot type -->
  <div class="field">
    <label for="sf-{block.id}">Sample filter</label>
    <select id="sf-{block.id}" class="select-field"
      value={p.sampleFilter ?? ''}
      onchange={(e) => set({ sampleFilter: (e.target as HTMLSelectElement).value || null })}>
      <option value="">None (all samples)</option>
      {#each store.sampleFilters as f}<option value={f.id}>{f.name}</option>{/each}
    </select>
  </div>

  <div class="field">
    <label for="tf-{block.id}">Taxon filter</label>
    <select id="tf-{block.id}" class="select-field"
      value={p.taxonFilter ?? ''}
      onchange={(e) => set({ taxonFilter: (e.target as HTMLSelectElement).value || null })}>
      <option value="">None (all taxa)</option>
      {#each store.taxonFilters as f}<option value={f.id}>{f.name}</option>{/each}
    </select>
  </div>
  {/if}
</div>

<style>
  .field { display: flex; flex-direction: column; gap: 0.35rem; }
  .name { display: flex; align-items: center; gap: 0.35rem; }
  .field label, .field .label {
    font-size: 0.625rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-weight: 700;
    color: var(--md-sys-color-on-surface-variant);
  }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .bg-surface-container-low { background-color: var(--md-sys-color-surface-container-low); }
  .hint {
    font-size: 0.6875rem;
    font-style: italic;
    line-height: 1.4;
    color: var(--md-sys-color-on-surface-variant);
    border-left: 2px solid color-mix(in srgb, var(--md-sys-color-tertiary) 60%, transparent);
    padding-left: 0.6rem;
  }
  .tabs {
    display: flex; flex-wrap: wrap; gap: 0.25rem;
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
  .tab {
    display: inline-flex; align-items: center; gap: 0.35rem;
    padding: 0.45rem 0.75rem; margin-bottom: -1px;
    font-size: 0.6875rem; font-weight: 600; letter-spacing: 0.02em;
    color: var(--md-sys-color-on-surface-variant);
    border-bottom: 2px solid transparent; transition: color 0.12s, border-color 0.12s;
  }
  .tab:hover { color: var(--md-sys-color-on-surface); }
  .tab.on { color: var(--md-sys-color-primary); border-bottom-color: var(--md-sys-color-primary); }
  .tab-count {
    font-family: ui-monospace, monospace; font-size: 0.5625rem; line-height: 1; padding: 0.15rem 0.3rem; border-radius: 999px;
    background: color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent); color: var(--md-sys-color-primary);
  }
  .rank-grid { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .field .rank-chip {
    display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.25rem 0.6rem; border-radius: 999px; cursor: pointer;
    font-size: 0.6875rem; font-weight: 400; text-transform: none; letter-spacing: normal;
    border: 1px solid var(--md-sys-color-outline-variant);
  }
  .rank-chip input { accent-color: var(--md-sys-color-primary); }
  .field .rank-chip.on {
    color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 50%, transparent);
    background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
  }
  .look-actions { display: flex; justify-content: flex-end; gap: 1rem; }
  .col-link { font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--md-sys-color-primary); }
  .col-link:hover { text-decoration: underline; }
</style>

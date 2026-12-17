<script lang="ts">
  import type { PlotBlock, NormalizationMethod, RankLevel, Geom, PlotAes, AxisTransform, BarStat, BarPosition, BarOrder, LegendPos, ModebarPos, BetaView, PlotStyle, TaxonScale } from '$lib/types.js';
  import { PALETTES } from '$lib/plotTheme.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { alphaNormalizations, distanceNormalizations, validNormalization } from '$lib/computations.js';
  import { PLOT_META, NORMALIZATION_LABELS, DISTANCE_LABELS, DISTANCE_HINTS, ALPHA_METRIC_LABELS, ALPHA_NORMALIZATION_EFFECTS, BETA_VIEW_LABELS } from './blockMeta.js';
  import { featureFields, SAMPLE_FIELD, SAMPLE_GEOMS, barsStack, combinedFields, combinedNames, COMBINED_VALUE, COMBINED_LABEL, taxonFields, taxonOf, taxonKey, GEOM_AES, GEOM_LABELS, type FieldType } from './customPlot.js';
  import TaxonMultiSelect from './TaxonMultiSelect.svelte';
  import SearchSelect from './SearchSelect.svelte';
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

  // Differential-abundance rank picker: OTU/leaf level + every taxonomy rank.
  const rankChoices = $derived([
    { value: '', label: 'OTU / ASV' },
    ...store.taxonomyRanks.map(r => ({ value: r, label: r }))
  ]);

  function toggleRank(value: string) {
    const current = p.ranks ?? [];
    const next = current.includes(value) ? current.filter(r => r !== value) : [...current, value];
    set({ ranks: next });
  }

  // Relative-abundance input can't support rarefaction or Chao1 (both need raw
  // counts). Hide those options and coerce any stale selection to a valid one.
  const isRawCounts = $derived(store.isRawCounts);
  const isAlpha = $derived(block.plotType === 'alpha-diversity');

  /** Only normalizations that are valid for the metric and the dataset. */
  const normChoices = $derived(isAlpha ? alphaNormalizations(isRawCounts) : distanceNormalizations(p.distanceMetric ?? 'braycurtis', isRawCounts));
  const normValue = $derived(validNormalization(normChoices, p.normalization));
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

  /** Beta-diversity sub-view of this block (irrelevant for other plot types). */
  const betaView = $derived(p.betaView ?? 'all');
  /** Colour-by only matters where points are drawn: not for the scree plot, heatmap or PERMANOVA table. */
  const usesGroup = $derived(!meta.distance || betaView === 'all' || betaView === 'ordination' || betaView === 'ordination3d' || betaView === 'simper');

  // ─── Tabs ───────────────────────────────────────────────────────────────────
  type Tab = 'data' | 'text' | 'legend' | 'filters';
  let tab = $state<Tab>('data');
  /** Appearance tabs only make sense for blocks that draw charts. */
  const hasLookTabs = $derived(!meta.da && !meta.dataTable && !meta.screen && !(meta.distance && (betaView === 'drivers' || betaView === 'simper')));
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
    { key: 'filters', label: 'Filters', icon: 'filter_alt', count: (p.sampleFilter ? 1 : 0) + (p.taxonFilter ? 1 : 0) }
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

  function setCovariates(covariates: string[]) {
    // Where only the PCoA is shown, picking the first variable can only be meant for it.
    const pcoaOnly = meta.distance && betaView !== 'all' && betaView !== 'drivers';
    set({ covariates, ...(pcoaOnly && !p.covariates?.length ? { adjustPcoa: true } : {}) });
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

{#snippet adjustFor()}
    <div class="field">
      <span class="label">Adjust for</span>
      <TaxonMultiSelect noun="variables" options={store.metadataColumns.filter(c => !meta.da || c !== p.groupBy)}
        selected={(p.covariates ?? []).filter(c => !meta.da || c !== p.groupBy)} onChange={setCovariates}
        placeholder="Nothing (unadjusted)" />
      <p class="hint">
        Accounts for other variables, e.g. age, BMI or batch. Numeric ones count as a steady trend. Samples without a value for them are left out.
        {meta.da ? '' : 'With many samples this takes longer.'}
      </p>
      {#if meta.distance && betaView !== 'drivers'}
        <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant mt-2" for="adjpcoa-{block.id}">
          <input id="adjpcoa-{block.id}" type="checkbox" checked={p.adjustPcoa ?? false} disabled={!p.covariates?.length}
            onchange={(e) => set({ adjustPcoa: e.currentTarget.checked })} />
          Also remove their effect from the PCoA
        </label>
        <p class="hint">
          Shows how samples group apart from these variables. Signals that overlap with them get weaker too.
          {betaView === 'all' ? 'Without this, only the PERMANOVA table is adjusted.' : ''}
        </p>
      {/if}
    </div>
{/snippet}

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

<!-- Left out when the data and the distance leave no choice. -->
{#snippet normalizationPicker()}
    {#if normChoices.length > 1}
      <div class="field">
        <label for="norm-{block.id}">Normalization</label>
        <select id="norm-{block.id}" class="select-field"
          value={normValue}
          onchange={(e) => set({ normalization: e.currentTarget.value as NormalizationMethod })}>
          {#each normChoices as key}<option value={key}>{NORMALIZATION_LABELS[key]}</option>{/each}
        </select>
        {#if isAlpha && ALPHA_NORMALIZATION_EFFECTS[normValue]}<p class="hint">{ALPHA_NORMALIZATION_EFFECTS[normValue]}</p>{/if}
      </div>
    {/if}
{/snippet}

{#snippet distancePicker()}
    {@const metric = p.distanceMetric ?? 'braycurtis'}
    <div class="field">
      <label for="dist-{block.id}">Distance metric</label>
      <select id="dist-{block.id}" class="select-field"
        value={metric}
        onchange={(e) => set({ distanceMetric: e.currentTarget.value as 'braycurtis' | 'jaccard' | 'aitchison' })}>
        {#each Object.entries(DISTANCE_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
      <p class="hint">{DISTANCE_HINTS[metric]}
        {normChoices.length > 1 ? '' : metric === 'aitchison' ? 'Includes its own normalization (CLR).' : isRawCounts ? 'Samples are rarefied, so that sequencing depth does not decide what is present.' : 'Uses relative abundances.'}</p>
    </div>
{/snippet}

{#snippet rankChips()}
      <div class="rank-grid">
        {#each rankChoices as choice}
          {@const checked = (p.ranks ?? []).includes(choice.value)}
          <label class="rank-chip {checked ? 'on' : ''}" for="rk-{block.id}-{choice.value || 'otu'}">
            <input id="rk-{block.id}-{choice.value || 'otu'}" type="checkbox" {checked}
              onchange={() => toggleRank(choice.value)} />
            {choice.label}
          </label>
        {/each}
      </div>
{/snippet}

{#snippet prevalence()}
    <div class="field">
      <label for="prev-{block.id}">Minimum prevalence (% of samples)</label>
      <input id="prev-{block.id}" type="number" min="0" max="100" class="select-field"
        value={p.minPrevalence ?? 0}
        onchange={(e) => set({ minPrevalence: Math.min(100, Math.max(0, Number(e.currentTarget.value) || 0)) })} />
      <p class="hint">Skips taxa found in fewer samples. 10% is common; rare taxa add tests but little information.</p>
    </div>
{/snippet}

{#snippet facetPicker()}
      <div class="field sm:col-span-2" data-testid="facet-by">
        <span class="label">Split into panels by</span>
        <TaxonMultiSelect noun="variables" options={facetOptions.map(f => f.key)}
          labels={Object.fromEntries(facetOptions.map(f => [f.key, f.label]))}
          selected={(p.facetBy ?? []).filter(k => facetOptions.some(f => f.key === k))} onChange={(v) => set({ facetBy: v })}
          placeholder="Nothing (one plot)" />
        <p class="hint">One panel per value, or per combination of values with several variables. Categorical columns only; a column of number codes can be set to Categorical in Edit Data.{meta.distance ? ' Splits the 2D PCoA; the other views stay whole.' : ''}</p>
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
  {#if !meta.da}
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
  {#if meta.da}
    <div class="field sm:col-span-2">
      <span class="label">Ranks to test</span>
      {@render rankChips()}
      <p class="hint">Each selected rank is aggregated and tested independently. Pick a “Group / color by” above and submit the run — the table updates when it returns.</p>
    </div>

    <div class="field">
      <span class="label">Methods</span>
      <TaxonMultiSelect noun="methods" options={DA_METHOD_KEYS}
        labels={Object.fromEntries(DA_METHOD_KEYS.map(m => [m, DA_METHODS[m].label]))}
        selected={blockMethods(p.daMethods)} onChange={(v) => set({ daMethods: v as DAMethod[] })}
        placeholder="Pick at least one method" />
      <p class="hint">With several methods, the table counts how many find each taxon significant.</p>
    </div>

    {@render prevalence()}

    <div class="field">
      <label for="rows-{block.id}">Rows in summary table</label>
      <input id="rows-{block.id}" type="number" min="5" max="200" class="select-field"
        value={p.topN ?? 20}
        oninput={(e) => set({ topN: Math.max(5, Number((e.target as HTMLInputElement).value) || 20) })} />
    </div>
  {/if}

  {#if block.plotType === 'sequencing-depth'}
    <div class="field sm:col-span-2" data-testid="reads-column">
      <label for="reads-{block.id}">Total reads from</label>
      <SearchSelect id="reads-{block.id}" value={p.readsColumn} onChange={(v) => set({ readsColumn: v || null })}
        options={store.metadataColumns.filter(c => customFields.some(f => f.key === c && f.type === 'numeric'))} clearable
        placeholder={isRawCounts ? 'Abundance table (sum per sample)' : 'Pick a metadata column'} />
      <p class="hint">A numeric metadata column with the number of reads per sample, e.g. from the sequencing run or before filtering.{isRawCounts ? '' : ' This dataset holds relative abundances, so binfire cannot calculate reads from it.'}</p>
    </div>
  {/if}

  {#if meta.facet && facetOptions.length > 0 && (!meta.distance || betaView === 'all' || betaView === 'ordination')}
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
        <span class="label">Taxa to plot</span>
        <TaxonMultiSelect options={focusOptions} selected={p.taxa ?? []} onChange={(v) => setTaxa(v)}
          placeholder="Search for taxa to use as variables…" />
        <p class="hint">Picked taxa appear in the lists below, e.g. a taxon on Y against a numeric metadata column on X.</p>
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
        <span class="label">Combine columns into one variable</span>
        <TaxonMultiSelect noun="columns" options={combinable.map(f => f.key)}
          labels={Object.fromEntries(combinable.map(f => [f.key, f.label]))}
          selected={p.combine?.columns ?? []} onChange={setCombined}
          placeholder="Nothing combined" />
        <p class="hint">
          {#if p.combine?.columns.length === 1}Pick at least one more column.
          {:else}Stacks numeric columns in the same unit, e.g. CAL600 and CAL1800, for this plot only. Their values and their names become two variables in the lists below.{/if}
        </p>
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
        <span class="label">Columns</span>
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
        <p class="hint">The Sample column is always shown. Sort, per-column filtering, row selection and CSV export live on the table itself.</p>
      {/if}
    </div>
  {/if}

  {#if meta.groupBy && usesGroup}
    <div class="field">
      <label for="grp-{block.id}">Group / color by</label>
      <SearchSelect id="grp-{block.id}" value={p.groupBy} onChange={(v) => set({ groupBy: v || null })}
        options={store.metadataColumns} clearable placeholder="None (all samples)" />
    </div>
  {/if}

  {#if meta.da || (meta.distance && betaView !== 'simper' && betaView !== 'heatmap')}
    {@render adjustFor()}
  {/if}

  {#if meta.rank && !meta.screen}
    {@render rankLevel()}
  {/if}

  {#if meta.normalization && !meta.screen && !meta.distance}
    {@render normalizationPicker()}
  {/if}

  {#if meta.distance}
    {@render distancePicker()}
    {@render normalizationPicker()}

    <div class="field">
      <label for="betaview-{block.id}">View</label>
      <select id="betaview-{block.id}" class="select-field"
        value={p.betaView ?? 'all'}
        onchange={(e) => set({ betaView: (e.target as HTMLSelectElement).value as BetaView })}>
        {#each Object.entries(BETA_VIEW_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>

    {#if betaView === 'all' || betaView === 'ordination'}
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
    {#if betaView === 'drivers'}
      <p class="hint sm:col-span-2">The PERMANOVA table tests every metadata variable, so there is no grouping variable to pick here.</p>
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

  {#if meta.screen}
    {@render rankLevel()}
    {@render distancePicker()}

    <details class="part sm:col-span-2">
      <summary>More settings</summary>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
        {@render adjustFor()}
        {@render normalizationPicker()}
        <div class="field">
          <label for="method-{block.id}">Test for single taxa</label>
          <select id="method-{block.id}" class="select-field" value={blockMethods(p.daMethods)[0] ?? 'clr-rank'}
            onchange={(e) => set({ daMethods: [e.currentTarget.value as DAMethod] })}>
            {#each DA_METHOD_KEYS as m}<option value={m}>{DA_METHODS[m].label}</option>{/each}
          </select>
        </div>
        {@render prevalence()}
        <div class="field">
          <label for="complete-{block.id}">Independent variables: samples to keep (%)</label>
          <input id="complete-{block.id}" type="number" min="10" max="100" class="select-field" value={p.minComplete ?? 70}
            onchange={(e) => set({ minComplete: Math.min(100, Math.max(10, Number(e.currentTarget.value) || 70)) })} />
          <p class="hint">This step only uses samples without gaps. Variables that would cost too many samples are left out and listed.</p>
        </div>
      </div>
    </details>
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
      <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="da-{block.id}">
        <input id="da-{block.id}" type="checkbox"
          checked={p.diffAbundance ?? true}
          onchange={(e) => set({ diffAbundance: (e.target as HTMLInputElement).checked })} />
        Differential abundance test
      </label>
    </div>
    {#if (p.diffAbundance ?? true)}
      <p class="hint sm:col-span-2">
        {p.groupBy ? '' : 'Pick a “Group / color by” to enable. '}CLR transform, then Wilcoxon rank-sum (2 groups), Kruskal–Wallis (3+) or Spearman correlation (numeric variable), with Benjamini–Hochberg FDR across taxa. Not adjusted for other variables; use a Differential Abundance block for that.
      </p>
    {/if}
  {/if}

  {#if meta.metrics}
    <div class="field">
      <label for="metric-{block.id}">Metric</label>
      <select id="metric-{block.id}" class="select-field"
        value={metricValue}
        onchange={(e) => set({ metrics: [(e.target as HTMLSelectElement).value as Metric] })}>
        {#each metricEntries as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>
  {/if}

  {#if (meta.metrics || meta.normalization) && !meta.screen && !isRawCounts}
    <p class="hint sm:col-span-2">
      Relative-abundance data detected — rarefaction and Chao1 are unavailable (both require raw counts).
      Shannon and Simpson are computed from proportions.
    </p>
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
  .part { margin-top: 0.75rem; font-size: 0.75rem; color: var(--md-sys-color-on-surface-variant); }
  .part summary { font-size: 0.8125rem; font-weight: 700; color: var(--md-sys-color-on-surface); cursor: pointer; }
  .field { display: flex; flex-direction: column; gap: 0.35rem; }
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
  .look-actions { display: flex; justify-content: flex-end; gap: 1rem; }
  .col-link { font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--md-sys-color-primary); }
  .col-link:hover { text-decoration: underline; }
  .rank-grid { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .rank-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.6rem;
    border-radius: 999px;
    font-size: 0.6875rem;
    cursor: pointer;
    border: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface-variant);
    transition: all 0.12s;
  }
  .rank-chip input { accent-color: var(--md-sys-color-primary); }
  .rank-chip.on {
    color: var(--md-sys-color-primary);
    border-color: color-mix(in srgb, var(--md-sys-color-primary) 50%, transparent);
    background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
  }
</style>

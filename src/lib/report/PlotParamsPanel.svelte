<script lang="ts">
  import type { PlotBlock, NormalizationMethod, RankLevel } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { PLOT_META, NORMALIZATION_LABELS, DISTANCE_LABELS, ALPHA_METRIC_LABELS } from './blockMeta.js';
  import TaxonMultiSelect from './TaxonMultiSelect.svelte';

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

  function toggleMetric(m: Metric) {
    const cur = p.metrics ?? [];
    const next = cur.includes(m) ? cur.filter(x => x !== m) : [...cur, m];
    if (next.length) set({ metrics: next });
  }
</script>

<div class="params-panel grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 p-4 mb-4
            bg-surface-container-low rounded-lg border border-outline-variant/20">

  <!-- Apply mode for this block -->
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

  {#if meta.groupBy}
    <div class="field">
      <label for="grp-{block.id}">Group / color by</label>
      <select id="grp-{block.id}" class="select-field"
        value={p.groupBy ?? ''}
        onchange={(e) => set({ groupBy: (e.target as HTMLSelectElement).value || null })}>
        <option value="">None (all samples)</option>
        {#each store.metadataColumns as col}<option value={col}>{col}</option>{/each}
      </select>
    </div>
  {/if}

  {#if meta.rank}
    <div class="field">
      <label for="rank-{block.id}">Rank level</label>
      <select id="rank-{block.id}" class="select-field"
        value={p.rankLevel ?? ''}
        onchange={(e) => set({ rankLevel: ((e.target as HTMLSelectElement).value || null) as RankLevel })}>
        <option value="">OTU / ASV (no aggregation)</option>
        {#each store.taxonomyRanks as rank}<option value={rank}>{rank}</option>{/each}
      </select>
    </div>
  {/if}

  {#if meta.normalization}
    <div class="field">
      <label for="norm-{block.id}">Normalization</label>
      <select id="norm-{block.id}" class="select-field"
        value={p.normalization ?? 'none'}
        onchange={(e) => set({ normalization: (e.target as HTMLSelectElement).value as NormalizationMethod })}>
        {#each Object.entries(NORMALIZATION_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>
  {/if}

  {#if meta.distance}
    <div class="field">
      <label for="dist-{block.id}">Distance metric</label>
      <select id="dist-{block.id}" class="select-field"
        value={p.distanceMetric ?? 'braycurtis'}
        onchange={(e) => set({ distanceMetric: (e.target as HTMLSelectElement).value as 'braycurtis' | 'jaccard' | 'aitchison' })}>
        {#each Object.entries(DISTANCE_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
    </div>
  {/if}

  {#if meta.topN}
    <div class="field">
      <label for="topn-{block.id}">Top taxa shown</label>
      <input id="topn-{block.id}" type="number" min="1" max="30" class="select-field"
        value={p.topN ?? 9}
        oninput={(e) => set({ topN: Math.max(1, Number((e.target as HTMLInputElement).value) || 9) })} />
    </div>
  {/if}

  {#if meta.metrics}
    <div class="field sm:col-span-2">
      <span class="label">Metrics</span>
      <div class="flex flex-wrap gap-x-4 gap-y-1.5">
        {#each Object.entries(ALPHA_METRIC_LABELS) as [key, label]}
          {@const m = key as Metric}
          <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant" for="m-{block.id}-{m}">
            <input id="m-{block.id}-{m}" type="checkbox"
              checked={(p.metrics ?? []).includes(m)}
              onchange={() => toggleMetric(m)} />
            {label}
          </label>
        {/each}
      </div>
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
</div>

<style>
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
</style>

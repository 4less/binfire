<script lang="ts">
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import SelectionCompare from './SelectionCompare.svelte';
  import type { ColumnCombination, SampleView, TaxonScale } from '$lib/types.js';
  import type { SampleFeatures, TaxonValues } from '$lib/sampleFeatures.js';
  import { addTaxa, combineColumns, combinedFields, usesCombined, dropAbsent, buildFeatureTable, buildCustomTraces, describeCorrelation, taxonOf, GEOM_AES, type CustomPlotSpec } from './customPlot.js';

  interface Props {
    data: SampleView;
    /** Computed diversity / QC features of the same samples. */
    features: SampleFeatures;
    spec: CustomPlotSpec;
    /** Taxa whose abundance is available as a variable, at the rank they were picked at. */
    taxa?: TaxonValues[];
    taxonScale?: TaxonScale;
    /** Leave out samples in which a plotted taxon is absent. */
    excludeAbsent?: boolean;
    /** Columns stacked into one variable. */
    combine?: ColumnCombination;
    /** Samples marked in the plot, and whether they were compared with the others; saved with the block. */
    selection?: string[];
    compared?: boolean;
    onSelection?: (samples: string[], compared: boolean) => void;
  }

  let { data, features, spec, taxa = [], taxonScale = 'relative', excludeAbsent = false, combine, selection = [], compared = false, onSelection }: Props = $props();

  const baseTable = $derived(buildFeatureTable(data, features));
  const fullTable = $derived(addTaxa(baseTable, taxa, taxonScale));
  /** Taxa that are drawn, not merely picked. */
  const plottedTaxa = $derived([...new Set(GEOM_AES[spec.geom].map(a => taxonOf(spec[a])).filter((t): t is string => t !== null))]);
  const table = $derived(excludeAbsent && plottedTaxa.length ? dropAbsent(fullTable, taxa.filter(t => plottedTaxa.includes(t.taxon))) : fullTable);
  const nDropped = $derived(fullTable.rows.length - table.rows.length);
  /** Set when the plot draws combined columns: it then has one row per sample and column. */
  const combined = $derived(combinedFields(combine).length > 0 && usesCombined(spec) ? combine! : null);
  const plotTable = $derived(combined ? combineColumns(table, combined) : table);
  /** Combined columns that a metadata edit removed or that are no longer numeric. */
  const unusable = $derived(combined ? combined.columns.filter(k => !table.fields.some(f => f.key === k && f.type === 'numeric')) : []);
  const nEmpty = $derived(combined ? table.rows.length * (combined.columns.length - unusable.length) - plotTable.rows.length : 0);
  const result = $derived(buildCustomTraces(plotTable, spec));

  /** Mapped taxa that the rank or the taxon filter no longer contains. */
  const missing = $derived(
    plottedTaxa.filter(t => !taxa.find(v => v.taxon === t)?.values)
  );

  /** Samples marked in the plot with the box or lasso tool. */
  const marked = $derived(selection);
  let chart = $state<{ clearSelection: () => void }>();
  const canMark = $derived(spec.geom === 'point');
  const present = $derived(new Set(data.sampleNames));
  const selected = $derived(canMark ? marked.filter(s => present.has(s)) : []);
  const onSelect = (points: unknown[]) => onSelection?.([...new Set(points.filter((p): p is string => typeof p === 'string'))], false);

  // Intrinsic height; an enclosing ResizablePlot scales it via context.
  const BASE_H = 360;
</script>

{#if result.warning}
  <p class="text-on-surface-variant text-sm p-8 text-center italic">{result.warning}</p>
{:else if missing.length > 0}
  <p class="text-on-surface-variant text-sm p-8 text-center italic">
    {missing.join(', ')} is not present at this rank level or after filtering.
  </p>
{:else if nDropped > 0 && table.rows.length === 0}
  <p class="text-on-surface-variant text-sm p-8 text-center italic">No sample contains {plottedTaxa.join(' and ')}.</p>
{:else if result.data.length === 0}
  <p class="text-on-surface-variant text-sm p-8 text-center italic">Nothing to plot for the current mapping.</p>
{:else}
  <div>
    {#if result.correlations?.length && !result.height}
      <ul class="correlations" data-testid="correlations">
        {#each result.correlations as c}
          <li>
            <strong>{c.group ?? 'All samples'}</strong>
            Spearman {describeCorrelation(c)}
          </li>
        {/each}
      </ul>
    {:else if spec.trendLine && result.correlations?.length === 0}
      <p class="text-[11px] text-on-surface-variant mb-1 italic">No trend line: it needs two numeric variables that vary, in at least 3 samples.</p>
    {/if}
    <PlotlyChart data={result.data} layout={result.layout} height={result.height ?? BASE_H} class="w-full" onSelect={canMark && onSelection ? onSelect : undefined} {selected} bind:this={chart} />
    {#if selected.length > 0}
      <SelectionCompare sampleData={data.sampleData} sampleNames={data.sampleNames} {selected} {compared} onCompare={() => onSelection?.(marked, true)} onClear={() => { onSelection?.([], false); chart?.clearSelection(); }} />
    {:else if canMark && onSelection}
      <p class="text-[11px] text-on-surface-variant mt-1 no-print">Mark samples with the box or lasso tool in the plot's toolbar to see which metadata variables set them apart.</p>
    {/if}
    <p class="text-[11px] text-on-surface-variant mt-1 italic">
      {#if spec.geom === 'bar'}Number of {combined ? 'values' : 'samples'} per bar{:else if spec.geom === 'col'}{spec.barStat === 'mean' ? 'Mean' : spec.barStat === 'median' ? 'Median' : 'Sum'} of the samples at each position{:else}One point per sample{/if}{combined ? ` and combined column (${combined.columns.filter(c => !unusable.includes(c)).join(', ')})` : ''}, built from metadata columns, per-sample diversity / QC features and chosen taxa.
      {#if nDropped > 0}{nDropped} sample{nDropped === 1 ? '' : 's'} without {plottedTaxa.join(' or ')} left out.{' '}{/if}
      {#if nEmpty > 0}{nEmpty} empty value{nEmpty === 1 ? '' : 's'} left out.{' '}{/if}
      {#if unusable.length > 0}Not a numeric column, so not combined: {unusable.join(', ')}.{' '}{/if}
      {#each result.notes ?? [] as note}{note}{' '}{/each}
      {#if result.correlations?.length}
        p-values are not corrected for looking at several taxa{result.height ? ' or panels' : ''}; a Differential Abundance block tests all taxa.
        {#if result.height}ρ in a panel title is Spearman's, over all samples of the panel; p needs at least 10.{/if}
      {/if}
    </p>
    {#if result.height && result.correlations?.some(c => c.group !== null)}
      <details class="per-group" data-testid="correlations">
        <summary>Correlation per colour group and panel</summary>
        <table>
          <tbody>
            {#each result.correlations.filter(c => c.group !== null) as c}
              <tr><td>{c.panel}</td><td><strong>{c.group}</strong></td><td>{describeCorrelation(c)}</td></tr>
            {/each}
          </tbody>
        </table>
      </details>
    {/if}
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .correlations {
    display: flex; flex-wrap: wrap; gap: 0.2rem 1.25rem;
    font-size: 0.6875rem; font-variant-numeric: tabular-nums;
    color: var(--md-sys-color-on-surface-variant);
  }
  .per-group { margin-top: 0.4rem; font-size: 0.6875rem; font-variant-numeric: tabular-nums; color: var(--md-sys-color-on-surface-variant); }
  .per-group summary { cursor: pointer; font-weight: 600; color: var(--md-sys-color-on-surface); }
  .per-group td { padding: 0.15rem 1rem 0.15rem 0; }
  .correlations strong, .per-group strong { color: var(--md-sys-color-on-surface); }
</style>

<script lang="ts">
  import { groupLabel, isMissing } from '../metadata.js';
  import { isNumericColumn } from '../columnTypes.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import type { SampleView, TaxaAnalysis } from '../types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import TaxonTest from './TaxonTest.svelte';
  import { buildCustomTraces, facetFieldsOf, eachYAxis, type FeatureTable, type FeatureField, type FeatureRow, type CustomPlotSpec } from '$lib/report/customPlot.js';

  interface Props {
    data: SampleView;
    /** The taxon's abundance in each sample of `data`; null when the view does not contain it. */
    values: Float64Array | null;
    /** Metadata column to group / colour by, or null for a single group. */
    groupBy?: string | null;
    /** Taxon name (at the view's rank) to plot. */
    taxon?: string | null;
    /** Overlay a violin behind the box + points. */
    showViolin?: boolean;
    /** log10 y-axis; zeros are replaced by a pseudocount unless excluded. */
    logScale?: boolean;
    /** Drop absent (zero) samples instead of using a pseudocount. */
    excludeAbsent?: boolean;
    /** Test whose result for this taxon is shown, or null for none. */
    analysis?: TaxaAnalysis | null;
    store: AppStore;
    /** Rank of the taxon; null = OTU / ASV. */
    rank?: string | null;
    /** Variables to split the plot into panels by. */
    facetBy?: string[];
    /** Give every panel its own Y range. */
    freeY?: boolean;
  }

  let {
    data,
    values,
    groupBy = null,
    taxon = null,
    showViolin = false,
    logScale = false,
    excludeAbsent = false,
    analysis = null,
    store,
    rank = null,
    facetBy = [], freeY = false
  }: Props = $props();

  /** Numeric variable: plotted on the x axis and tested by correlation, not split into groups. */
  const numericGroup = $derived(!!groupBy && isNumericColumn(data.sampleData, groupBy));

  /** Raw per-sample abundance for the selected taxon (parallel to sampleNames). */
  const rawValues = $derived(values ? Array.from(values) : []);

  /** Half the minimum detected (non-zero) abundance of this taxon — the log pseudocount. */
  const pseudocount = $derived((() => {
    let min = Infinity;
    for (const v of rawValues) if (v > 0 && v < min) min = v;
    return Number.isFinite(min) ? min / 2 : 0.5;
  })());

  /** Map a raw abundance to its plotted value, or null to drop the point. */
  function plotted(v: number): number | null {
    if (excludeAbsent && v <= 0) return null;
    if (logScale && v <= 0) return pseudocount;
    return v;
  }

  // Per-sample feature table: the taxon's plotted abundance (pseudocount /
  // exclude-absent already applied) + the group column, fed to the shared engine.
  const table = $derived.by<FeatureTable>(() => {
    const fields: FeatureField[] = [];
    if (groupBy) fields.push({ key: groupBy, label: groupBy, type: numericGroup ? 'numeric' : 'categorical' });
    const facets = facetFieldsOf(data, facetBy).filter(f => f.key !== groupBy);
    fields.push(...facets);
    fields.push({ key: 'abundance', label: 'Abundance', type: 'numeric' });
    const rows: FeatureRow[] = [];
    for (let j = 0; j < rawValues.length; j++) {
      const y = plotted(rawValues[j]);
      if (y === null) continue;
      const row: FeatureRow = { __sample: data.sampleNames[j], abundance: y };
      if (groupBy) {
        const value = data.sampleData[j]?.[groupBy];
        if (numericGroup && isMissing(value)) continue;
        row[groupBy] = numericGroup ? value : groupLabel(value);
      }
      for (const f of facets) row[f.key] = data.sampleData[j]?.[f.key] ?? null;
      rows.push(row);
    }
    return { fields, rows };
  });

  // Box or violin of the taxon across groups, via the custom-plot engine. Log is
  // a native axis over the (pseudocount-substituted) values, not the engine's
  // data-space log transform — so we set it on the returned layout ourselves.
  const plotResult = $derived.by(() => {
    const spec: CustomPlotSpec = numericGroup ? {
      geom: 'point', x: groupBy, y: 'abundance',
      color: null, fill: null, shape: null, size: null, group: null, facetBy, freeY
    } : {
      geom: showViolin ? 'violin' : 'boxplot', x: null, y: 'abundance',
      color: groupBy ?? null, fill: null, shape: null, size: null, group: null,
      legendPos: 'right', facetBy, freeY
    };
    const res = buildCustomTraces(table, spec);
    eachYAxis(res.layout, (ya, titled) => {
      if (titled) ya.title = { text: logScale ? 'Abundance (log10)' : 'Abundance' };
      if (logScale) ya.type = 'log';
    });
    return res;
  });

  const caption = $derived((() => {
    const parts: string[] = [];
    if (logScale && !excludeAbsent) parts.push(`Absent samples plotted at a pseudocount of ${pseudocount.toPrecision(3)} (½ the minimum detected abundance).`);
    if (excludeAbsent) parts.push('Samples where the taxon is absent are excluded.');
    if (plotResult.height && analysis) parts.push('The test above covers all samples together, not each panel.');
    return parts.join(' ');
  })());
</script>

{#if !taxon}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">Select a taxon to plot its abundance.</p>
{:else if !values}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">
    "{taxon}" is not present at this rank level or after filtering.
  </p>
{:else if plotResult.warning}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">{plotResult.warning}</p>
{:else if plotResult.data.length === 0}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">No samples to display for this taxon.</p>
{:else}
  <div>
    <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">{taxon}</h4>
    {#if analysis}
      <TaxonTest {analysis} {store} {taxon} {rank} {groupBy} {data} values={rawValues} />
    {/if}
    <PlotlyChart data={plotResult.data} layout={plotResult.layout} height={plotResult.height ?? 300} class="w-full" />
    {#if caption}
      <p class="text-[11px] text-on-surface-variant mt-2 italic">{caption}</p>
    {/if}
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
</style>

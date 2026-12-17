<script lang="ts">
  import { groupLabel } from '$lib/metadata.js';
  import type { Data } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { SampleQCMetrics, SampleView } from '$lib/types.js';
  import { facetChart } from './facets.js';
  import { buildCustomTraces, facetFieldsOf, type FeatureField, type FeatureRow, type CustomPlotSpec } from '$lib/report/customPlot.js';

  interface Props {
    qcMetrics: SampleQCMetrics[];
    /** Metadata column to colour / group by, or null for a single series. */
    groupBy?: string | null;
    /** Source view — supplies per-sample metadata for grouping. */
    phyloseqData?: SampleView | null;
    /** 'bar' = one bar per sample, 'box' = distribution per group. */
    chartStyle?: 'bar' | 'box';
    /** Bar mode only: cluster bars from the same group together. */
    sortByGroup?: boolean;
    /** Variables to split the plot into panels by. */
    facetBy?: string[];
    /** Give every panel its own Y range. */
    freeY?: boolean;
  }

  let {
    qcMetrics,
    groupBy = null,
    phyloseqData = null,
    chartStyle = 'bar',
    sortByGroup = false,
    facetBy = [], freeY = false
  }: Props = $props();

  const grouped = $derived(!!(groupBy && phyloseqData));

  /** Sample name → group lookup, built from the view's parallel sampleData. */
  const groupOf = $derived((() => {
    const map = new Map<string, string>();
    if (grouped) {
      for (let i = 0; i < phyloseqData!.sampleNames.length; i++) {
        map.set(phyloseqData!.sampleNames[i], groupLabel(phyloseqData!.sampleData[i]?.[groupBy!]));
      }
    }
    return map;
  })());

  const facets = $derived(phyloseqData ? facetFieldsOf(phyloseqData, facetBy) : []);
  const sampleIndex = $derived(new Map(phyloseqData?.sampleNames.map((name, i) => [name, i])));
  /** The facet variables' values of a sample. */
  const facetValues = (name: string): FeatureRow =>
    Object.fromEntries(facets.map(f => [f.key, phyloseqData?.sampleData[sampleIndex.get(name)!]?.[f.key] ?? null]));

  /** Samples sorted by richness (desc); optionally clustered by group first. */
  const sorted = $derived((() => {
    const base = [...qcMetrics].sort((a, b) => b.nObservedTaxa - a.nObservedTaxa);
    if (chartStyle === 'bar' && grouped && sortByGroup) {
      const order = Array.from(new Set(base.map(m => groupOf.get(m.sampleName) ?? 'Unknown')));
      return base.sort((a, b) => {
        const ga = order.indexOf(groupOf.get(a.sampleName) ?? 'Unknown');
        const gb = order.indexOf(groupOf.get(b.sampleName) ?? 'Unknown');
        return ga - gb || b.nObservedTaxa - a.nObservedTaxa;
      });
    }
    return base;
  })());

  // ── Box style: distribution of observed richness per group, via the shared
  // custom-plot engine (geom boxplot; colour by group when grouped). ──────────
  const boxResult = $derived.by(() => {
    const fields: FeatureField[] = [];
    if (grouped) fields.push({ key: groupBy!, label: groupBy!, type: 'categorical' });
    fields.push(...facets.filter(f => !grouped || f.key !== groupBy));
    fields.push({ key: 'observed', label: 'Observed Taxa', type: 'numeric' });
    const rows: FeatureRow[] = sorted.map(m => {
      const row: FeatureRow = { ...facetValues(m.sampleName), __sample: m.sampleName, observed: m.nObservedTaxa };
      if (grouped) row[groupBy!] = groupOf.get(m.sampleName) ?? 'Unknown';
      return row;
    });
    const spec: CustomPlotSpec = {
      geom: 'boxplot', x: null, y: 'observed',
      color: grouped ? groupBy! : null, fill: null, shape: null, size: null, group: null,
      legendPos: 'right', facetBy, freeY
    };
    return buildCustomTraces({ fields, rows }, spec);
  });

  // ── Bar style: one ranked bar per sample. Kept bespoke — the ranked ordering
  // (categoryarray) and group clustering aren't grammar-of-graphics aesthetics. ─
  const groupNames = $derived([...new Set(sorted.map(m => groupOf.get(m.sampleName) ?? 'Unknown'))]);
  function barsOf(samples: SampleQCMetrics[]): Data[] {
    if (!grouped) {
      return [{
        type: 'bar',
        x: samples.map(m => m.sampleName),
        y: samples.map(m => m.nObservedTaxa),
        marker: { color: COLORS.tertiary, opacity: 0.75, line: { width: 0 } },
        hovertemplate: '<b>%{x}</b><br>Observed taxa: %{y}<extra></extra>',
        name: 'Observed Taxa'
      }];
    }
    // One trace per group so the legend shows colour-coded groups; the shared
    // categoryarray keeps every bar in the chosen ordering.
    const groups = new Map<string, { x: string[]; y: number[] }>();
    for (const m of samples) {
      const g = groupOf.get(m.sampleName) ?? 'Unknown';
      if (!groups.has(g)) groups.set(g, { x: [], y: [] });
      const entry = groups.get(g)!;
      entry.x.push(m.sampleName);
      entry.y.push(m.nObservedTaxa);
    }
    return Array.from(groups.entries()).map(([group, d]) => ({
      type: 'bar' as const,
      x: d.x,
      y: d.y,
      name: group,
      marker: { color: CATEGORICAL_PALETTE[groupNames.indexOf(group) % CATEGORICAL_PALETTE.length], opacity: 0.8, line: { width: 0 } },
      hovertemplate: `<b>%{x}</b><br>Observed taxa: %{y}<br>${groupBy}: ${group}<extra></extra>`
    }));
  }

  const barLayout = $derived(themedLayout({
    xaxis: {
      title: { text: 'Sample' },
      tickangle: -45,
      automargin: true,
      tickfont: { color: COLORS.onSurfaceVariant, size: 10 },
      ...(grouped ? { categoryorder: 'array' as const, categoryarray: sorted.map(m => m.sampleName) } : {})
    },
    yaxis: { title: { text: 'Observed Taxa' } },
    showlegend: grouped,
    margin: { l: 70, r: 20, t: 10, b: 90 }
  }));

  const barChart = $derived.by(() => {
    const rows = sorted.map(m => ({ ...facetValues(m.sampleName), __sample: m.sampleName }));
    const byName = new Map(sorted.map(m => [m.sampleName, m]));
    return facetChart({ data: barsOf(sorted), layout: barLayout }, rows, facets, part => {
      const samples = part.map(r => byName.get(r.__sample)!);
      return { data: barsOf(samples), order: samples.map(m => m.sampleName) };
    }, { ownX: true, freeY });
  });
</script>

{#if qcMetrics.length === 0}
  <p class="text-on-surface-variant text-sm p-4 text-center italic">No samples to display.</p>
{:else}
  <div>
    {#if chartStyle === 'box'}
      {#if boxResult.warning}<p class="text-[11px] text-on-surface-variant italic">{boxResult.warning}</p>
      {:else}<PlotlyChart data={boxResult.data} layout={boxResult.layout} height={boxResult.height ?? 280} class="w-full" />{/if}
    {:else}
      <PlotlyChart data={barChart.data} layout={barChart.layout} height={barChart.height ?? 280} class="w-full" />
    {/if}
    <p class="text-[11px] text-on-surface-variant mt-2 italic">
      Taxa with at least one read per sample, sorted by richness. Sensitive to sequencing depth and to the chosen rank level.
      {#if chartStyle === 'bar' && barChart.note}{barChart.note}{/if}
    </p>
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
</style>

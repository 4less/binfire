<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { SampleQCMetrics, PhyloseqData } from '$lib/types.js';

  interface Props {
    qcMetrics: SampleQCMetrics[];
    /** Metadata column to colour / group by, or null for a single series. */
    groupBy?: string | null;
    /** Source view — supplies per-sample metadata for grouping. */
    phyloseqData?: PhyloseqData | null;
    /** 'bar' = one bar per sample, 'box' = distribution per group. */
    chartStyle?: 'bar' | 'box';
    /** Bar mode only: cluster bars from the same group together. */
    sortByGroup?: boolean;
  }

  let {
    qcMetrics,
    groupBy = null,
    phyloseqData = null,
    chartStyle = 'bar',
    sortByGroup = false
  }: Props = $props();

  const grouped = $derived(!!(groupBy && phyloseqData));

  /** Sample name → group lookup, built from the view's parallel sampleData. */
  const groupOf = $derived((() => {
    const map = new Map<string, string>();
    if (grouped) {
      for (let i = 0; i < phyloseqData!.sampleNames.length; i++) {
        map.set(phyloseqData!.sampleNames[i], phyloseqData!.sampleData[i]?.[groupBy!]?.toString() ?? 'Unknown');
      }
    }
    return map;
  })());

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

  const data: Data[] = $derived((() => {
    // ── Box plot: one box per group (or a single box for all samples) ──────────
    if (chartStyle === 'box') {
      if (!grouped) {
        return [{
          type: 'box',
          y: sorted.map(m => m.nObservedTaxa),
          name: 'Observed Taxa',
          boxpoints: 'all',
          jitter: 0.3,
          pointpos: 0,
          marker: { color: COLORS.primary, size: 5, opacity: 0.7, line: { color: COLORS.primaryContainer, width: 1 } },
          line: { color: COLORS.primary, width: 2 },
          fillcolor: COLORS.primary + '20',
          hovertemplate: '<b>%{text}</b><br>Observed taxa: %{y}<extra></extra>',
          text: sorted.map(m => m.sampleName)
        }];
      }
      const groups = new Map<string, { y: number[]; names: string[] }>();
      for (const m of sorted) {
        const g = groupOf.get(m.sampleName) ?? 'Unknown';
        if (!groups.has(g)) groups.set(g, { y: [], names: [] });
        const entry = groups.get(g)!;
        entry.y.push(m.nObservedTaxa);
        entry.names.push(m.sampleName);
      }
      return Array.from(groups.entries()).map(([group, d], i) => ({
        type: 'box' as const,
        y: d.y,
        name: group,
        boxpoints: 'all' as const,
        jitter: 0.3,
        pointpos: 0,
        marker: { color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length], size: 5, opacity: 0.8, line: { color: COLORS.surfaceContainerHigh, width: 1 } },
        line: { color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length], width: 2 },
        fillcolor: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length] + '20',
        hovertemplate: `<b>%{text}</b><br>Observed taxa: %{y}<br>${groupBy}: ${group}<extra></extra>`,
        text: d.names
      }));
    }

    // ── Bar plot: one bar per sample ───────────────────────────────────────────
    if (!grouped) {
      return [{
        type: 'bar',
        x: sorted.map(m => m.sampleName),
        y: sorted.map(m => m.nObservedTaxa),
        marker: { color: COLORS.tertiary, opacity: 0.75, line: { width: 0 } },
        hovertemplate: '<b>%{x}</b><br>Observed taxa: %{y}<extra></extra>',
        name: 'Observed Taxa'
      }];
    }

    // One trace per group so the legend shows colour-coded groups; the shared
    // categoryarray keeps every bar in the chosen ordering.
    const groups = new Map<string, { x: string[]; y: number[] }>();
    for (const m of sorted) {
      const g = groupOf.get(m.sampleName) ?? 'Unknown';
      if (!groups.has(g)) groups.set(g, { x: [], y: [] });
      const entry = groups.get(g)!;
      entry.x.push(m.sampleName);
      entry.y.push(m.nObservedTaxa);
    }
    return Array.from(groups.entries()).map(([group, d], i) => ({
      type: 'bar' as const,
      x: d.x,
      y: d.y,
      name: group,
      marker: { color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length], opacity: 0.8, line: { width: 0 } },
      hovertemplate: `<b>%{x}</b><br>Observed taxa: %{y}<br>${groupBy}: ${group}<extra></extra>`
    }));
  })());

  const layout = $derived((() => {
    if (chartStyle === 'box') {
      return themedLayout({
        xaxis: { tickfont: { color: COLORS.onSurfaceVariant, size: 11 }, automargin: true },
        yaxis: { title: { text: 'Observed Taxa' } },
        showlegend: grouped,
        margin: { l: 70, r: 20, t: 10, b: 40 }
      });
    }
    return themedLayout({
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
    });
  })());
</script>

{#if qcMetrics.length === 0}
  <p class="text-on-surface-variant text-sm p-4 text-center italic">No samples to display.</p>
{:else}
  <div>
    <PlotlyChart {data} {layout} height={280} class="w-full" />
    <p class="text-[11px] text-on-surface-variant mt-2 italic">
      Taxa with at least one read per sample, sorted by richness. Sensitive to sequencing depth and to the chosen rank level.
    </p>
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
</style>

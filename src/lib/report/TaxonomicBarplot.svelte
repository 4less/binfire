<script lang="ts">
  import type { Data, Shape, Annotations } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { BarplotResult } from '$lib/computations.js';

  interface Props {
    /** Precomputed series (sample order, group blocks, stacked relative abundances) from the worker. */
    result: BarplotResult;
    groupBy?: string | null;
  }

  let { result, groupBy = null }: Props = $props();

  const OTHER_COLOR = COLORS.outlineVariant;

  const orderedNames = $derived(result.orderedNames);
  const groupBlocks = $derived(result.groupBlocks);

  /** Shapes + annotations that draw a labelled, colour-coded strip above the bars per group. */
  const groupOverlay = $derived((() => {
    if (!groupBy || groupBlocks.length === 0) return { shapes: [] as Partial<Shape>[], annotations: [] as Partial<Annotations>[] };
    const uniqueNames = [...new Set(groupBlocks.map(b => b.name))];
    const colorFor = (name: string) => CATEGORICAL_PALETTE[uniqueNames.indexOf(name) % CATEGORICAL_PALETTE.length];

    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    groupBlocks.forEach((b, bi) => {
      shapes.push({
        type: 'rect', xref: 'x', yref: 'paper',
        x0: b.start - 0.5, x1: b.end + 0.5, y0: 1.012, y1: 1.05,
        fillcolor: colorFor(b.name), line: { width: 0 }, layer: 'above'
      });
      annotations.push({
        x: (b.start + b.end) / 2, xref: 'x', y: 1.065, yref: 'paper',
        text: b.name, showarrow: false,
        font: { color: COLORS.onSurface, size: 11, family: 'Inter' },
        xanchor: 'center', yanchor: 'bottom'
      });
      if (bi > 0) shapes.push({
        type: 'line', xref: 'x', yref: 'paper',
        x0: b.start - 0.5, x1: b.start - 0.5, y0: 0, y1: 1.05,
        line: { color: COLORS.outline, width: 1, dash: 'dot' }
      });
    });
    return { shapes, annotations };
  })());

  const plotData = $derived<Data[]>(result.series.map(s => {
    const color = s.kind === 'other' ? OTHER_COLOR : CATEGORICAL_PALETTE[s.colorIndex % CATEGORICAL_PALETTE.length];
    const line = s.kind === 'focus' ? { color: COLORS.onSurface, width: 0.4 } : { width: 0 };
    return {
      type: 'bar' as const,
      name: s.name,
      x: orderedNames,
      y: s.y,
      marker: { color, opacity: s.kind === 'other' ? 0.6 : 1, line },
      hovertemplate: `<b>%{x}</b><br>${s.name}: %{y:.1%}<extra></extra>`
    };
  }));

  const layout = $derived(themedLayout({
    barmode: 'stack',
    xaxis: {
      title: { text: groupBy ? `Sample (grouped by ${groupBy})` : 'Sample' },
      tickangle: -45,
      automargin: true,
      categoryorder: 'array' as const,
      categoryarray: orderedNames
    },
    yaxis: { title: { text: 'Relative Abundance' }, range: [0, 1], tickformat: '.0%' },
    showlegend: true,
    legend: { orientation: 'v' as const, font: { color: COLORS.onSurfaceVariant, size: 10 } },
    shapes: groupOverlay.shapes,
    annotations: groupOverlay.annotations,
    margin: { l: 70, r: 130, t: groupBy ? 34 : 10, b: 90 }
  }));
</script>

{#if plotData.length > 0}
  <PlotlyChart data={plotData} {layout} height={340} class="w-full" />
{:else}
  <p class="text-sm p-4 text-center italic" style="color:var(--md-sys-color-on-surface-variant)">
    No taxa to display with the current filters.
  </p>
{/if}

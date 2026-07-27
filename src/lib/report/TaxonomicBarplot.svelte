<script lang="ts">
  import type { Data, Shape, Annotations } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { getPlotScaleCtx } from '$lib/plots/ResizablePlot.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { BarplotResult } from '$lib/computations.js';

  interface Props {
    /** Precomputed series (sample order, group blocks, stacked relative abundances) from the worker. */
    result: BarplotResult;
    groupBy?: string | null;
  }

  let { result, groupBy = null }: Props = $props();

  const OTHER_COLOR = COLORS.outlineVariant;

  // Intrinsic height + fixed margins passed to PlotlyChart below. The group
  // strip lives in the top margin, so it must be laid out in pixels, not in
  // paper fractions (which scale with the plot-area height under resize).
  const BASE_HEIGHT = 340;
  const MARGIN_T = 34;
  const MARGIN_B = 90;

  // Same scale context PlotlyChart reads, so effective height stays in sync.
  const scaleCtx = getPlotScaleCtx();
  // Plot-area height in px at the current scale — the denominator that turns a
  // constant pixel offset into a height-stable paper fraction.
  const plotAreaPx = $derived(
    Math.max(1, Math.round(BASE_HEIGHT * (scaleCtx?.get() ?? 1)) - MARGIN_T - MARGIN_B)
  );

  const orderedNames = $derived(result.orderedNames);
  const groupBlocks = $derived(result.groupBlocks);

  /** Shapes + annotations that draw a labelled, colour-coded strip above the bars per group. */
  const groupOverlay = $derived((() => {
    if (!groupBy || groupBlocks.length === 0) return { shapes: [] as Partial<Shape>[], annotations: [] as Partial<Annotations>[] };
    const uniqueNames = [...new Set(groupBlocks.map(b => b.name))];
    const colorFor = (name: string) => CATEGORICAL_PALETTE[uniqueNames.indexOf(name) % CATEGORICAL_PALETTE.length];

    // Pixel-anchored geometry above the plot (paper y=1.0), converted to paper
    // fractions via the live plot-area height so the strip keeps a constant
    // size/offset at every resize scale rather than drifting or clipping.
    const perPx = 1 / plotAreaPx;
    const GAP_PX = 4;      // bars → band
    const BAND_PX = 8;     // band thickness
    const LABEL_GAP_PX = 3; // band → label baseline
    const bandY0 = 1 + GAP_PX * perPx;
    const bandY1 = 1 + (GAP_PX + BAND_PX) * perPx;
    const labelY = 1 + (GAP_PX + BAND_PX + LABEL_GAP_PX) * perPx;

    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    groupBlocks.forEach((b, bi) => {
      shapes.push({
        type: 'rect', xref: 'x', yref: 'paper',
        x0: b.start - 0.5, x1: b.end + 0.5, y0: bandY0, y1: bandY1,
        fillcolor: colorFor(b.name), line: { width: 0 }, layer: 'above'
      });
      annotations.push({
        x: (b.start + b.end) / 2, xref: 'x', y: labelY, yref: 'paper',
        text: b.name, showarrow: false,
        font: { color: COLORS.onSurface, size: 11, family: 'Inter' },
        xanchor: 'center', yanchor: 'bottom'
      });
      if (bi > 0) shapes.push({
        type: 'line', xref: 'x', yref: 'paper',
        x0: b.start - 0.5, x1: b.start - 0.5, y0: 0, y1: bandY1,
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
    margin: { l: 70, r: 130, t: groupBy ? MARGIN_T : 10, b: MARGIN_B }
  }));
</script>

{#if plotData.length > 0}
  <PlotlyChart data={plotData} {layout} height={BASE_HEIGHT} class="w-full" />
{:else}
  <p class="text-sm p-4 text-center italic" style="color:var(--md-sys-color-on-surface-variant)">
    No taxa to display with the current filters.
  </p>
{/if}

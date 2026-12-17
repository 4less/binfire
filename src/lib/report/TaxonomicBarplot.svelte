<script lang="ts">
  import type { Data, Shape, Annotations } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { getPlotScaleCtx } from '$lib/plots/ResizablePlot.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { BarplotResult } from '$lib/computations.js';
  import type { SampleView } from '$lib/types.js';
  import { groupLabel } from '$lib/metadata.js';
  import { facetChart, PANEL_HEIGHT, type FacetedChart } from './facets.js';
  import { facetFieldsOf } from './customPlot.js';

  interface Props {
    /** Precomputed series (sample order, group blocks, stacked relative abundances) from the worker. */
    result: BarplotResult;
    groupBy?: string | null;
    /** Supplies the metadata of the samples. */
    view: SampleView;
    /** Variables to split the plot into panels by. */
    facetBy?: string[];
  }

  let { result, groupBy = null, view, facetBy = [] }: Props = $props();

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

  const chart = $derived.by<FacetedChart>(() => {
    const facets = facetFieldsOf(view, facetBy);
    const whole = { data: plotData, layout };
    if (facets.length === 0) return whole;
    const index = new Map(view.sampleNames.map((name, i) => [name, i]));
    const rows = orderedNames.map((name, position) => {
      const record = view.sampleData[index.get(name)!];
      return { ...Object.fromEntries(facets.map(f => [f.key, record?.[f.key] ?? null])), __position: position, __group: groupBy ? groupLabel(record?.[groupBy]) : '' };
    });
    const groups = groupBy ? [...new Set(groupBlocks.map(b => b.name))] : [];
    const colorOf = (g: string) => CATEGORICAL_PALETTE[groups.indexOf(g) % CATEGORICAL_PALETTE.length];
    const perPx = 1 / (PANEL_HEIGHT * (scaleCtx?.get() ?? 1));

    const out = facetChart(whole, rows, facets, part => {
      const at = part.map(r => r.__position);
      // The group strip above each panel; its colours are explained in the legend.
      const shapes: Partial<Shape>[] = [];
      let start = 0;
      part.forEach((r, i) => {
        if (groups.length === 0 || (i + 1 < part.length && part[i + 1].__group === r.__group)) return;
        shapes.push({
          type: 'rect', xref: 'x', yref: 'y domain' as 'y', x0: start - 0.5, x1: i + 0.5, y0: 1 + 3 * perPx, y1: 1 + 10 * perPx,
          fillcolor: colorOf(r.__group), line: { width: 0 }, layer: 'above'
        });
        start = i + 1;
      });
      return {
        data: plotData.map(t => {
          const { x, y } = t as { x: string[]; y: number[] };
          return { ...t, x: at.map(i => x[i]), y: at.map(i => y[i]) } as Data;
        }),
        shapes,
        order: at.map(i => orderedNames[i])
      };
    }, { ownX: true, titleGap: groups.length ? 11 : 0 });

    if (out.height && groups.length) {
      out.data = [...out.data, ...groups.map((g, i) => ({
        type: 'scatter', mode: 'markers', name: g, x: [null], y: [null], showlegend: true, hoverinfo: 'skip',
        legendgroup: '__strip', legendrank: 2000 + i, ...(i === 0 ? { legendgrouptitle: { text: groupBy } } : {}),
        marker: { color: colorOf(g), symbol: 'square', size: 10 }
      } as unknown as Data))];
    }
    return out;
  });
</script>

{#if plotData.length > 0}
  <PlotlyChart data={chart.data} layout={chart.layout} height={chart.height ?? BASE_HEIGHT} class="w-full" />
  {#if chart.note}<p class="text-[11px] mt-1 italic" style="color:var(--md-sys-color-on-surface-variant)">{chart.note}</p>{/if}
{:else}
  <p class="text-sm p-4 text-center italic" style="color:var(--md-sys-color-on-surface-variant)">
    No taxa to display with the current filters.
  </p>
{/if}

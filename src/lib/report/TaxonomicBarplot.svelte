<script lang="ts">
  import type { Data, Shape, Annotations } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { PhyloseqData } from '$lib/types.js';

  interface Props {
    /** Already filtered + rank-aggregated view. Matrix is taxa-major: otu[t*nSamples + s]. */
    data: PhyloseqData;
    groupBy?: string | null;
    topN?: number;
    /** Names (in data.taxaNames) of taxa to highlight at the base of every bar. */
    focusTaxa?: string[];
    /** Collapse every non-focus taxon into one grey "Other" bar. */
    summarizeOther?: boolean;
  }

  let { data, groupBy = null, topN = 9, focusTaxa = [], summarizeOther = false }: Props = $props();

  const OTHER_COLOR = COLORS.outlineVariant;

  /** Sample order: optionally clustered by group value so groups read as contiguous blocks. */
  const sampleOrder = $derived((() => {
    const idx = Array.from({ length: data.nSamples }, (_, s) => s);
    if (!groupBy) return idx;
    return idx.sort((a, b) => {
      const ga = data.sampleData[a]?.[groupBy]?.toString() ?? '';
      const gb = data.sampleData[b]?.[groupBy]?.toString() ?? '';
      return ga < gb ? -1 : ga > gb ? 1 : 0;
    });
  })());

  const orderedNames = $derived(sampleOrder.map(s => data.sampleNames[s]));

  /** Contiguous group blocks (start/end indices into the ordered samples) for the group legend strip. */
  const groupBlocks = $derived((() => {
    if (!groupBy) return [] as { name: string; start: number; end: number }[];
    const blocks: { name: string; start: number; end: number }[] = [];
    sampleOrder.forEach((s, i) => {
      const g = data.sampleData[s]?.[groupBy]?.toString() ?? 'Unknown';
      const last = blocks[blocks.length - 1];
      if (last && last.name === g) last.end = i;
      else blocks.push({ name: g, start: i, end: i });
    });
    return blocks;
  })());

  /** Shapes + annotations that draw a labelled, colour-coded strip above the bars per group. */
  const groupOverlay = $derived((() => {
    if (!groupBy || groupBlocks.length === 0) return { shapes: [] as Partial<Shape>[], annotations: [] as Partial<Annotations>[] };
    const uniqueNames = [...new Set(groupBlocks.map(b => b.name))];
    const colorFor = (name: string) => CATEGORICAL_PALETTE[uniqueNames.indexOf(name) % CATEGORICAL_PALETTE.length];

    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    groupBlocks.forEach((b, bi) => {
      // Colour band just above the plot.
      shapes.push({
        type: 'rect', xref: 'x', yref: 'paper',
        x0: b.start - 0.5, x1: b.end + 0.5, y0: 1.012, y1: 1.05,
        fillcolor: colorFor(b.name), line: { width: 0 }, layer: 'above'
      });
      // Group name centred over its block.
      annotations.push({
        x: (b.start + b.end) / 2, xref: 'x', y: 1.065, yref: 'paper',
        text: b.name, showarrow: false,
        font: { color: COLORS.onSurface, size: 11, family: 'Inter' },
        xanchor: 'center', yanchor: 'bottom'
      });
      // Dashed divider between adjacent groups (full height).
      if (bi > 0) shapes.push({
        type: 'line', xref: 'x', yref: 'paper',
        x0: b.start - 0.5, x1: b.start - 0.5, y0: 0, y1: 1.05,
        line: { color: COLORS.outline, width: 1, dash: 'dot' }
      });
    });
    return { shapes, annotations };
  })());

  const plotData = $derived((() => {
    const { nTaxa, nSamples, otuMatrix } = data;
    if (nTaxa === 0 || nSamples === 0) return [] as Data[];

    // Per-sample totals (for relative abundance).
    const sampleTotals = new Float64Array(nSamples);
    for (let t = 0; t < nTaxa; t++) {
      for (let s = 0; s < nSamples; s++) sampleTotals[s] += otuMatrix[t * nSamples + s];
    }

    // Rank taxa by total abundance.
    const taxaSums = new Float64Array(nTaxa);
    for (let t = 0; t < nTaxa; t++) {
      let sum = 0;
      for (let s = 0; s < nSamples; s++) sum += otuMatrix[t * nSamples + s];
      taxaSums[t] = sum;
    }
    const ranked = Array.from({ length: nTaxa }, (_, t) => t).sort((a, b) => taxaSums[b] - taxaSums[a]);

    const xNames = orderedNames;
    const relOf = (t: number) => sampleOrder.map(s =>
      sampleTotals[s] > 0 ? otuMatrix[t * nSamples + s] / sampleTotals[s] : 0
    );
    // Summed relative abundance across a set of taxa, per ordered sample.
    const relSum = (taxa: number[]) => sampleOrder.map(s => {
      if (sampleTotals[s] <= 0) return 0;
      let sum = 0;
      for (const t of taxa) sum += otuMatrix[t * nSamples + s];
      return sum / sampleTotals[s];
    });
    const otherTrace = (taxa: number[]): Data => ({
      type: 'bar' as const,
      name: 'Other',
      x: xNames,
      y: relSum(taxa),
      marker: { color: OTHER_COLOR, opacity: 0.6, line: { width: 0 } },
      hovertemplate: '<b>%{x}</b><br>Other: %{y:.1%}<extra></extra>'
    });

    const barTrace = (t: number, color: string, lineWidth = 0): Data => ({
      type: 'bar' as const,
      name: data.taxaNames[t] || `Taxon ${t + 1}`,
      x: xNames,
      y: relOf(t),
      marker: { color, line: lineWidth ? { color: COLORS.onSurface, width: lineWidth } : { width: 0 } },
      hovertemplate: `<b>%{x}</b><br>${data.taxaNames[t]}: %{y:.1%}<extra></extra>`
    });

    const focusSet = new Set(focusTaxa);
    const traces: Data[] = [];

    if (focusSet.size > 0) {
      // Focus taxa at the base, each highlighted with a distinct colour (abundance order).
      const focusIdxs = ranked.filter(t => focusSet.has(data.taxaNames[t]));
      const nonFocus = ranked.filter(t => !focusSet.has(data.taxaNames[t]));

      focusIdxs.forEach((t, i) =>
        traces.push(barTrace(t, CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length], 0.4))
      );

      if (summarizeOther) {
        if (nonFocus.length) traces.push(otherTrace(nonFocus));
      } else {
        // Remaining top-N (palette offset so it stays clear of the focus colours), tail → Other.
        const top = nonFocus.slice(0, topN);
        const rest = nonFocus.slice(topN);
        top.forEach((t, i) =>
          traces.push(barTrace(t, CATEGORICAL_PALETTE[(i + focusIdxs.length) % CATEGORICAL_PALETTE.length]))
        );
        if (rest.length) traces.push(otherTrace(rest));
      }
      return traces;
    }

    // No focus taxa: plain top-N stack + Other.
    const top = ranked.slice(0, topN);
    const rest = ranked.slice(topN);
    top.forEach((t, i) => traces.push(barTrace(t, CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length])));
    if (rest.length) traces.push(otherTrace(rest));
    return traces;
  })());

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

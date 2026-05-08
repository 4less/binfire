<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import { themedLayout, COLORS } from '../plotTheme.js';
  import type { SampleQCMetrics, PhyloseqData } from '../types.js';
  import { aggregateByRank } from '../computations.js';

  interface Props {
    qcMetrics: SampleQCMetrics[];
    phyloseqData: PhyloseqData;
  }

  let { qcMetrics, phyloseqData }: Props = $props();

  // ─── Read depth bar chart ─────────────────────────────────────────────────
  const readDepthData: Data[] = $derived((() => {
    const sorted = [...qcMetrics].sort((a, b) => b.totalReads - a.totalReads);
    const median = sorted[Math.floor(sorted.length / 2)]?.totalReads ?? 0;
    const colors = sorted.map(m =>
      m.totalReads < median * 0.5 ? COLORS.error : COLORS.primary
    );
    return [{
      type: 'bar',
      x: sorted.map(m => m.sampleName),
      y: sorted.map(m => m.totalReads),
      marker: {
        color: colors,
        opacity: 0.85,
        line: { width: 0 }
      },
      hovertemplate: '<b>%{x}</b><br>Reads: %{y:,.0f}<extra></extra>',
      name: 'Total Reads'
    }];
  })());

  const readDepthLayout = $derived(themedLayout({
    xaxis: {
      title: { text: 'Sample' },
      tickangle: -45,
      automargin: true,
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
    },
    yaxis: {
      title: { text: 'Total Reads' },
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    shapes: (() => {
      if (qcMetrics.length === 0) return [];
      const sorted = [...qcMetrics].sort((a, b) => b.totalReads - a.totalReads);
      const median = sorted[Math.floor(sorted.length / 2)]?.totalReads ?? 0;
      return [{
        type: 'line' as const,
        x0: -0.5,
        x1: sorted.length - 0.5,
        y0: median,
        y1: median,
        line: { color: COLORS.tertiary, width: 1.5, dash: 'dot' as const }
      }];
    })(),
    annotations: (() => {
      if (qcMetrics.length === 0) return [];
      const sorted = [...qcMetrics].sort((a, b) => b.totalReads - a.totalReads);
      const median = sorted[Math.floor(sorted.length / 2)]?.totalReads ?? 0;
      return [{
        x: sorted.length * 0.98,
        y: median,
        xref: 'x' as const,
        yref: 'y' as const,
        text: `Median: ${median.toLocaleString()}`,
        showarrow: false,
        font: { color: COLORS.tertiary, size: 10, family: 'JetBrains Mono' },
        xanchor: 'right' as const,
        yanchor: 'bottom' as const
      }];
    })(),
    margin: { l: 70, r: 20, t: 10, b: 90 }
  }));

  // ─── Taxa observed bar ────────────────────────────────────────────────────
  const taxaObsData: Data[] = $derived((() => {
    const sorted = [...qcMetrics].sort((a, b) => b.totalReads - a.totalReads);
    return [{
      type: 'bar',
      x: sorted.map(m => m.sampleName),
      y: sorted.map(m => m.nObservedTaxa),
      marker: {
        color: COLORS.tertiary,
        opacity: 0.75,
        line: { width: 0 }
      },
      hovertemplate: '<b>%{x}</b><br>Observed taxa: %{y}<extra></extra>',
      name: 'Observed Taxa'
    }];
  })());

  const taxaObsLayout = $derived(themedLayout({
    xaxis: {
      title: { text: 'Sample' },
      tickangle: -45,
      automargin: true,
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
    },
    yaxis: {
      title: { text: 'Observed Taxa' },
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    margin: { l: 70, r: 20, t: 10, b: 90 }
  }));

  // ─── Phylum stacked bar ───────────────────────────────────────────────────
  const phylumData: Data[] = $derived((() => {
    if (!phyloseqData) return [];
    const taxa = aggregateByRank(phyloseqData, 'Phylum');
    const topN = 9;
    const top = taxa.slice(0, topN);

    // Compute "Other" as remainder
    const otherAbundances = new Array(phyloseqData.nSamples).fill(0);
    for (let i = topN; i < taxa.length; i++) {
      for (let s = 0; s < phyloseqData.nSamples; s++) {
        otherAbundances[s] += taxa[i].abundances[s];
      }
    }

    // Normalize to relative abundance per sample
    const sampleTotals = new Array(phyloseqData.nSamples).fill(0);
    for (const t of taxa) {
      for (let s = 0; s < phyloseqData.nSamples; s++) {
        sampleTotals[s] += t.abundances[s];
      }
    }

    const palette = [
      '#55d7ed', '#d4bbff', '#bbc8d0', '#005f6b', '#663fa9',
      '#9eefff', '#aab7bf', '#5bdcf2', '#d8c1ff', '#8c9ea6'
    ];

    const traces: Data[] = top.map((t, i) => ({
      type: 'bar' as const,
      name: t.name,
      x: phyloseqData.sampleNames,
      y: t.abundances.map((v, s) => sampleTotals[s] > 0 ? v / sampleTotals[s] : 0),
      marker: { color: palette[i % palette.length], opacity: 0.9, line: { width: 0 } },
      hovertemplate: `<b>${t.name}</b><br>%{x}: %{y:.1%}<extra></extra>`
    }));

    if (taxa.length > topN) {
      traces.push({
        type: 'bar',
        name: 'Other',
        x: phyloseqData.sampleNames,
        y: otherAbundances.map((v, s) => sampleTotals[s] > 0 ? v / sampleTotals[s] : 0),
        marker: { color: COLORS.outlineVariant, opacity: 0.6, line: { width: 0 } },
        hovertemplate: '<b>Other</b><br>%{x}: %{y:.1%}<extra></extra>'
      });
    }

    return traces;
  })());

  const phylumLayout = $derived(themedLayout({
    barmode: 'stack',
    xaxis: {
      title: { text: 'Sample' },
      tickangle: -45,
      automargin: true,
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
    },
    yaxis: {
      title: { text: 'Relative Abundance' },
      range: [0, 1],
      tickformat: '.0%',
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    legend: {
      orientation: 'v' as const,
      bgcolor: COLORS.surfaceContainerHigh,
      bordercolor: COLORS.outlineVariant,
      borderwidth: 0,
      font: { color: COLORS.onSurfaceVariant, size: 10 }
    },
    margin: { l: 70, r: 120, t: 10, b: 90 }
  }));

  // ─── Summary stats ────────────────────────────────────────────────────────
  const stats = $derived((() => {
    if (qcMetrics.length === 0) return null;
    const reads = qcMetrics.map(m => m.totalReads);
    const min = Math.min(...reads);
    const max = Math.max(...reads);
    const mean = reads.reduce((a, b) => a + b, 0) / reads.length;
    const sorted = [...reads].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const cv = (Math.sqrt(reads.reduce((s, r) => s + (r - mean) ** 2, 0) / reads.length) / mean) * 100;
    return { min, max, mean, median, cv, nLow: reads.filter(r => r < median * 0.5).length };
  })());
</script>

<div class="space-y-8">
  <!-- Stats row -->
  {#if stats}
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
      {#each [
        { label: 'Median Depth', value: stats.median.toLocaleString(), sub: 'reads', color: 'text-primary' },
        { label: 'Depth Range', value: `${(stats.min/1000).toFixed(1)}k – ${(stats.max/1000).toFixed(1)}k`, sub: 'reads', color: 'text-secondary' },
        { label: 'CV', value: `${stats.cv.toFixed(1)}%`, sub: 'library size variation', color: stats.cv > 50 ? 'text-error' : 'text-on-primary-container' },
        { label: 'Low-depth Samples', value: stats.nLow.toString(), sub: '< 50% median', color: stats.nLow > 0 ? 'text-error' : 'text-on-primary-container' }
      ] as stat}
        <div class="bg-surface-container-low p-4">
          <div class="text-[10px] uppercase tracking-widest text-on-surface-variant mb-1">{stat.label}</div>
          <div class="text-2xl font-headline font-bold {stat.color}">{stat.value}</div>
          <div class="text-[10px] text-on-surface-variant mt-1">{stat.sub}</div>
        </div>
      {/each}
    </div>
  {/if}

  <!-- Read depth per sample -->
  <div>
    <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-3">Sequencing Depth per Sample</h4>
    <PlotlyChart data={readDepthData} layout={readDepthLayout} height={280} class="w-full" />
    <p class="text-[11px] text-on-surface-variant mt-2 italic">
      Dashed line = median. Samples below 50% of median are flagged in <span class="text-error">error color</span>.
      Uneven library sizes indicate rarefaction may be appropriate for downstream analysis.
    </p>
  </div>

  <!-- Observed taxa per sample -->
  <div>
    <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-3">Observed Taxa per Sample</h4>
    <PlotlyChart data={taxaObsData} layout={taxaObsLayout} height={240} class="w-full" />
  </div>

  <!-- Phylum composition -->
  {#if phylumData.length > 0}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-3">Phylum-level Composition Overview</h4>
      <PlotlyChart data={phylumData} layout={phylumLayout} height={300} class="w-full" />
      <p class="text-[11px] text-on-surface-variant mt-2 italic">
        Top 9 phyla shown; remainder collapsed into Other. Relative abundance (not rarefied) shown for overview purposes.
      </p>
    </div>
  {/if}
</div>

<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '../plotTheme.js';
  import type { AlphaDiversityResult, AlphaParams, PhyloseqData } from '../types.js';

  interface Props {
    results: AlphaDiversityResult[];
    params: AlphaParams;
    phyloseqData: PhyloseqData;
  }

  let { results, params, phyloseqData }: Props = $props();

  type MetricKey = 'shannon' | 'simpson' | 'observed' | 'chao1';

  const metricMeta: Record<MetricKey, { label: string; description: string; unit: string }> = {
    shannon: {
      label: "Shannon H'",
      description: 'Shannon entropy — sensitive to rare species. Higher = more diverse and even.',
      unit: 'nats'
    },
    simpson: {
      label: "Simpson 1-D",
      description: 'Simpson dominance complement — probability two random individuals differ. Range 0–1.',
      unit: 'index'
    },
    observed: {
      label: 'Observed Richness',
      description: 'Raw count of taxa with ≥1 read. Sensitive to sequencing depth.',
      unit: 'taxa'
    },
    chao1: {
      label: 'Chao1',
      description: 'Chao1 richness estimator — accounts for undetected rare taxa using singletons/doubletons.',
      unit: 'taxa (est.)'
    }
  };

  function getMetricValues(metric: MetricKey): number[] {
    return results.map(r => r[metric]);
  }

  function buildBoxTraces(metric: MetricKey): Data[] {
    if (!params.groupBy || !phyloseqData) {
      // Single box for all samples
      return [{
        type: 'box',
        y: getMetricValues(metric),
        name: metricMeta[metric].label,
        boxpoints: 'all',
        jitter: 0.3,
        pointpos: 0,
        marker: {
          color: COLORS.primary,
          size: 5,
          opacity: 0.7,
          line: { color: COLORS.primaryContainer, width: 1 }
        },
        line: { color: COLORS.primary, width: 2 },
        fillcolor: COLORS.primary + '20',
        hovertemplate: '<b>%{text}</b><br>' + metricMeta[metric].label + ': %{y:.3f}<extra></extra>',
        text: results.map(r => r.sampleName)
      }];
    }

    // Group by metadata column
    const groupCol = params.groupBy;
    const groups = new Map<string, { y: number[]; names: string[] }>();

    for (let i = 0; i < results.length; i++) {
      const meta = phyloseqData.sampleData[i];
      const group = meta?.[groupCol]?.toString() ?? 'Unknown';
      if (!groups.has(group)) groups.set(group, { y: [], names: [] });
      const g = groups.get(group)!;
      g.y.push(results[i][metric]);
      g.names.push(results[i].sampleName);
    }

    return Array.from(groups.entries()).map(([group, data], i) => ({
      type: 'box' as const,
      y: data.y,
      name: group,
      boxpoints: 'all' as const,
      jitter: 0.3,
      pointpos: 0,
      marker: {
        color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
        size: 5,
        opacity: 0.8,
        line: { color: COLORS.surfaceContainerHigh, width: 1 }
      },
      line: { color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length], width: 2 },
      fillcolor: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length] + '20',
      hovertemplate: `<b>%{text}</b><br>${metricMeta[metric].label}: %{y:.3f}<extra></extra>`,
      text: data.names
    }));
  }

  const activeMetrics = $derived(params.metrics.filter(m => m in metricMeta) as MetricKey[]);

  function makeLayout(metric: MetricKey) {
    return themedLayout({
      yaxis: {
        title: { text: `${metricMeta[metric].label} (${metricMeta[metric].unit})` },
        gridcolor: COLORS.outlineVariant + '40',
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
        zerolinecolor: COLORS.outlineVariant,
        zerolinewidth: 1
      },
      xaxis: {
        gridcolor: COLORS.outlineVariant + '40',
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 11 }
      },
      showlegend: params.groupBy !== null,
      margin: { l: 70, r: 20, t: 10, b: 40 }
    });
  }

  // Scatter: Shannon vs Simpson to show diversity landscape
  const scatterData: Data[] = $derived((() => {
    if (results.length === 0) return [];

    const groupCol = params.groupBy;
    if (groupCol && phyloseqData) {
      const groups = new Map<string, { shannon: number[]; simpson: number[]; names: string[] }>();
      for (let i = 0; i < results.length; i++) {
        const group = phyloseqData.sampleData[i]?.[groupCol]?.toString() ?? 'Unknown';
        if (!groups.has(group)) groups.set(group, { shannon: [], simpson: [], names: [] });
        const g = groups.get(group)!;
        g.shannon.push(results[i].shannon);
        g.simpson.push(results[i].simpson);
        g.names.push(results[i].sampleName);
      }
      return Array.from(groups.entries()).map(([group, d], i) => ({
        type: 'scatter' as const,
        mode: 'markers' as const,
        name: group,
        x: d.shannon,
        y: d.simpson,
        text: d.names,
        marker: {
          color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
          size: 9,
          opacity: 0.85,
          line: { color: COLORS.surfaceContainerHigh, width: 1 }
        },
        hovertemplate: `<b>%{text}</b><br>Shannon: %{x:.3f}<br>Simpson: %{y:.3f}<extra></extra>`
      }));
    }

    return [{
      type: 'scatter',
      mode: 'markers',
      x: results.map(r => r.shannon),
      y: results.map(r => r.simpson),
      text: results.map(r => r.sampleName),
      marker: {
        color: results.map(r => r.observed),
        colorscale: [[0, COLORS.primaryContainer], [1, COLORS.primary]],
        showscale: true,
        colorbar: {
          title: { text: 'Observed', side: 'right' as const },
          tickfont: { color: COLORS.onSurfaceVariant, size: 10 },
          outlinewidth: 0,
          bgcolor: COLORS.surfaceContainer
        },
        size: 9,
        opacity: 0.9,
        line: { color: COLORS.surfaceContainerHigh, width: 0.5 }
      },
      hovertemplate: '<b>%{text}</b><br>Shannon: %{x:.3f}<br>Simpson: %{y:.3f}<br>Observed: %{marker.color}<extra></extra>'
    }];
  })());

  const scatterLayout = $derived(themedLayout({
    xaxis: {
      title: { text: "Shannon H'" },
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    yaxis: {
      title: { text: 'Simpson 1-D' },
      range: [0, 1],
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    showlegend: params.groupBy !== null,
    margin: { l: 70, r: 20, t: 10, b: 60 }
  }));
</script>

<div class="space-y-8">
  <!-- Metric boxes -->
  {#each activeMetrics as metric}
    <div>
      <div class="flex items-start gap-3 mb-3">
        <div class="flex-1">
          <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{metricMeta[metric].label}</h4>
          <p class="text-[11px] text-on-surface-variant mt-1 italic">{metricMeta[metric].description}</p>
        </div>
      </div>
      <PlotlyChart data={buildBoxTraces(metric)} layout={makeLayout(metric)} height={220} class="w-full" />
    </div>
  {/each}

  <!-- Shannon vs Simpson scatter -->
  {#if activeMetrics.includes('shannon') && activeMetrics.includes('simpson')}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Diversity Landscape: Shannon vs. Simpson</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Samples with high Shannon but low Simpson have high richness but are dominated by few taxa.
        {params.groupBy ? `Color-coded by ${params.groupBy}.` : 'Color intensity encodes observed richness.'}
      </p>
      <PlotlyChart data={scatterData} layout={scatterLayout} height={260} class="w-full" />
    </div>
  {/if}
</div>

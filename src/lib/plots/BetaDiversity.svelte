<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '../plotTheme.js';
  import type { PCoAResult, DistanceMatrix, BetaParams, PhyloseqData, BetaView } from '../types.js';

  interface Props {
    pcoaResult: PCoAResult;
    distanceMatrix: DistanceMatrix;
    params: BetaParams;
    phyloseqData: PhyloseqData;
    /** Which sub-plot(s) to render. 'all' stacks every view (default). */
    betaView?: BetaView;
  }

  let { pcoaResult, distanceMatrix, params, phyloseqData, betaView = 'all' }: Props = $props();

  const show = (v: BetaView) => betaView === 'all' || betaView === v;

  // ─── PCoA scatter (Axis 1 vs 2) ──────────────────────────────────────────
  const pcoaTraces: Data[] = $derived((() => {
    if (!pcoaResult || pcoaResult.nSamples === 0) return [];
    const n = pcoaResult.nSamples;
    const k = pcoaResult.nAxes;
    const names = distanceMatrix.sampleNames;

    // Extract coordinates
    const x = new Array(n).fill(0);
    const y = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      x[i] = pcoaResult.coordinates[i * k + 0];
      y[i] = k > 1 ? pcoaResult.coordinates[i * k + 1] : 0;
    }

    const colorBy = params.colorBy;
    if (colorBy && phyloseqData) {
      const groups = new Map<string, { x: number[]; y: number[]; names: string[] }>();
      for (let i = 0; i < n; i++) {
        const group = phyloseqData.sampleData[i]?.[colorBy]?.toString() ?? 'Unknown';
        if (!groups.has(group)) groups.set(group, { x: [], y: [], names: [] });
        const g = groups.get(group)!;
        g.x.push(x[i]);
        g.y.push(y[i]);
        g.names.push(names[i]);
      }
      return Array.from(groups.entries()).map(([group, d], i) => ({
        type: 'scatter' as const,
        mode: 'markers' as const,
        name: group,
        x: d.x,
        y: d.y,
        text: d.names,
        marker: {
          color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
          size: 11,
          opacity: 0.85,
          line: { color: COLORS.surfaceContainerHigh, width: 1 }
        },
        hovertemplate: `<b>%{text}</b><br>PCo1: %{x:.4f}<br>PCo2: %{y:.4f}<extra></extra>`
      }));
    }

    return [{
      type: 'scatter',
      mode: 'markers',
      name: 'Samples',
      x,
      y,
      text: names,
      marker: {
        color: COLORS.primary,
        size: 11,
        opacity: 0.85,
        line: { color: COLORS.primaryContainer, width: 1.5 }
      },
      hovertemplate: '<b>%{text}</b><br>PCo1: %{x:.4f}<br>PCo2: %{y:.4f}<extra></extra>'
    }];
  })());

  const ve = $derived(pcoaResult?.varianceExplained ?? []);

  const pcoaLayout = $derived(themedLayout({
    xaxis: {
      title: { text: `PCo1 (${ve[0] !== undefined ? (ve[0] * 100).toFixed(1) : '?'}% var. explained)` },
      zeroline: true,
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1,
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 }
    },
    yaxis: {
      title: { text: `PCo2 (${ve[1] !== undefined ? (ve[1] * 100).toFixed(1) : '?'}% var. explained)` },
      zeroline: true,
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1,
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 }
    },
    showlegend: params.colorBy !== null,
    margin: { l: 70, r: 20, t: 10, b: 60 }
  }));

  // ─── PCoA 3D (Axis 1, 2, 3) ───────────────────────────────────────────────
  const pcoa3DTraces: Data[] = $derived((() => {
    if (!pcoaResult || pcoaResult.nAxes < 3 || pcoaResult.nSamples < 4) return [];
    const n = pcoaResult.nSamples;
    const k = pcoaResult.nAxes;
    const names = distanceMatrix.sampleNames;

    const colorBy = params.colorBy;
    if (colorBy && phyloseqData) {
      const groups = new Map<string, { x: number[]; y: number[]; z: number[]; names: string[] }>();
      for (let i = 0; i < n; i++) {
        const group = phyloseqData.sampleData[i]?.[colorBy]?.toString() ?? 'Unknown';
        if (!groups.has(group)) groups.set(group, { x: [], y: [], z: [], names: [] });
        const g = groups.get(group)!;
        g.x.push(pcoaResult.coordinates[i * k + 0]);
        g.y.push(pcoaResult.coordinates[i * k + 1]);
        g.z.push(pcoaResult.coordinates[i * k + 2]);
        g.names.push(names[i]);
      }
      return Array.from(groups.entries()).map(([group, d], i) => ({
        type: 'scatter3d' as const,
        mode: 'markers' as const,
        name: group,
        x: d.x, y: d.y, z: d.z,
        text: d.names,
        marker: {
          color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
          size: 6, opacity: 0.85
        },
        hovertemplate: `<b>%{text}</b><extra></extra>`
      }));
    }

    const x = [], y = [], z = [];
    for (let i = 0; i < n; i++) {
      x.push(pcoaResult.coordinates[i * k + 0]);
      y.push(pcoaResult.coordinates[i * k + 1]);
      z.push(pcoaResult.coordinates[i * k + 2]);
    }

    return [{
      type: 'scatter3d',
      mode: 'markers',
      x, y, z,
      text: names,
      marker: { color: COLORS.primary, size: 6, opacity: 0.85 },
      hovertemplate: '<b>%{text}</b><extra></extra>'
    }];
  })());

  const pcoa3DLayout = $derived({
    ...themedLayout(),
    scene: {
      bgcolor: COLORS.surfaceContainerLow,
      xaxis: {
        title: { text: `PCo1 (${ve[0] !== undefined ? (ve[0] * 100).toFixed(1) : '?'}%)` },
        gridcolor: COLORS.outlineVariant + '40',
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
      },
      yaxis: {
        title: { text: `PCo2 (${ve[1] !== undefined ? (ve[1] * 100).toFixed(1) : '?'}%)` },
        gridcolor: COLORS.outlineVariant + '40',
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
      },
      zaxis: {
        title: { text: `PCo3 (${ve[2] !== undefined ? (ve[2] * 100).toFixed(1) : '?'}%)` },
        gridcolor: COLORS.outlineVariant + '40',
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
      }
    },
    paper_bgcolor: COLORS.surfaceContainer,
    margin: { l: 0, r: 0, t: 10, b: 0 }
  });

  // ─── Distance heatmap ─────────────────────────────────────────────────────
  const heatmapData: Data[] = $derived((() => {
    if (!distanceMatrix || distanceMatrix.n === 0) return [];
    const n = distanceMatrix.n;
    const names = distanceMatrix.sampleNames;

    // Build 2D array for Plotly heatmap
    const z: number[][] = [];
    for (let i = 0; i < n; i++) {
      const row: number[] = [];
      for (let j = 0; j < n; j++) {
        row.push(distanceMatrix.values[i * n + j]);
      }
      z.push(row);
    }

    return [{
      type: 'heatmap',
      z,
      x: names,
      y: names,
      colorscale: [
        [0, COLORS.surfaceContainerLow],
        [0.33, COLORS.primaryContainer],
        [0.66, COLORS.primary],
        [1, COLORS.tertiary]
      ],
      reversescale: false,
      hovertemplate: '<b>%{y} ↔ %{x}</b><br>Distance: %{z:.4f}<extra></extra>',
      colorbar: {
        title: { text: 'Distance', side: 'right' as const },
        tickfont: { color: COLORS.onSurfaceVariant, size: 10 },
        outlinewidth: 0,
        bgcolor: COLORS.surfaceContainer
      }
    }];
  })());

  const heatmapLayout = $derived(themedLayout({
    xaxis: {
      tickangle: -45,
      automargin: true,
      gridcolor: 'transparent',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 9 }
    },
    yaxis: {
      automargin: true,
      gridcolor: 'transparent',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 9 }
    },
    margin: { l: 100, r: 60, t: 10, b: 120 }
  }));

  // ─── Scree plot ───────────────────────────────────────────────────────────
  const screeData: Data[] = $derived((() => {
    if (!pcoaResult || pcoaResult.varianceExplained.length === 0) return [];
    const ve = pcoaResult.varianceExplained;
    const labels = ve.map((_, i) => `PCo${i + 1}`);
    const cumulative = ve.reduce<number[]>((acc, v) => {
      acc.push((acc[acc.length - 1] ?? 0) + v);
      return acc;
    }, []);
    return [
      {
        type: 'bar',
        name: 'Variance Explained',
        x: labels,
        y: ve.map(v => v * 100),
        marker: { color: COLORS.primary, opacity: 0.85, line: { width: 0 } },
        hovertemplate: '<b>%{x}</b>: %{y:.1f}%<extra></extra>'
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Cumulative',
        x: labels,
        y: cumulative.map(v => v * 100),
        yaxis: 'y2',
        line: { color: COLORS.tertiary, width: 2 },
        marker: { color: COLORS.tertiary, size: 7 },
        hovertemplate: 'Cumulative %{x}: %{y:.1f}%<extra></extra>'
      }
    ];
  })());

  const screeLayout = $derived(themedLayout({
    xaxis: {
      title: { text: 'Principal Coordinate' },
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 }
    },
    yaxis: {
      title: { text: 'Variance Explained (%)' },
      range: [0, 100],
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    yaxis2: {
      title: { text: 'Cumulative (%)' },
      range: [0, 100],
      overlaying: 'y',
      side: 'right',
      gridcolor: 'transparent',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant,
      zerolinewidth: 1
    },
    legend: {
      orientation: 'h' as const,
      y: 1.05,
      bgcolor: COLORS.surfaceContainerHigh,
      bordercolor: COLORS.outlineVariant,
      borderwidth: 0,
      font: { color: COLORS.onSurfaceVariant, size: 11 }
    },
    margin: { l: 70, r: 70, t: 20, b: 60 }
  }));
</script>

<div class="space-y-8">
  <!-- PCoA 2D -->
  {#if show('ordination')}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">PCoA Ordination (Axes 1 & 2)</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Principal Coordinates Analysis using {params.distanceMetric === 'braycurtis' ? 'Bray-Curtis' : params.distanceMetric === 'jaccard' ? 'Jaccard' : 'Aitchison (CLR-Euclidean)'} distance.
        Samples clustering together are more similar in community composition.
        {params.colorBy ? `Points colored by ${params.colorBy}.` : 'Upload sample metadata to color by groups.'}
      </p>
      <PlotlyChart data={pcoaTraces} layout={pcoaLayout} height={340} class="w-full" />
    </div>
  {/if}

  <!-- PCoA 3D (only if enough axes) -->
  {#if show('ordination3d') && pcoaResult.nAxes >= 3 && pcoaResult.nSamples >= 4}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">PCoA 3D View</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">Interactive 3D view — drag to rotate, scroll to zoom.</p>
      <PlotlyChart data={pcoa3DTraces} layout={pcoa3DLayout} height={380} class="w-full" />
    </div>
  {:else if betaView === 'ordination3d'}
    <p class="text-[11px] text-on-surface-variant italic p-4 text-center">
      3D view needs ≥ 3 axes and ≥ 4 samples.
    </p>
  {/if}

  <!-- Scree plot -->
  {#if show('scree')}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Scree Plot</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Variance explained by each principal coordinate. Look for the "elbow" to determine how many axes capture meaningful structure.
      </p>
      <PlotlyChart data={screeData} layout={screeLayout} height={220} class="w-full" />
    </div>
  {/if}

  <!-- Distance heatmap (only for small-ish n) -->
  {#if show('heatmap')}
    {#if distanceMatrix.n <= 80}
      <div>
        <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Sample Distance Heatmap</h4>
        <p class="text-[11px] text-on-surface-variant mb-3 italic">
          Pairwise {params.distanceMetric} distances. Dark = similar; light = dissimilar.
        </p>
        <PlotlyChart data={heatmapData} layout={heatmapLayout} height={Math.min(500, distanceMatrix.n * 12 + 160)} class="w-full" />
      </div>
    {:else}
      <p class="text-[11px] text-on-surface-variant italic">
        Distance heatmap hidden for n &gt; 80 samples to preserve performance.
      </p>
    {/if}
  {/if}
</div>

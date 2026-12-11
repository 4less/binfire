<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import TableView, { type TableColumn } from '../report/TableView.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '../plotTheme.js';
  import type { PCoAResult, DistanceMatrix, BetaParams, PhyloseqData, BetaView, PermanovaResult, MetadataAssociation } from '../types.js';

  interface Props {
    pcoaResult: PCoAResult;
    distanceMatrix: DistanceMatrix;
    params: BetaParams;
    phyloseqData: PhyloseqData;
    /** Which sub-plot(s) to render. 'all' stacks every view (default). */
    betaView?: BetaView;
    /** Per-metadata-variable PERMANOVA on the same distances (the "drivers" view). */
    permanova?: PermanovaResult | null;
    /** Colour the ordination by a metadata variable (clicking a driver row). */
    onColorBy?: (variable: string) => void;
    /** Draw a 95% ellipse around each colour group in the 2D ordination. */
    ellipses?: boolean;
  }

  let { pcoaResult, distanceMatrix, params, phyloseqData, betaView = 'all', permanova = null, onColorBy, ellipses = false }: Props = $props();

  // ─── Metadata drivers (PERMANOVA) ─────────────────────────────────────────
  const driverRows = $derived(permanova?.rows ?? []);
  const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
  const driverColumns = $derived<TableColumn<MetadataAssociation>[]>([
    {
      key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, truncate: true,
      ...(onColorBy ? { onClick: (r: MetadataAssociation) => onColorBy?.(r.variable), clickTitle: (r: MetadataAssociation) => `Colour ordination by ${r.variable}` } : {})
    },
    {
      key: 'kind', label: 'Type', type: 'text', value: r => (r.kind === 'numeric' ? 'numeric' : 'categorical'),
      options: [{ value: 'categorical', label: 'Categorical' }, { value: 'numeric', label: 'Numeric' }]
    },
    { key: 'levels', label: 'Groups', type: 'number', value: r => r.levels, title: 'Number of groups (categorical variables)', defaultDir: 1 },
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n, title: 'Samples with a value for this variable' },
    {
      key: 'r2', label: 'R² (% variance explained)', type: 'number', bar: true, filterHint: '>5',
      value: r => r.r2 * 100, format: v => `${(v as number).toFixed(1)}%`
    },
    { key: 'f', label: 'F', type: 'number', value: r => (Number.isFinite(r.fStat) ? r.fStat : null), format: v => (v == null ? '∞' : (v as number).toFixed(2)) },
    { key: 'p', label: 'p', type: 'number', value: r => r.pValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' },
    { key: 'q', label: 'q (BH)', type: 'number', value: r => r.qValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' }
  ]);

  const show = (v: BetaView) => betaView === 'all' || betaView === v;

  // ─── Group ellipses ───────────────────────────────────────────────────────
  /** χ² quantile (2 df, 95%): scales a covariance ellipse to cover 95% of a bivariate normal. */
  const CHI2_95_2DF = 5.991464547;

  /**
   * Outline of the 95% covariance ellipse of a point cloud (ggplot's
   * `stat_ellipse(type = "norm")`). Null for fewer than 3 points or a
   * degenerate (collinear) group.
   */
  function ellipseOutline(xs: number[], ys: number[], steps = 72): { x: number[]; y: number[] } | null {
    const m = xs.length;
    if (m < 3) return null;
    let mx = 0, my = 0;
    for (let i = 0; i < m; i++) { mx += xs[i]; my += ys[i]; }
    mx /= m; my /= m;
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < m; i++) {
      const dx = xs[i] - mx, dy = ys[i] - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    sxx /= m - 1; syy /= m - 1; sxy /= m - 1;
    // Eigen-decomposition of the 2×2 covariance matrix.
    const tr = sxx + syy;
    const disc = Math.sqrt(Math.max(0, ((sxx - syy) / 2) ** 2 + sxy * sxy));
    const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
    if (!(l1 > 0) || !(l2 > 1e-14 * l1)) return null;
    // Direction of the major axis.
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const a = Math.sqrt(CHI2_95_2DF * l1), b = Math.sqrt(CHI2_95_2DF * l2);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const x: number[] = [], y: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = (2 * Math.PI * k) / steps;
      const ex = a * Math.cos(t), ey = b * Math.sin(t);
      x.push(mx + ex * cos - ey * sin);
      y.push(my + ex * sin + ey * cos);
    }
    return { x, y };
  }

  /**
   * Axis ranges framing the *points* only. Used while ellipses are shown so the
   * (often much larger) ellipses are clipped by the frame instead of zooming it out.
   */
  const pointFrame = $derived((() => {
    if (!ellipses || !params.colorBy || !pcoaResult || pcoaResult.nSamples === 0) return null;
    const n = pcoaResult.nSamples, k = pcoaResult.nAxes;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pcoaResult.coordinates[i * k];
      const y = k > 1 ? pcoaResult.coordinates[i * k + 1] : 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const pad = (lo: number, hi: number): [number, number] => {
      const span = hi - lo || Math.abs(hi) || 1;
      return [lo - span * 0.08, hi + span * 0.08];
    };
    return { x: pad(x0, x1), y: pad(y0, y1) };
  })());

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
      const entries = Array.from(groups.entries());
      const points: Data[] = entries.map(([group, d], i) => ({
        type: 'scatter' as const,
        mode: 'markers' as const,
        name: group,
        legendgroup: group,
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
      if (!ellipses) return points;
      // Ellipses go underneath the points and share the group's legend entry, so
      // hiding a group in the legend hides its ellipse too.
      const outlines: Data[] = [];
      entries.forEach(([group, d], i) => {
        const e = ellipseOutline(d.x, d.y);
        if (!e) return;
        const color = CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length];
        outlines.push({
          type: 'scatter' as const,
          mode: 'lines' as const,
          name: group,
          legendgroup: group,
          showlegend: false,
          x: e.x,
          y: e.y,
          line: { color, width: 1.5 },
          fill: 'toself' as const,
          fillcolor: color + '14',
          hoverinfo: 'skip' as const
        });
      });
      return [...outlines, ...points];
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
      ...(pointFrame ? { range: pointFrame.x, autorange: false } : {}),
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
      ...(pointFrame ? { range: pointFrame.y, autorange: false } : {}),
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
        {#if ellipses && params.colorBy}Ellipses mark the 95% region of each group (groups of fewer than 3 samples get none); the frame stays fitted to the points.{/if}
      </p>
      <PlotlyChart data={pcoaTraces} layout={pcoaLayout} height={340} class="w-full" />
    </div>
  {/if}

  <!-- Metadata drivers: per-variable PERMANOVA -->
  {#if show('drivers') && permanova && (betaView === 'drivers' || driverRows.length > 0 || permanova.skipped.length > 0)}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Metadata Drivers (PERMANOVA)</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Share of the between-sample distance variation (R²) explained by each metadata variable, tested one at a time
        with {permanova.permutations} permutations. Click a column to sort{onColorBy ? ', or a variable to colour the ordination by it' : ''}.
      </p>
      <TableView columns={driverColumns} rows={driverRows} rowKey={(r) => r.variable}
        sort={{ key: 'r2', dir: -1 }} pageSize={15} searchable searchPlaceholder="Search variables…"
        noun="variables" csvName="permanova_metadata_drivers" maxHeight="28rem"
        emphasize={(r) => r.qValue < 0.05} highlight={(r) => params.colorBy === r.variable}
        emptyText="No variable matches the current filters." />
      <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
        Each variable is fitted alone (equivalent to <code>adonis2(dist ~ variable)</code>) on the samples that have a value for it,
        so R² values of correlated variables overlap and do not add up. Bold rows have q &lt; 0.05.
        A significant result can also reflect groups differing in spread rather than position.
        {#if permanova.skipped.length > 0}
          Not tested: {permanova.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.
        {/if}
      </p>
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

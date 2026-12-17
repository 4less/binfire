<script lang="ts">
  import { groupLabel } from '../metadata.js';
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import TableView, { type TableColumn } from '../report/TableView.svelte';
  import { MISSING_LABEL } from '../metadata.js';
  import { facetChart } from '../report/facets.js';
  import { facetFieldsOf } from '../report/customPlot.js';
  import { HEATMAP_MAX_SAMPLES } from '../resultCache.js';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '../plotTheme.js';
  import type { PCoAResult, DistanceMatrix, BetaParams, SampleView, BetaView, PermanovaResult, MetadataAssociation, SimperResult, SimperRow } from '../types.js';

  interface Props {
    /** Null in the views that show tables only. */
    ordination: { pcoaResult: PCoAResult; distanceMatrix: DistanceMatrix } | null;
    permanovaBusy?: boolean;
    permanovaError?: string | null;
    params: BetaParams;
    phyloseqData: SampleView;
    /** Which sub-plot(s) to render. 'all' stacks every view (default). */
    betaView?: BetaView;
    /** Per-metadata-variable PERMANOVA on the same distances (the "drivers" view). */
    permanova?: PermanovaResult | null;
    /** Colour the ordination by a metadata variable (clicking a driver row). */
    onColorBy?: (variable: string) => void;
    /** Draw a 95% ellipse around each colour group in the 2D ordination. */
    ellipses?: boolean;
    /** Run SIMPER for two groups of the colour-by variable (computed off the main thread). */
    simper?: (groupA: string, groupB: string) => Promise<SimperResult | null>;
    /** Variables to split the 2D ordination into panels by. */
    facetBy?: string[];
  }

  let { ordination, permanovaBusy = false, permanovaError = null, params, phyloseqData, betaView = 'all', permanova = null, onColorBy, ellipses = false, simper, facetBy = [] }: Props = $props();

  const pcoaResult = $derived<PCoAResult>(ordination?.pcoaResult ?? { coordinates: new Float64Array(0), nSamples: 0, nAxes: 0, varianceExplained: [] });
  const distanceMatrix = $derived<DistanceMatrix>(ordination?.distanceMatrix ?? { sampleNames: [], values: new Float64Array(0), n: 0 });
  const adjusted = $derived(pcoaResult.adjusted ?? null);
  /** Position in the view of the i-th sample of the PCoA; an adjusted PCoA can leave samples out. */
  const viewIndex = (i: number) => adjusted?.samples[i] ?? i;
  const distanceName = $derived({ braycurtis: 'Bray-Curtis', jaccard: 'Jaccard', aitchison: 'Aitchison' }[params.distanceMetric]);

  // ─── Metadata drivers (PERMANOVA) ─────────────────────────────────────────
  const driverRows = $derived(permanova?.rows ?? []);
  const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
  const driverColumns = $derived<TableColumn<MetadataAssociation>[]>([
    {
      key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, truncate: true,
      ...(onColorBy ? { onClick: (r: MetadataAssociation) => onColorBy?.(r.variable), clickTitle: (r: MetadataAssociation) => `Colour the PCoA by ${r.variable}` } : {})
    },
    {
      key: 'kind', label: 'Type', type: 'text', value: r => (r.kind === 'numeric' ? 'numeric' : 'categorical'),
      options: [{ value: 'categorical', label: 'Categorical' }, { value: 'numeric', label: 'Numeric' }]
    },
    { key: 'levels', label: 'Groups', type: 'number', value: r => r.levels, title: 'Number of groups (categorical variables)', defaultDir: 1 },
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n, title: 'Samples with a value for this variable' },
    {
      key: 'adjR2', label: 'Adjusted R²', type: 'number', bar: true, filterHint: '>1',
      title: 'Variance explained, corrected for the number of groups and samples. Use this to compare variables; around 0% means nothing beyond chance.',
      value: r => (Number.isFinite(r.adjR2) ? r.adjR2 * 100 : null), format: v => (v == null ? '–' : `${(v as number).toFixed(1)}%`)
    },
    {
      key: 'r2', label: 'R²', type: 'number', filterHint: '>5',
      title: 'Raw share of variance explained. Grows by chance with more groups and fewer samples, so it is not comparable across variables.',
      value: r => r.r2 * 100, format: v => `${(v as number).toFixed(1)}%`
    },
    { key: 'f', label: 'F', type: 'number', value: r => (Number.isFinite(r.fStat) ? r.fStat : null), format: v => (v == null ? '∞' : (v as number).toFixed(2)) },
    { key: 'p', label: 'p', type: 'number', value: r => r.pValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' },
    { key: 'q', label: 'q (BH)', type: 'number', value: r => r.qValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' }
  ]);

  const show = (v: BetaView) => betaView === 'all' || betaView === v;

  // ─── SIMPER: taxa contributions between two groups ────────────────────────
  /** Groups of the colour-by variable with their sample counts, largest first. */
  const simperGroups = $derived((() => {
    const colorBy = params.colorBy;
    if (!colorBy || !phyloseqData) return [];
    const counts = new Map<string, number>();
    for (const rec of phyloseqData.sampleData) {
      const g = groupLabel(rec?.[colorBy]);
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return [...counts.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  })());

  let simperA = $state<string | null>(null);
  let simperB = $state<string | null>(null);
  // Default to the two largest real groups; keep the user's choice while it stays valid.
  const pairA = $derived((() => {
    if (simperA && simperGroups.some(g => g.name === simperA)) return simperA;
    const real = simperGroups.filter(g => g.name !== MISSING_LABEL);
    return (real[0] ?? simperGroups[0])?.name ?? null;
  })());
  const pairB = $derived((() => {
    if (simperB && simperB !== pairA && simperGroups.some(g => g.name === simperB)) return simperB;
    const rest = simperGroups.filter(g => g.name !== pairA);
    return (rest.find(g => g.name !== MISSING_LABEL) ?? rest[0])?.name ?? null;
  })());

  let simperResult = $state<SimperResult | null>(null);
  let simperBusy = $state(false);
  let simperError = $state<string | null>(null);
  const simperWanted = $derived(betaView === 'all' || betaView === 'simper');

  $effect(() => {
    const a = pairA, b = pairB, run = simper;
    // Re-run whenever the samples, the rank or the normalization change.
    void phyloseqData;
    void params.normalization;
    if (!simperWanted || !run || !a || !b) { simperResult = null; return; }
    let cancelled = false;
    simperBusy = true;
    simperError = null;
    run(a, b)
      .then(r => { if (!cancelled) { simperResult = r; simperBusy = false; } })
      .catch(e => { if (!cancelled) { simperResult = null; simperError = String(e); simperBusy = false; } });
    return () => { cancelled = true; };
  });

  const fmtAbund = (v: string | number | null | undefined) => {
    const x = v as number;
    if (x === 0) return '0';
    return Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(2) : x.toPrecision(2);
  };
  const simperColumns = $derived<TableColumn<SimperRow>[]>(simperResult ? [
    { key: 'taxon', label: 'Taxon', type: 'text', value: r => r.taxon, truncate: true },
    {
      key: 'percent', label: 'Contribution', type: 'number', bar: true, filterHint: '>1',
      title: 'Share of the average Bray-Curtis dissimilarity between the two groups',
      value: r => r.percent, format: v => `${(v as number).toFixed(1)}%`
    },
    {
      key: 'cumulative', label: 'Cumulative', type: 'number', defaultDir: 1, filterHint: '<70',
      title: 'Running total in order of contribution',
      value: r => r.cumulative, format: v => `${(v as number).toFixed(1)}%`
    },
    {
      key: 'ratio', label: 'Consistency', type: 'number', filterHint: '>1',
      title: 'Contribution ÷ its standard deviation across sample pairs. Above ~1: the taxon separates the groups consistently, not just in a few samples.',
      value: r => r.ratio, format: v => (v == null ? '–' : (v as number).toFixed(2))
    },
    { key: 'higherIn', label: 'Higher in', type: 'text', value: r => r.higherIn,
      options: [simperResult.groupA, simperResult.groupB].map(g => ({ value: g, label: g })) },
    { key: 'meanA', label: `Mean · ${simperResult.groupA}`, type: 'number', value: r => r.meanA, format: fmtAbund },
    { key: 'meanB', label: `Mean · ${simperResult.groupB}`, type: 'number', value: r => r.meanB, format: fmtAbund }
  ] : []);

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
  /** Groups of the colour-by variable in order of appearance, which fixes their colours. */
  const colorGroups = $derived(params.colorBy
    ? [...new Set(distanceMatrix.sampleNames.map((_, i) => groupLabel(phyloseqData.sampleData[i]?.[params.colorBy!])))]
    : []);

  /** The ordination of some samples, given by their positions in it. */
  function pcoaTracesOf(samples: number[]): Data[] {
    if (samples.length === 0) return [];
    const n = samples.length;
    const k = pcoaResult.nAxes;
    const names = samples.map(s => distanceMatrix.sampleNames[viewIndex(s)]);

    // Extract coordinates
    const x = new Array(n).fill(0);
    const y = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      x[i] = pcoaResult.coordinates[samples[i] * k + 0];
      y[i] = k > 1 ? pcoaResult.coordinates[samples[i] * k + 1] : 0;
    }

    const colorBy = params.colorBy;
    if (colorBy && phyloseqData) {
      const groups = new Map<string, { x: number[]; y: number[]; names: string[] }>();
      for (let i = 0; i < n; i++) {
        const group = groupLabel(phyloseqData.sampleData[viewIndex(samples[i])]?.[colorBy]);
        if (!groups.has(group)) groups.set(group, { x: [], y: [], names: [] });
        const g = groups.get(group)!;
        g.x.push(x[i]);
        g.y.push(y[i]);
        g.names.push(names[i]);
      }
      const entries = Array.from(groups.entries());
      const colorOf = (group: string) => CATEGORICAL_PALETTE[colorGroups.indexOf(group) % CATEGORICAL_PALETTE.length];
      const points: Data[] = entries.map(([group, d]) => ({
        type: 'scatter' as const,
        mode: 'markers' as const,
        name: group,
        legendgroup: group,
        x: d.x,
        y: d.y,
        text: d.names,
        marker: {
          color: colorOf(group),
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
      entries.forEach(([group, d]) => {
        const e = ellipseOutline(d.x, d.y);
        if (!e) return;
        const color = colorOf(group);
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
  }

  const ve = $derived(pcoaResult?.varianceExplained ?? []);

  const shareOf = $derived(adjusted ? '% of remaining var.' : '% var. explained');

  const pcoaLayout = $derived(themedLayout({
    xaxis: {
      title: { text: `PCo1 (${ve[0] !== undefined ? (ve[0] * 100).toFixed(1) : '?'}${shareOf})` },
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
      title: { text: `PCo2 (${ve[1] !== undefined ? (ve[1] * 100).toFixed(1) : '?'}${shareOf})` },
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

  const pcoaChart = $derived.by(() => {
    const facets = facetFieldsOf(phyloseqData, facetBy);
    const rows = Array.from({ length: pcoaResult?.nSamples ?? 0 }, (_, i) => ({
      ...Object.fromEntries(facets.map(f => [f.key, phyloseqData.sampleData[viewIndex(i)]?.[f.key] ?? null])), __index: i
    }));
    return facetChart({ data: pcoaTracesOf(rows.map(r => r.__index)), layout: pcoaLayout }, rows, facets, part => ({ data: pcoaTracesOf(part.map(r => r.__index)) }));
  });

  // ─── PCoA 3D (Axis 1, 2, 3) ───────────────────────────────────────────────
  const pcoa3DTraces: Data[] = $derived((() => {
    if (!pcoaResult || pcoaResult.nAxes < 3 || pcoaResult.nSamples < 4) return [];
    const n = pcoaResult.nSamples;
    const k = pcoaResult.nAxes;
    const names = Array.from({ length: n }, (_, i) => distanceMatrix.sampleNames[viewIndex(i)]);

    const colorBy = params.colorBy;
    if (colorBy && phyloseqData) {
      const groups = new Map<string, { x: number[]; y: number[]; z: number[]; names: string[] }>();
      for (let i = 0; i < n; i++) {
        const group = groupLabel(phyloseqData.sampleData[viewIndex(i)]?.[colorBy]);
        if (!groups.has(group)) groups.set(group, { x: [], y: [], z: [], names: [] });
        const g = groups.get(group)!;
        g.x.push(pcoaResult.coordinates[i * k + 0]);
        g.y.push(pcoaResult.coordinates[i * k + 1]);
        g.z.push(pcoaResult.coordinates[i * k + 2]);
        g.names.push(names[i]);
      }
      return Array.from(groups.entries()).map(([group, d]) => ({
        type: 'scatter3d' as const,
        mode: 'markers' as const,
        name: group,
        x: d.x, y: d.y, z: d.z,
        text: d.names,
        marker: {
          color: CATEGORICAL_PALETTE[colorGroups.indexOf(group) % CATEGORICAL_PALETTE.length],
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
    if (!distanceMatrix || distanceMatrix.n === 0 || distanceMatrix.n > HEATMAP_MAX_SAMPLES) return [];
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

<!-- Says what was removed, next to every plot drawn from the adjusted PCoA. -->
{#snippet adjustedNote()}
  {#if adjusted}
    <p class="text-[11px] text-on-surface mb-3" data-testid="pcoa-adjusted">
      <strong>Adjusted for {adjusted.covariates.join(', ')}:</strong> their effect, {(adjusted.removed * 100).toFixed(1)}% of the variation, was removed. Percentages refer to what is left.
      {#if adjusted.samples.length < distanceMatrix.n}{distanceMatrix.n - adjusted.samples.length} of {distanceMatrix.n} samples are left out because they have no value for {adjusted.covariates.length > 1 ? 'one of them' : 'it'}.{/if}
      {#if params.colorBy && adjusted.covariates.includes(params.colorBy)}The points are colored by a variable that was removed, so its groups share the same center.{/if}
    </p>
  {/if}
{/snippet}

<div class="space-y-8">
  <!-- PCoA 2D -->
  {#if show('ordination')}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">PCoA (axes 1 and 2)</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Principal coordinates analysis (PCoA) of {distanceName} distances{params.distanceMetric === 'aitchison' ? ', which gives the same result as a PCA of the CLR-transformed abundances' : ' (not a PCA)'}.
        Samples clustering together are more similar in community composition.
        {params.colorBy ? `Points colored by ${params.colorBy}.` : 'Upload sample metadata to color by groups.'}
        {#if ellipses && params.colorBy}Ellipses mark the 95% region of each group (groups of fewer than 3 samples get none); the frame stays fitted to the points.{/if}
      </p>
      {@render adjustedNote()}
      <PlotlyChart data={pcoaChart.data} layout={pcoaChart.layout} height={pcoaChart.height ?? 340} class="w-full" />
      {#if pcoaChart.note || pcoaChart.height}
        <p class="text-[11px] text-on-surface-variant mt-1 italic">{pcoaChart.note ?? 'One PCoA of all samples; each panel shows its own part of it.'}</p>
      {/if}
    </div>
  {/if}

  <!-- Metadata drivers: per-variable PERMANOVA -->
  {#if show('drivers') && !permanova && (permanovaBusy || permanovaError)}
    <p class="text-[11px] text-on-surface-variant italic flex items-center gap-2" data-testid="permanova-wait">
      {#if permanovaError}PERMANOVA failed: {permanovaError}
      {:else}<span class="material-symbols-outlined animate-spin text-tertiary" style="font-size:14px">progress_activity</span>Testing metadata variables (PERMANOVA)…{/if}
    </p>
  {/if}
  {#if show('drivers') && permanova && (betaView === 'drivers' || driverRows.length > 0 || permanova.skipped.length > 0)}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Metadata Drivers (PERMANOVA)</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Share of the between-sample distance variation (R²) explained by each metadata variable, tested one at a time
        with {permanova.permutations} permutations{permanova.covariates?.length ? `, adjusted for ${permanova.covariates.join(', ')}` : ''}. Click a column to sort{onColorBy ? ', or a variable to colour the PCoA by it' : ''}.
      </p>
      <TableView columns={driverColumns} rows={driverRows} rowKey={(r) => r.variable}
        sort={{ key: 'adjR2', dir: -1 }} pageSize={15} searchable searchPlaceholder="Search variables…"
        noun="variables" csvName="permanova_metadata_drivers" maxHeight="28rem"
        emphasize={(r) => r.qValue < 0.05} highlight={(r) => params.colorBy === r.variable}
        emptyText="No variable matches the current filters." />
      <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
        Distances: {params.distanceMetric === 'aitchison' ? 'Aitchison (Euclidean on CLR values, zeros replaced by half the smallest value detected)' : `${params.distanceMetric === 'jaccard' ? 'Jaccard' : 'Bray-Curtis'}, normalization: ${params.normalization === 'rarefaction' ? 'rarefaction' : 'relative abundance'}`}.
        {#if permanova.covariates?.length}
          Each variable is fitted after {permanova.covariates.join(', ')} (equivalent to <code>adonis2(dist ~ {permanova.covariates.join(' + ')} + variable)</code>),
          so R² is what it explains on top of them. An adjustment variable is itself tested after the remaining ones. Only samples with all values are used.
        {:else}
          Each variable is fitted alone (equivalent to <code>adonis2(dist ~ variable)</code>) on the samples that have a value for it,
          so R² values of correlated variables overlap and do not add up.
        {/if} The table is ranked by adjusted R², which corrects raw R² for the number of groups and samples and is the fair way to compare variables. Bold rows have q &lt; 0.05.
        A significant result can also reflect groups differing in spread rather than position.
        {#if permanova.skipped.length > 0}
          Not tested: {permanova.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.
        {/if}
      </p>
    </div>
  {/if}

  <!-- SIMPER: which taxa make two groups different -->
  {#if show('simper') && simper && (betaView === 'simper' || simperGroups.length >= 2)}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Taxa Contributions (SIMPER)</h4>
      {#if !params.colorBy}
        <p class="text-[11px] text-on-surface-variant italic">Pick a <strong class="not-italic">Group / color by</strong> variable in the parameters to compare two of its groups.</p>
      {:else if simperGroups.length < 2}
        <p class="text-[11px] text-on-surface-variant italic">{params.colorBy} has only one group in these samples — nothing to compare.</p>
      {:else}
        <p class="text-[11px] text-on-surface-variant mb-3 italic">
          Which taxa account for the Bray-Curtis dissimilarity between two groups of <strong class="not-italic">{params.colorBy}</strong>.
          {#if params.distanceMetric !== 'braycurtis'}SIMPER is defined for Bray-Curtis only, so it uses Bray-Curtis here regardless of the block's distance metric.{/if}
        </p>
        <div class="flex flex-wrap items-center gap-2 mb-3 text-[11px] text-on-surface-variant">
          <span class="font-bold uppercase tracking-widest text-[10px]">Compare</span>
          <select class="select-field !w-auto max-w-[18rem]" aria-label="First group" value={pairA}
            onchange={(e) => (simperA = (e.target as HTMLSelectElement).value)}>
            {#each simperGroups as g}<option value={g.name} disabled={g.name === pairB}>{g.name} ({g.n})</option>{/each}
          </select>
          <span>vs</span>
          <select class="select-field !w-auto max-w-[18rem]" aria-label="Second group" value={pairB}
            onchange={(e) => (simperB = (e.target as HTMLSelectElement).value)}>
            {#each simperGroups as g}<option value={g.name} disabled={g.name === pairA}>{g.name} ({g.n})</option>{/each}
          </select>
          {#if simperBusy}
            <span class="flex items-center gap-1 text-tertiary"><span class="material-symbols-outlined animate-spin" style="font-size:14px">progress_activity</span>Computing…</span>
          {/if}
        </div>
        {#if simperError}
          <p class="text-[11px] text-error">SIMPER failed: {simperError}</p>
        {:else if simperResult}
          <p class="text-[11px] text-on-surface mb-2">
            Average dissimilarity between <strong>{simperResult.groupA}</strong> ({simperResult.nA} samples) and
            <strong>{simperResult.groupB}</strong> ({simperResult.nB} samples): <strong>{(simperResult.overall * 100).toFixed(1)}%</strong>,
            spread over {simperResult.nTaxaContributing} taxa.
          </p>
          <TableView columns={simperColumns} rows={simperResult.rows} rowKey={(r) => r.taxon}
            sort={{ key: 'percent', dir: -1 }} pageSize={15} searchable searchPlaceholder="Search taxa…"
            noun="taxa" csvName={`simper_${params.colorBy}_${simperResult.groupA}_vs_${simperResult.groupB}`} maxHeight="28rem" />
          <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
            Contribution is each taxon's share of that dissimilarity; the shares add up to 100%. This is a breakdown, not a
            statistical test: abundant and highly variable taxa rank high by construction, so check “Consistency” and confirm
            candidates in a Differential Abundance block.
            {#if simperResult.pairsUsed < simperResult.pairsTotal}
              Based on a random {simperResult.pairsUsed.toLocaleString()} of {simperResult.pairsTotal.toLocaleString()} sample pairs.
            {/if}
            {#if simperResult.rows.length < simperResult.nTaxaContributing}
              Showing the top {simperResult.rows.length} taxa.
            {/if}
          </p>
        {/if}
      {/if}
    </div>
  {/if}

  <!-- PCoA 3D (only if enough axes) -->
  {#if show('ordination3d') && pcoaResult.nAxes >= 3 && pcoaResult.nSamples >= 4}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">PCoA 3D View</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">Interactive 3D view — drag to rotate, scroll to zoom.</p>
      {@render adjustedNote()}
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
      {@render adjustedNote()}
      <PlotlyChart data={screeData} layout={screeLayout} height={220} class="w-full" />
    </div>
  {/if}

  <!-- Distance heatmap (only for small-ish n) -->
  {#if show('heatmap')}
    {#if distanceMatrix.n <= HEATMAP_MAX_SAMPLES}
      <div>
        <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Sample Distance Heatmap</h4>
        <p class="text-[11px] text-on-surface-variant mb-3 italic">
          Pairwise {params.distanceMetric} distances{adjusted ? ' (not adjusted)' : ''}. Dark = similar; light = dissimilar.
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

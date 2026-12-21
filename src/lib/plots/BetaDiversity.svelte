<script lang="ts">
  import { groupLabel } from '../metadata.js';
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import TableView, { type TableColumn } from '../report/TableView.svelte';
  import SelectionCompare from '../report/SelectionCompare.svelte';
  import { MISSING_LABEL, cutLabel, isMissing } from '../metadata.js';
  import { isNumericColumn } from '../columnTypes.js';
  import { facetChart } from '../report/facets.js';
  import { facetFieldsOf } from '../report/customPlot.js';
  import { HEATMAP_MAX_SAMPLES } from '../resultCache.js';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '../plotTheme.js';
  import type { PCoAResult, DistanceMatrix, BetaParams, SampleView, BetaView, PermanovaResult, MetadataAssociation, SimperResult, SimperRow, DbrdaResult, EnvfitResult, EnvfitRow } from '../types.js';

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
    simper?: (groupA: string, groupB: string, cut?: number) => Promise<SimperResult | null>;
    /** Variables to split the 2D ordination into panels by. */
    facetBy?: string[];
    /** Constrained ordination (the "dbrda" view); its sample positions come as `ordination`. */
    dbrda?: DbrdaResult | null;
    /** Variables the analysis constrains the dbRDA by. */
    constraints?: string[];
    /** Every metadata variable fitted onto the PCoA. */
    envfit?: EnvfitResult | null;
    fitError?: string | null;
    /** Fitted variables drawn onto the PCoA as arrows and centroids. */
    fitShow?: string[];
    onFitShow?: (variables: string[]) => void;
    /** Samples marked in the plot, and whether they were compared with the others; saved with the block. */
    selection?: string[];
    compared?: boolean;
    onSelection?: (samples: string[], compared: boolean) => void;
  }

  let { ordination, permanovaBusy = false, permanovaError = null, params, phyloseqData, betaView = 'all', permanova = null, onColorBy, ellipses = false, simper, facetBy = [], dbrda = null, constraints = [], envfit = null, fitError = null, fitShow: chosenFits, onFitShow, selection = [], compared = false, onSelection }: Props = $props();

  const pcoaResult = $derived<PCoAResult>(ordination?.pcoaResult ?? { coordinates: new Float64Array(0), nSamples: 0, nAxes: 0, varianceExplained: [] });
  const distanceMatrix = $derived<DistanceMatrix>(ordination?.distanceMatrix ?? { sampleNames: [], values: new Float64Array(0), n: 0 });
  const adjusted = $derived(pcoaResult.adjusted ?? null);
  /** Position in the view of the i-th sample of the PCoA; an adjusted PCoA can leave samples out. */
  const viewIndex = (i: number) => adjusted?.samples[i] ?? i;
  const isDbrda = $derived(betaView === 'dbrda');
  const axisName = (a: number) => pcoaResult.axisNames?.[a] ?? `PCo${a + 1}`;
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
  // A numeric variable has no groups: its samples are split into those up to a cut-off and those above it.
  const simperValues = $derived((() => {
    const colorBy = params.colorBy;
    if (!colorBy || !phyloseqData || !isNumericColumn(phyloseqData.sampleData, colorBy)) return null;
    return phyloseqData.sampleData.map(rec => rec?.[colorBy]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  })());
  /** The cut-off the user typed, kept per variable. */
  let simperCuts = $state<Record<string, number>>({});
  const simperCutChoice = $derived(params.colorBy ? simperCuts[params.colorBy] ?? null : null);
  const setSimperCut = (v: number | null) => {
    const { [params.colorBy ?? '']: _, ...rest } = simperCuts;
    simperCuts = v == null ? rest : { ...rest, [params.colorBy ?? '']: v };
  };
  /** The chosen cut-off, or the median; with nothing above the median, the largest value below the maximum. */
  const simperCut = $derived((() => {
    const v = simperValues;
    if (!v || v.length === 0) return undefined;
    if (simperCutChoice != null) return simperCutChoice;
    const median = v[Math.floor((v.length - 1) / 2)];
    const max = v[v.length - 1];
    return median < max ? median : (v.findLast(x => x < max) ?? median);
  })());
  const simperGroups = $derived((() => {
    const colorBy = params.colorBy;
    if (!colorBy || !phyloseqData) return [];
    const counts = new Map<string, number>();
    for (const rec of phyloseqData.sampleData) {
      const g = simperCut === undefined ? groupLabel(rec?.[colorBy]) : cutLabel(rec?.[colorBy], simperCut);
      if (simperCut !== undefined && g === MISSING_LABEL) continue;
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    const groups = [...counts.entries()].map(([name, n]) => ({ name, n }));
    // Low before high for a split; largest group first otherwise.
    return simperCut === undefined ? groups.sort((a, b) => b.n - a.n) : groups.sort((a, b) => Number(b.name.startsWith('≤')) - Number(a.name.startsWith('≤')));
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
    const a = pairA, b = pairB, run = simper, cut = simperCut;
    // Re-run whenever the samples, the rank or the normalization change.
    void phyloseqData;
    void params.normalization;
    if (!simperWanted || !run || !a || !b) { simperResult = null; return; }
    let cancelled = false;
    simperBusy = true;
    simperError = null;
    run(a, b, cut)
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
    {
      key: 'p', label: 'p', type: 'number', defaultDir: 1, filterHint: '<0.05',
      title: 'Wilcoxon rank-sum test: does the abundance of this taxon differ between the two groups?',
      value: r => r.pValue, format: v => (v == null ? '–' : fmtP(v as number))
    },
    {
      key: 'q', label: 'q (BH)', type: 'number', defaultDir: 1, filterHint: '<0.05',
      title: 'p corrected for testing every contributing taxon (Benjamini-Hochberg)',
      value: r => r.qValue, format: v => (v == null ? '–' : fmtP(v as number))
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

  // ─── Samples marked in the ordination with the box or lasso tool ─────────────
  const marked = $derived(selection);
  let chartA = $state<{ clearSelection: () => void }>();
  let chartB = $state<{ clearSelection: () => void }>();
  /** Only sample names count: a marking can also catch a centroid, whose text is a group. */
  const selected = $derived(marked.filter(s => phyloseqData.sampleNames.includes(s)));
  const onSelect = (points: unknown[]) => onSelection?.([...new Set(points.filter((p): p is string => typeof p === 'string'))], false);

  // ─── Colouring by a numeric variable: one continuous scale, not a colour per value ──
  const numericColor = $derived(!!params.colorBy && !!phyloseqData && isNumericColumn(phyloseqData.sampleData, params.colorBy));
  /** Smallest and largest value over all samples, so that panels share one scale. */
  const colorRange = $derived.by(() => {
    if (!numericColor) return null;
    const values = phyloseqData!.sampleData.map(r => r?.[params.colorBy!]).filter((v): v is number => typeof v === 'number');
    return values.length > 0 ? { min: values.reduce((a, b) => Math.min(a, b)), max: values.reduce((a, b) => Math.max(a, b)) } : null;
  });
  const COLOR_SCALE: [number, string][] = [[0, COLORS.tertiaryContainer], [0.5, COLORS.primary], [1, COLORS.onPrimaryContainer]];
  /** Value of the colour variable per sample (null = none), for samples given by their positions. */
  const colorValues = (samples: number[]): (number | null)[] => samples.map(s => {
    const v = phyloseqData!.sampleData[viewIndex(s)]?.[params.colorBy!];
    return typeof v === 'number' && !isMissing(v) ? v : null;
  });
  const compact = (v: number) => String(Number(v.toPrecision(4)));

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
    if (colorBy && phyloseqData && numericColor) {
      const values = colorValues(samples);
      const hover = `<b>%{text}</b><br>${axisName(0)}: %{x:.4f}<br>${axisName(1)}: %{y:.4f}`;
      const pick = <T,>(of: T[], has: boolean) => of.filter((_, i) => (values[i] !== null) === has);
      const traces: Data[] = [];
      // Samples without a value go underneath, in grey.
      if (values.some(v => v === null)) traces.push({
        type: 'scatter', mode: 'markers', name: `No ${colorBy}`, showlegend: false, x: pick(x, false), y: pick(y, false), text: pick(names, false),
        marker: { color: COLORS.onSurfaceVariant, size: 9, opacity: 0.45, line: { color: COLORS.surfaceContainerHigh, width: 1 } },
        hovertemplate: `${hover}<br>${colorBy}: no value<extra></extra>`
      } as Data);
      traces.push({
        type: 'scatter', mode: 'markers', name: colorBy, showlegend: false, x: pick(x, true), y: pick(y, true), text: pick(names, true),
        customdata: pick(values, true).map(v => compact(v!)),
        marker: {
          color: pick(values, true) as number[], colorscale: COLOR_SCALE, cmin: colorRange?.min, cmax: colorRange?.max, showscale: true,
          colorbar: { title: { text: colorBy }, thickness: 12, outlinewidth: 0 },
          size: 11, opacity: 0.9, line: { color: COLORS.surfaceContainerHigh, width: 1 }
        },
        hovertemplate: `${hover}<br>${colorBy}: %{customdata}<extra></extra>`
      } as Data);
      return traces;
    }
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
        hovertemplate: `<b>%{text}</b><br>${axisName(0)}: %{x:.4f}<br>${axisName(1)}: %{y:.4f}<extra></extra>`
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
      hovertemplate: `<b>%{text}</b><br>${axisName(0)}: %{x:.4f}<br>${axisName(1)}: %{y:.4f}<extra></extra>`
    }];
  }

  const ve = $derived(pcoaResult?.varianceExplained ?? []);

  const shareOf = $derived(adjusted && adjusted.covariates.length > 0 ? '% of remaining var.' : isDbrda ? '% of variation' : '% var. explained');

  const pcoaLayout = $derived(themedLayout({
    xaxis: {
      title: { text: `${axisName(0)} (${ve[0] !== undefined ? (ve[0] * 100).toFixed(1) : '?'}${shareOf})` },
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
      title: { text: `${axisName(1)} (${ve[1] !== undefined ? (ve[1] * 100).toFixed(1) : '?'}${shareOf})` },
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
    // Arrows and centroids belong to the whole ordination, so they are left out when it is split into panels.
    const whole = facets.length === 0;
    return facetChart({
      data: [...pcoaTracesOf(rows.map(r => r.__index)), ...(whole ? overlay.traces : [])],
      layout: whole && overlay.annotations.length > 0 ? { ...pcoaLayout, annotations: overlay.annotations } : pcoaLayout
    }, rows, facets, part => ({ data: pcoaTracesOf(part.map(r => r.__index)) }));
  });

  // ─── Variables drawn onto the ordination: arrows (numeric) and centroids (groups) ─
  /** In the envfit view, until the user chooses: the best-fitting significant variables. */
  const fitShow = $derived(chosenFits ?? (betaView === 'envfit' && envfit ? envfit.rows.filter(r => r.qValue < 0.05).slice(0, 5).map(r => r.variable) : []));
  const shownFits = $derived(envfit && !isDbrda ? envfit.rows.filter(r => fitShow.includes(r.variable)) : []);
  const overlay = $derived.by(() => {
    const arrows: { label: string; x: number; y: number }[] = [];
    const centroids: { label: string; x: number; y: number }[] = [];
    if (isDbrda && dbrda) {
      for (const a of dbrda.arrows) arrows.push({ label: a.variable, x: a.direction[0] ?? 0, y: a.direction[1] ?? 0 });
      const several = new Set(dbrda.centroids.map(c => c.variable)).size > 1;
      for (const c of dbrda.centroids) centroids.push({ label: several ? `${c.variable}: ${c.level}` : c.level, x: c.at[0] ?? 0, y: c.at[1] ?? 0 });
    } else {
      const several = shownFits.filter(r => r.centroids).length > 1;
      for (const r of shownFits) {
        // As long as its r²: a variable the axes say little about gets a short arrow.
        if (r.direction) arrows.push({ label: r.variable, x: r.direction[0] * Math.sqrt(r.r2), y: (r.direction[1] ?? 0) * Math.sqrt(r.r2) });
        for (const c of r.centroids ?? []) centroids.push({ label: several ? `${r.variable}: ${c.level}` : c.level, x: c.at[0], y: c.at[1] ?? 0 });
      }
    }
    // An arrow of length 1 reaches the edge of the cloud of points.
    const n = pcoaResult.nSamples, k = pcoaResult.nAxes;
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) {
      mx = Math.max(mx, Math.abs(pcoaResult.coordinates[i * k]));
      if (k > 1) my = Math.max(my, Math.abs(pcoaResult.coordinates[i * k + 1]));
    }
    const reach = 0.9 * Math.min(mx || 1, my || mx || 1);
    const ink = COLORS.onSurface;
    const annotations = arrows.flatMap(a => {
      const x = a.x * reach, y = a.y * reach;
      return [
        { x, y, ax: 0, ay: 0, xref: 'x' as const, yref: 'y' as const, axref: 'x' as const, ayref: 'y' as const, showarrow: true, arrowhead: 2 as const, arrowsize: 1.2, arrowwidth: 1.6, arrowcolor: ink, text: '' },
        { x, y, xref: 'x' as const, yref: 'y' as const, showarrow: false, text: a.label, font: { color: ink, size: 11 }, xanchor: (x >= 0 ? 'left' : 'right') as 'left' | 'right', yanchor: (y >= 0 ? 'bottom' : 'top') as 'bottom' | 'top', bgcolor: COLORS.surface + 'b0' }
      ];
    });
    const traces: Data[] = centroids.length === 0 ? [] : [{
      type: 'scatter', mode: 'text+markers', name: 'Group centroids', showlegend: false,
      x: centroids.map(c => c.x), y: centroids.map(c => c.y), text: centroids.map(c => c.label), textposition: 'top center',
      textfont: { color: ink, size: 11 },
      marker: { symbol: 'diamond', size: 12, color: ink, line: { color: COLORS.surface, width: 1.5 } },
      hovertemplate: '<b>%{text}</b> (centroid)<extra></extra>'
    }];
    return { annotations, traces };
  });

  // ─── Tables of the dbRDA and of the fitted variables ──────────────────────
  type DbrdaTerm = DbrdaResult['terms'][number];
  const termColumns: TableColumn<DbrdaTerm>[] = [
    { key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, truncate: true },
    { key: 'df', label: 'df', type: 'number', value: r => r.df, defaultDir: 1 },
    { key: 'r2', label: 'R² on top of the others', type: 'number', bar: true, title: 'Share of the total variation that only this variable explains', value: r => (Number.isFinite(r.r2) ? r.r2 * 100 : null), format: v => (v == null ? '–' : `${(v as number).toFixed(1)}%`) },
    { key: 'f', label: 'F', type: 'number', value: r => (Number.isFinite(r.fStat) ? r.fStat : null), format: v => (v == null ? '–' : (v as number).toFixed(2)) },
    { key: 'p', label: 'p', type: 'number', value: r => (Number.isFinite(r.pValue) ? r.pValue : null), format: v => (v == null ? '–' : fmtP(v as number)), defaultDir: 1 }
  ];
  const toggleFit = (variable: string) => onFitShow?.(fitShow.includes(variable) ? fitShow.filter(v => v !== variable) : [...fitShow, variable]);
  const fitColumns = $derived<TableColumn<EnvfitRow>[]>([
    {
      key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, truncate: true,
      ...(onFitShow ? { onClick: (r: EnvfitRow) => toggleFit(r.variable), clickTitle: (r: EnvfitRow) => `${fitShow.includes(r.variable) ? 'Remove' : 'Draw'} ${r.variable} ${fitShow.includes(r.variable) ? 'from' : 'onto'} the PCoA` } : {})
    },
    { key: 'drawn', label: 'Drawn', type: 'text', value: r => (fitShow.includes(r.variable) ? 'yes' : ''), options: [{ value: 'yes', label: 'Drawn' }] },
    { key: 'kind', label: 'Shown as', type: 'text', value: r => (r.kind === 'numeric' ? 'arrow' : 'centroids'), options: [{ value: 'arrow', label: 'Arrow (numeric)' }, { value: 'centroids', label: 'Centroids (groups)' }] },
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n },
    { key: 'r2', label: 'r²', type: 'number', bar: true, filterHint: '>5', title: 'Numeric: how much of the variable the two axes account for. Groups: share of the spread of the points that lies between the groups.', value: r => r.r2 * 100, format: v => `${(v as number).toFixed(1)}%` },
    { key: 'p', label: 'p', type: 'number', value: r => r.pValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' },
    { key: 'q', label: 'q (BH)', type: 'number', value: r => r.qValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' }
  ]);
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

  // ─── PCoA 3D (Axis 1, 2, 3) ───────────────────────────────────────────────
  const pcoa3DTraces: Data[] = $derived((() => {
    if (!pcoaResult || pcoaResult.nAxes < 3 || pcoaResult.nSamples < 4) return [];
    const n = pcoaResult.nSamples;
    const k = pcoaResult.nAxes;
    const names = Array.from({ length: n }, (_, i) => distanceMatrix.sampleNames[viewIndex(i)]);

    const colorBy = params.colorBy;
    if (colorBy && phyloseqData && numericColor) {
      const all = Array.from({ length: n }, (_, i) => i);
      const values = colorValues(all);
      const axis = (a: number, has: boolean) => all.filter(i => (values[i] !== null) === has).map(i => pcoaResult.coordinates[i * k + a]);
      const traces: Data[] = [];
      if (values.some(v => v === null)) traces.push({
        type: 'scatter3d', mode: 'markers', name: `No ${colorBy}`, showlegend: false, x: axis(0, false), y: axis(1, false), z: axis(2, false), text: names.filter((_, i) => values[i] === null),
        marker: { color: COLORS.onSurfaceVariant, size: 5, opacity: 0.45 }, hovertemplate: `<b>%{text}</b><br>${colorBy}: no value<extra></extra>`
      } as Data);
      traces.push({
        type: 'scatter3d', mode: 'markers', name: colorBy, showlegend: false, x: axis(0, true), y: axis(1, true), z: axis(2, true), text: names.filter((_, i) => values[i] !== null),
        customdata: values.filter(v => v !== null).map(v => compact(v!)),
        marker: {
          color: values.filter((v): v is number => v !== null), colorscale: COLOR_SCALE, cmin: colorRange?.min, cmax: colorRange?.max, showscale: true,
          colorbar: { title: { text: colorBy }, thickness: 12, outlinewidth: 0 }, size: 6, opacity: 0.9
        },
        hovertemplate: `<b>%{text}</b><br>${colorBy}: %{customdata}<extra></extra>`
      } as Data);
      return traces;
    }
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
  {#if adjusted && adjusted.covariates.length > 0 && !isDbrda}
    <p class="text-[11px] text-on-surface mb-3" data-testid="pcoa-adjusted">
      <strong>Adjusted for {adjusted.covariates.join(', ')}:</strong> their effect, {(adjusted.removed * 100).toFixed(1)}% of the variation, was removed. Percentages refer to what is left.
      {#if adjusted.samples.length < distanceMatrix.n}{distanceMatrix.n - adjusted.samples.length} of {distanceMatrix.n} samples are left out because they have no value for {adjusted.covariates.length > 1 ? 'one of them' : 'it'}.{/if}
      {#if params.colorBy && adjusted.covariates.includes(params.colorBy)}The points are colored by a variable that was removed, so its groups share the same center.{/if}
    </p>
  {/if}
{/snippet}

<div class="space-y-8">
  <!-- PCoA 2D -->
  {#if show('ordination') || (betaView === 'envfit' && ordination)}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">PCoA (axes 1 and 2){betaView === 'envfit' ? ' with fitted variables' : ''}</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Principal coordinates analysis (PCoA) of {distanceName} distances{params.distanceMetric === 'aitchison' ? ', which gives the same result as a PCA of the CLR-transformed abundances' : ' (not a PCA)'}.
        Samples clustering together are more similar in community composition.
        {params.colorBy ? `Points colored by ${params.colorBy}.` : 'Upload sample metadata to color by groups.'}
        {#if numericColor}{params.colorBy} is numeric, so the colour runs from its smallest to its largest value; samples without a value are grey{ellipses ? '. Ellipses need groups and are not drawn' : ''}.{/if}
        {#if ellipses && params.colorBy && !numericColor}Ellipses mark the 95% region of each group (groups of fewer than 3 samples get none); the frame stays fitted to the points.{/if}
        {#if shownFits.length > 0}Fitted variables (envfit): arrows point where a numeric variable increases, longer for a better fit (length √r²); diamonds mark group centroids.{/if}
      </p>
      {@render adjustedNote()}
      <PlotlyChart data={pcoaChart.data} layout={pcoaChart.layout} height={pcoaChart.height ?? 340} class="w-full" onSelect={onSelection ? onSelect : undefined} selectBy="text" {selected} bind:this={chartA} />
      {#if selected.length > 0}
        <SelectionCompare sampleData={phyloseqData.sampleData} sampleNames={phyloseqData.sampleNames} {selected} {compared} onCompare={() => onSelection?.(marked, true)} onClear={() => { onSelection?.([], false); chartA?.clearSelection(); }} />
      {:else if onSelection}
        <p class="text-[11px] text-on-surface-variant mt-1 no-print">Mark samples with the box or lasso tool in the plot's toolbar to see which metadata variables set them apart.</p>
      {/if}
      {#if pcoaChart.note || pcoaChart.height}
        <p class="text-[11px] text-on-surface-variant mt-1 italic">{pcoaChart.note ?? 'One PCoA of all samples; each panel shows its own part of it.'}</p>
      {/if}
    </div>
  {/if}

  <!-- Constrained ordination -->
  {#if isDbrda}
    <div data-testid="dbrda">
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Constrained ordination (dbRDA)</h4>
      {#if constraints.length === 0}
        <p class="text-[11px] text-on-surface-variant italic">Open the analysis of this block, choose the variables under <strong class="not-italic">Constrain by</strong>, and run it.</p>
      {:else if fitError}
        <p class="text-[11px] text-on-surface-variant italic">The dbRDA could not be calculated: {fitError}</p>
      {:else if dbrda}
        <p class="text-[11px] text-on-surface-variant mb-3 italic">
          Distance-based redundancy analysis of {distanceName} distances (as <code>dbrda(dist ~ {dbrda.constraints.join(' + ')}{dbrda.covariates.length ? ` + Condition(${dbrda.covariates.join(' + ')})` : ''})</code> in vegan).
          The dbRDA axes show only the variation that {dbrda.constraints.join(', ')} {dbrda.constraints.length > 1 ? 'explain' : 'explains'}{dbrda.constrainedAxes < 2 ? '; there is one such axis, so the second axis (MDS1) is the largest remaining difference' : ''}.
          {#if dbrda.arrows.length > 0}Arrows point where a numeric variable increases; their length is its correlation with the axes.{/if}
          {#if dbrda.centroids.length > 0}Diamonds mark the fitted position of each group.{/if}
        </p>
        <p class="text-[11px] text-on-surface mb-3" data-testid="dbrda-test">
          <strong>{dbrda.constraints.join(', ')} {dbrda.constraints.length > 1 ? 'together explain' : 'explains'} {pct(dbrda.constrained)} of the variation</strong>
          (adjusted R² {pct(dbrda.adjR2)}; F = {dbrda.fStat.toFixed(2)} on {dbrda.df} and {dbrda.dfResidual} df, p = {fmtP(dbrda.pValue)}, {dbrda.permutations} permutations, {dbrda.n} samples).
          {#if dbrda.covariates.length > 0}The effect of {dbrda.covariates.join(', ')}, {pct(dbrda.conditioned)} of the variation, was removed first.{/if}
          {#if dbrda.n < distanceMatrix.n}{distanceMatrix.n - dbrda.n} of {distanceMatrix.n} samples are left out because a value is missing.{/if}
        </p>
        <PlotlyChart data={pcoaChart.data} layout={pcoaChart.layout} height={pcoaChart.height ?? 380} class="w-full" onSelect={onSelection ? onSelect : undefined} selectBy="text" {selected} bind:this={chartB} />
      {#if selected.length > 0}
        <SelectionCompare sampleData={phyloseqData.sampleData} sampleNames={phyloseqData.sampleNames} {selected} {compared} onCompare={() => onSelection?.(marked, true)} onClear={() => { onSelection?.([], false); chartB?.clearSelection(); }} />
      {:else if onSelection}
        <p class="text-[11px] text-on-surface-variant mt-1 no-print">Mark samples with the box or lasso tool in the plot's toolbar to see which metadata variables set them apart.</p>
      {/if}
        {#if pcoaChart.note || pcoaChart.height}
          <p class="text-[11px] text-on-surface-variant mt-1 italic">{pcoaChart.note ?? 'One dbRDA of all samples; each panel shows its own part of it. Arrows and centroids are shown only without panels.'}</p>
        {/if}
        {#if dbrda.terms.length > 0}
          <div class="mt-4">
            <TableView columns={termColumns} rows={dbrda.terms} rowKey={(r) => r.variable} sort={{ key: 'r2', dir: -1 }} pageSize={15}
              noun="variables" csvName="dbrda_terms" emphasize={(r) => r.pValue < 0.05} emptyText="No variable." />
            <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
              Each variable tested after all others{dbrda.covariates.length ? ' and the adjustment variables' : ''} (as <code>anova(model, by = "margin")</code>), with {dbrda.permutations} permutations.
              What overlapping variables explain together counts for none of them here, so these shares can add up to less than the total above.
            </p>
          </div>
        {/if}
      {/if}
    </div>
  {/if}

  <!-- Variables fitted onto the PCoA -->
  {#if (betaView === 'envfit' || (betaView === 'all' && envfit)) && (envfit || fitError)}
    <div data-testid="envfit">
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Variables on the PCoA (envfit)</h4>
      {#if !envfit}
        <p class="text-[11px] text-on-surface-variant italic">The variables could not be fitted: {fitError}</p>
      {:else}
        <p class="text-[11px] text-on-surface-variant mb-3 italic">
          How well each metadata variable lines up with the first {envfit.axes} PCoA axes (as <code>envfit</code> in vegan), tested with {envfit.permutations} permutations.
          The PCoA itself is calculated without the metadata, so the plot stays unbiased.{onFitShow ? ' Click a variable to draw it onto the PCoA or to remove it: an arrow for a numeric variable, centroids for groups.' : ''}
        </p>
        <TableView columns={fitColumns} rows={envfit.rows} rowKey={(r) => r.variable}
          sort={{ key: 'r2', dir: -1 }} pageSize={15} searchable searchPlaceholder="Search variables…"
          noun="variables" csvName="envfit_variables" maxHeight="28rem"
          emphasize={(r) => r.qValue < 0.05} highlight={(r) => fitShow.includes(r.variable)}
          emptyText="No variable matches the current filters." />
        <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
          r² here is about the {envfit.axes} axes shown, not about the whole community: a variable can matter in the PERMANOVA and still fit these axes poorly, when its effect lies on other axes.
          Each variable is fitted on the samples that have a value for it. Bold rows have q &lt; 0.05.
          {#if envfit.skipped.length > 0}Not fitted: {envfit.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.{/if}
        </p>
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
        <p class="text-[11px] text-on-surface-variant italic">{params.colorBy} has only one {simperValues ? 'value' : 'group'} in these samples — nothing to compare.</p>
      {:else}
        <p class="text-[11px] text-on-surface-variant mb-3 italic">
          Which taxa account for the Bray-Curtis dissimilarity between two groups of <strong class="not-italic">{params.colorBy}</strong>.
          {#if params.distanceMetric !== 'braycurtis'}SIMPER is defined for Bray-Curtis only, so it uses Bray-Curtis here whatever distance the analysis uses.{/if}
        </p>
        {#if simperCut !== undefined && simperValues}
          <div class="flex flex-wrap items-center gap-2 mb-2 text-[11px] text-on-surface-variant" data-testid="simper-cut">
            <span class="font-bold uppercase tracking-widest text-[10px]">Split at</span>
            <input type="number" class="select-field !w-28" aria-label="Cut-off" step="any" value={simperCut}
              onchange={(e) => { const v = (e.target as HTMLInputElement).valueAsNumber; setSimperCut(Number.isFinite(v) ? v : null); }} />
            <span>{params.colorBy} is numeric, so its samples are split into low and high (values from {simperValues[0]} to {simperValues[simperValues.length - 1]}; the median is the default).</span>
            {#if simperCutChoice != null}<button type="button" class="text-primary underline" onclick={() => setSimperCut(null)}>Use the median</button>{/if}
          </div>
        {/if}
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
            emphasize={(r) => r.qValue != null && r.qValue < 0.05}
            noun="taxa" csvName={`simper_${params.colorBy}_${simperResult.groupA}_vs_${simperResult.groupB}`} maxHeight="28rem" />
          <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
            Contribution is each taxon's share of that dissimilarity; the shares add up to 100%. Abundant and highly variable
            taxa rank high by construction, whether or not they differ. p and q therefore come from a separate test: a Wilcoxon
            rank-sum test of each taxon between the two groups, with q corrected over all contributing taxa. Taxa with q below
            0.05 are in bold; type <code class="not-italic">&lt;0.05</code> under q in “Column filters” to hide the rest.
            The test does not adjust for other variables: for that, use a Differential Abundance block.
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

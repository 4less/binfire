/**
 * Custom-plot engine — a small grammar-of-graphics layer over Plotly.
 *
 * It mirrors ggplot2: pick a geom (point / line / boxplot / violin / density / bar / col)
 * and map dataset columns to aesthetics (x, y, color, fill, shape/pch, size,
 * group). The engine is deliberately data-source agnostic — it takes a flat
 * `{ fields, rows }` table, so it works for the per-sample feature table built
 * here today and for any tabular file in future. The specific report plots
 * (observed taxa, alpha diversity, …) can be re-expressed on top of it.
 */
import type { Data, Layout } from 'plotly.js';
import type { ColumnCombination, SampleView, Geom, BarStat, BarPosition, BarOrder, AxisTransform, LegendPos, TaxonScale } from '$lib/types.js';
import { groupLabel, MISSING_LABEL } from '$lib/metadata.js';
import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
import type { SampleFeatures, TaxonValues } from '$lib/sampleFeatures.js';
import { withStats } from '$lib/stats/wasm.js';
import { mainStats, loadMainStats } from '$lib/stats/main.svelte.js';
import { arrangePanels, drawsPoints, splitFacets, tooManyPanels, MAX_PANELS } from './facets.js';

export type FieldType = 'numeric' | 'categorical';

export interface FeatureField {
  key: string;
  label: string;
  type: FieldType;
}

/** One row per observation: field key → value (sample name under `__sample`). */
export type FeatureRow = Record<string, string | number | null>;

export interface FeatureTable {
  fields: FeatureField[];
  rows: FeatureRow[];
}

/** Aesthetic mapping: each aesthetic → a field key (or null = unmapped). */
export interface CustomPlotSpec {
  geom: Geom;
  x: string | null;
  y: string | null;
  color: string | null;
  fill: string | null;
  shape: string | null;
  size: string | null;
  group: string | null;
  /** Y-axis scale transform. */
  yTrans?: AxisTransform;
  /** Used for a numeric X of points and lines. */
  xTrans?: AxisTransform;
  /** Legend placement (defaults to bottom). */
  legendPos?: LegendPos;
  /** Points: draw a straight trend line and report the Spearman correlation. */
  trendLine?: boolean;
  /** Categorical fields to split into panels by. */
  facetBy?: string[];
  /** Every panel has its own Y range. */
  freeY?: boolean;
  /** Bars: see the types. */
  barStat?: BarStat;
  barPosition?: BarPosition;
  barOrder?: BarOrder;
}

/** The aesthetic-mapping keys (a field can be bound to each of these). */
export type Aes = 'x' | 'y' | 'color' | 'fill' | 'shape' | 'size' | 'group';

/** Which aesthetics each geom exposes in the params panel. */
export const GEOM_AES: Record<Geom, Aes[]> = {
  point: ['x', 'y', 'color', 'shape', 'size'],
  line: ['x', 'y', 'color', 'group'],
  boxplot: ['x', 'y', 'color', 'fill'],
  violin: ['x', 'y', 'color', 'fill'],
  density: ['x', 'color', 'fill'],
  bar: ['x', 'fill'],
  col: ['x', 'y', 'fill']
};

export const GEOM_LABELS: Record<Geom, string> = {
  point: 'Points (geom_point)',
  line: 'Line (geom_line)',
  boxplot: 'Box plot (geom_boxplot)',
  violin: 'Violin (geom_violin)',
  density: 'Density (geom_density)',
  bar: 'Bars: number of samples (geom_bar)',
  col: 'Bars: values of a variable (geom_col)'
};

/** The sample names as an X variable, for one bar or point per sample. */
export const SAMPLE_FIELD: FeatureField = { key: '__sample', label: 'Sample name', type: 'categorical' };
/** Geoms for which one X position per sample makes sense. */
export const SAMPLE_GEOMS: Geom[] = ['point', 'line', 'col'];
/** Whether bars of different fill groups share a position; averages cannot be stacked. */
export const barsStack = (spec: Pick<CustomPlotSpec, 'geom' | 'barStat'>): boolean => spec.geom === 'bar' || (spec.barStat ?? 'sum') === 'sum';

/** Plotly marker symbols cycled through for a categorical shape (pch) aesthetic. */
const SHAPE_SYMBOLS = [
  'circle', 'square', 'diamond', 'triangle-up', 'cross',
  'x', 'star', 'triangle-down', 'pentagon', 'hexagon'
];

/** Per-sample computed features, always numeric, offered alongside metadata columns. */
const COMPUTED_FIELDS: FeatureField[] = [
  { key: 'totalReads', label: 'Total reads', type: 'numeric' },
  { key: 'observedTaxa', label: 'Observed taxa', type: 'numeric' },
  { key: 'meanReadsPerTaxon', label: 'Mean reads / taxon', type: 'numeric' },
  { key: 'dominance', label: 'Dominance (top taxon)', type: 'numeric' },
  { key: 'shannon', label: "Shannon H'", type: 'numeric' },
  { key: 'simpson', label: 'Simpson 1-D', type: 'numeric' },
  { key: 'evenness', label: 'Pielou evenness', type: 'numeric' },
  { key: 'chao1', label: 'Chao1', type: 'numeric' }
];

/** Relative abundances hold no read counts, so these sums must not be called reads. */
const RELATIVE_LABELS: Record<string, string> = {
  totalReads: 'Sum of abundances (not reads)',
  meanReadsPerTaxon: 'Mean abundance / taxon'
};

/**
 * The field catalog for a dataset: every metadata column (typed) plus the
 * computed diversity / QC features. Cheap — no per-sample metric computation —
 * so the params panel can list mappable fields without building the full table.
 */
export function featureFields(view: Pick<SampleView, 'sampleData' | 'isRawCounts'>): FeatureField[] {
  const meta = view.sampleData;
  const metaKeys = meta.length ? Object.keys(meta[0]).filter(k => k !== 'sample_id') : [];

  // Infer metadata column type: numeric only when every present value is a number.
  const metaFields: FeatureField[] = metaKeys.map(key => {
    let sawValue = false;
    let allNumeric = true;
    for (const row of meta) {
      const v = row?.[key];
      if (v == null || v === '') continue;
      sawValue = true;
      if (typeof v !== 'number') { allNumeric = false; break; }
    }
    return { key, label: key, type: (sawValue && allNumeric ? 'numeric' : 'categorical') as FieldType };
  });

  // Only surface computed fields whose key isn't shadowed by a metadata column.
  const taken = new Set(metaKeys);
  return [...metaFields, ...COMPUTED_FIELDS.filter(f => !taken.has(f.key)).map(f => (view.isRawCounts ? f : { ...f, label: RELATIVE_LABELS[f.key] ?? f.label }))];
}

/** The chosen variables that can split a plot into panels: categorical metadata columns. */
export function facetFieldsOf(view: Pick<SampleView, 'sampleData' | 'isRawCounts'>, facetBy: string[]): FeatureField[] {
  if (facetBy.length === 0) return [];
  const fields = featureFields(view);
  return facetBy.flatMap(k => fields.filter(f => f.key === k && f.type === 'categorical'));
}

/** Change every Y axis of a chart, whether or not it is split into panels. */
export function eachYAxis(layout: Partial<Layout>, change: (axis: Record<string, unknown>, titled: boolean) => void): void {
  layout.yaxis ??= {};
  for (const [key, axis] of Object.entries(layout)) {
    if (/^yaxis\d*$/.test(key)) change(axis as Record<string, unknown>, key === 'yaxis' || !!(axis as { title?: { text?: string } }).title?.text);
  }
}

/**
 * Build the per-sample feature table for a (filtered) view: every metadata
 * column plus the computed diversity / QC features. Metadata columns win on a
 * name clash, so a computed field is only added when its key is free.
 */
export function buildFeatureTable(view: SampleView, features: SampleFeatures): FeatureTable {
  const fields = featureFields(view);
  const meta = view.sampleData;
  const metaKeys = meta.length ? Object.keys(meta[0]).filter(k => k !== 'sample_id') : [];

  const taken = new Set(metaKeys);
  const computed = Object.entries(features).filter(([key]) => !taken.has(key));

  const rows: FeatureRow[] = view.sampleNames.map((name, i) => {
    const row: FeatureRow = { __sample: name };
    for (const key of metaKeys) {
      const v = meta[i]?.[key];
      row[key] = v == null ? null : v;
    }
    for (const [key, values] of computed) row[key] = values[i] ?? null;
    return row;
  });

  return { fields, rows };
}

// ─── Taxon abundances as variables ────────────────────────────────────────────

const TAXON_PREFIX = 'taxon:';
/** Field key of a taxon's abundance. */
export const taxonKey = (taxon: string): string => TAXON_PREFIX + taxon;
/** The taxon a field key stands for, or null for any other field. */
export const taxonOf = (key: string | null | undefined): string | null =>
  key?.startsWith(TAXON_PREFIX) ? key.slice(TAXON_PREFIX.length) : null;

const TAXON_UNITS: Record<TaxonScale, string> = { relative: ' (%)', clr: ' (CLR)', raw: '' };

/** One numeric field per chosen taxon. */
export function taxonFields(taxa: string[], scale: TaxonScale): FeatureField[] {
  return taxa.map(t => ({ key: taxonKey(t), label: t + TAXON_UNITS[scale], type: 'numeric' as const }));
}

/**
 * Add the abundance of the chosen taxa to a feature table. `taxa` holds values for
 * the samples of the table, in the same order. A taxon without values stays empty.
 */
export function addTaxa(table: FeatureTable, taxa: TaxonValues[], scale: TaxonScale): FeatureTable {
  if (taxa.length === 0) return table;
  return {
    fields: [...table.fields, ...taxonFields(taxa.map(t => t.taxon), scale)],
    rows: table.rows.map((row, s) => {
      const out = { ...row };
      for (const t of taxa) out[taxonKey(t.taxon)] = t.values ? t.values[s] : null;
      return out;
    })
  };
}

/**
 * Leave out samples in which any of `taxa` is absent. Read from the abundances as
 * loaded, because an absent taxon is not zero on the CLR scale. `table` and `taxa`
 * hold the same samples in the same order.
 */
export function dropAbsent(table: FeatureTable, taxa: TaxonValues[]): FeatureTable {
  return { ...table, rows: table.rows.filter((_, s) => taxa.every(t => !t.loaded || t.loaded[s] > 0)) };
}

// ─── Combined columns (pivot_longer) ──────────────────────────────────────────

/** Field keys of the combined values and of the column each value came from. */
export const COMBINED_VALUE = 'combined:value';
export const COMBINED_LABEL = 'combined:label';

/** Names for the two new variables when the user gave none: CAL600 + CAL1800 → CAL_VALUE, CAL_NAME. */
export function combinedNames(c: ColumnCombination): { value: string; label: string } {
  let prefix = c.columns[0] ?? '';
  for (const col of c.columns) while (!col.startsWith(prefix)) prefix = prefix.slice(0, -1);
  prefix = prefix.replace(/[\W_\d]+$/, '');
  const base = prefix.length >= 2 ? prefix : 'COMBINED';
  return { value: c.valueName?.trim() || `${base}_VALUE`, label: c.labelName?.trim() || `${base}_NAME` };
}

/** The two variables a combination adds; none with fewer than two columns. */
export function combinedFields(c: ColumnCombination | undefined): FeatureField[] {
  if (!c || c.columns.length < 2) return [];
  const names = combinedNames(c);
  return [
    { key: COMBINED_VALUE, label: names.value, type: 'numeric' },
    { key: COMBINED_LABEL, label: names.label, type: 'categorical' }
  ];
}

/** Whether a plot draws a combined variable. Otherwise its samples must not be repeated. */
export const usesCombined = (spec: CustomPlotSpec): boolean =>
  [...GEOM_AES[spec.geom].map(a => spec[a]), ...(spec.facetBy ?? [])].some(k => k === COMBINED_VALUE || k === COMBINED_LABEL);

/** One row per sample and combined column, leaving out empty values. */
export function combineColumns(table: FeatureTable, c: ColumnCombination): FeatureTable {
  const columns = c.columns.flatMap(k => table.fields.filter(f => f.key === k && f.type === 'numeric'));
  return {
    fields: [...table.fields, ...combinedFields(c)],
    rows: columns.flatMap(col => table.rows
      .filter(r => asNum(r[col.key]) != null)
      .map(r => ({ ...r, [COMBINED_VALUE]: asNum(r[col.key]), [COMBINED_LABEL]: col.label })))
  };
}

const labelOf = (fields: FeatureField[], key: string | null): string =>
  key === SAMPLE_FIELD.key ? 'Sample' : key ? (fields.find(f => f.key === key)?.label ?? key) : '';

const typeOf = (fields: FeatureField[], key: string | null): FieldType | undefined =>
  key ? fields.find(f => f.key === key)?.type : undefined;

/** Axis value: a number for numeric fields, else the category string (so Plotly builds a category axis). */
const axisVal = (fields: FeatureField[], key: string, r: FeatureRow): number | string | null =>
  typeOf(fields, key) === 'numeric' ? asNum(r[key]) : asCat(r[key]);

const asNum = (v: string | number | null): number | null =>
  typeof v === 'number' ? v : (v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null);

const asCat = (v: string | number | null): string => groupLabel(v);

const color = (i: number) => CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length];

/** Distinct categorical values in first-seen order. */
function categories(rows: FeatureRow[], key: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    const c = asCat(r[key]);
    if (!seen.has(c)) { seen.add(c); out.push(c); }
  }
  return out;
}

export interface CustomPlotResult {
  data: Data[];
  layout: Partial<Layout>;
  /** Non-fatal guidance (e.g. missing required field) shown in place of a chart. */
  warning: string | null;
  /** Remarks on how values are drawn, shown below the chart. */
  notes?: string[];
  /** Spearman correlation of X and Y: over all samples, then per colour group. */
  correlations?: Correlation[];
  /** Height that suits the number of panels; unset for a single plot. */
  height?: number;
}

export interface Correlation {
  /** Panel it belongs to, when the plot is split. */
  panel?: string;
  /** Colour group; null = all samples. */
  group: string | null;
  n: number;
  rho: number;
  /** Null with fewer than 10 samples, where the approximation is unreliable. */
  pValue: number | null;
}

function empty(warning: string): CustomPlotResult {
  return { data: [], layout: themedLayout({}), warning };
}

/** Turn a feature table + aesthetic mapping into Plotly traces + layout. */
export function buildCustomTraces(table: FeatureTable, spec: CustomPlotSpec): CustomPlotResult {
  const { fields } = table;
  let { rows } = table;
  const notes: string[] = [];

  // Absent taxa have no place on a log axis: draw them at half the smallest
  // detected abundance, as the Abundance Plot does. CLR values are logs already.
  if (spec.yTrans === 'log' && spec.y && taxonOf(spec.y) !== null && GEOM_AES[spec.geom].includes('y') && spec.geom !== 'col') {
    const key = spec.y;
    const values = rows.map(r => asNum(r[key])).filter((v): v is number => v != null);
    if (values.some(v => v < 0)) {
      spec = { ...spec, yTrans: 'linear' };
      notes.push('CLR values are already logarithmic, so the Y axis stays linear.');
    } else {
      const floor = values.reduce((m, v) => (v > 0 && v < m ? v : m), Infinity) / 2;
      const absent = values.filter(v => v === 0).length;
      if (absent > 0 && Number.isFinite(floor)) {
        rows = rows.map(r => (r[key] === 0 ? { ...r, [key]: floor } : r));
        notes.push(`${absent} sample${absent === 1 ? '' : 's'} without the taxon drawn at ${floor.toPrecision(2)} (half the smallest detected abundance).`);
      }
    }
  }

  const xLabel = labelOf(fields, spec.x);
  const yLabel = labelOf(fields, spec.y);

  /** The plot of some rows; colours, shapes and sizes are assigned from all of them. */
  const build = (sub: FeatureRow[]): CustomPlotResult => {
    switch (spec.geom) {
      case 'point':
        return (!spec.x || !spec.y) ? empty('Map fields to both the X and Y aesthetics.') : buildPoint(fields, sub, rows, spec, xLabel, yLabel);
      case 'line':
        return (!spec.x || !spec.y) ? empty('Map fields to both the X and Y aesthetics.') : buildLine(fields, sub, rows, spec, xLabel, yLabel);
      case 'boxplot':
      case 'violin':
        return !spec.y ? empty('Map a numeric field to the Y aesthetic.') : buildBoxViolin(sub, rows, spec, xLabel, yLabel);
      case 'density':
        return !spec.x ? empty('Map a numeric field to the X aesthetic.') : buildDensity(fields, sub, rows, spec, xLabel);
      case 'bar':
        return !spec.x ? empty('Map a field to the X aesthetic.') : buildBars(fields, sub, rows, spec, xLabel, yLabel);
      case 'col':
        return !spec.x || typeOf(fields, spec.y) !== 'numeric' ? empty('Map a field to the X aesthetic and a numeric field to Y.') : buildBars(fields, sub, rows, spec, xLabel, yLabel);
    }
  };

  // The X axis has a scale of its own only where it is a number line.
  if (!scalesX(fields, spec)) spec = { ...spec, xTrans: 'linear' };
  if (spec.xTrans === 'log') {
    const key = spec.x!;
    const values = rows.map(r => asNum(r[key])).filter((v): v is number => v != null);
    const floor = values.reduce((m, v) => (v > 0 && v < m ? v : m), Infinity) / 2;
    const zeros = values.filter(v => v === 0).length;
    if (values.some(v => v < 0) || !Number.isFinite(floor)) {
      spec = { ...spec, xTrans: 'linear' };
      notes.push(taxonOf(key) !== null ? 'CLR values are already logarithmic, so the X axis stays linear.' : 'Negative values cannot be drawn on a log axis, so the X axis stays linear.');
    } else if (zeros > 0 && taxonOf(key) !== null) {
      rows = rows.map(r => (r[key] === 0 ? { ...r, [key]: floor } : r));
      notes.push(`${zeros} sample${zeros === 1 ? '' : 's'} without the taxon drawn at ${floor.toPrecision(2)} on the X axis (half the smallest detected abundance).`);
    } else if (zeros > 0) {
      notes.push(`${zeros} sample${zeros === 1 ? '' : 's'} with ${labelOf(fields, key)} = 0 ${zeros === 1 ? 'is' : 'are'} not drawn: zero has no place on a log axis.`);
    }
  }

  if (spec.geom === 'bar' || spec.geom === 'col') {
    const resolved = resolveBars(fields, rows, spec);
    spec = resolved.spec;
    notes.push(...resolved.notes);
  }
  const whole = applyLayoutOptions(build(rows), spec);
  // A variable that a metadata edit removed or made numeric no longer splits.
  const facetFields = (spec.facetBy ?? []).flatMap(k => fields.filter(f => f.key === k && f.type === 'categorical'));
  const logBars = (spec.geom === 'bar' || spec.geom === 'col') && spec.yTrans === 'log';
  if (whole.warning || facetFields.length === 0) {
    if (logBars && !whole.warning) setLogBarRange(whole, false);
    return { ...whole, notes };
  }

  const facets = splitFacets(rows, facetFields);
  if (facets.length > MAX_PANELS) {
    return empty(tooManyPanels(facetFields, facets.length));
  }
  const built = facets.map(f => {
    const part = build(f.rows);
    return { label: f.label, short: f.short, data: part.data.filter(drawsPoints), correlations: part.correlations ?? [] };
  });
  const panels = built.filter(p => p.data.length > 0);
  const left = built.filter(p => p.data.length === 0);
  if (left.length) notes.push(`Left out for lack of values: ${left.map(p => p.label).join('; ')}.`);
  if (panels.length === 0) return empty('No panel has enough values to plot.');

  const arranged = arrangePanels(whole, panels.map(p => {
    const all = p.correlations.find(c => c.group === null);
    return { label: p.label, short: p.short, data: p.data, detail: all && describeCorrelation(all, '') };
  }), { freeY: spec.freeY, ownX: spec.x === SAMPLE_FIELD.key });
  if (logBars) setLogBarRange(arranged, !!spec.freeY);
  return {
    ...arranged,
    warning: null,
    notes,
    correlations: whole.correlations && panels.flatMap(p => p.correlations.map(c => ({ ...c, panel: p.label })))
  };
}

const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));

export const describeCorrelation = (c: Correlation, noP = 'too few samples for a p-value'): string =>
  [`ρ = ${c.rho >= 0 ? '+' : '−'}${Math.abs(c.rho).toFixed(2)}`, c.pValue === null ? noP : `p = ${fmtP(c.pValue)}`, `n = ${c.n}`]
    .filter(Boolean).join(' · ');

/** Whether the X axis can be given a scale: a numeric X of points or lines. */
export function scalesX(fields: FeatureField[], spec: Pick<CustomPlotSpec, 'geom' | 'x'>): boolean {
  return (spec.geom === 'point' || spec.geom === 'line') && !!spec.x && typeOf(fields, spec.x) === 'numeric';
}

/** Apply the display options that are the same for every geom: Y-axis transform + legend position. */
function applyLayoutOptions(res: CustomPlotResult, spec: CustomPlotSpec): CustomPlotResult {
  const L = res.layout;

  // Y-axis scale transform. Box/violin handle log themselves (they log-transform
  // the data so the box statistics are computed in log space, ggplot-style), so
  // only apply a native log *axis* to the other geoms.
  const boxlike = spec.geom === 'boxplot' || spec.geom === 'violin';
  const ya = (L.yaxis ?? (L.yaxis = {})) as Record<string, unknown>;
  if (spec.yTrans === 'log' && !boxlike) ya.type = 'log';
  else if (spec.yTrans === 'reverse') ya.autorange = 'reversed';

  const xa = (L.xaxis ?? (L.xaxis = {})) as Record<string, unknown>;
  if (spec.xTrans === 'log') xa.type = 'log';
  else if (spec.xTrans === 'reverse') xa.autorange = 'reversed';

  // Legend position — only when the chart actually shows a legend.
  if (L.showlegend) {
    const pos = spec.legendPos ?? 'bottom';
    if (pos === 'hidden') {
      L.showlegend = false;
    } else if (pos === 'bottom') {
      L.legend = { ...L.legend, orientation: 'h', x: 0.5, xanchor: 'center', y: -0.2, yanchor: 'top' };
      L.margin = { ...L.margin, b: Math.max(L.margin?.b ?? 60, 100) };
    } else if (pos === 'top') {
      L.legend = { ...L.legend, orientation: 'h', x: 0.5, xanchor: 'center', y: 1.15, yanchor: 'bottom' };
      L.margin = { ...L.margin, t: Math.max(L.margin?.t ?? 10, 30) };
    } else {
      // Right: nudge below the modebar so the two don't overlap.
      L.legend = { ...L.legend, orientation: 'v', x: 1.02, xanchor: 'left', y: 0.98, yanchor: 'top' };
    }
  }
  return res;
}

// ─── Trend of two numeric variables ───────────────────────────────────────────

/** Below this many samples the p-value approximation of a correlation is unreliable. */
const MIN_P_SAMPLES = 10;

/**
 * Least-squares line through the points, as the two ends of a line trace, and
 * their Spearman correlation. On a log Y axis the line is fitted to log₁₀(y), so
 * it is straight as drawn. Null when there are under 3 points or no variation.
 */
function trendOf(xs: number[], ys: number[], logY: boolean, logX = false): { x: number[]; y: number[]; correlation: { rho: number; pValue: number } | null } | null {
  const n = xs.length;
  if (n < 3) return null;
  const v = logY ? ys.map(Math.log10) : ys;
  // On a log axis the line is fitted to the logarithms, so that it is straight as drawn.
  const u = logX ? xs.map(Math.log10) : xs;
  const mx = u.reduce((a, b) => a + b, 0) / n;
  const my = v.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (u[i] - mx) ** 2;
    sxy += (u[i] - mx) * (v[i] - my);
    syy += (v[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  const ends = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b))];
  const fit = ends.map(x => my + (sxy / sxx) * ((logX ? Math.log10(x) : x) - mx));
  return { x: ends, y: logY ? fit.map(f => 10 ** f) : fit, correlation: spearman(xs, ys) };
}

/**
 * Spearman's rank correlation from the statistics library. Null until the page has loaded it;
 * a plot built inside a `$derived` is then built again by itself.
 */
function spearman(x: number[], y: number[]): { rho: number; pValue: number } | null {
  if (!mainStats.ready) { loadMainStats(); return null; }
  const [rho, pValue] = withStats(call => call.run('spearman_test', call.put(x), call.put(y), x.length));
  return { rho, pValue };
}

// ─── geom_point ────────────────────────────────────────────────────────────────

function buildPoint(
  fields: FeatureField[], rows: FeatureRow[], all: FeatureRow[], spec: CustomPlotSpec, xLabel: string, yLabel: string
): CustomPlotResult {
  const { x, y, color: colorAes, shape, size } = spec;
  const colorType = typeOf(fields, colorAes);
  const shapes = shape ? categories(all, shape) : [];
  const symbolFor = (r: FeatureRow) =>
    shape ? SHAPE_SYMBOLS[shapes.indexOf(asCat(r[shape])) % SHAPE_SYMBOLS.length] : 'circle';

  // Map a numeric size field onto a 6–22px marker range.
  const sizeVals = size ? all.map(r => asNum(r[size])).filter((v): v is number => v != null) : [];
  const sMin = sizeVals.length ? Math.min(...sizeVals) : 0;
  const sMax = sizeVals.length ? Math.max(...sizeVals) : 0;
  const sizeFor = (r: FeatureRow): number => {
    if (!size) return 8;
    const v = asNum(r[size]);
    if (v == null || sMax === sMin) return 10;
    return 6 + ((v - sMin) / (sMax - sMin)) * 16;
  };

  const hover = (r: FeatureRow, extra: string) =>
    `<b>${r.__sample}</b><br>${xLabel}: ${fmt(r[x!])}<br>${yLabel}: ${fmt(r[y!])}` +
    (size ? `<br>${labelOf(fields, size)}: ${fmt(r[size])}` : '') +
    (shape ? `<br>${labelOf(fields, shape)}: ${asCat(r[shape])}` : '') +
    `<extra>${extra}</extra>`;

  let data: Data[];
  if (colorAes && colorType === 'categorical') {
    const cats = categories(all, colorAes);
    data = cats.map((cat, i) => {
      const sub = rows.filter(r => asCat(r[colorAes]) === cat);
      const c = color(i);
      return {
        type: 'scatter', mode: 'markers', name: cat,
        x: sub.map(r => axisVal(fields, x!, r)), y: sub.map(r => axisVal(fields, y!, r)),
        marker: {
          color: c, opacity: 0.85, line: { color: COLORS.surfaceContainerHigh, width: 1 },
          size: sub.map(sizeFor), symbol: sub.map(symbolFor)
        },
        text: sub.map(r => hover(r, cat)), hovertemplate: '%{text}',
        // Which sample a point is, for marking points in the plot.
        customdata: sub.map(r => r.__sample)
      } as Data;
    });
  } else {
    const numericColor = colorAes && colorType === 'numeric';
    const colorVals = numericColor ? all.map(r => asNum(r[colorAes!])).filter((v): v is number => v != null) : [];
    data = [{
      type: 'scatter', mode: 'markers', name: yLabel,
      x: rows.map(r => axisVal(fields, x!, r)), y: rows.map(r => axisVal(fields, y!, r)),
      marker: {
        opacity: 0.85, line: { color: COLORS.surfaceContainerHigh, width: 1 },
        size: rows.map(sizeFor), symbol: rows.map(symbolFor),
        ...(numericColor
          ? {
              color: rows.map(r => asNum(r[colorAes!])),
              ...(colorVals.length ? { cmin: Math.min(...colorVals), cmax: Math.max(...colorVals) } : {}),
              colorscale: [[0, COLORS.tertiaryContainer], [0.5, COLORS.primary], [1, COLORS.onPrimaryContainer]],
              showscale: true,
              colorbar: { title: { text: labelOf(fields, colorAes) }, thickness: 12, outlinewidth: 0 }
            }
          : { color: COLORS.primary })
      },
      text: rows.map(r => hover(r, '')), hovertemplate: '%{text}',
      customdata: rows.map(r => r.__sample)
    } as Data];
  }

  // One line per colour group (ggplot's geom_smooth), or one for all samples.
  const correlations: Correlation[] = [];
  if (spec.trendLine && typeOf(fields, x) === 'numeric' && typeOf(fields, y) === 'numeric') {
    const logY = spec.yTrans === 'log', logX = spec.xTrans === 'log';
    const addTrend = (group: string | null, sub: FeatureRow[], lineCol: string | null, legend = group) => {
      // With combined columns a sample can occur once per column. Its values are not
      // independent, so each column gets a line and a correlation of its own.
      if (new Set(sub.map(r => r.__sample)).size < sub.length) {
        if (!lineCol) return;
        for (const name of categories(sub, COMBINED_LABEL)) {
          addTrend(group === null ? name : `${group} · ${name}`, sub.filter(r => asCat(r[COMBINED_LABEL]) === name), lineCol, legend);
        }
        return;
      }
      const pts = sub
        .map(r => [asNum(r[x!]), asNum(r[y!])])
        .filter((q): q is [number, number] => q[0] != null && q[1] != null && (!logY || q[1] > 0) && (!logX || q[0] > 0));
      const t = trendOf(pts.map(q => q[0]), pts.map(q => q[1]), logY, logX);
      if (!t) return;
      if (t.correlation) correlations.push({ group, n: pts.length, rho: t.correlation.rho, pValue: pts.length < MIN_P_SAMPLES ? null : t.correlation.pValue });
      if (lineCol) data.push({
        type: 'scatter', mode: 'lines', x: t.x, y: t.y, line: { color: lineCol, width: 2.5 },
        showlegend: false, hoverinfo: 'skip', legendgroup: legend ?? undefined
      } as Data);
    };
    const groups = colorAes && colorType === 'categorical' ? categories(all, colorAes) : [];
    addTrend(null, rows, groups.length ? null : COLORS.onSurfaceVariant);
    groups.forEach((cat, i) => {
      // Hiding a group in the legend also hides its line.
      (data[i] as { legendgroup?: string }).legendgroup = cat;
      addTrend(cat, rows.filter(r => asCat(r[colorAes!]) === cat), color(i));
    });
  }

  return {
    data,
    layout: themedLayout({
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis: { title: { text: yLabel } },
      showlegend: !!(colorAes && colorType === 'categorical'),
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null,
    correlations
  };
}

// ─── geom_bar / geom_col ──────────────────────────────────────────────────────

/** More distinct numbers than this on X make bars too thin to read. */
const MAX_NUMERIC_BARS = 50;

/** Settle options that do not go together, with a remark on each change. */
function resolveBars(fields: FeatureField[], rows: FeatureRow[], spec: CustomPlotSpec): { spec: CustomPlotSpec; notes: string[] } {
  const notes: string[] = [];
  const out = { ...spec };
  if (typeOf(fields, out.fill) !== 'categorical') out.fill = null;
  if (!out.x) return { spec: out, notes };
  const numericX = typeOf(fields, out.x) === 'numeric';
  if (!barsStack(out)) out.barPosition = 'dodge';

  const used = out.geom === 'col' ? rows.filter(r => asNum(r[out.y!]) != null) : rows;
  const negative = out.geom === 'col' && used.some(r => asNum(r[out.y!])! < 0);
  if (out.fill && out.barPosition === 'fill' && negative) {
    out.barPosition = 'stack';
    notes.push('Negative values have no share of a total, so the bars are stacked.');
  }
  if (out.yTrans === 'log') {
    const stacked = out.fill && out.barPosition !== 'dodge';
    if (stacked || out.barPosition === 'fill' || negative) {
      out.yTrans = 'linear';
      notes.push(negative ? 'Negative values cannot be drawn on a log axis, so the Y axis stays linear.' : 'Stacked bars cannot be read on a log axis, so the Y axis stays linear.');
    }
  }
  const positions = new Set(used.map(r => (numericX ? asNum(r[out.x!]) : asCat(r[out.x!]))));
  if (numericX && positions.size > MAX_NUMERIC_BARS) {
    notes.push(`X has ${positions.size} different numbers, one bar each. A density plot${out.geom === 'col' ? ' or points' : ''} may show this better.`);
  }
  if (out.geom === 'col' && (out.barStat ?? 'sum') === 'sum' && out.barPosition !== 'fill' && used.length > positions.size) {
    notes.push('Bars add up the values of all their samples, so groups with more samples are higher. Choose mean or median to compare groups.');
  }
  return { spec: out, notes };
}

/**
 * A log axis has no zero for bars to stand on, and Plotly would start it just below
 * the lowest bar. Start at a power of ten below it instead; with `own`, per panel.
 */
function setLogBarRange({ data, layout }: { data: Data[]; layout: Partial<Layout> }, own: boolean): void {
  const axes = Object.entries(layout).filter(([k]) => /^yaxis\d*$/.test(k)) as [string, Record<string, unknown>][];
  const traces = data as { y?: (number | null)[]; yaxis?: string }[];
  for (const [key, axis] of axes) {
    const id = key.replace('axis', '');
    let low = Infinity;
    let high = 0;
    for (const t of traces) {
      if (own && (t.yaxis ?? 'y') !== id) continue;
      for (const v of t.y ?? []) if (v != null && v > 0) { low = Math.min(low, v); high = Math.max(high, v); }
    }
    if (high === 0) continue;
    const base = Math.ceil(Math.log10(low)) - 1;
    axis.autorange = false;
    axis.range = [base, base + (Math.log10(high) - base) * 1.05];
  }
}

function buildBars(
  fields: FeatureField[], rows: FeatureRow[], all: FeatureRow[], spec: CustomPlotSpec, xLabel: string, yLabel: string
): CustomPlotResult {
  const { x, y, fill, geom } = spec;
  const counts = geom === 'bar';
  const stat = counts ? 'count' : spec.barStat ?? 'sum';
  const position = fill || spec.barPosition === 'fill' ? spec.barPosition ?? 'stack' : 'stack';
  const numericX = typeOf(fields, x) === 'numeric';
  const keep = (r: FeatureRow) => (!numericX || asNum(r[x!]) != null) && (counts || asNum(r[y!]) != null);
  rows = rows.filter(keep);
  all = all.filter(keep);

  const at = (r: FeatureRow): string | number => (numericX ? asNum(r[x!])! : asCat(r[x!]));
  const height = (sub: FeatureRow[]): number | null => {
    if (sub.length === 0) return null;
    if (counts) return sub.length;
    const v = sub.map(r => asNum(r[y!])!);
    if (stat === 'median') {
      v.sort((a, b) => a - b);
      return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2;
    }
    const total = v.reduce((a, b) => a + b, 0);
    return stat === 'mean' ? total / v.length : total;
  };
  const groupByX = (sub: FeatureRow[]) => {
    const out = new Map<string | number, FeatureRow[]>();
    for (const r of sub) (out.get(at(r)) ?? out.set(at(r), []).get(at(r))!).push(r);
    return out;
  };

  // Every trace names every position, so that all panels agree on their order.
  const wholeByX = groupByX(all);
  const byX = groupByX(rows);
  let positions = [...wholeByX.keys()];
  if (numericX) positions.sort((a, b) => Number(a) - Number(b));
  else {
    positions.sort((a, b) => Number(a === MISSING_LABEL) - Number(b === MISSING_LABEL) || String(a).localeCompare(String(b), undefined, { numeric: true }));
    if (spec.barOrder === 'height') {
      const heights = new Map(positions.map(p => [p, height(wholeByX.get(p)!)!]));
      positions.sort((a, b) => heights.get(b)! - heights.get(a)!);
    }
  }
  if (x === SAMPLE_FIELD.key) positions = positions.filter(p => byX.has(p));

  const totals = new Map(positions.map(p => [p, height(byX.get(p) ?? []) ?? 0]));
  const trace = (name: string, sub: FeatureRow[], c: string, extra: string): Data => {
    const own = groupByX(sub);
    const heights = positions.map(p => height(own.get(p) ?? []));
    const share = position === 'fill';
    return {
      type: 'bar', name, x: positions,
      y: share ? heights.map((h, i) => (h === null || !totals.get(positions[i]) ? null : h / totals.get(positions[i])!)) : heights,
      customdata: positions.map((p, i) => [own.get(p)?.length ?? 0, fmt(heights[i])]),
      marker: { color: c, opacity: 0.85, line: { width: 0 } },
      hovertemplate: `<b>%{x}</b><br>${share ? 'Share: %{y:.1%}<br>' : ''}` +
        (counts ? 'Count: %{customdata[0]}' : `${valueLabel}: %{customdata[1]}<br>n = %{customdata[0]}`) + `<extra>${extra}</extra>`
    } as unknown as Data;
  };
  const valueLabel = counts ? 'Count' : stat === 'mean' ? `Mean ${yLabel}` : stat === 'median' ? `Median ${yLabel}` : yLabel;

  const groups = fill ? categories(all, fill) : [];
  const data = fill
    ? groups.map((g, i) => trace(g, rows.filter(r => asCat(r[fill]) === g), color(i), g))
    : [trace(valueLabel, rows, COLORS.primary, '')];

  return {
    data,
    layout: themedLayout({
      // "relative" stacks like "stack", with negative values below zero.
      barmode: position === 'dodge' ? 'group' : 'relative',
      xaxis: { title: { text: xLabel }, automargin: true, ...(numericX ? {} : { type: 'category' as const, categoryorder: 'array' as const, categoryarray: positions as string[] }) },
      yaxis: { title: { text: position === 'fill' ? `Share of ${counts ? 'samples' : yLabel}` : valueLabel }, ...(position === 'fill' ? { tickformat: '.0%' } : {}) },
      showlegend: !!fill,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: data.some(drawsPoints) ? null : 'No sample has values for this mapping.'
  };
}

// ─── geom_line ──────────────────────────────────────────────────────────────

function buildLine(
  fields: FeatureField[], rows: FeatureRow[], all: FeatureRow[], spec: CustomPlotSpec, xLabel: string, yLabel: string
): CustomPlotResult {
  const { x, y, color: colorAes, group } = spec;
  // One sample without a number would turn the whole X axis into names.
  if (typeOf(fields, x) === 'numeric') {
    rows = rows.filter(r => asNum(r[x!]) != null);
    all = all.filter(r => asNum(r[x!]) != null);
  }
  const splitBy = colorAes ?? group;

  const xVal = (r: FeatureRow): string | number => asNum(r[x!]) ?? asCat(r[x!]);
  const sortRows = (rs: FeatureRow[]) =>
    [...rs].sort((a, b) => {
      const na = asNum(a[x!]);
      const nb = asNum(b[x!]);
      if (na != null && nb != null) return na - nb;
      return asCat(a[x!]).localeCompare(asCat(b[x!]));
    });

  let data: Data[];
  if (splitBy) {
    const cats = categories(all, splitBy);
    data = cats.map((cat, i) => {
      const sub = sortRows(rows.filter(r => asCat(r[splitBy]) === cat));
      const c = color(i);
      return {
        type: 'scatter', mode: 'lines+markers', name: cat,
        x: sub.map(xVal), y: sub.map(r => asNum(r[y!])),
        text: sub.map(r => String(r.__sample)),
        line: { color: c, width: 2 }, marker: { color: c, size: 6 },
        hovertemplate: `<b>%{text}</b><br>${xLabel}: %{x}<br>${yLabel}: %{y}<extra>${cat}</extra>`
      } as Data;
    });
  } else {
    const sub = sortRows(rows);
    data = [{
      type: 'scatter', mode: 'lines+markers', name: yLabel,
      x: sub.map(xVal), y: sub.map(r => asNum(r[y!])),
      text: sub.map(r => String(r.__sample)),
      line: { color: COLORS.primary, width: 2 }, marker: { color: COLORS.primary, size: 6 },
      hovertemplate: `<b>%{text}</b><br>${xLabel}: %{x}<br>${yLabel}: %{y}<extra></extra>`
    } as Data];
  }

  return {
    data,
    layout: themedLayout({
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis: { title: { text: yLabel } },
      showlegend: !!splitBy,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}

// ─── geom_boxplot / geom_violin ───────────────────────────────────────────────

/** Integer-decade tick marks for a log₁₀-transformed axis spanning [minL, maxL]. */
function log10Ticks(minL: number, maxL: number): { tickvals: number[]; ticktext: string[] } {
  const lo = Math.floor(minL);
  const hi = Math.ceil(maxL);
  const tickvals: number[] = [];
  const ticktext: string[] = [];
  for (let e = lo; e <= hi; e++) {
    const v = Math.pow(10, e);
    tickvals.push(e);
    ticktext.push(v >= 1 ? String(v) : v.toPrecision(1));
  }
  return { tickvals, ticktext };
}

function buildBoxViolin(rows: FeatureRow[], all: FeatureRow[], spec: CustomPlotSpec, xLabel: string, yLabel: string): CustomPlotResult {
  const { x, y, color: colorAes, fill, geom } = spec;
  const isViolin = geom === 'violin';
  // ggplot's scale_y_log10 transforms the data *before* the box statistics, so
  // log-transform here and draw on a linear axis with decade ticks.
  const logY = spec.yTrans === 'log';
  const yValid = (r: FeatureRow): boolean => {
    const v = asNum(r[y!]);
    return v != null && (!logY || v > 0);
  };
  const yVal = (r: FeatureRow): number => {
    const v = asNum(r[y!])!;
    return logY ? Math.log10(v) : v;
  };
  rows = rows.filter(yValid);
  all = all.filter(yValid);

  const base = (extra: object) =>
    (isViolin
      ? { type: 'violin', points: 'all', jitter: 0.3, pointpos: 0, meanline: { visible: true }, ...extra }
      : { type: 'box', boxpoints: 'all', jitter: 0.3, pointpos: 0, ...extra }) as Data;

  // ggplot semantics: `fill` = interior colour, `color` = outline + points. Each
  // is an independent categorical scale; the drawn series are the distinct combos
  // of whichever of the two are mapped.
  const fillCats = fill ? categories(all, fill) : [];
  const colorCats = colorAes ? categories(all, colorAes) : [];
  const splitFields = [...new Set([fill, colorAes].filter((f): f is string => !!f))];

  // Dodge boxes within an x tick only when x is mapped AND another aesthetic
  // subdivides that tick. When x is unmapped each series sits on its own tick
  // (its `key`), so 'group' mode would offset the lone box off its label —
  // overlay keeps every box centred on its tick.
  const dodge = !!x && splitFields.some(f => f !== x);
  const legendWorthy = splitFields.some(f => f !== x);

  const interiorFor = (r: FeatureRow, lineCol: string): string =>
    fill ? color(fillCats.indexOf(asCat(r[fill]))) + '40'
         : (colorAes ? lineCol + '1a' : COLORS.primary + '20');
  const outlineFor = (r: FeatureRow): string =>
    colorAes ? color(colorCats.indexOf(asCat(r[colorAes])))
             : (fill ? COLORS.onSurfaceVariant : COLORS.primary);

  // In log mode %{y} is the log₁₀ value; carry the raw value in customdata so
  // point hovers stay readable.
  const yTok = logY ? '%{customdata}' : '%{y}';

  let data: Data[];
  if (splitFields.length === 0) {
    // No fill/color → single themed series; shared x array centres each box.
    const c = COLORS.primary;
    data = [base({
      name: yLabel,
      y: rows.map(yVal),
      x: x ? rows.map(r => asCat(r[x])) : undefined,
      text: rows.map(r => String(r.__sample)),
      customdata: rows.map(r => asNum(r[y!])),
      marker: { color: c, size: 5, opacity: 0.7, line: { color: COLORS.primaryContainer, width: 1 } },
      line: { color: c, width: 2 },
      fillcolor: c + '20',
      hovertemplate: `<b>%{text}</b><br>${yLabel}: ${yTok}<extra></extra>`
    })];
  } else {
    // One trace per distinct combo of the mapped fill/color values.
    const combos = new Map<string, FeatureRow[]>();
    for (const r of rows) {
      const key = splitFields.map(f => asCat(r[f])).join(' · ');
      (combos.get(key) ?? combos.set(key, []).get(key)!).push(r);
    }
    data = [...combos.entries()].map(([key, sub]) => {
      const rep = sub[0];
      const lineCol = outlineFor(rep);
      return base({
        name: key,
        y: sub.map(yVal),
        x: sub.map(r => (x ? asCat(r[x]) : key)),
        text: sub.map(r => String(r.__sample)),
        customdata: sub.map(r => asNum(r[y!])),
        marker: { color: lineCol, size: 5, opacity: 0.8, line: { color: COLORS.surfaceContainerHigh, width: 1 } },
        line: { color: lineCol, width: 2 },
        fillcolor: interiorFor(rep, lineCol),
        hovertemplate: `<b>%{text}</b><br>${yLabel}: ${yTok}<extra>${key}</extra>`
      });
    });
  }

  // Decade tick labels so the linear log₁₀ axis reads in real units.
  const yl = rows.map(yVal);
  const yaxis = logY && yl.length
    ? { title: { text: `${yLabel} (log₁₀)` }, ...log10Ticks(Math.min(...yl), Math.max(...yl)) }
    : { title: { text: yLabel } };

  return {
    data,
    layout: themedLayout({
      ...(isViolin ? { violinmode: dodge ? 'group' : 'overlay' } : { boxmode: dodge ? 'group' : 'overlay' }),
      // Groups are labels, never numbers: without this Plotly turns the axis numeric
      // as soon as one group is called "0" and silently drops every other box.
      xaxis: { title: { text: xLabel }, automargin: true, type: 'category' },
      yaxis,
      showlegend: legendWorthy,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}

// ─── geom_density ─────────────────────────────────────────────────────────────

/** Gaussian kernel density estimate over a 128-point grid (Silverman bandwidth). */
function kde(values: number[]): { x: number[]; y: number[] } | null {
  const v = values.filter(x => Number.isFinite(x));
  const n = v.length;
  if (n < 2) return null;
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const variance = v.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  if (sd === 0) return null;
  const h = 1.06 * sd * Math.pow(n, -1 / 5);
  const lo = Math.min(...v) - 3 * h;
  const hi = Math.max(...v) + 3 * h;
  const steps = 128;
  const gx: number[] = [];
  const gy: number[] = [];
  const norm = 1 / (n * h * Math.sqrt(2 * Math.PI));
  for (let i = 0; i < steps; i++) {
    const x = lo + ((hi - lo) * i) / (steps - 1);
    let sum = 0;
    for (const xi of v) {
      const u = (x - xi) / h;
      sum += Math.exp(-0.5 * u * u);
    }
    gx.push(x);
    gy.push(norm * sum);
  }
  return { x: gx, y: gy };
}

function buildDensity(fields: FeatureField[], rows: FeatureRow[], all: FeatureRow[], spec: CustomPlotSpec, xLabel: string): CustomPlotResult {
  const { x, color: colorAes, fill } = spec;
  if (typeOf(fields, x) !== 'numeric') return empty('Density needs a numeric field on the X aesthetic.');

  // ggplot semantics: `color` = curve line, `fill` = shaded area under it.
  const fillCats = fill ? categories(all, fill) : [];
  const colorCats = colorAes ? categories(all, colorAes) : [];
  const splitFields = [...new Set([fill, colorAes].filter((f): f is string => !!f))];

  const trace = (name: string, sub: FeatureRow[], lineCol: string, areaCol: string): Data | null => {
    const vals = sub.map(r => asNum(r[x!])).filter((n): n is number => n != null);
    const d = kde(vals);
    if (!d) return null;
    return {
      type: 'scatter', mode: 'lines', name, showlegend: splitFields.length > 0,
      x: d.x, y: d.y,
      line: { color: lineCol, width: 2 }, fill: 'tozeroy', fillcolor: areaCol + '25',
      hovertemplate: `${xLabel}: %{x:.3f}<br>density: %{y:.3f}<extra>${name}</extra>`
    } as Data;
  };

  let data: Data[];
  if (splitFields.length === 0) {
    const t = trace(xLabel, rows, COLORS.primary, COLORS.primary);
    data = t ? [t] : [];
  } else {
    const combos = new Map<string, FeatureRow[]>();
    for (const r of rows) {
      const key = splitFields.map(f => asCat(r[f])).join(' · ');
      (combos.get(key) ?? combos.set(key, []).get(key)!).push(r);
    }
    data = [...combos.entries()]
      .map(([key, sub]) => {
        const rep = sub[0];
        const lineCol = colorAes ? color(colorCats.indexOf(asCat(rep[colorAes]))) : COLORS.primary;
        const areaCol = fill ? color(fillCats.indexOf(asCat(rep[fill]))) : lineCol;
        return trace(key, sub, lineCol, areaCol);
      })
      .filter((t): t is Data => t != null);
  }

  if (data.length === 0) return empty('Not enough numeric values to estimate a density.');

  return {
    data,
    layout: themedLayout({
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis: { title: { text: 'Density' } },
      showlegend: splitFields.length > 0,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}

function fmt(v: string | number | null): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return String(v);
    return Math.abs(v) < 0.001 ? v.toExponential(1) : v.toFixed(3);
  }
  return String(v);
}

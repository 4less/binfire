/**
 * Facets (ggplot's facet_wrap): one panel per combination of the values of one
 * or more categorical variables. Panels share their axis ranges, so positions
 * can be compared between them, unless each is given its own Y range.
 */
import type { Annotations, Data, Layout, LayoutAxis, Shape } from 'plotly.js';
import { groupLabel, MISSING_LABEL } from '$lib/metadata.js';

type Row = Record<string, string | number | null>;

/** More panels than this are too small to read. */
export const MAX_PANELS = 30;

export const PANEL_HEIGHT = 230;
/** Room above each panel for its title, per line of text. */
const TITLE_LINE = 17;
/** Characters of a panel title that fit, by number of columns. */
const TITLE_CHARS = [0, 130, 64, 42, 30];

export interface Facet {
  label: string;
  /** The values alone, for titles where the full label does not fit. */
  short: string;
  rows: Row[];
}

/** Split rows by the facet variables: sorted by value, samples without a value last. */
export function splitFacets(rows: Row[], variables: { key: string; label: string }[]): Facet[] {
  const groups = new Map<string, { values: string[]; rows: Row[] }>();
  for (const r of rows) {
    const values = variables.map(v => groupLabel(r[v.key]));
    const id = JSON.stringify(values);
    const g = groups.get(id);
    if (g) g.rows.push(r);
    else groups.set(id, { values, rows: [r] });
  }
  const order = (a: string, b: string) =>
    Number(a === MISSING_LABEL) - Number(b === MISSING_LABEL) || a.localeCompare(b, undefined, { numeric: true });
  return [...groups.values()]
    .sort((a, b) => a.values.reduce((d, v, i) => d || order(v, b.values[i]), 0))
    .map(g => ({ label: variables.map((v, i) => `${v.label}: ${g.values[i]}`).join(', '), short: g.values.join(' · '), rows: g.rows }));
}

type Trace = Record<string, unknown>;

/** Whether a trace has at least one point to draw. */
export function drawsPoints(trace: Data): boolean {
  const { x, y } = trace as { x?: unknown[]; y?: unknown[] };
  return !!y?.some((v, i) => v != null && (!x || x[i] != null));
}

/** Values of an axis that holds names, in the order drawn; null for a numeric axis. */
function namesOn(data: Data[], axis: 'x' | 'y'): string[] | null {
  const values = new Set(data.flatMap(t => ((t as Trace)[axis] as unknown[] | undefined) ?? []).filter(v => v != null));
  if (![...values].some(v => typeof v === 'string' && (v === '' || isNaN(Number(v))))) return null;
  return [...values].map(String);
}

export interface Panel {
  label: string;
  short: string;
  detail?: string;
  data: Data[];
  /** With `ownX`: the panel's X values in drawing order, if not that of its traces. */
  order?: string[];
  /** Shapes of this panel, in terms of the axes `x` and `y`; `y domain` is the panel's height. */
  shapes?: Partial<Shape>[];
}

export interface PanelOptions {
  /** Every panel has its own samples along X, named on hover only. Otherwise the X axis is shared. */
  ownX?: boolean;
  /** Every panel has its own Y range, with tick labels. Names on the Y axis stay shared. */
  freeY?: boolean;
  /** Room between a panel and its title (px). */
  titleGap?: number;
}

/**
 * Put the traces of each panel on axes of their own, in a grid. `whole` is the
 * same plot without facets: its layout and the order of its categories and
 * legend entries are used for every panel.
 */
export function arrangePanels(
  whole: { data: Data[]; layout: Partial<Layout> },
  panels: Panel[],
  { ownX = false, freeY = false, titleGap = 0 }: PanelOptions = {}
): { data: Data[]; layout: Partial<Layout>; height: number } {
  const n = panels.length;
  const nCols = n <= 3 ? n : n === 4 ? 2 : n <= 9 ? 3 : 4;
  const nRows = Math.ceil(n / nCols);

  const margin = { ...whole.layout.margin };
  const titleHeight = TITLE_LINE * (panels.some(p => p.detail) ? 2 : 1) + 8 + titleGap;
  margin.t = Math.max(margin.t ?? 0, 0) + titleHeight;
  const gapPx = titleHeight + 14;
  const plotHeight = nRows * PANEL_HEIGHT + (nRows - 1) * gapPx;
  const gapY = gapPx / plotHeight;
  const h = (1 - gapY * (nRows - 1)) / nRows;

  const base: Record<'x' | 'y', Partial<LayoutAxis>> = { x: { ...whole.layout.xaxis }, y: { ...whole.layout.yaxis } };
  for (const axis of ['x', 'y'] as const) {
    const ax = base[axis];
    if (axis === 'x' && ownX) continue;
    const names = ax.type === 'category' || !ax.type ? namesOn(whole.data, axis) : null;
    if (!names && ax.type !== 'category') {
      // Panels with fixed category positions on the other axis need this spelled out.
      ax.autorange ??= true;
      continue;
    }
    // Every panel keeps a place for every category, also for those it lacks.
    const all = names ?? [...new Set(whole.data.flatMap(t => ((t as Trace)[axis] as unknown[] | undefined) ?? []).map(String))];
    Object.assign(ax, { type: 'category', categoryorder: 'array', categoryarray: all });
    ax.range = ax.autorange === 'reversed' ? [all.length - 0.5, -0.5] : [-0.5, all.length - 0.5];
    delete ax.autorange;
  }

  const ownY = freeY && base.y.type !== 'category';
  // Panels with their own Y range need room for tick labels between the columns.
  const gapX = ownY ? 0.07 : 0.03;
  const w = (1 - gapX * (nCols - 1)) / nCols;

  const layout = { ...whole.layout, margin } as Record<string, unknown>;
  delete layout.xaxis;
  delete layout.yaxis;
  const max = TITLE_CHARS[nCols];
  const annotations: Partial<Annotations>[] = [];
  const shapes: Partial<Shape>[] = [];
  const data: Data[] = [];
  const legendOrder = whole.data.map(t => (t as Trace).name).filter(Boolean);
  const inLegend = new Set<unknown>();
  let hasColorbar = false;
  const isBox = (t: Data) => ['box', 'violin'].includes(String((t as Trace).type));
  // Coloured by the panel variable, each panel holds one group: centre it instead of
  // keeping a place beside it for the groups of the other panels.
  const oneGroup = panels.every(p => p.data.filter(isBox).length <= 1);

  panels.forEach((panel, i) => {
    const col = i % nCols, row = Math.floor(i / nCols);
    const id = i === 0 ? '' : String(i + 1);
    const left = col * (w + gapX), top = 1 - row * (h + gapY);
    // Tick labels and titles only at the outer edge of the grid.
    const bottom = i + nCols >= n;
    const outer = (ax: Partial<LayoutAxis>, show: boolean) =>
      show ? { ...ax, automargin: true } : { ...ax, showticklabels: false, title: undefined };
    layout[`xaxis${id}`] = {
      ...outer(base.x, bottom), domain: [left, left + w], anchor: `y${id}`,
      ...(ownX
        ? { type: 'category', categoryorder: 'array', categoryarray: panel.order ?? namesOn(panel.data, 'x') ?? [], showticklabels: false, ticks: '', showgrid: false }
        : id ? { matches: 'x' } : {})
    };
    for (const s of panel.shapes ?? []) {
      shapes.push({ ...s, xref: String(s.xref ?? 'x').replace(/^x/, `x${id}`), yref: String(s.yref ?? 'y').replace(/^y/, `y${id}`) } as Partial<Shape>);
    }
    layout[`yaxis${id}`] = {
      ...(ownY && col > 0 ? { ...base.y, title: undefined } : outer(base.y, col === 0)),
      domain: [top - h, top], anchor: `x${id}`, ...(id && !ownY ? { matches: 'y' } : {})
    };

    const title = panels.every(q => q.label.length <= max) ? panel.label : panel.short;
    annotations.push({
      xref: 'paper', yref: 'paper', x: left, y: top, xanchor: 'left', yanchor: 'bottom', yshift: titleGap, align: 'left', showarrow: false,
      text: `<b>${title.length > max ? title.slice(0, max - 1) + '…' : title}</b>${panel.detail ? `<br>${panel.detail}` : ''}`,
      hovertext: panel.label
    });

    for (const t of panel.data) {
      const trace = { ...(t as Trace), xaxis: `x${id}`, yaxis: `y${id}` } as Trace;
      if (oneGroup && isBox(t)) trace.offsetgroup = 'panel';
      // One legend entry per name; it switches that group in every panel.
      if (trace.name && layout.showlegend && trace.showlegend !== false) {
        trace.legendgroup = trace.name;
        trace.legendrank = 1000 + legendOrder.indexOf(trace.name);
        trace.showlegend = !inLegend.has(trace.name);
        inLegend.add(trace.name);
      }
      const marker = trace.marker as Trace | undefined;
      if (marker?.showscale) {
        if (hasColorbar) trace.marker = { ...marker, showscale: false };
        hasColorbar = true;
      }
      data.push(trace as Data);
    }
  });

  layout.annotations = annotations;
  layout.shapes = shapes;
  return { data, layout: layout as Partial<Layout>, height: plotHeight + margin.t + (margin.b ?? 0) };
}

/** A chart, split into panels or not. */
export interface FacetedChart {
  data: Data[];
  layout: Partial<Layout>;
  /** Height that suits the number of panels; unset for a single plot. */
  height?: number;
  /** Why it cannot be split; the chart is then drawn whole. */
  note?: string;
}

/**
 * Split a finished chart into panels. `build` draws the part of the chart for
 * some rows, with the colours and names of the whole chart.
 */
export function facetChart<R extends Row>(
  whole: { data: Data[]; layout: Partial<Layout> },
  rows: R[],
  variables: { key: string; label: string }[],
  build: (rows: R[]) => Pick<Panel, 'data' | 'shapes' | 'order'>,
  options?: PanelOptions
): FacetedChart {
  if (variables.length === 0 || whole.data.length === 0) return whole;
  const facets = splitFacets(rows, variables);
  if (facets.length > MAX_PANELS) return { ...whole, note: tooManyPanels(variables, facets.length) };
  const panels = facets
    .map(f => ({ label: f.label, short: f.short, ...build(f.rows as R[]) }))
    .map(p => ({ ...p, data: p.data.filter(drawsPoints) }))
    .filter(p => p.data.length > 0);
  return panels.length > 0 ? arrangePanels(whole, panels, options) : whole;
}

export const tooManyPanels = (variables: { label: string }[], n: number): string =>
  `Splitting by ${variables.map(v => v.label).join(' and ')} gives ${n} panels; at most ${MAX_PANELS} can be shown. Pick variables with fewer values, or filter samples.`;

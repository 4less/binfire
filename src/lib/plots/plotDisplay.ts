/**
 * Per-block display options that apply to every Plotly chart in the block:
 * where the legend sits and where Plotly's own toolbar (the "modebar") goes.
 *
 * PlotBlockView publishes them through context; PlotlyChart applies them on top
 * of whatever layout the individual plot component built, so every plot type
 * gets the options without each one having to implement them.
 */
import { getContext, setContext } from 'svelte';
import type { Layout, Config, Data } from 'plotly.js';
import type { LegendPos, ModebarPos, PlotExportSettings, PlotStyle } from '../types.js';
import { CATEGORICAL_PALETTE, PALETTES } from '../plotTheme.js';

export interface PlotDisplay {
  /** undefined = keep the plot's own legend placement. */
  legendPos?: LegendPos;
  /** undefined = Plotly default (top right, on hover). */
  modebarPos?: ModebarPos;
  /** Appearance overrides; undefined = none. */
  style?: PlotStyle;
  /** What the block is called, used as the file name of an exported plot. */
  name?: string;
  /** The block the chart is in, so that the block's export button finds it. */
  blockId?: string;
  /** How the block's plots were last exported, and where a new export is noted. */
  exports?: Record<number, PlotExportSettings>;
  onExport?: (index: number, settings: PlotExportSettings) => void;
}

const PLOT_DISPLAY = Symbol('plot-display');

export function setPlotDisplayCtx(get: () => PlotDisplay): void {
  setContext(PLOT_DISPLAY, { get });
}

/** Must be called during component init; read `.get()` inside a `$derived`. */
export function getPlotDisplayCtx(): { get(): PlotDisplay } | undefined {
  return getContext(PLOT_DISPLAY) as { get(): PlotDisplay } | undefined;
}

/** Reposition (or hide) the legend. Leaves charts that show no legend alone. */
export function applyLegendPos(layout: Partial<Layout>, pos: LegendPos | undefined): Partial<Layout> {
  if (!pos || layout.showlegend === false) return layout;
  if (pos === 'hidden') return { ...layout, showlegend: false };

  const margin = { ...layout.margin };
  let legend: Record<string, unknown>;
  if (pos === 'right') {
    legend = { orientation: 'v', xref: 'paper', x: 1.02, xanchor: 'left', yref: 'paper', y: 1, yanchor: 'top' };
  } else {
    // Anchored to the chart container (not the plot area), so Plotly reserves
    // room for it and it clears rotated tick labels and axis titles.
    legend = {
      orientation: 'h', xref: 'paper', x: 0.5, xanchor: 'center',
      yref: 'container', y: pos === 'bottom' ? 0 : 1, yanchor: pos === 'bottom' ? 'bottom' : 'top'
    };
    // A wide right margin was only there to hold a side legend.
    const hasRightAxis = !!(layout as Record<string, unknown>).yaxis2;
    if (!hasRightAxis && (margin.r ?? 0) > 30) margin.r = 30;
  }
  return { ...layout, margin, legend: { ...layout.legend, ...legend } as Layout['legend'] };
}

/** Toolbar visibility for a given position (placement itself is CSS, see app.css). */
export function modebarConfig(pos: ModebarPos | undefined): Partial<Config> {
  if (pos === 'hidden') return { displayModeBar: false };
  // Outside the plot there is nothing to obstruct, so keep it always visible.
  if (pos === 'above') return { displayModeBar: true };
  return {};
}

// ─── Appearance (PlotStyle) ───────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);

/** True when the style sets nothing, so charts can skip the extra work. */
export function isEmptyStyle(style: PlotStyle | undefined): boolean {
  return !style || Object.values(style).every(v => v === undefined || v === null || v === '');
}

const truncate = (s: string, max: number) => (s.length > max ? s.slice(0, Math.max(1, max - 1)).trimEnd() + '…' : s);

/** Distinct string x values of the traces drawn on an x axis, or null if it isn't categorical text. */
function categoriesOnXAxis(data: Data[], axisKey: string): string[] | null {
  const ref = axisKey === 'xaxis' ? 'x' : 'x' + axisKey.slice(5);
  const seen = new Set<string>();
  for (const t of data as Obj[]) {
    if (((t.xaxis as string | undefined) ?? 'x') !== ref) continue;
    const x = t.x;
    if (!Array.isArray(x)) continue;
    for (const v of x) {
      if (typeof v !== 'string') return null;
      seen.add(v);
    }
  }
  return seen.size > 0 ? [...seen] : null;
}

/** Apply the block's appearance settings to a finished layout. */
export function applyStyleToLayout(layout: Partial<Layout>, data: Data[], style: PlotStyle | undefined): Partial<Layout> {
  if (isEmptyStyle(style)) return layout;
  const st = style!;
  const out = { ...layout } as Obj;

  if (st.fontSize) {
    out.font = { ...(out.font as Obj), size: st.fontSize };
    out.legend = { ...(out.legend as Obj), font: { ...((out.legend as Obj)?.font as Obj), size: st.fontSize } };
  }

  // The primary axes may be absent from the layout (Plotly defaults); make sure
  // they exist so the settings below have something to land on.
  const axisKeys = new Set(Object.keys(out).filter(k => /^[xy]axis\d*$/.test(k)));
  axisKeys.add('xaxis');
  axisKeys.add('yaxis');
  const panels = axisKeys.has('xaxis2');

  for (const key of axisKeys) {
    const ax = { ...(out[key] as Obj) };
    const isX = key.startsWith('x');
    if (st.fontSize) {
      ax.tickfont = { ...(ax.tickfont as Obj), size: st.fontSize };
      const title = isObj(ax.title) ? ax.title : ax.title ? { text: ax.title } : {};
      ax.title = { ...title, font: { ...(title.font as Obj), size: st.fontSize + 1 } };
    }
    if (st.showGrid !== undefined) ax.showgrid = st.showGrid;
    if (isX) {
      if (st.xTickAngle !== undefined) ax.tickangle = st.xTickAngle;
      if (st.hideXLabels) ax.showticklabels = false;
      else if (st.labelMax && st.labelMax > 0) {
        const cats = categoriesOnXAxis(data, key);
        if (cats && cats.some(c => c.length > st.labelMax!)) {
          ax.tickmode = 'array';
          ax.tickvals = cats;
          ax.ticktext = cats.map(c => truncate(c, st.labelMax!));
        }
      }
      if (st.xTickAngle !== undefined || st.fontSize || st.labelMax) ax.automargin = true;
    }
    // In a plot split into panels, the titles at the edge of the grid are replaced.
    const primary = panels ? isObj(ax.title) && !!ax.title.text : key === 'xaxis' || key === 'yaxis';
    const titleText = primary ? (isX ? st.xTitle : st.yTitle) : undefined;
    if (titleText) {
      const title = isObj(ax.title) ? ax.title : {};
      ax.title = { ...title, text: titleText };
      if (!isX) ax.automargin = true;
    }
    out[key] = ax;
  }
  return out as Partial<Layout>;
}

// Palette swap: the plot components colour with CATEGORICAL_PALETTE (optionally
// with a 2-digit alpha suffix); map each of those to the chosen palette by index.
const COLOR_KEYS = new Set(['color', 'fillcolor', 'outliercolor', 'colors']);

function paletteMapper(palette: string | undefined): ((c: string) => string) | null {
  const target = palette && palette !== 'default' ? PALETTES[palette]?.colors : undefined;
  if (!target) return null;
  const index = new Map(CATEGORICAL_PALETTE.map((c, i) => [c.toLowerCase(), i] as const));
  return (c: string) => {
    if (c[0] !== '#' || (c.length !== 7 && c.length !== 9)) return c;
    const i = index.get(c.slice(0, 7).toLowerCase());
    return i === undefined ? c : target[i % target.length] + c.slice(7);
  };
}

function recolor(node: Obj, map: (c: string) => string): Obj {
  let out: Obj | null = null;
  for (const [k, v] of Object.entries(node)) {
    let next = v;
    if (COLOR_KEYS.has(k)) {
      if (typeof v === 'string') next = map(v);
      else if (Array.isArray(v) && typeof v[0] === 'string') next = v.map(c => (typeof c === 'string' ? map(c) : c));
    } else if (isObj(v)) {
      next = recolor(v, map);
    }
    if (next !== v) (out ??= { ...node })[k] = next;
  }
  return out ?? node;
}

/** Apply the palette and label truncation (legend entries) to the traces. */
export function applyStyleToData(data: Data[], style: PlotStyle | undefined): Data[] {
  if (isEmptyStyle(style)) return data;
  const st = style!;
  const map = paletteMapper(st.palette);
  const max = st.labelMax && st.labelMax > 0 ? st.labelMax : 0;
  if (!map && !max) return data;
  return (data as Obj[]).map(trace => {
    let t = map ? recolor(trace, map) : trace;
    if (max && typeof t.name === 'string' && t.name.length > max) t = { ...t, name: truncate(t.name, max) };
    return t;
  }) as Data[];
}

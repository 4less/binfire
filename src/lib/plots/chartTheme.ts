/**
 * Adapts finished Plotly figures to the light theme and to PDF text sizes.
 *
 * Plot components draw with the dark colours of plotTheme.ts. For the light
 * theme every one of those colours is replaced here, in one place, so the
 * components (and the palettes chosen per plot) need no second version.
 */
import { tick } from 'svelte';
import type { Data, Layout } from 'plotly.js';
import { CATEGORICAL_PALETTE, COLORS } from '../plotTheme.js';

/** Counterparts of CATEGORICAL_PALETTE that stand out on white, in the same order. */
const LIGHT_PALETTE = [
  '#00838f', '#8256d0', '#607d8b', '#8fd0d9', '#c3a9ee', '#26b3c7',
  '#b0bec5', '#455a64', '#3f7cac', '#b05cc0', '#00474f', '#4b2a8c'
];

const LIGHT = new Map<string, string>([
  [COLORS.surface, '#ffffff'],
  [COLORS.surfaceContainer, '#ffffff'],
  [COLORS.surfaceContainerLow, '#f7f9fa'],
  [COLORS.surfaceContainerLowest, '#ffffff'],
  [COLORS.surfaceContainerHigh, '#f0f3f4'],
  [COLORS.surfaceBright, '#ffffff'],
  [COLORS.onSurface, '#1b1f21'],
  [COLORS.onSurfaceVariant, '#4a5558'],
  [COLORS.outline, '#70797b'],
  [COLORS.outlineVariant, '#8f9a9d'],
  [COLORS.error, '#c62828'],
  // The palest shades of the greyscale palette.
  ['#f0f0f0', '#1f1f1f'],
  ['#d9d9d9', '#404040'],
  ...CATEGORICAL_PALETTE.map((c, i) => [c, LIGHT_PALETTE[i]] as [string, string])
]);

/** A colour's light counterpart, keeping a 2-digit alpha suffix. Unknown colours stay. */
function lightColor(c: string): string {
  const hit = LIGHT.get(c.slice(0, 7).toLowerCase());
  return hit ? hit + c.slice(7) : c;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
const isHex = (v: unknown): v is string => typeof v === 'string' && v[0] === '#' && (v.length === 7 || v.length === 9);

/** Copy with every colour replaced. Parts without colours, such as data arrays, are shared, not copied. */
function recolor<T>(node: T): T {
  if (isHex(node)) return lightColor(node) as T;
  if (Array.isArray(node)) {
    // Data arrays hold plain values; only lists of colours, objects or [position, colour] pairs matter.
    const first = node.find(v => v !== null && v !== undefined);
    if (!isHex(first) && !isObj(first) && !(Array.isArray(first) && isHex(first[1]))) return node;
    return node.map(recolor) as T;
  }
  if (!isObj(node)) return node;
  let out: Obj | null = null;
  for (const [k, v] of Object.entries(node)) {
    // Text such as sample names is never a colour.
    if (k === 'text' || k === 'name' || k === 'customdata' || k === 'x' || k === 'y') continue;
    const next = recolor(v);
    if (next !== v) (out ??= { ...node })[k] = next;
  }
  return (out ?? node) as T;
}

/** Copy with every font size multiplied. */
function scaleFonts<T>(node: T, factor: number): T {
  if (Array.isArray(node)) return isObj(node[0]) ? (node.map(v => scaleFonts(v, factor)) as T) : node;
  if (!isObj(node)) return node;
  let out: Obj | null = null;
  for (const [k, v] of Object.entries(node)) {
    let next: unknown = scaleFonts(v, factor);
    if (/font$/.test(k) && isObj(next) && typeof next.size === 'number') next = { ...next, size: next.size * factor };
    if (next !== v) (out ??= { ...node })[k] = next;
  }
  return (out ?? node) as T;
}

export function themeData(data: Data[], light: boolean, fontScale: number): Data[] {
  const colored = light ? recolor(data) : data;
  return fontScale === 1 ? colored : scaleFonts(colored, fontScale);
}

export function themeLayout(layout: Partial<Layout>, light: boolean, fontScale: number, onPaper = false): Partial<Layout> {
  let colored = light ? recolor(layout) : layout;
  // On paper a chart stands on the page itself, not on a card.
  if (onPaper) colored = { ...colored, paper_bgcolor: 'rgba(0,0,0,0)' };
  if (fontScale === 1) return colored;
  const out = scaleFonts(colored, fontScale) as Obj;
  // Larger labels need more room around the plot.
  if (isObj(out.margin)) {
    out.margin = Object.fromEntries(Object.entries(out.margin).map(([k, v]) => [k, typeof v === 'number' ? v * fontScale : v]));
  }
  for (const k of Object.keys(out)) if (/^[xy]axis\d*$/.test(k)) out[k] = { ...(out[k] as Obj), automargin: true };
  return out as Partial<Layout>;
}

// ─── Waiting for charts ───────────────────────────────────────────────────────

const pending = new Set<Promise<unknown>>();

export function trackRender(render: Promise<unknown>): void {
  const done = render.catch(() => undefined).finally(() => pending.delete(done));
  pending.add(done);
}

/** Resolves once everything tracked so far has finished, and the charts drawn from it too. */
export async function rendersSettled(): Promise<void> {
  while (pending.size > 0) {
    await Promise.all(pending);
    await tick();
  }
}

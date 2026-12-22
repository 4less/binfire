/**
 * Export of a single plot as a file. A chart asks for it from its toolbar; the window
 * (ExportPlotDialog.svelte) is shown once for the whole page.
 */
import type { Data, Layout } from 'plotly.js';
import type { PlotExportSettings } from '../types.js';
import { SvelteMap } from 'svelte/reactivity';
import { untrack } from 'svelte';
import { COLORS } from '../plotTheme.js';

export type ExportFormat = 'svg' | 'pdf' | 'png' | 'jpg';
export const EXPORT_FORMATS: { value: ExportFormat; label: string; vector: boolean }[] = [
  { value: 'svg', label: 'SVG (vector)', vector: true },
  { value: 'pdf', label: 'PDF (vector)', vector: true },
  { value: 'png', label: 'PNG', vector: false },
  { value: 'jpg', label: 'JPG', vector: false }
];

export interface Figure { data: Data[]; layout: Partial<Layout> }

export interface ExportRequest {
  /** Becomes the file name. */
  name: string;
  /** Size of the plot on screen, the starting point for the dimensions. */
  width: number;
  height: number;
  /** The figure in light or dark colours, with every font size multiplied. */
  build: (light: boolean, fontScale: number) => Figure;
  /** How this plot was exported the last time, if it was. */
  last?: PlotExportSettings;
  /** Notes the settings of a finished export for the next time. */
  remember?: (settings: PlotExportSettings) => void;
}

export interface ExportOptions {
  format: ExportFormat;
  /** Size of the file's picture in pixels. */
  width: number;
  height: number;
  /**
   * How large everything in the plot is drawn: text, points, lines and margins.
   * The size of the picture stays; at 2 the plot has half as much room in each direction.
   */
  scale: number;
  /** null = the plot's own margin on that side. */
  margin: { l: number | null; r: number | null; t: number | null; b: number | null };
  transparent: boolean;
  light: boolean;
}

/** Makes the request for a chart as it is drawn right now. */
export type ChartExport = () => ExportRequest;

/**
 * The plot in the export window, if any; `charts` are all charts of its block,
 * so that the window can switch between them.
 */
export const plotExport = $state<{ request: ExportRequest | null; charts: ChartExport[]; index: number }>({ request: null, charts: [], index: 0 });

/** The charts each block shows at the moment, in the order they were drawn. */
const blockCharts = new SvelteMap<string, ChartExport[]>();

/** A chart announces itself for its block; the result takes it out again. */
export function registerChart(blockId: string, chart: ChartExport): () => void {
  // Called from an effect, which must not come to depend on the list it changes.
  untrack(() => blockCharts.set(blockId, [...(blockCharts.get(blockId) ?? []), chart]));
  return () => untrack(() => {
    const rest = (blockCharts.get(blockId) ?? []).filter(c => c !== chart);
    if (rest.length > 0) blockCharts.set(blockId, rest);
    else blockCharts.delete(blockId);
  });
}

export const chartsOfBlock = (blockId: string): ChartExport[] => blockCharts.get(blockId) ?? [];

/** Open the export window for one chart; `charts` are the others it can switch to. */
export function openPlotExport(chart: ChartExport, charts: ChartExport[] = [chart]): void {
  showChart(charts.includes(chart) ? charts : [chart], Math.max(0, charts.indexOf(chart)));
}

export function showChart(charts: ChartExport[], index: number): void {
  Object.assign(plotExport, { request: charts[index](), charts, index });
}

export function closePlotExport(): void {
  Object.assign(plotExport, { request: null, charts: [], index: 0 });
}

type PlotlyLib = typeof import('plotly.js');
let lib: PlotlyLib | null = null;
async function plotly(): Promise<PlotlyLib> {
  // @ts-ignore — plotly.js-dist-min has no TS type for default import
  lib ??= (await import('plotly.js-dist-min')) as PlotlyLib;
  return lib;
}

const svgText = (dataUrl: string) => decodeURIComponent(dataUrl.slice(dataUrl.indexOf(',') + 1));

const CLEAR = 'rgba(0,0,0,0)';
const isClear = (c: unknown) => typeof c !== 'string' || c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c);

/** The figure as it is written to the file: size, margins and background applied. */
export function exportFigure(fig: Figure, o: ExportOptions): Figure {
  const own = (fig.layout.margin ?? {}) as Record<string, number | undefined>;
  const margin = { ...own };
  for (const side of ['l', 'r', 't', 'b'] as const) if (o.margin[side] !== null) margin[side] = o.margin[side] as number;
  // JPG has no transparency.
  const solid = !o.transparent || o.format === 'jpg';
  const paper = !solid ? CLEAR : o.light ? '#ffffff' : isClear(fig.layout.paper_bgcolor) ? COLORS.surface : fig.layout.paper_bgcolor;
  const layout = { ...fig.layout, autosize: false, width: o.width / o.scale, height: o.height / o.scale, margin, paper_bgcolor: paper } as Partial<Layout>;
  if (!solid) layout.plot_bgcolor = CLEAR;
  return { data: fig.data, layout };
}

/** The figure as a data URL: an SVG drawing, or a PNG or JPG image. */
export async function figureImage(fig: Figure, o: ExportOptions, format: 'svg' | 'png' | 'jpeg'): Promise<string> {
  const P = await plotly();
  const f = exportFigure(fig, o);
  // The plot is laid out on a canvas `scale` times smaller and then enlarged to the full size.
  const w = o.width / o.scale;
  const h = o.height / o.scale;
  const url = await P.toImage({ data: f.data, layout: f.layout } as Parameters<PlotlyLib['toImage']>[0], {
    format, width: w, height: h, scale: format === 'svg' ? 1 : o.scale
  } as Parameters<PlotlyLib['toImage']>[1]);
  if (format !== 'svg') return url;
  return 'data:image/svg+xml,' + encodeURIComponent(resizeSvg(svgText(url), w, h, o.width, o.height));
}

/** The drawing enlarged to its full size: the root element gets the new size and keeps its coordinates. */
function resizeSvg(svg: string, w: number, h: number, width: number, height: number): string {
  return svg.replace(/<svg\b[^>]*>/, tag => {
    const bare = tag.replace(/\s(width|height|viewBox)="[^"]*"/g, '');
    return bare.replace(/^<svg/, `<svg width="${width}" height="${height}" viewBox="0 0 ${w} ${h}"`);
  });
}

/** A name that every file system takes. */
export function fileName(name: string, format: ExportFormat): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/\s+/g, '_').slice(0, 80) || 'binfire_plot';
  return `${base}.${format}`;
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}


const MIME: Record<ExportFormat, string> = { svg: 'image/svg+xml', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg' };

/** The figure as the content of a file in the chosen format. */
async function figureBlob(fig: Figure, o: ExportOptions): Promise<Blob> {
  if (o.format === 'png' || o.format === 'jpg') {
    return (await fetch(await figureImage(fig, o, o.format === 'png' ? 'png' : 'jpeg'))).blob();
  }
  const svg = svgText(await figureImage(fig, o, 'svg'));
  if (o.format === 'svg') return new Blob([svg], { type: MIME.svg });
  const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  // 1 px = 0.75 pt, so the page is as large as the plot.
  const w = o.width * 0.75;
  const h = o.height * 0.75;
  const pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: w > h ? 'landscape' : 'portrait' });
  const el = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  await pdf.svg(el, { x: 0, y: 0, width: w, height: h });
  return pdf.output('blob');
}

interface FileHandle { createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }
type Picker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle>;
const picker = (): Picker | undefined => (globalThis as { showSaveFilePicker?: Picker }).showSaveFilePicker;

/** Whether the browser can ask where to save (Chrome and Edge can, Firefox and Safari cannot). */
export const canPickDestination = (): boolean => typeof picker() === 'function';

/**
 * Write the figure to a file in the chosen format. Where the browser allows it, the user picks the
 * folder and name first; otherwise the file goes the way of every download. False = the user cancelled.
 */
export async function saveFigure(fig: Figure, o: ExportOptions, name: string): Promise<boolean> {
  const file = fileName(name, o.format);
  const pick = picker();
  if (!pick) {
    download(await figureBlob(fig, o), file);
    return true;
  }
  let handle: FileHandle;
  try {
    // Asked first, while the click still counts as the user's wish to save.
    handle = await pick({ suggestedName: file, types: [{ description: `${o.format.toUpperCase()} file`, accept: { [MIME[o.format]]: [`.${o.format}`] } }] });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return false;
    // A browser that refuses the dialog here still gets its file.
    download(await figureBlob(fig, o), file);
    return true;
  }
  const out = await handle.createWritable();
  await out.write(await figureBlob(fig, o));
  await out.close();
  return true;
}

/** Whether the browser can put a picture on the clipboard. */
export const canCopyImage = (): boolean => typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.clipboard?.write;

/**
 * Put the figure on the clipboard as a PNG picture, the one format that browsers copy and that
 * mail programs, slides and documents take when pasted.
 */
export async function copyFigure(fig: Figure, o: ExportOptions): Promise<void> {
  const png = figureImage(fig, { ...o, format: 'png' }, 'png').then(url => fetch(url)).then(r => r.blob());
  // Handed over as a promise, so that the clipboard is asked while the click still counts.
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

/** Whether the browser copies an SVG as a drawing (Chrome); otherwise only its code goes as text. */
export const canCopySvgPicture = (): boolean =>
  canCopyImage() && typeof (ClipboardItem as unknown as { supports?: (type: string) => boolean }).supports === 'function' &&
  (ClipboardItem as unknown as { supports: (type: string) => boolean }).supports('image/svg+xml');

/**
 * Put the figure on the clipboard as SVG: always as its code in text form, which vector programs
 * turn into a drawing when pasted, and as a drawing too where the browser can do that.
 */
export async function copyFigureSvg(fig: Figure, o: ExportOptions): Promise<void> {
  const svg = figureImage(fig, { ...o, format: 'svg' }, 'svg').then(svgText);
  if (!canCopyImage()) {
    await navigator.clipboard.writeText(await svg);
    return;
  }
  const item: Record<string, Promise<Blob>> = { 'text/plain': svg.then(t => new Blob([t], { type: 'text/plain' })) };
  if (canCopySvgPicture()) item['image/svg+xml'] = svg.then(t => new Blob([t], { type: 'image/svg+xml' }));
  await navigator.clipboard.write([new ClipboardItem(item)]);
}

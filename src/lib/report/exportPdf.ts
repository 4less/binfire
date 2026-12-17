/**
 * Export the report as a PDF through the browser's print pipeline.
 *
 * Printing (rather than rasterising the page into a PDF library) keeps the
 * Plotly charts as vector graphics and the text selectable. The print layout
 * lives in app.css under `html.printing`: it hides the app chrome and editing
 * controls and pins the report to the printable width of the page.
 *
 * Plotly sizes each chart to its container in pixels, so the layout has to be
 * switched *before* the print snapshot is taken and every chart redrawn for it —
 * that is what this module does, then restores the screen layout afterwards.
 */
import { tick } from 'svelte';
import type { PdfOptions } from '$lib/types.js';
import { theme } from '$lib/theme.svelte.js';
import { rendersSettled } from '$lib/plots/chartTheme.js';

const PRINT_CLASS = 'printing';
const MM = 96 / 25.4;
/** Room a chart leaves on its page for the block's title and captions (px). */
const CHART_PAGE_RESERVE = 130;
/** Wide tables shrink to the page width, but not below this size. */
const MIN_TABLE_ZOOM = 0.4;

/** Page width × height in mm, portrait. */
export const PAPER_SIZES: Record<PdfOptions['paper'], { label: string; size: [number, number] }> = {
  a4: { label: 'A4', size: [210, 297] },
  a3: { label: 'A3', size: [297, 420] },
  letter: { label: 'US Letter', size: [215.9, 279.4] }
};

export const DEFAULT_PDF_OPTIONS: PdfOptions = {
  paper: 'a4', landscape: false, marginX: 12, marginY: 12,
  layout: 'continuous', spacing: 'normal', theme: 'light',
  textScale: 100, chartTextScale: 100, chartHeight: 100,
  title: null, details: true, pageNumbers: true
};

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/** Re-measure every rendered Plotly chart against its (new) container size. */
async function resizeCharts(): Promise<void> {
  const charts = Array.from(document.querySelectorAll<HTMLElement>('.js-plotly-plot'));
  if (charts.length === 0) return;
  // @ts-ignore — plotly.js-dist-min has no TS type for default import
  const Plotly = (await import('plotly.js-dist-min')) as typeof import('plotly.js');
  await Promise.all(charts.map(el => Promise.resolve(Plotly.Plots.resize(el)).catch(() => undefined)));
}

/** Shrink tables that are wider than their block; on paper nobody can scroll. */
function fitTables(): HTMLElement[] {
  const shrunk: HTMLElement[] = [];
  for (const table of document.querySelectorAll<HTMLElement>('.report-canvas table')) {
    const available = table.parentElement?.clientWidth ?? 0;
    if (available > 0 && table.offsetWidth > available + 1) {
      table.style.setProperty('zoom', String(Math.max(MIN_TABLE_ZOOM, available / table.offsetWidth)));
      shrunk.push(table);
    }
  }
  return shrunk;
}

/**
 * Keep headings and text on the page of the plot below them. Chrome does this by
 * style sheet; Firefox cannot, so there the text is moved into the (unbreakable)
 * plot block while printing. Returns how to undo it.
 */
function keepTextWithPlots(): () => void {
  const undo: (() => void)[] = [];
  let texts: HTMLElement[] = [];
  let firstPlot = true;
  for (const row of document.querySelectorAll<HTMLElement>('.report-canvas > .block-row')) {
    if (row.dataset.kind === 'text') { texts.push(row); continue; }
    const card = row.querySelector<HTMLElement>('.module-card');
    if (card && row.offsetHeight > 0) {
      const first = card.firstChild;
      if (firstPlot && texts.length > 0) {
        // Stays on the first page, below the report title.
        row.style.breakBefore = 'auto';
        undo.push(() => row.style.removeProperty('break-before'));
      }
      firstPlot = false;
      for (const text of texts) {
        const parent = text.parentNode!, next = text.nextSibling;
        undo.push(() => parent.insertBefore(text, next));
        card.insertBefore(text, first);
      }
    }
    texts = [];
  }
  return () => { for (const step of undo.reverse()) step(); };
}

/** Whether the browser lets a page define its own margin text (Chrome and Edge do). */
export const hasMarginText = (): boolean => typeof window !== 'undefined' && 'CSSMarginRule' in window;

/**
 * Paper size, margins and page numbers can only be set in a style sheet.
 *
 * Browsers print the address, date and document title into the page margins
 * unless told otherwise. Chrome leaves them out when the page fills every margin
 * box itself. Firefox leaves them out only where they do not fit, so there the
 * page gets no margin and the report repeats a padding on every page instead.
 */
function pageRule(o: PdfOptions, width: number, height: number): string {
  const [paper, ink] = o.theme === 'light' ? ['#ffffff', '#4a5558'] : ['#121416', '#bec8c9'];
  const size = `size: ${width}mm ${height}mm; background: ${paper};`;
  if (!hasMarginText()) {
    return `@page { ${size} margin: 0; }
      html.printing .report-main { padding: ${o.marginY}mm ${o.marginX}mm !important; -webkit-box-decoration-break: clone; box-decoration-break: clone; }`;
  }
  const empty = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center'].map(b => `@${b} { content: ''; }`).join(' ');
  const numbers = `@bottom-right { content: ${o.pageNumbers ? 'counter(page) " / " counter(pages)' : "''"}; font: 8pt Inter, sans-serif; color: ${ink}; }`;
  // The margins are painted too, so a dark report has no white frame.
  return `@page { ${size} margin: ${o.marginY}mm ${o.marginX}mm; ${empty} ${numbers} }`;
}

let exporting = false;

/**
 * Open the print dialog with the report laid out for PDF.
 * `baseName` becomes the suggested file name (the document title while printing).
 */
export async function exportReportPdf(baseName: string, options: PdfOptions, title: string): Promise<void> {
  if (exporting || typeof window === 'undefined') return;
  exporting = true;

  const [short, long] = PAPER_SIZES[options.paper].size;
  const [width, height] = options.landscape ? [long, short] : [short, long];
  const zoom = options.textScale / 100;

  const root = document.documentElement;
  const previousTitle = document.title;
  const pageStyle = document.createElement('style');
  pageStyle.textContent = pageRule(options, width, height);
  let shrunk: HTMLElement[] = [];
  let separateTexts = () => {};
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    window.removeEventListener('afterprint', restore);
    root.classList.remove(PRINT_CLASS);
    delete root.dataset.pdfLayout;
    separateTexts();
    for (const t of shrunk) t.style.removeProperty('zoom');
    pageStyle.remove();
    theme.setPrint(null);
    document.title = previousTitle;
    exporting = false;
    // Charts follow the container back via their ResizeObserver; nudge them in
    // case the observer callback is throttled while the tab regains focus.
    void tick().then(rendersSettled).then(nextFrame).then(resizeCharts);
  };

  try {
    (document.activeElement as HTMLElement | null)?.blur?.();
    document.head.append(pageStyle);
    root.style.setProperty('--pdf-width', `${width - 2 * options.marginX}mm`);
    root.style.setProperty('--pdf-zoom', String(zoom));
    root.dataset.pdfLayout = options.layout;
    root.classList.add(PRINT_CLASS);
    document.title = baseName;
    // Text is enlarged by zooming the report, charts included; undo that for the
    // charts so that their size and text follow their own settings.
    theme.setPrint({
      theme: options.theme,
      title,
      details: options.details,
      chartFont: options.chartTextScale / 100 / zoom,
      chartHeight: options.chartHeight / 100 / zoom,
      maxChartHeight: Math.max(150, (height - 2 * options.marginY) * MM / zoom - CHART_PAGE_RESERVE)
    });
    await tick();
    await rendersSettled();
    await nextFrame();
    if (!hasMarginText() && options.layout !== 'columns') separateTexts = keepTextWithPlots();
    shrunk = fitTables();
    await resizeCharts();
    await nextFrame();
    window.addEventListener('afterprint', restore);
    const opened = performance.now();
    window.print();
    // Chromium/Firefox block in print() until the dialog closes, so we can
    // restore straight away. Where print() returns immediately (Safari) the
    // dialog is still open: wait for `afterprint`, with a long safety net.
    setTimeout(restore, performance.now() - opened > 500 ? 0 : 5 * 60 * 1000);
  } catch (err) {
    restore();
    throw err;
  }
}

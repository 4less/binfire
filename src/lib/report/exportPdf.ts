/**
 * Export the report as a PDF through the browser's print pipeline.
 *
 * Printing (rather than rasterising the page into a PDF library) keeps the
 * Plotly charts as vector graphics and the text selectable. The print layout
 * lives in app.css under `html.printing`: it hides the app chrome and editing
 * controls and pins the report to the printable width of an A4 page.
 *
 * Plotly sizes each chart to its container in pixels, so the layout has to be
 * switched *before* the print snapshot is taken and every chart re-measured —
 * that is what this module does, then restores the screen layout afterwards.
 */

const PRINT_CLASS = 'printing';

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/** Re-measure every rendered Plotly chart against its (new) container size. */
async function resizeCharts(): Promise<void> {
  const charts = Array.from(document.querySelectorAll<HTMLElement>('.js-plotly-plot'));
  if (charts.length === 0) return;
  // @ts-ignore — plotly.js-dist-min has no TS type for default import
  const Plotly = (await import('plotly.js-dist-min')) as typeof import('plotly.js');
  await Promise.all(charts.map(el => Promise.resolve(Plotly.Plots.resize(el)).catch(() => undefined)));
}

let exporting = false;

/**
 * Open the print dialog with the report laid out for PDF.
 * `baseName` becomes the suggested file name (the document title while printing).
 */
export async function exportReportPdf(baseName: string): Promise<void> {
  if (exporting || typeof window === 'undefined') return;
  exporting = true;

  const root = document.documentElement;
  const previousTitle = document.title;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    window.removeEventListener('afterprint', restore);
    root.classList.remove(PRINT_CLASS);
    document.title = previousTitle;
    exporting = false;
    // Charts follow the container back via their ResizeObserver; nudge them in
    // case the observer callback is throttled while the tab regains focus.
    void nextFrame().then(resizeCharts);
  };

  try {
    (document.activeElement as HTMLElement | null)?.blur?.();
    root.classList.add(PRINT_CLASS);
    document.title = baseName;
    await nextFrame();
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

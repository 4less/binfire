/**
 * Light / dark appearance, plus the temporary look of the report while it is
 * exported as PDF. The colours themselves are CSS variables (app.css, by
 * `data-theme` on <html>); charts translate theirs in plots/chartTheme.ts.
 */
export type Theme = 'dark' | 'light';

/** How charts are drawn while a PDF is being made. */
export interface PrintView {
  theme: Theme;
  /** Report title; empty = none. */
  title: string;
  /** Show sample counts, file name and date. */
  details: boolean;
  /** Factor on chart text. */
  chartFont: number;
  /** Factor on chart heights, and the tallest a chart may get (px). */
  chartHeight: number;
  maxChartHeight: number;
}

/** Also read by the inline script in app.html, which sets the theme before the first paint. */
const STORAGE_KEY = 'binfire-theme';

class ThemeState {
  /** Theme chosen for the screen. */
  screen = $state<Theme>('dark');
  /** Set only during a PDF export. */
  print = $state<PrintView | null>(null);

  constructor() {
    if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light') this.screen = 'light';
  }

  get current(): Theme {
    return this.print?.theme ?? this.screen;
  }

  toggle() {
    this.screen = this.screen === 'dark' ? 'light' : 'dark';
    this.apply();
    try { localStorage.setItem(STORAGE_KEY, this.screen); } catch { /* storage blocked: lasts until reload */ }
  }

  setPrint(view: PrintView | null) {
    this.print = view;
    this.apply();
  }

  private apply() {
    document.documentElement.dataset.theme = this.current;
  }
}

export const theme = new ThemeState();

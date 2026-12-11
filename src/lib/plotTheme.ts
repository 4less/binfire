/**
 * Plotly dark theme matching the binfire design system.
 * Import and spread into every Plotly layout object.
 */
import type { Layout, Config } from 'plotly.js';

// Design system colors
export const COLORS = {
  primary: '#55d7ed',
  primaryContainer: '#005f6b',
  onPrimaryContainer: '#5bdcf2',
  secondary: '#bbc8d0',
  tertiary: '#d4bbff',
  tertiaryContainer: '#663fa9',
  surface: '#121416',
  surfaceDim: '#121416',
  surfaceContainer: '#1e2022',
  surfaceContainerLow: '#1a1c1e',
  surfaceContainerHigh: '#282a2c',
  surfaceContainerLowest: '#0c0e10',
  surfaceBright: '#38393c',
  onSurface: '#e2e2e5',
  onSurfaceVariant: '#bec8c9',
  outline: '#889393',
  outlineVariant: '#3f4949',
  error: '#ffb4ab'
};

/**
 * Categorical color palette for plot traces.
 * Avoids red/green stoplight — uses the teal/purple spectrum.
 */
export const CATEGORICAL_PALETTE = [
  '#55d7ed', // primary (teal)
  '#d4bbff', // tertiary (purple)
  '#bbc8d0', // secondary (slate-blue)
  '#005f6b', // primary-container (deep teal)
  '#663fa9', // tertiary-container (deep purple)
  '#9eefff', // primary-fixed (light teal)
  '#aab7bf', // on-secondary-container
  '#8c9ea6', // muted blue-grey
  '#3c8ea6', // mid teal
  '#a06ec9', // mid purple
  '#5bdcf2', // on-primary-container
  '#d8c1ff', // on-tertiary-container
];

export const BASE_LAYOUT: Partial<Layout> = {
  paper_bgcolor: COLORS.surfaceContainer,
  plot_bgcolor: COLORS.surfaceContainerLow,
  font: {
    family: 'Inter, sans-serif',
    color: COLORS.onSurface,
    size: 12
  },
  title: {
    font: {
      family: 'Space Grotesk, sans-serif',
      color: COLORS.onSurface,
      size: 16
    }
  },
  xaxis: {
    gridcolor: COLORS.outlineVariant + '40',
    linecolor: COLORS.outlineVariant,
    tickcolor: COLORS.outlineVariant,
    tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
    title: { font: { color: COLORS.secondary, size: 12 } },
    zerolinecolor: COLORS.outlineVariant,
    zerolinewidth: 1
  },
  yaxis: {
    gridcolor: COLORS.outlineVariant + '40',
    linecolor: COLORS.outlineVariant,
    tickcolor: COLORS.outlineVariant,
    tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
    title: { font: { color: COLORS.secondary, size: 12 } },
    zerolinecolor: COLORS.outlineVariant,
    zerolinewidth: 1
  },
  legend: {
    bgcolor: COLORS.surfaceContainerHigh,
    bordercolor: COLORS.outlineVariant,
    borderwidth: 0,
    font: { color: COLORS.onSurfaceVariant, size: 11 }
  },
  hoverlabel: {
    bgcolor: COLORS.surfaceBright,
    bordercolor: COLORS.outlineVariant,
    font: { color: COLORS.onSurface, size: 12, family: 'Inter, sans-serif' }
  },
  margin: { l: 60, r: 20, t: 20, b: 60 }
};

export const BASE_CONFIG: Partial<Config> = {
  displaylogo: false,
  modeBarButtonsToRemove: ['sendDataToCloud', 'select2d', 'lasso2d'],
  toImageButtonOptions: {
    format: 'svg',
    filename: 'binfire_plot'
  },
  responsive: true
};

/** Create a marker color array cycling through the categorical palette */
export function categoricalColors(n: number): string[] {
  return Array.from({ length: n }, (_, i) => CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length]);
}

function mergeAxisTitle(
  base: Partial<Layout>['xaxis'],
  override: Partial<Layout>['xaxis']
): object {
  const baseTitle = (base?.title ?? {}) as object;
  const overTitle = (override?.title ?? {}) as object;
  return { ...baseTitle, ...overTitle };
}

/** Merge layout with base theme. Axis titles are deep-merged so text + font coexist. */
export function themedLayout(overrides: Partial<Layout> = {}): Partial<Layout> {
  return {
    ...BASE_LAYOUT,
    ...overrides,
    xaxis: {
      ...BASE_LAYOUT.xaxis,
      ...overrides.xaxis,
      title: mergeAxisTitle(BASE_LAYOUT.xaxis, overrides.xaxis)
    },
    yaxis: {
      ...BASE_LAYOUT.yaxis,
      ...overrides.yaxis,
      title: mergeAxisTitle(BASE_LAYOUT.yaxis, overrides.yaxis)
    },
    font: { ...BASE_LAYOUT.font, ...overrides.font },
    hoverlabel: { ...BASE_LAYOUT.hoverlabel, ...overrides.hoverlabel },
    legend: { ...BASE_LAYOUT.legend, ...overrides.legend },
    margin: { ...BASE_LAYOUT.margin, ...overrides.margin }
  };
}

/**
 * Alternative categorical palettes selectable per plot (Appearance → Colours).
 * `default` is the app palette the plot components draw with; the others are
 * swapped in afterwards by position, so group N keeps "the Nth colour".
 */
export const PALETTES: Record<string, { label: string; colors: string[] }> = {
  default: { label: 'binfire (teal / purple)', colors: CATEGORICAL_PALETTE },
  okabe: {
    label: 'Okabe–Ito (colour-blind safe)',
    colors: ['#56b4e9', '#e69f00', '#009e73', '#f0e442', '#cc79a7', '#d55e00', '#0072b2', '#bbbbbb']
  },
  tableau: {
    label: 'Tableau 10',
    colors: ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac']
  },
  set2: {
    label: 'Set 2 (soft)',
    colors: ['#66c2a5', '#fc8d62', '#8da0cb', '#e78ac3', '#a6d854', '#ffd92f', '#e5c494', '#b3b3b3']
  },
  bright: {
    label: 'Bright',
    colors: ['#4477aa', '#ee6677', '#228833', '#ccbb44', '#66ccee', '#aa3377', '#bbbbbb']
  },
  grey: {
    label: 'Greyscale',
    colors: ['#f0f0f0', '#bdbdbd', '#969696', '#737373', '#d9d9d9', '#525252']
  }
};

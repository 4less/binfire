<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import type { Data, Layout, Config } from 'plotly.js';
  import { BASE_CONFIG } from '../plotTheme.js';
  import { getPlotScaleCtx } from './ResizablePlot.svelte';
  import { getPlotDisplayCtx, applyLegendPos, modebarConfig, applyStyleToLayout, applyStyleToData } from './plotDisplay.js';

  import { enqueueRender } from './renderQueue.js';
  import { themeData, themeLayout, trackRender } from './chartTheme.js';
  import { theme } from '../theme.svelte.js';
  import { openPlotExport, registerChart, chartsOfBlock, type ExportRequest } from './plotExport.svelte.js';

  interface Props {
    data: Data[];
    layout?: Partial<Layout>;
    config?: Partial<Config>;
    class?: string;
    height?: number;
    /**
     * Called with the `customdata` of the points the user marked with the box or lasso tool, and with
     * none when the marking is removed. Giving it puts the two tools into the toolbar.
     */
    onSelect?: (points: unknown[]) => void;
    /** Where a point says which sample it is: its `customdata` (default) or its hover `text`. */
    selectBy?: 'customdata' | 'text';
    /** Samples to show as marked, e.g. a marking that was saved with the report. */
    selected?: string[];
  }

  let { data, layout = {}, config = {}, class: className = '', height = 320, onSelect, selectBy = 'customdata', selected = [] }: Props = $props();

  // Effective height = intrinsic height × the scale broadcast by an enclosing
  // ResizablePlot (1 when unwrapped). Lets a single bottom handle resize every
  // chart in a block uniformly, including multi-chart plots.
  const scaleCtx = getPlotScaleCtx();
  const effHeight = $derived.by(() => {
    const h = height * (scaleCtx?.get() ?? 1);
    const print = theme.print;
    return Math.round(print ? Math.min(print.maxChartHeight, h * print.chartHeight) : h);
  });

  // Block-level display options (legend / toolbar placement), applied on top of
  // the layout the plot component built.
  const displayCtx = getPlotDisplayCtx();
  const legendPos = $derived(displayCtx?.get().legendPos);
  const modebarPos = $derived(displayCtx?.get().modebarPos);
  const style = $derived(displayCtx?.get().style);
  const light = $derived(theme.current === 'light');
  const fontScale = $derived(theme.print?.chartFont ?? 1);
  const exportName = $derived(displayCtx?.get().name ?? 'binfire_plot');

  const blockId = $derived(displayCtx?.get().blockId);

  /** This chart for the export window, as it is drawn but without marked samples. */
  function exportRequest(): ExportRequest {
    const styled = applyStyleToData(data, style);
    const laidOut = applyStyleToLayout(applyLegendPos(layout, legendPos), data, style);
    // The plot's place in its block tells its saved settings from those of the block's other plots.
    const ctx = displayCtx?.get();
    const index = Math.max(0, blockId ? chartsOfBlock(blockId).indexOf(exportRequest) : 0);
    return {
      last: ctx?.exports?.[index],
      remember: ctx?.onExport ? settings => ctx.onExport?.(index, settings) : undefined,
      name: exportName,
      width: container.clientWidth,
      height: container.clientHeight,
      build: (lightColors, scale) => ({ data: themeData(styled, lightColors, scale), layout: themeLayout(laidOut, lightColors, scale) })
    };
  }
  const exportChart = () => openPlotExport(exportRequest, blockId ? chartsOfBlock(blockId) : undefined);

  // The block's own export button finds its charts through this.
  $effect(() => (blockId && drawn ? registerChart(blockId, exportRequest) : undefined));
  /** Traces with the marked samples highlighted; traces without points per sample stay as they are. */
  const markedData = $derived.by(() => {
    if (!onSelect || selected.length === 0) return data;
    const marked = new Set(selected);
    return data.map(t => {
      const ids = (t as unknown as Record<string, unknown>)[selectBy];
      const mode = (t as { mode?: string }).mode ?? '';
      if (!Array.isArray(ids) || !mode.includes('markers') || mode.includes('text')) return t;
      return { ...t, selectedpoints: ids.flatMap((id, i) => (marked.has(id as string) ? [i] : [])) } as Data;
    });
  });
  const effData = $derived(themeData(applyStyleToData(markedData, style), light, fontScale));
  const effLayout = $derived(themeLayout(applyStyleToLayout(applyLegendPos(layout, legendPos), data, style), light, fontScale, theme.print !== null));

  let container: HTMLDivElement;
  let Plotly: typeof import('plotly.js') | null = null;
  let plotInitialized = false;
  let resizeObserver: ResizeObserver | null = null;

  async function loadPlotly() {
    if (!Plotly) {
      // @ts-ignore — plotly.js-dist-min has no TS type for default import
      Plotly = (await import('plotly.js-dist-min')) as typeof import('plotly.js');
    }
    return Plotly;
  }

  /** What the next drawing has to do: redraw, or only fit the new size. */
  let needsDraw = false;
  let destroyed = false;
  let drawn = $state(false);

  async function paint() {
    if (destroyed) return;
    const P = await loadPlotly();
    if (destroyed || !container || !data?.length) return;
    if (!plotInitialized || needsDraw) {
      needsDraw = false;
      const mergedConfig: Partial<Config> = { ...BASE_CONFIG, ...(onSelect ? { modeBarButtonsToRemove: ['sendDataToCloud'] as Config['modeBarButtonsToRemove'] } : {}), ...config, ...modebarConfig(modebarPos) };
      // The export window takes the place of Plotly's own download button.
      mergedConfig.modeBarButtonsToRemove = [...(mergedConfig.modeBarButtonsToRemove ?? []), 'toImage'] as Config['modeBarButtonsToRemove'];
      mergedConfig.modeBarButtonsToAdd = [...((mergedConfig.modeBarButtonsToAdd ?? []) as unknown[]), {
        name: 'Export plot', title: 'Export as SVG, PDF, PNG or JPG…',
        icon: (P as unknown as { Icons: Record<string, unknown> }).Icons['camera-retro'], click: exportChart
      }] as Config['modeBarButtonsToAdd'];
      if (!plotInitialized) {
        plotInitialized = true;
        await P.newPlot(container, effData, effLayout, mergedConfig);
        if (onSelect) {
          const el = container as unknown as { on: (event: string, handler: (e?: { points?: { customdata?: unknown; text?: unknown }[] }) => void) => void };
          el.on('plotly_selected', e => onSelect?.((e?.points ?? []).map(p => p[selectBy])));
          el.on('plotly_deselect', () => onSelect?.([]));
        }
        drawn = true;
        return;
      }
      await P.react(container, effData, effLayout, mergedConfig);
    }
    // `react` keeps the previous size, so a new size needs an explicit re-measure.
    const size = (container as unknown as { _fullLayout?: { width: number; height: number } })._fullLayout;
    if (!destroyed && size && (Math.abs(size.width - container.clientWidth) > 1 || Math.abs(size.height - container.clientHeight) > 1)) {
      await P.Plots.resize(container);
    }
  }

  /** Remove the marking the user drew with the box or lasso tool. */
  export function clearSelection(): void {
    if (!Plotly || !plotInitialized) return;
    void Plotly.relayout(container, { selections: [] } as Partial<Layout>);
    void Plotly.restyle(container, { selectedpoints: [null] } as unknown as Data);
  }

  const schedule = () => trackRender(enqueueRender(container, paint));

  onMount(() => {
    // `responsive: true` only reacts to window resizes, so the chart misses
    // container-only width changes (e.g. collapsing the sidebar).
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => { if (plotInitialized) schedule(); });
      resizeObserver.observe(container);
    }
  });

  onDestroy(() => {
    destroyed = true;
    resizeObserver?.disconnect();
    if (container && plotInitialized && Plotly) {
      Plotly.purge(container);
    }
  });

  // Redraw when data, layout or toolbar change.
  $effect(() => {
    void effData; void effLayout; void modebarPos;
    needsDraw = true;
    schedule();
  });

  // The size follows once the new height is in the page.
  $effect(() => {
    void effHeight;
    if (plotInitialized) schedule();
  });
</script>

<div bind:this={container} class="{className} {modebarPos ? `modebar-${modebarPos}` : ''}" data-pending={!drawn || undefined} style:height="{effHeight}px"></div>

<style>
  /* Only visible when drawing takes noticeably long. */
  [data-pending] { position: relative; }
  [data-pending]::before {
    content: 'Drawing…';
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 0.75rem;
    color: var(--md-sys-color-on-surface-variant);
    opacity: 0;
    animation: chart-pending 0.2s 0.2s forwards;
  }
  @keyframes chart-pending { to { opacity: 0.8; } }
</style>

<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import type { Data, Layout, Config } from 'plotly.js';
  import { BASE_CONFIG } from '../plotTheme.js';
  import { getPlotScaleCtx } from './ResizablePlot.svelte';
  import { getPlotDisplayCtx, applyLegendPos, modebarConfig, applyStyleToLayout, applyStyleToData } from './plotDisplay.js';

  interface Props {
    data: Data[];
    layout?: Partial<Layout>;
    config?: Partial<Config>;
    class?: string;
    height?: number;
  }

  let { data, layout = {}, config = {}, class: className = '', height = 320 }: Props = $props();

  // Effective height = intrinsic height × the scale broadcast by an enclosing
  // ResizablePlot (1 when unwrapped). Lets a single bottom handle resize every
  // chart in a block uniformly, including multi-chart plots.
  const scaleCtx = getPlotScaleCtx();
  const effHeight = $derived(Math.round(height * (scaleCtx?.get() ?? 1)));

  // Block-level display options (legend / toolbar placement), applied on top of
  // the layout the plot component built.
  const displayCtx = getPlotDisplayCtx();
  const legendPos = $derived(displayCtx?.get().legendPos);
  const modebarPos = $derived(displayCtx?.get().modebarPos);
  const style = $derived(displayCtx?.get().style);
  const effData = $derived(applyStyleToData(data, style));
  const effLayout = $derived(applyStyleToLayout(applyLegendPos(layout, legendPos), data, style));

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

  async function renderPlot() {
    if (!container || !data?.length) return;
    const P = await loadPlotly();

    const mergedConfig: Partial<Config> = { ...BASE_CONFIG, ...config, ...modebarConfig(modebarPos) };

    if (plotInitialized) {
      await P.react(container, effData, effLayout, mergedConfig);
    } else {
      await P.newPlot(container, effData, effLayout, mergedConfig);
      plotInitialized = true;
    }
  }

  onMount(() => {
    renderPlot();

    // `responsive: true` only reacts to window resizes, so the chart misses
    // container-only width changes (e.g. collapsing the sidebar). Observe the
    // container and re-measure whenever its box changes; rAF-coalesced to avoid
    // the ResizeObserver feedback-loop warning.
    if (typeof ResizeObserver !== 'undefined') {
      let raf = 0;
      resizeObserver = new ResizeObserver(() => {
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          if (container && plotInitialized && Plotly) Plotly.Plots.resize(container);
        });
      });
      resizeObserver.observe(container);
    }
  });

  onDestroy(() => {
    resizeObserver?.disconnect();
    if (container && plotInitialized && Plotly) {
      Plotly.purge(container);
    }
  });

  // Re-render when data/layout change
  $effect(() => {
    // Access reactive inputs so this effect reruns when they change
    const _data = effData;
    const _layout = effLayout;
    const _modebar = modebarPos;
    if (_data && plotInitialized !== undefined) {
      renderPlot();
    }
  });

  // Resize the Plotly canvas when the container height changes. `react()` keeps
  // the previous size, so a height change needs an explicit re-measure.
  $effect(() => {
    const _h = effHeight;
    if (container && plotInitialized && Plotly) {
      Plotly.Plots.resize(container);
    }
  });
</script>

<div bind:this={container} class="{className} {modebarPos ? `modebar-${modebarPos}` : ''}" style:height="{effHeight}px"></div>

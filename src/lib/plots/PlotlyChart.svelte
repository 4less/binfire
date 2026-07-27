<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import type { Data, Layout, Config } from 'plotly.js';
  import { BASE_CONFIG } from '../plotTheme.js';
  import { getPlotScaleCtx } from './ResizablePlot.svelte';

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

  let container: HTMLDivElement;
  let Plotly: typeof import('plotly.js') | null = null;
  let plotInitialized = false;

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

    const mergedConfig: Partial<Config> = { ...BASE_CONFIG, ...config };

    if (plotInitialized) {
      await P.react(container, data, layout, mergedConfig);
    } else {
      await P.newPlot(container, data, layout, mergedConfig);
      plotInitialized = true;
    }
  }

  onMount(() => {
    renderPlot();
  });

  onDestroy(() => {
    if (container && plotInitialized && Plotly) {
      Plotly.purge(container);
    }
  });

  // Re-render when data/layout change
  $effect(() => {
    // Access reactive inputs so this effect reruns when they change
    const _data = data;
    const _layout = layout;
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

<div bind:this={container} class={className} style:height="{effHeight}px"></div>

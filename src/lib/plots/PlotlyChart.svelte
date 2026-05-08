<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import type { Data, Layout, Config } from 'plotly.js';
  import { BASE_CONFIG } from '../plotTheme.js';

  interface Props {
    data: Data[];
    layout?: Partial<Layout>;
    config?: Partial<Config>;
    class?: string;
    height?: number;
  }

  let { data, layout = {}, config = {}, class: className = '', height = 320 }: Props = $props();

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
</script>

<div bind:this={container} class={className} style:height="{height}px"></div>

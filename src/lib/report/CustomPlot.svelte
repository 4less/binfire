<script lang="ts">
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import type { PhyloseqData } from '$lib/types.js';
  import { buildFeatureTable, buildCustomTraces, type CustomPlotSpec } from './customPlot.js';

  interface Props {
    data: PhyloseqData;
    spec: CustomPlotSpec;
  }

  let { data, spec }: Props = $props();

  const table = $derived(buildFeatureTable(data));
  const result = $derived(buildCustomTraces(table, spec));

  // Intrinsic height; an enclosing ResizablePlot scales it via context.
  const BASE_H = 360;
</script>

{#if result.warning}
  <p class="text-on-surface-variant text-sm p-8 text-center italic">{result.warning}</p>
{:else if result.data.length === 0}
  <p class="text-on-surface-variant text-sm p-8 text-center italic">Nothing to plot for the current mapping.</p>
{:else}
  <div>
    <PlotlyChart data={result.data} layout={result.layout} height={BASE_H} class="w-full" />
    <p class="text-[11px] text-on-surface-variant mt-1 italic">
      One point per sample, built from metadata columns and per-sample diversity / QC features.
    </p>
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
</style>

<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS } from '$lib/plotTheme.js';
  import type { SampleQCMetrics } from '$lib/types.js';

  interface Props {
    qcMetrics: SampleQCMetrics[];
  }

  let { qcMetrics }: Props = $props();

  const sorted = $derived([...qcMetrics].sort((a, b) => b.nObservedTaxa - a.nObservedTaxa));

  const data: Data[] = $derived([{
    type: 'bar',
    x: sorted.map(m => m.sampleName),
    y: sorted.map(m => m.nObservedTaxa),
    marker: { color: COLORS.tertiary, opacity: 0.75, line: { width: 0 } },
    hovertemplate: '<b>%{x}</b><br>Observed taxa: %{y}<extra></extra>',
    name: 'Observed Taxa'
  }]);

  const layout = $derived(themedLayout({
    xaxis: { title: { text: 'Sample' }, tickangle: -45, automargin: true, tickfont: { color: COLORS.onSurfaceVariant, size: 10 } },
    yaxis: { title: { text: 'Observed Taxa' } },
    margin: { l: 70, r: 20, t: 10, b: 90 }
  }));
</script>

{#if qcMetrics.length === 0}
  <p class="text-on-surface-variant text-sm p-4 text-center italic">No samples to display.</p>
{:else}
  <div>
    <PlotlyChart {data} {layout} height={280} class="w-full" />
    <p class="text-[11px] text-on-surface-variant mt-2 italic">
      Taxa with at least one read per sample, sorted by richness. Sensitive to sequencing depth and to the chosen rank level.
    </p>
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
</style>

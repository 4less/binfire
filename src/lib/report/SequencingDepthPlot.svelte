<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS } from '$lib/plotTheme.js';
  import type { SampleQCMetrics, SampleView } from '$lib/types.js';
  import { facetChart } from './facets.js';
  import { facetFieldsOf } from './customPlot.js';

  interface Props {
    qcMetrics: SampleQCMetrics[];
    /** Sequencing depth is only meaningful for raw counts. */
    isRawCounts: boolean;
    /** Numeric metadata column that holds the total reads; null = sums of the abundance table. */
    readsColumn?: string | null;
    /** Source view: supplies the values of the variables in `facetBy`. */
    view: SampleView;
    /** Variables to split the plot into panels by. */
    facetBy?: string[];
    /** Give every panel its own Y range. */
    freeY?: boolean;
  }

  let { qcMetrics, isRawCounts, readsColumn = null, view, facetBy = [], freeY = false }: Props = $props();

  type Depth = Pick<SampleQCMetrics, 'sampleName' | 'totalReads'>;
  const depths = $derived<Depth[]>(readsColumn
    ? view.sampleNames.flatMap((sampleName, i) => {
      const v = view.sampleData[i]?.[readsColumn];
      return typeof v === 'number' && v >= 0 ? [{ sampleName, totalReads: v }] : [];
    })
    : qcMetrics);
  const nMissing = $derived(readsColumn ? view.nSamples - depths.length : 0);

  const sorted = $derived([...depths].sort((a, b) => b.totalReads - a.totalReads));
  const median = $derived(sorted.length ? Math.round((sorted[(sorted.length - 1) >> 1].totalReads + sorted[sorted.length >> 1].totalReads) / 2) : 0);
  const compact = (v: number) => v.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 1 });

  const stats = $derived((() => {
    if (depths.length === 0) return null;
    const reads = depths.map(m => m.totalReads);
    const min = Math.min(...reads);
    const max = Math.max(...reads);
    const mean = reads.reduce((a, b) => a + b, 0) / reads.length;
    const cv = mean > 0 ? (Math.sqrt(reads.reduce((s, r) => s + (r - mean) ** 2, 0) / reads.length) / mean) * 100 : 0;
    return { min, max, cv, nLow: reads.filter(r => r < median * 0.5).length };
  })());

  const barsOf = (sorted: Depth[]): Data[] => [{
    type: 'bar',
    x: sorted.map(m => m.sampleName),
    y: sorted.map(m => m.totalReads),
    marker: {
      color: sorted.map(m => (m.totalReads < median * 0.5 ? COLORS.error : COLORS.primary)),
      opacity: 0.85,
      line: { width: 0 }
    },
    hovertemplate: '<b>%{x}</b><br>Reads: %{y:,.0f}<extra></extra>',
    name: 'Total Reads'
  }];

  const layout = $derived(themedLayout({
    xaxis: { title: { text: 'Sample' }, tickangle: -45, automargin: true, tickfont: { color: COLORS.onSurfaceVariant, size: 10 } },
    yaxis: { title: { text: 'Total Reads' } },
    showlegend: false,
    shapes: median > 0 ? [{
      type: 'line' as const, x0: -0.5, x1: sorted.length - 0.5, y0: median, y1: median,
      line: { color: COLORS.tertiary, width: 1.5, dash: 'dot' as const }
    }] : [],
    annotations: median > 0 ? [{
      x: sorted.length * 0.98, y: median, xref: 'x' as const, yref: 'y' as const,
      text: `Median: ${median.toLocaleString()}`, showarrow: false,
      font: { color: COLORS.tertiary, size: 10, family: 'JetBrains Mono' },
      xanchor: 'right' as const, yanchor: 'bottom' as const
    }] : [],
    margin: { l: 70, r: 20, t: 10, b: 90 }
  }));

  const chart = $derived.by(() => {
    const facets = facetFieldsOf(view, facetBy);
    const index = new Map(view.sampleNames.map((name, i) => [name, i]));
    const byName = new Map(sorted.map(m => [m.sampleName, m]));
    const rows = sorted.map(m => ({
      ...Object.fromEntries(facets.map(f => [f.key, view.sampleData[index.get(m.sampleName)!]?.[f.key] ?? null])), __sample: m.sampleName
    }));
    return facetChart({ data: barsOf(sorted), layout }, rows, facets, part => ({
      data: barsOf(part.map(r => byName.get(r.__sample)!)),
      shapes: median > 0 ? [{
        type: 'line', xref: 'x domain' as 'x', x0: 0, x1: 1, y0: median, y1: median, line: { color: COLORS.tertiary, width: 1.5, dash: 'dot' }
      }] : []
    }), { ownX: true, freeY });
  });
</script>

{#if !isRawCounts && !readsColumn}
  <div class="rounded-lg bg-surface-container-low border-l-2 border-tertiary p-4 flex items-start gap-3">
    <span class="material-symbols-outlined text-tertiary text-base mt-0.5">info</span>
    <div>
      <div class="text-sm font-semibold text-on-surface mb-1">Relative abundances hold no read counts</div>
      <p class="text-[12px] text-on-surface-variant leading-relaxed">
        Every sample of this dataset sums to the same total. If the sample metadata has a column with the
        number of reads, pick it under <span class="text-on-surface">Total reads from</span> in the parameters.
      </p>
    </div>
  </div>
{:else if depths.length === 0}
  <p class="text-on-surface-variant text-sm p-4 text-center italic">{readsColumn ? `${readsColumn} has no numbers for these samples.` : 'No samples to display.'}</p>
{:else}
  <div class="space-y-6">
    {#if stats}
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
        {#each [
          { label: 'Median Depth', value: median.toLocaleString(), sub: 'reads', color: 'text-primary' },
          { label: 'Depth Range', value: `${compact(stats.min)} – ${compact(stats.max)}`, sub: 'reads', color: 'text-secondary' },
          { label: 'CV', value: `${stats.cv.toFixed(1)}%`, sub: 'library size variation', color: stats.cv > 50 ? 'text-error' : 'text-on-primary-container' },
          { label: 'Low-depth Samples', value: stats.nLow.toString(), sub: '< 50% median', color: stats.nLow > 0 ? 'text-error' : 'text-on-primary-container' }
        ] as stat}
          <div class="bg-surface-container-low p-4">
            <div class="text-[10px] uppercase tracking-widest text-on-surface-variant mb-1">{stat.label}</div>
            <div class="text-2xl font-headline font-bold {stat.color}">{stat.value}</div>
            <div class="text-[10px] text-on-surface-variant mt-1">{stat.sub}</div>
          </div>
        {/each}
      </div>
    {/if}

    <div>
      <PlotlyChart data={chart.data} layout={chart.layout} height={chart.height ?? 280} class="w-full" />
      <p class="text-[11px] text-on-surface-variant mt-2 italic">
        Dashed line = median{chart.height ? ' of all samples' : ''}. Samples below 50% of median are flagged in <span class="text-error">error color</span>.
        {#if readsColumn}Reads from the metadata column {readsColumn}.{/if}
        {#if nMissing > 0}{nMissing} sample{nMissing === 1 ? '' : 's'} without a value left out.{/if}
        {chart.note ?? ''}
      </p>
    </div>
  </div>
{/if}

<style>
  .text-on-surface { color: var(--md-sys-color-on-surface); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .text-tertiary { color: var(--md-sys-color-tertiary); }
  .text-error { color: var(--md-sys-color-error); }
  .bg-surface-container-low { background-color: var(--md-sys-color-surface-container-low); }
  .border-tertiary { border-color: var(--md-sys-color-tertiary); }
</style>

<script lang="ts">
  import PlotlyChart from './PlotlyChart.svelte';
  import type { AlphaDiversityResult, AlphaParams, SampleView } from '../types.js';
  import { buildCustomTraces, facetFieldsOf, eachYAxis, type FeatureTable, type FeatureField, type FeatureRow, type CustomPlotSpec } from '$lib/report/customPlot.js';

  interface Props {
    results: AlphaDiversityResult[];
    params: AlphaParams;
    phyloseqData: SampleView;
    /** Variables to split the plots into panels by. */
    facetBy?: string[];
    /** Give every panel its own Y range. */
    freeY?: boolean;
  }

  let { results, params, phyloseqData, facetBy = [], freeY = false }: Props = $props();

  type MetricKey = 'shannon' | 'simpson' | 'observed' | 'chao1';

  const metricMeta: Record<MetricKey, { label: string; description: string; unit: string }> = {
    shannon: {
      label: "Shannon H'",
      description: 'Shannon entropy — sensitive to rare species. Higher = more diverse and even.',
      unit: 'nats'
    },
    simpson: {
      label: "Simpson 1-D",
      description: 'Simpson dominance complement — probability two random individuals differ. Range 0–1.',
      unit: 'index'
    },
    observed: {
      label: 'Observed Richness',
      description: 'Raw count of taxa with ≥1 read. Sensitive to sequencing depth.',
      unit: 'taxa'
    },
    chao1: {
      label: 'Chao1',
      description: 'Chao1 richness estimator — accounts for undetected rare taxa using singletons/doubletons.',
      unit: 'taxa (est.)'
    }
  };

  const activeMetrics = $derived(params.metrics.filter(m => m in metricMeta) as MetricKey[]);

  // Per-sample feature table for the custom-plot engine. Built from the block's
  // already-computed `results` (which honour its normalization) plus the group
  // column — NOT the engine's buildFeatureTable, which recomputes alpha at
  // normalization 'none' and would ignore rarefaction/relative here.
  const table = $derived.by<FeatureTable>(() => {
    const groupBy = params.groupBy;
    const fields: FeatureField[] = [];
    if (groupBy) fields.push({ key: groupBy, label: groupBy, type: 'categorical' });
    const facets = facetFieldsOf(phyloseqData, facetBy).filter(f => f.key !== groupBy);
    fields.push(...facets);
    fields.push(
      { key: 'shannon', label: "Shannon H'", type: 'numeric' },
      { key: 'simpson', label: 'Simpson 1-D', type: 'numeric' },
      { key: 'observed', label: 'Observed', type: 'numeric' },
      { key: 'chao1', label: 'Chao1', type: 'numeric' }
    );
    const rows: FeatureRow[] = results.map((r, i) => {
      const row: FeatureRow = {
        __sample: r.sampleName,
        shannon: r.shannon, simpson: r.simpson, observed: r.observed, chao1: r.chao1
      };
      if (groupBy) row[groupBy] = phyloseqData?.sampleData[i]?.[groupBy]?.toString() ?? null;
      for (const f of facets) row[f.key] = phyloseqData.sampleData[i]?.[f.key] ?? null;
      return row;
    });
    return { fields, rows };
  });

  /** One box-per-group (or a single box) for a metric, via the engine's boxplot geom. */
  function boxResult(metric: MetricKey) {
    const spec: CustomPlotSpec = {
      geom: 'boxplot', x: null, y: metric,
      color: params.groupBy ?? null, fill: null, shape: null, size: null, group: null,
      legendPos: 'right', facetBy, freeY
    };
    const res = buildCustomTraces(table, spec);
    // Restore the metric's unit in the axis title (engine uses the plain label).
    eachYAxis(res.layout, (ya, titled) => {
      if (titled) ya.title = { ...(ya.title as object), text: `${metricMeta[metric].label} (${metricMeta[metric].unit})` };
    });
    return res;
  }

  // Shannon vs Simpson landscape via the engine's point geom. Grouped → colour by
  // group; ungrouped → numeric colour by observed richness.
  const scatter = $derived.by(() => buildCustomTraces(table, {
    geom: 'point', x: 'shannon', y: 'simpson',
    color: params.groupBy ?? 'observed', fill: null, shape: null, size: null, group: null,
    legendPos: 'right', facetBy, freeY
  }));
</script>

<div class="space-y-8">
  <!-- Metric boxes -->
  {#each activeMetrics as metric}
    {@const res = boxResult(metric)}
    <div>
      <div class="flex items-start gap-3 mb-3">
        <div class="flex-1">
          <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{metricMeta[metric].label}</h4>
          <p class="text-[11px] text-on-surface-variant mt-1 italic">{metricMeta[metric].description}</p>
        </div>
      </div>
      {#if res.warning}
        <p class="text-[11px] text-on-surface-variant italic">{res.warning}</p>
      {:else}
        <PlotlyChart data={res.data} layout={res.layout} height={res.height ?? 220} class="w-full" />
      {/if}
    </div>
  {/each}

  <!-- Shannon vs Simpson scatter -->
  {#if activeMetrics.includes('shannon') && activeMetrics.includes('simpson')}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Diversity Landscape: Shannon vs. Simpson</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Samples with high Shannon but low Simpson have high richness but are dominated by few taxa.
        {params.groupBy ? `Color-coded by ${params.groupBy}.` : 'Color intensity encodes observed richness.'}
      </p>
      {#if !scatter.warning}<PlotlyChart data={scatter.data} layout={scatter.layout} height={scatter.height ?? 260} class="w-full" />{/if}
    </div>
  {/if}
</div>

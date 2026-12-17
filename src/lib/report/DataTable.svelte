<script lang="ts">
  import type { SampleView } from '$lib/types.js';
  import type { SampleFeatures } from '$lib/sampleFeatures.js';
  import { buildFeatureTable, type FeatureField, type FeatureRow } from './customPlot.js';
  import TableView, { type TableColumn } from './TableView.svelte';

  interface Props {
    /** Filtered, self-contained view for this block. */
    data: SampleView;
    /** Computed diversity / QC features of the same samples. */
    features: SampleFeatures;
    /** Field keys to show (in order); undefined/empty = all. Sample is always shown. */
    columns?: string[];
    /** Base name for the exported CSV. */
    fileName?: string | null;
  }

  let { data, features, columns, fileName = null }: Props = $props();

  /** The full per-sample feature table for this view (metadata + computed metrics). */
  const table = $derived(buildFeatureTable(data, features));

  /** Columns to render: the Sample column, then the selected fields (or all), in order. */
  const cols = $derived<TableColumn<FeatureRow>[]>((() => {
    const fields = table.fields;
    const chosen = columns && columns.length
      ? columns
          .map(k => fields.find(f => f.key === k))
          .filter((f): f is FeatureField => !!f)
      : fields;
    return [
      { key: '__sample', label: 'Sample', type: 'text', value: r => String(r.__sample) },
      ...chosen.map<TableColumn<FeatureRow>>(f => ({
        key: f.key,
        label: f.label,
        type: f.type === 'numeric' ? 'number' : 'text',
        value: r => r[f.key],
        defaultDir: 1,
        truncate: f.type !== 'numeric'
      }))
    ];
  })());

  /** Row selection (ephemeral); the export uses it when non-empty. */
  let selected = $state<Set<string>>(new Set());
</script>

{#if cols.length <= 1}
  <p class="dt-empty">No columns selected — pick columns in the parameters (tune icon).</p>
{:else}
  <TableView columns={cols} rows={table.rows} rowKey={(r) => String(r.__sample)}
    sort={{ key: '__sample', dir: 1 }} pageSize={50} searchable searchPlaceholder="Search samples and values…"
    selectable bind:selected noun="samples"
    csvName={`${(fileName ?? 'table').replace(/\.[^.]+$/, '')}_table`} />
{/if}

<style>
  .dt-empty { font-size: 0.75rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); padding: 1rem; text-align: center; }
</style>

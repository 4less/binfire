<script lang="ts">
  /** Collapsible check of which metadata variables differ between the compared groups. */
  import type { SampleMetadata } from '$lib/types.js';
  import { computeGroupDifferences, type GroupDifference } from '$lib/groupDifferences.js';
  import { mainStats, loadMainStats } from '$lib/stats/main.svelte.js';
  import TableView, { type TableColumn } from './TableView.svelte';

  interface Props {
    sampleData: SampleMetadata[];
    groupBy: string;
    numeric: boolean;
    /** Variables currently adjusted for; tinted in the table. */
    covariates: string[];
  }

  let { sampleData, groupBy, numeric, covariates }: Props = $props();

  // Computed only while open.
  let open = $state(false);
  $effect(() => { if (open) loadMainStats(); });
  const result = $derived(open && mainStats.ready ? computeGroupDifferences(sampleData, groupBy) : null);

  const columns = $derived<TableColumn<GroupDifference>[]>([
    { key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, note: r => (covariates.includes(r.variable) ? 'adjusted for' : '') },
    {
      key: 'strength', label: 'Strength', type: 'number', value: r => r.strength, format: v => (v as number).toFixed(2), bar: true, filterHint: '>0.3',
      title: '0 = unrelated, 1 = one determines the other. Cramér’s V, rank effect size or Spearman correlation, depending on the test; the first two are corrected for the number of groups.'
    },
    {
      key: 'p', label: 'p', type: 'number', value: r => r.pValue, defaultDir: 1, filterHint: '<0.05',
      format: v => ((v as number) < 0.001 ? (v as number).toExponential(1) : (v as number).toFixed(3)), title: 'Not corrected for testing several variables'
    },
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n },
    { key: 'summary', label: numeric ? 'Relation' : 'By group', type: 'text', value: r => r.summary, truncate: true },
    { key: 'test', label: 'Test', type: 'text', value: r => r.test },
    {
      key: 'separable', label: 'Can adjust', type: 'text', value: r => (r.separable ? 'yes' : 'no'), badge: r => ({ on: r.separable }),
      options: [{ value: 'yes', label: 'yes' }, { value: 'no', label: 'no' }],
      title: `“no”: overlaps so much with ${groupBy} that the two cannot be told apart`
    }
  ]);
</script>

<details class="differences" bind:open>
  <summary>{numeric ? `Which variables are related to ${groupBy}?` : `Which variables differ between the ${groupBy} groups?`}</summary>
  {#if result}
    <p>
      Helps you decide what to adjust for. Adjust for a variable if it is related to {groupBy} and can plausibly affect the microbiome,
      but not if it is a consequence of {groupBy}. Judge by strength and by what you know about the study, not by p alone.
    </p>
    {#if result.rows.length > 0}
      <TableView {columns} rows={result.rows} rowKey={(r) => r.variable} sort={{ key: 'strength', dir: -1 }} pageSize={15}
        searchable searchPlaceholder="Search variables…" noun="variables" csvName={`group-differences_${groupBy}`} maxHeight="28rem"
        highlight={(r) => covariates.includes(r.variable)} emptyText="No variable matches the current filters." />
    {:else}
      <p>No other variable can be compared with {groupBy} in these samples.</p>
    {/if}
    {#if result.skipped.length > 0}
      <p>Not tested: {result.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.</p>
    {/if}
  {/if}
</details>

<style>
  .differences { font-size: 0.6875rem; line-height: 1.5; color: var(--md-sys-color-on-surface-variant); }
  summary { cursor: pointer; font-weight: 600; color: var(--md-sys-color-on-surface); }
  p { margin: 0.5rem 0; }
</style>

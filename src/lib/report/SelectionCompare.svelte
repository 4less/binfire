<script lang="ts">
  /**
   * What sets the samples marked in a plot apart: every metadata variable compared between the
   * marked samples and the others. Calculated only when asked for.
   */
  import type { SampleMetadata } from '$lib/types.js';
  import { compareSelection, type SelectionDifference } from '$lib/groupDifferences.js';
  import { mainStats, loadMainStats } from '$lib/stats/main.svelte.js';
  import TableView, { type TableColumn } from './TableView.svelte';

  interface Props {
    sampleData: SampleMetadata[];
    /** Names of the samples, in the order of `sampleData`. */
    sampleNames: string[];
    /** Names of the marked samples. */
    selected: string[];
    /** The comparison was asked for; kept with the block, so that it is back after reopening. */
    compared: boolean;
    onCompare: () => void;
    onClear: () => void;
  }

  let { sampleData, sampleNames, selected, compared, onCompare, onClear }: Props = $props();

  /** Fewest samples on either side for a comparison to mean anything. */
  const MIN_SIDE = 3;
  const total = $derived(sampleData.length);
  const tooFew = $derived(selected.length < MIN_SIDE || total - selected.length < MIN_SIDE);

  // A new marking needs a new click: the owner then sets `compared` back to false.
  $effect(() => { if (compared && !tooFew) loadMainStats(); });
  const result = $derived(compared && mainStats.ready && !tooFew ? compareSelection(sampleData, sampleNames.map(s => selected.includes(s))) : null);

  const fmtP = (v: unknown) => ((v as number) < 0.001 ? (v as number).toExponential(1) : (v as number).toFixed(3));
  const columns: TableColumn<SelectionDifference>[] = [
    { key: 'variable', label: 'Variable', type: 'text', value: r => r.variable },
    {
      key: 'strength', label: 'Strength', type: 'number', value: r => r.strength, format: v => (v as number).toFixed(2), bar: true, filterHint: '>0.3',
      title: '0 = the marked samples are like the others, 1 = the variable tells them apart completely. Cramér’s V or a rank effect size, depending on the test.'
    },
    { key: 'p', label: 'p', type: 'number', value: r => r.pValue, defaultDir: 1, format: fmtP },
    { key: 'q', label: 'q', type: 'number', value: r => r.qValue, defaultDir: 1, filterHint: '<0.05', format: fmtP, title: 'Benjamini-Hochberg corrected over all variables' },
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n, title: 'Samples that have a value for the variable' },
    { key: 'summary', label: 'Marked against others', type: 'text', value: r => r.summary, truncate: true },
    { key: 'test', label: 'Test', type: 'text', value: r => r.test }
  ];
</script>

<div class="selection" data-testid="selection">
  <p class="bar">
    <strong>{selected.length} of {total} samples marked.</strong>
    {#if tooFew}
      Mark at least {MIN_SIDE} samples and leave at least {MIN_SIDE} unmarked to compare them.
    {:else}
      <button type="button" class="link" onclick={onCompare} data-testid="selection-compare">Which variables set them apart?</button>
    {/if}
    <button type="button" class="link" onclick={onClear}>Clear</button>
  </p>
  {#if compared && !tooFew}
    {#if !result}
      <p>Loading…</p>
    {:else}
      <p>
        Every metadata variable, compared between the marked samples and the others. You chose the samples by looking at the plot,
        so variables related to the plotted ones come out on top by construction; read this as a description, not as a test of a hypothesis.
      </p>
      {#if result.rows.length > 0}
        <TableView {columns} rows={result.rows} rowKey={(r) => r.variable} sort={{ key: 'strength', dir: -1 }} pageSize={15}
          searchable searchPlaceholder="Search variables…" noun="variables" csvName="marked-samples" maxHeight="28rem"
          highlight={(r) => r.qValue < 0.05} emptyText="No variable matches the current filters." />
      {:else}
        <p>No variable can be compared in these samples.</p>
      {/if}
      {#if result.skipped.length > 0}
        <p>Not tested: {result.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.</p>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .selection { font-size: 0.6875rem; line-height: 1.5; color: var(--md-sys-color-on-surface-variant); margin-top: 0.5rem; }
  .bar { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: baseline; }
  strong { color: var(--md-sys-color-on-surface); }
  p { margin: 0.4rem 0; }
  .link { color: var(--md-sys-color-primary); text-decoration: underline; }
</style>

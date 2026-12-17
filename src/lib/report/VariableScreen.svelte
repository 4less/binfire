<script lang="ts">
  /** Overview of which metadata variables relate to community composition. */
  import type { ScreenRow, VariableScreenResult } from '$lib/variableScreen.js';
  import type { DAMethod } from '$lib/types.js';
  import { DA_METHODS } from './daMethods.js';
  import TableView, { type TableColumn } from './TableView.svelte';

  interface Props {
    result: VariableScreenResult;
    method: DAMethod;
    /** Share of samples a taxon had to be present in (0–1). */
    minPrevalence: number;
  }

  let { result, method, minPrevalence }: Props = $props();

  const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
  const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
  const rankLabel = (rank: string) => rank || 'OTU / ASV';

  const selection = $derived(result.selection);
  /** Position of each chosen variable in the selection. */
  const chosen = $derived(new Map(selection?.steps.map((s, i) => [s.variable, i + 1])));
  const significant = $derived(result.rows.filter(r => r.qValue < 0.05));
  const spreadOnly = $derived(significant.filter(r => r.spread && r.spread.qValue < 0.05));

  const columns = $derived<TableColumn<ScreenRow>[]>([
    { key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, truncate: true },
    {
      key: 'adjR2', label: 'Adjusted R²', type: 'number', bar: true, filterHint: '>1',
      title: 'Share of the differences in composition explained by this variable alone, corrected for the number of groups and samples. Comparable between variables.',
      value: r => (Number.isFinite(r.adjR2) ? r.adjR2 * 100 : null), format: v => (v == null ? '–' : `${(v as number).toFixed(1)}%`)
    },
    { key: 'q', label: 'q', type: 'number', defaultDir: 1, filterHint: '<0.05', title: 'PERMANOVA p-value, corrected for the number of variables (Benjamini–Hochberg)', value: r => r.qValue, format: v => fmtP(v as number) },
    {
      key: 'spread', label: 'Spread', type: 'text', title: 'Do the groups differ in how scattered their samples are (PERMDISP, q < 0.05)? If so, the PERMANOVA result can come from that instead of a shift in composition. Not adjusted for other variables.',
      value: r => (r.spread ? (r.spread.qValue < 0.05 ? 'differs' : 'similar') : null), format: v => (v as string | null) ?? '–',
      options: [{ value: 'differs', label: 'differs' }, { value: 'similar', label: 'similar' }]
    },
    ...(selection ? [{
      key: 'step', label: 'Independent', type: 'number' as const, defaultDir: 1 as const, title: 'Order in which the variable was chosen when variables are added one at a time; empty = not chosen',
      value: (r: ScreenRow) => chosen.get(r.variable) ?? null, format: (v: string | number | null | undefined) => (v == null ? '–' : `#${v}`)
    }] : []),
    ...result.ranks.map((rank, i): TableColumn<ScreenRow> => ({
      key: `hits-${rank}`, label: 'Associated taxa', type: 'number', filterHint: '>0',
      title: `Number of taxa (${rankLabel(rank)}) associated with the variable (q < 0.05), out of those tested`,
      value: r => r.hits[i]?.significant ?? null, format: (v, r) => (v == null ? '–' : `${v} / ${r.hits[i]!.tested}`)
    })),
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n, title: 'Samples with a value for this variable' },
    { key: 'levels', label: 'Groups', type: 'number', value: r => r.levels, title: 'Number of groups; empty for numeric variables', format: v => (v == null ? 'numeric' : String(v)) }
  ]);

  interface SelectionRow { variable: string; step: number | null; gain: number; adjR2: number | null; pValue: number | null; like: string | null }
  const selectionRows = $derived<SelectionRow[]>(selection ? [
    ...selection.steps.map((s, i) => ({ variable: s.variable, step: i + 1, gain: s.gain, adjR2: s.adjR2, pValue: s.pValue, like: null })),
    ...selection.rest.map(r => ({ variable: r.variable, step: null, gain: r.gain, adjR2: null, pValue: null, like: r.like }))
  ] : []);
  const selectionColumns: TableColumn<SelectionRow>[] = [
    { key: 'step', label: 'Step', type: 'number', defaultDir: 1, value: r => r.step, format: v => (v == null ? 'not chosen' : `#${v}`) },
    { key: 'variable', label: 'Variable', type: 'text', value: r => r.variable, truncate: true },
    { key: 'gain', label: 'Adds', type: 'number', bar: true, title: 'Adjusted R² gained by adding the variable to those chosen before it. For variables not chosen: what it would add to the final set.', value: r => r.gain * 100, format: v => `${(v as number).toFixed(1)}%` },
    { key: 'total', label: 'Together', type: 'number', title: 'Adjusted R² of all variables up to this one', value: r => (r.adjR2 === null ? null : r.adjR2 * 100), format: v => (v == null ? '–' : `${(v as number).toFixed(1)}%`) },
    { key: 'p', label: 'p', type: 'number', defaultDir: 1, title: 'Permutation test of what the variable adds', value: r => r.pValue, format: v => (v == null ? '–' : fmtP(v as number)) },
    { key: 'like', label: 'Overlaps with', type: 'text', title: 'Chosen variable that carries much of the same information', value: r => r.like, format: v => (v as string | null) ?? '–' }
  ];
</script>

{#if result.rows.length === 0}
  <p class="text-sm p-4 text-center italic">No metadata variable can be tested in these samples.</p>
{:else}
  <div class="space-y-6">
    <div>
      <h4>All variables</h4>
      <p class="intro">
        {significant.length} of {result.rows.length} variables are associated with composition on their own (q &lt; 0.05){result.covariates.length ? `, adjusted for ${result.covariates.join(', ')}` : ''}.
        {#if spreadOnly.length > 0}For {spreadOnly.length} of them the groups also differ in spread, so check the PCoA before reading them as a shift in composition.{/if}
      </p>
      <TableView {columns} rows={result.rows} rowKey={(r) => r.variable} sort={{ key: 'adjR2', dir: -1 }} pageSize={25}
        searchable searchPlaceholder="Search variables…" noun="variables" csvName="variable_screen" maxHeight="36rem"
        emphasize={(r) => r.qValue < 0.05} emptyText="No variable matches the current filters." />
      <p class="note">
        Rank variables by adjusted R². Bold: q &lt; 0.05 (PERMANOVA, up to {result.permutations} permutations, one variable at a time).
        {#if result.ranks.length > 0}
          Taxa counts: {DA_METHODS[method].label}, q &lt; 0.05 within each variable{minPrevalence > 0 ? `, taxa present in at least ${Math.round(minPrevalence * 100)}% of samples` : ''}.
          They are descriptive: they grow with the number of samples and count related taxa repeatedly, so do not rank variables by them.
        {/if}
        {#if result.skipped.length > 0}Not tested: {result.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.{/if}
      </p>
    </div>

    <div>
      <h4>Independent variables</h4>
      {#if selection}
        <p class="intro">
          {#if selection.steps.length > 0}
            {selection.steps.length} {selection.steps.length === 1 ? 'variable covers' : 'variables together cover'} {percent(selection.steps[selection.steps.length - 1].adjR2)} of the differences (adjusted R²{selection.startAdjR2 > 0 ? `, including ${percent(selection.startAdjR2)} from the adjustment variables` : ''}){selection.fullAdjR2 !== null ? `; all candidates together reach ${percent(selection.fullAdjR2)}` : ''}.
          {:else}
            No variable adds anything significant{result.covariates.length ? ' to the adjustment variables' : ''}.
          {/if}
        </p>
        <TableView columns={selectionColumns} rows={selectionRows} rowKey={(r) => r.variable} pageSize={15}
          noun="variables" csvName="independent_variables" maxHeight="28rem" emphasize={(r) => r.step !== null} />
        <p class="note">
          Significant variables are added one at a time, strongest first, until the next one adds nothing significant or the total would exceed what all candidates explain together (distance-based redundancy analysis, as vegan's <code>ordiR2step</code>).
          Based on the {selection.nSamples} samples with a value for every candidate.
          Of two overlapping variables only the stronger one is chosen, which does not show that it is the cause. The p-values are optimistic because the variables were picked on the same data.
          {#if selection.incomplete.length > 0}Left out because of missing values: {selection.incomplete.map(v => `${v.variable} (${v.missing} samples)`).join('; ')}.{/if}
        </p>
      {:else}
        <p class="intro">Needs at least two variables that are significant on their own.</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  h4 { font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: var(--md-sys-color-on-surface-variant); }
  .intro { font-size: 0.75rem; margin: 0.25rem 0 0.75rem; color: var(--md-sys-color-on-surface); }
  .note { font-size: 0.625rem; line-height: 1.4; font-style: italic; margin-top: 0.5rem; color: var(--md-sys-color-on-surface-variant); }
</style>

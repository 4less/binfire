<script lang="ts">
  /**
   * Select the metadata variables to keep, with their values in view. Related variables are shown
   * as groups with one of each preselected; the choice is saved as a variable filter.
   */
  import { onMount, untrack } from 'svelte';
  import type { AppStore } from '$lib/store.svelte.js';
  import type { AssociationsResult } from '$lib/types.js';
  import { compute } from '$lib/compute.js';
  import { deriveSampleView } from '$lib/computations.js';
  import { isMissing } from '$lib/metadata.js';
  import { groupsAt } from '$lib/associationGroups.js';
  import { variablePicker } from './variablePicker.svelte.js';
  import HelpTip from './HelpTip.svelte';

  let { store: given }: { store: AppStore } = $props();
  // The window is opened for one filter and closed again, so everything is read once.
  const store = untrack(() => given);

  let dialog: HTMLDialogElement;
  const existing = store.getVariableFilter(variablePicker.filterId);
  // Groups come from Metadata associations that were already run; nothing is calculated here.
  const run = store.associationsRun(variablePicker.analysisId);
  const sampleFilter = run?.viewSpec.sampleFilter ?? null;
  const samples = store.phyloseqData ? deriveSampleView(store.phyloseqData, { sampleFilter, taxonFilter: null, rankLevel: null }).sampleData : [];
  const columns = store.metadataColumns;

  let name = $state(existing?.name ?? `Selected variables ${store.variableFilters.length + 1}`);
  let cutoff = $state(0.7);
  /** Variables with a value in a smaller share of the samples are not selected (percent). */
  let minPresent = $state(0);
  let search = $state('');
  // Read from the results that exist; a missing one is never calculated here.
  const result = run ? compute.peek<AssociationsResult>(run) : null;
  /** Before the user changed anything, the suggestion is applied as soon as the groups are known. */
  let touched = $state(existing !== null);
  let selected = $state(new Set<string>(existing ? store.filteredVariables(existing.id) ?? [] : columns));

  interface Summary { name: string; numeric: boolean; present: number; missing: number; distinct: number; values: string }
  const summaries = new Map<string, Summary>(columns.map(c => {
    const present = samples.map(r => r?.[c]).filter(v => !isMissing(v)) as (string | number)[];
    const numeric = present.length > 0 && present.every(v => typeof v === 'number');
    const counts = new Map<string, number>();
    for (const v of present) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
    let values: string;
    if (numeric) {
      const sorted = (present as number[]).slice().sort((a, b) => a - b);
      const show = (v: number) => (Number.isInteger(v) ? String(v) : v.toPrecision(3));
      values = sorted.length === 0 ? '' : `${show(sorted[0])} to ${show(sorted[sorted.length - 1])}, median ${show(sorted[sorted.length >> 1])}`;
    } else {
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      values = top.slice(0, 6).map(([level, n]) => `${level} (${n})`).join(', ') + (top.length > 6 ? `, and ${top.length - 6} more` : '');
    }
    return [c, { name: c, numeric, present: present.length, missing: samples.length - present.length, distinct: counts.size, values }];
  }));

  /** Variables in groups of related ones, then those related to nothing, then those that cannot be analysed. */
  const sections = $derived.by(() => {
    const known = result ? new Set(result.variables) : new Set<string>();
    const groups = result ? groupsAt(result, cutoff).map(g => g.map(v => result!.variables[v])) : [];
    const grouped = new Set(groups.flat());
    const unusable = result ? result.skipped.map(s => ({ variable: s.variable, reason: s.reason })) : [];
    const skipped = new Set(unusable.map(u => u.variable));
    return {
      groups,
      single: columns.filter(c => !grouped.has(c) && (!result || known.has(c))),
      // Left out of the run by a variable filter of that analysis.
      outside: result ? columns.filter(c => !known.has(c) && !skipped.has(c)) : [],
      unusable
    };
  });

  /** Strength of every tested pair, by the two names. */
  const strengths = $derived.by(() => {
    const map = new Map<string, number>();
    if (result) for (const p of result.pairs) {
      map.set(`${result.variables[p.a]}\n${result.variables[p.b]}`, p.strength);
      map.set(`${result.variables[p.b]}\n${result.variables[p.a]}`, p.strength);
    }
    return map;
  });
  const strength = (a: string, b: string) => strengths.get(`${a}\n${b}`) ?? null;

  /** Weakest and strongest relation inside a group. */
  function range(group: string[]): string {
    const all = group.flatMap((a, i) => group.slice(i + 1).map(b => strength(a, b))).filter((v): v is number => v !== null);
    if (all.length === 0) return '';
    const low = Math.min(...all).toFixed(2), high = Math.max(...all).toFixed(2);
    return low === high ? `strength ${low}` : `strength ${low} to ${high}`;
  }

  /** What a variable repeats: its strongest relation to a selected variable of its group, else to any of the group. */
  function partner(variable: string, group: string[]): string {
    const others = group.filter(v => v !== variable);
    const chosen = others.filter(v => selected.has(v));
    let best: { name: string; value: number } | null = null;
    for (const v of chosen.length > 0 ? chosen : others) {
      const value = strength(variable, v);
      if (value !== null && (!best || value > best.value)) best = { name: v, value };
    }
    return best ? `${best.value.toFixed(2)} with ${best.name}` : '';
  }

  /** One variable per group (the one with the fewest missing values), every unrelated variable, none that cannot be analysed. */
  const tooSparse = (c: string) => samples.length > 0 && (100 * summaries.get(c)!.present) / samples.length < minPresent;
  function suggestion(): Set<string> {
    const pick = new Set([...sections.single, ...sections.outside].filter(c => !tooSparse(c)));
    for (const g of sections.groups) {
      const best = g.filter(c => !tooSparse(c)).sort((a, b) => summaries.get(a)!.missing - summaries.get(b)!.missing)[0];
      if (best) pick.add(best);
    }
    return pick;
  }
  /** A stricter limit also unticks what the user ticked by hand; a milder one ticks nothing by itself. */
  function limitMissing() {
    if (touched) selected = new Set([...selected].filter(c => !tooSparse(c)));
  }
  function suggest() {
    selected = suggestion();
    touched = false;
  }
  $effect(() => {
    void cutoff; void minPresent;
    if (result && !touched) selected = suggestion();
  });

  function toggle(variable: string) {
    const next = new Set(selected);
    if (next.has(variable)) next.delete(variable); else next.add(variable);
    selected = next;
    touched = true;
  }
  const visible = (c: string) => c.toLowerCase().includes(search.trim().toLowerCase());

  /** Tick or untick every variable, or with a search only those it shows. Variables that cannot be analysed are never ticked. */
  function setAll(on: boolean) {
    const unusable = new Set(sections.unusable.map(u => u.variable));
    const next = new Set(selected);
    for (const c of columns.filter(visible)) {
      if (!on) next.delete(c);
      else if (!unusable.has(c)) next.add(c);
    }
    selected = next;
    touched = true;
  }
  const searching = $derived(search.trim() !== '');

  onMount(() => {
    dialog.showModal();
  });

  function save(e: SubmitEvent) {
    e.preventDefault();
    const filter = existing ?? store.addVariableFilter();
    store.updateVariableFilter(filter.id, { name: name.trim() || filter.name, mode: 'include', variables: columns.filter(c => selected.has(c)) });
    dialog.close();
  }
</script>

{#snippet row(variable: string, note: string, related: string = '')}
  {@const s = summaries.get(variable)}
  {#if s && visible(variable)}
    <label class="row" class:off={!selected.has(variable)}>
      <input type="checkbox" checked={selected.has(variable)} onchange={() => toggle(variable)} />
      <span class="var">{variable}</span>
      <span class="type">{s.numeric ? 'numeric' : `${s.distinct} ${s.distinct === 1 ? 'value' : 'values'}`}</span>
      <span class="related" title={related ? `Strength of the relation, 0 to 1: ${related}` : ''}>{related}</span>
      <span class="values" title={s.values}>{note || s.values}</span>
      <span class="count" class:sparse={tooSparse(variable)} title="Samples with a value, and without one">{s.present}{s.missing > 0 ? ` (${s.missing} missing)` : ''}</span>
    </label>
  {/if}
{/snippet}

<dialog bind:this={dialog} onclose={() => (variablePicker.open = false)} class="picker no-print" aria-labelledby="picker-title" data-testid="variable-picker">
  <form onsubmit={save}>
    <header>
      <h2 id="picker-title" class="text-base font-headline font-bold">Select metadata variables</h2>
      <p class="hint">
        The selection is saved as a variable filter. Choose it under Variables in an analysis (PERMANOVA table, Variable Screen, envfit, Metadata associations) to use only these.
        {#if sampleFilter}Values and groups are for the samples of “{sampleFilter.name}”.{/if}
      </p>
      <div class="controls">
        <label>Name <input class="select-field" bind:value={name} /></label>
        <label>Group cut-off <HelpTip about="Group cut-off" text="Variables related at least this strongly (0 to 1) are shown as one group, because they carry largely the same information. Of each group one variable is suggested: the one with the fewest missing values." />
          <input class="select-field narrow" type="number" min="0.05" max="1" step="0.05" bind:value={cutoff} /></label>
        <label>Min. samples with a value (%) <HelpTip about="Minimum samples with a value" text="A variable must have a value in at least this share of the samples; variables below it are unticked. 0 keeps all. Variables with many gaps shrink the number of samples an analysis can use." />
          <input class="select-field narrow" type="number" min="0" max="100" step="5" bind:value={minPresent} onchange={limitMissing} data-testid="min-present" /></label>
        <label class="grow">Search <input class="select-field" bind:value={search} placeholder="Variable name" /></label>
      </div>
    </header>

    <div class="list custom-scrollbar">
      {#if !result}
        <p class="hint status" data-testid="picker-no-run">Related variables are not grouped here: no Metadata associations analysis has been run yet. To get groups with a suggestion, run one in Analyses and open this window again.</p>
      {/if}
      {#each sections.groups as g, i}
        <h3>Group {i + 1}: related, pick one <span>({g.filter(v => selected.has(v)).length} of {g.length} selected · {range(g)})</span></h3>
        {#each g as v}{@render row(v, '', partner(v, g))}{/each}
      {/each}
      {#if sections.single.length > 0}
        <h3>{result ? 'Not related to other variables' : 'Variables'} <span>({sections.single.filter(v => selected.has(v)).length} of {sections.single.length} selected)</span></h3>
        {#each sections.single as v}{@render row(v, '')}{/each}
      {/if}
      {#if sections.outside.length > 0}
        <h3>Not in the analysis that was run <span>({sections.outside.filter(v => selected.has(v)).length} of {sections.outside.length} selected)</span></h3>
        {#each sections.outside as v}{@render row(v, '')}{/each}
      {/if}
      {#if sections.unusable.length > 0}
        <h3>Cannot be analysed</h3>
        {#each sections.unusable as u}{@render row(u.variable, u.reason)}{/each}
      {/if}
    </div>

    <footer>
      <span class="hint" data-testid="picker-count">{selected.size} of {columns.length} variables selected</span>
      <button type="button" class="link" onclick={() => setAll(true)} data-testid="picker-all">{searching ? 'Select all shown' : 'Select all'}</button>
      <button type="button" class="link" onclick={() => setAll(false)} data-testid="picker-none">{searching ? 'Unselect all shown' : 'Unselect all'}</button>
      {#if result}<button type="button" class="link" onclick={suggest}>Reset to suggestion</button>{/if}
      <span class="grow"></span>
      <button type="button" class="btn-ghost text-xs" onclick={() => dialog.close()}>Cancel</button>
      <button type="submit" class="btn-primary text-xs py-1.5 px-4" disabled={selected.size === 0}>{existing ? 'Save filter' : 'Create filter'}</button>
    </footer>
  </form>
</dialog>

<style>
  .picker {
    margin: auto;
    width: min(64rem, calc(100vw - 2rem));
    max-height: calc(100vh - 3rem);
    padding: 0;
    border-radius: 0.75rem;
    border: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface);
  }
  .picker::backdrop { background: rgb(0 0 0 / 0.6); }
  form { display: flex; flex-direction: column; max-height: calc(100vh - 3rem); }
  header { padding: 1.25rem 1.5rem 0.75rem; border-bottom: 1px solid var(--md-sys-color-outline-variant); }
  footer { display: flex; align-items: center; gap: 1rem; padding: 0.75rem 1.5rem; border-top: 1px solid var(--md-sys-color-outline-variant); }
  .grow { flex: 1; }
  .hint { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); line-height: 1.5; }
  .status { display: flex; align-items: center; gap: 0.4rem; padding: 0.5rem 0; }
  .controls { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; margin-top: 0.75rem; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  .controls label { display: flex; flex-direction: column; gap: 0.2rem; }
  .controls .narrow { width: 5rem; }
  .list { overflow-y: auto; padding: 0.5rem 1.5rem 1rem; flex: 1; min-height: 12rem; }
  h3 { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--md-sys-color-on-surface-variant); margin: 0.9rem 0 0.25rem; }
  h3 span { font-weight: 400; text-transform: none; letter-spacing: 0; }
  .row { display: grid; grid-template-columns: 1.1rem minmax(8rem, 14rem) 5rem minmax(0, 12rem) 1fr 8rem; gap: 0.6rem; align-items: baseline; padding: 0.2rem 0; font-size: 0.75rem; cursor: pointer; }
  .row:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 6%, transparent); }
  .row.off .var { color: var(--md-sys-color-on-surface-variant); }
  .row input { accent-color: var(--md-sys-color-primary); align-self: center; }
  .var { font-weight: 600; overflow-wrap: anywhere; }
  .related { font-size: 0.6875rem; color: var(--md-sys-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .type, .count { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  .count { text-align: right; }
  .count.sparse { color: var(--md-sys-color-error); }
  .values { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .link { font-size: 0.75rem; color: var(--md-sys-color-primary); }
  .link:disabled { opacity: 0.4; }
</style>

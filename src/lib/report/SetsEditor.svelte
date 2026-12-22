<script lang="ts">
  /**
   * Sample sets and taxon sets: made by marking points in a plot, or here from a list of names,
   * and changed here. See sampleSets.ts for what a set is.
   */
  import type { AppStore } from '$lib/store.svelte.js';
  import { parseNames } from '$lib/sampleSets.js';

  let { store }: { store: AppStore } = $props();

  type Kind = 'sample' | 'taxon';
  /** The set being written: a new one (`id` null) or the members of an existing one. */
  let draft = $state<{ kind: Kind; id: string | null; name: string; rank: string; text: string } | null>(null);
  let note = $state('');

  const OTU = 'Taxa as loaded (OTU / ASV)';
  const ranks = $derived(store.taxonomyRanks);
  const rankLabel = (rank: string) => rank || OTU;

  function open(kind: Kind, id: string | null) {
    note = '';
    if (id === null) {
      draft = { kind, id, name: '', rank: ranks[ranks.length - 1] ?? '', text: '' };
    } else if (kind === 'sample') {
      const s = store.sampleSets.find(x => x.id === id)!;
      draft = { kind, id, name: s.name, rank: '', text: s.samples.join('\n') };
    } else {
      const s = store.taxonSets.find(x => x.id === id)!;
      draft = { kind, id, name: s.name, rank: s.rank, text: s.taxa.join('\n') };
    }
  }

  /** Names of the draft, and those the dataset does not have. */
  const names = $derived(draft ? parseNames(draft.text) : []);
  const known = $derived.by(() => {
    if (!draft) return new Set<string>();
    return draft.kind === 'sample' ? new Set(store.phyloseqData?.sampleNames ?? []) : store.taxaAtRank(draft.rank);
  });
  const unknown = $derived(names.filter(n => !known.has(n)));
  const nameTaken = $derived.by(() => {
    if (!draft) return false;
    const all: { id: string; name: string }[] = draft.kind === 'sample' ? store.sampleSets : store.taxonSets;
    return all.some(s => s.name === draft!.name.trim() && s.id !== draft!.id);
  });
  const canSave = $derived(!!draft && draft.name.trim() !== '' && names.length > unknown.length && !nameTaken);

  function save() {
    if (!draft || !canSave) return;
    const found = names.filter(n => known.has(n));
    if (draft.kind === 'sample') {
      if (draft.id) store.setSampleSetMembers(draft.id, found);
      else store.saveSampleSet(draft.name, found);
    } else if (draft.id) store.setTaxonSetMembers(draft.id, draft.rank, found);
    else store.saveTaxonSet(draft.name, draft.rank, found);
    note = unknown.length > 0 ? `Saved ${found.length} names; ${unknown.length} not in the dataset were left out.` : '';
    draft = null;
  }

  function remove(kind: Kind, id: string, name: string, users: string[]) {
    if (users.length > 0 && !confirm(`“${name}” is used by ${users.join(', ')}. Delete it anyway? They then have nothing to show or keep.`)) return;
    if (kind === 'sample') store.removeSampleSet(id);
    else store.removeTaxonSet(id);
    if (draft?.id === id) draft = null;
  }

  function filterFor(id: string, keep: boolean) {
    const fid = store.taxonFilterForSet(id, keep);
    const f = store.getTaxonFilter(fid);
    note = f ? `Taxon filter “${f.name}” is ready: choose it under “Taxon filter” in a block or an analysis.` : '';
  }
</script>

{#snippet form()}
  {#if draft}
    <form class="card form" onsubmit={(e) => { e.preventDefault(); save(); }} data-testid="set-form">
      {#if draft.id === null}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="text-field" placeholder="Name of the set" bind:value={draft.name} autofocus aria-label="Name of the set" data-testid="set-form-name" />
      {/if}
      {#if draft.kind === 'taxon'}
        <label class="note">The names are
          <select class="select-field !py-1 text-xs" bind:value={draft.rank} data-testid="set-form-rank">
            {#each ranks as r (r)}<option value={r}>{r}</option>{/each}
            <option value="">{OTU}</option>
          </select></label>
      {/if}
      <textarea class="text-field names custom-scrollbar" rows="6" bind:value={draft.text} spellcheck="false" data-testid="set-form-names"
        placeholder={draft.kind === 'sample' ? 'Sample names, one per line or separated by commas' : 'Taxon names, one per line or separated by commas'}></textarea>
      <p class="note">
        {names.length - unknown.length} of {names.length} names found in the dataset.
        {#if unknown.length > 0}<span class="warn">Not found: {unknown.slice(0, 5).join(', ')}{unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}.</span>{/if}
        {#if nameTaken}<span class="warn">A set of this name exists.</span>{/if}
      </p>
      <div class="actions">
        <button type="submit" class="link" disabled={!canSave} data-testid="set-form-save">Save</button>
        <button type="button" class="link" onclick={() => (draft = null)}>Cancel</button>
      </div>
    </form>
  {/if}
{/snippet}

<section class="space-y-2" data-testid="sample-sets">
  <div class="head">
    <span class="title">Sample sets</span>
    <button class="add" onclick={() => open('sample', null)} data-testid="new-sample-set"><span class="material-symbols-outlined text-xs">add</span>New</button>
  </div>
  <p class="note">Named groups of samples. Each is a metadata variable “Set: name”, usable under Color by, Group by and in sample filters. Also made by marking samples in a plot.</p>
  {#each store.sampleSets as s (s.id)}
    {@const users = store.sampleSetUsers(s.id)}
    <div class="card">
      <div class="line">
        <input class="text-field" value={s.name} aria-label="Name of the sample set"
          onchange={(e) => { if (!store.renameSampleSet(s.id, e.currentTarget.value)) e.currentTarget.value = s.name; }} />
        <button class="icon" onclick={() => remove('sample', s.id, s.name, users)} aria-label="Delete sample set" title="Delete sample set"><span class="material-symbols-outlined text-sm">delete</span></button>
      </div>
      <p class="note">{s.samples.length} samples{users.length > 0 ? ` · used ${users.length}×` : ''} ·
        <button class="link" onclick={() => open('sample', s.id)} data-testid="edit-sample-set">Edit samples</button></p>
      {#if draft?.id === s.id}{@render form()}{/if}
    </div>
  {/each}
  {#if draft?.kind === 'sample' && draft.id === null}{@render form()}{/if}
</section>

<section class="space-y-2" data-testid="taxon-sets">
  <div class="head">
    <span class="title">Taxon sets</span>
    <button class="add" onclick={() => open('taxon', null)} data-testid="new-taxon-set"><span class="material-symbols-outlined text-xs">add</span>New</button>
  </div>
  <p class="note">Named groups of taxa of one rank. Use one as a taxon filter, or to highlight its taxa in the differential abundance plot and table. Also made by marking taxa in that plot.</p>
  {#each store.taxonSets as s (s.id)}
    {@const users = store.taxonSetUsers(s.id)}
    <div class="card">
      <div class="line">
        <input class="text-field" value={s.name} aria-label="Name of the taxon set"
          onchange={(e) => { if (!store.renameTaxonSet(s.id, e.currentTarget.value)) e.currentTarget.value = s.name; }} />
        <button class="icon" onclick={() => remove('taxon', s.id, s.name, users)} aria-label="Delete taxon set" title="Delete taxon set"><span class="material-symbols-outlined text-sm">delete</span></button>
      </div>
      <p class="note">{s.taxa.length} taxa · {rankLabel(s.rank)}{users.length > 0 ? ` · used ${users.length}×` : ''} ·
        <button class="link" onclick={() => open('taxon', s.id)} data-testid="edit-taxon-set">Edit taxa</button></p>
      <p class="note">Make a taxon filter:
        <button class="link" onclick={() => filterFor(s.id, true)} data-testid="filter-only">only these taxa</button> ·
        <button class="link" onclick={() => filterFor(s.id, false)} data-testid="filter-without">all but these</button></p>
      {#if draft?.id === s.id}{@render form()}{/if}
    </div>
  {/each}
  {#if draft?.kind === 'taxon' && draft.id === null}{@render form()}{/if}
  {#if note}<p class="note" data-testid="sets-note"><strong>{note}</strong></p>{/if}
</section>

<style>
  .head { display: flex; align-items: center; justify-content: space-between; }
  .title { font-size: 0.625rem; text-transform: uppercase; font-weight: 700; letter-spacing: 0.1em; color: var(--md-sys-color-on-surface-variant); }
  .add { display: flex; align-items: center; gap: 0.25rem; padding: 0.125rem 0.5rem; border-radius: 0.25rem; font-size: 0.6875rem; color: var(--md-sys-color-primary); }
  .add:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent); }
  .card { border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 40%, transparent); border-radius: 0.375rem; padding: 0.6rem; display: flex; flex-direction: column; gap: 0.35rem; }
  .form { background: var(--md-sys-color-surface-container); }
  .line { display: flex; align-items: center; gap: 0.5rem; }
  .icon { color: var(--md-sys-color-on-surface-variant); }
  .icon:hover { color: var(--md-sys-color-on-surface); }
  .text-field {
    width: 100%; padding: 0.4rem 0.55rem; border-radius: 0.25rem; font-size: 0.75rem;
    background: var(--md-sys-color-surface-container-lowest); color: var(--md-sys-color-on-surface);
    border: 1px solid transparent; outline: none;
  }
  .text-field:focus { border-color: var(--md-sys-color-primary); }
  .names { font-family: ui-monospace, monospace; font-size: 0.6875rem; resize: vertical; }
  .note { font-size: 0.625rem; line-height: 1.5; color: var(--md-sys-color-on-surface-variant); }
  .note strong { color: var(--md-sys-color-on-surface); font-weight: 600; }
  .warn { color: var(--md-sys-color-error); }
  .actions { display: flex; gap: 0.75rem; }
  .link { font-size: 0.6875rem; color: var(--md-sys-color-primary); }
  .link:hover:not(:disabled) { text-decoration: underline; }
  .link:disabled { opacity: 0.4; }
</style>

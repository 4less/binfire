<script lang="ts">
  import SearchSelect from './SearchSelect.svelte';
  import type { AppStore } from '$lib/store.svelte.js';
  import type { ColumnType } from '$lib/types.js';
  import { recodeTarget } from '$lib/recode.js';
  import { COLUMN_TYPE_LABELS } from '$lib/columnTypes.js';
  import SetsEditor from './SetsEditor.svelte';
  import { isSetColumn } from '$lib/sampleSets.js';

  interface Props {
    store: AppStore;
    onClose: () => void;
  }

  let { store, onClose }: Props = $props();

  /** Values listed per recode before "show all" (columns can have hundreds). */
  const VALUE_LIMIT = 40;
  let showAll = $state<Record<string, boolean>>({});

  const TYPES = Object.entries(COLUMN_TYPE_LABELS) as [ColumnType, string][];
  let columnSearch = $state('');
  const shownColumns = $derived(
    // A sample set is a variable too, but its type is fixed.
    store.columnInfo.filter(c => !isSetColumn(c.name) && c.name.toLowerCase().includes(columnSearch.trim().toLowerCase()))
  );
</script>

<aside class="no-print fixed right-0 top-16 h-[calc(100vh-4rem-2rem)] w-96 z-40 bg-surface-container-low
              border-l border-outline-variant/30 shadow-[-10px_0_30px_rgba(0,0,0,0.15)] flex flex-col
              overflow-y-auto custom-scrollbar">
  <div class="p-5 border-b border-outline-variant/20 flex items-center justify-between">
    <div>
      <h2 class="text-tertiary font-bold text-[10px] uppercase tracking-widest mb-0.5">Edit Data</h2>
      <p class="text-on-surface-variant text-[10px]">Changes apply to every plot, filter and test</p>
    </div>
    <button onclick={onClose} class="text-on-surface-variant hover:text-on-surface" aria-label="Close">
      <span class="material-symbols-outlined text-sm">close</span>
    </button>
  </div>

  <div class="p-5 space-y-4 flex-1">
    <section class="space-y-2">
      <span class="text-[10px] uppercase font-bold tracking-widest text-on-surface-variant">Column types</span>
      {#if store.columnInfo.length === 0}
        <p class="text-[11px] text-on-surface-variant/70 italic">This dataset has no metadata columns.</p>
      {:else}
        <p class="note">Detected from the values. Numeric columns are tested as a trend, the others as groups.</p>
        {#if store.columnInfo.length > 8}
          <input class="text-field" type="search" placeholder="Search columns…" aria-label="Search columns" bind:value={columnSearch} />
        {/if}
        <div class="types custom-scrollbar">
          {#each shownColumns as c (c.name)}
            <div class="type-row">
              <span class="orig-text" title={c.name}>{c.name}</span>
              <select class="select-field !w-36 !py-1 text-xs flex-shrink-0" aria-label="Type of {c.name}"
                value={store.columnTypes[c.name] ?? ''}
                onchange={(e) => store.setColumnType(c.name, (e.currentTarget.value || null) as ColumnType | null)}>
                <option value="">Auto: {COLUMN_TYPE_LABELS[c.inferred].toLowerCase()}</option>
                {#each TYPES as [type, label]}<option value={type}>{label}</option>{/each}
              </select>
            </div>
            {#if c.unreadable > 0}
              <p class="warn">{c.unreadable} value{c.unreadable === 1 ? ' is' : 's are'} not {c.type} and now count{c.unreadable === 1 ? 's' : ''} as missing.</p>
            {/if}
          {:else}
            <p class="note">No column matches.</p>
          {/each}
        </div>
      {/if}
    </section>

    <div class="flex items-center justify-between">
      <span class="text-[10px] uppercase font-bold tracking-widest text-on-surface-variant">Rename values</span>
      <button onclick={() => store.addRecode()}
        class="text-primary hover:bg-primary/10 rounded px-2 py-0.5 text-[11px] flex items-center gap-1">
        <span class="material-symbols-outlined text-xs">add</span>New mapping
      </button>
    </div>

    {#if store.recodes.length === 0}
      <p class="text-[11px] text-on-surface-variant/70 italic leading-relaxed">
        Map the values of a metadata column to new ones — for example long questionnaire answers to short labels.
        Give several values the same new name to merge them into one group.
      </p>
    {/if}

    {#each store.recodes as r (r.id)}
      {@const values = r.column ? store.recodeValues(r.id) : []}
      {@const shown = showAll[r.id] ? values : values.slice(0, VALUE_LIMIT)}
      {@const mapped = values.filter(v => r.map[v.value]).length}
      <div class="recode-card">
        <div class="flex items-center gap-2">
          <SearchSelect options={store.recodeColumns(r.id)} value={r.column} clearable placeholder="Choose a column…"
            noun="columns" ariaLabel="Column" onChange={(column) => store.updateRecode(r.id, { column })} />
          <button onclick={() => store.removeRecode(r.id)} class="text-on-surface-variant hover:text-error"
            title="Remove this mapping" aria-label="Remove mapping">
            <span class="material-symbols-outlined text-sm">delete</span>
          </button>
        </div>

        {#if r.column}
          <label class="row-label" for="target-{r.id}">Save as new column <span class="opt">(optional)</span></label>
          <input id="target-{r.id}" class="text-field" type="text"
            placeholder="Leave empty to replace “{r.column}”"
            value={r.target ?? ''}
            onchange={(e) => store.updateRecode(r.id, { target: (e.target as HTMLInputElement).value.trim() || undefined })} />

          <div class="row-label flex items-center justify-between">
            <span>{values.length} value{values.length === 1 ? '' : 's'} · {mapped} renamed</span>
            {#if mapped > 0}
              <button class="link" onclick={() => store.updateRecode(r.id, { map: {} })}>Clear all</button>
            {/if}
          </div>

          <div class="values">
            {#each shown as v (v.value)}
              <div class="value-row">
                <div class="orig" title={v.value}>
                  <span class="orig-text" class:missing={v.value === ''}>{v.value === '' ? '(missing)' : v.value}</span>
                  <span class="count">{v.count}</span>
                </div>
                <input class="text-field" type="text" placeholder="keep as is" aria-label="New value for {v.value}"
                  value={r.map[v.value] ?? ''}
                  onchange={(e) => store.setRecodeValue(r.id, v.value, (e.target as HTMLInputElement).value)} />
              </div>
            {/each}
          </div>
          {#if values.length > VALUE_LIMIT}
            <button class="link" onclick={() => (showAll[r.id] = !showAll[r.id])}>
              {showAll[r.id] ? 'Show fewer' : `Show all ${values.length} values`}
            </button>
          {/if}
          <p class="note">
            Writes to <strong>{recodeTarget(r)}</strong>. Filters that match the old values of this column need updating.
          </p>
        {/if}
      </div>
    {/each}

    <SetsEditor {store} />
  </div>
</aside>

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .text-tertiary { color: var(--md-sys-color-tertiary); }
  .text-primary { color: var(--md-sys-color-primary); }
  .bg-surface-container-low { background-color: var(--md-sys-color-surface-container-low); }
  .recode-card {
    display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; border-radius: 0.5rem;
    background: var(--md-sys-color-surface-container);
    border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
  .row-label {
    font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700;
    color: var(--md-sys-color-on-surface-variant); margin-top: 0.25rem;
  }
  .row-label .opt { text-transform: none; letter-spacing: 0; font-weight: 400; opacity: 0.7; }
  .text-field {
    width: 100%; padding: 0.4rem 0.55rem; border-radius: 0.25rem; font-size: 0.75rem;
    background: var(--md-sys-color-surface-container-lowest); color: var(--md-sys-color-on-surface);
    border: 1px solid transparent; outline: none;
  }
  .text-field:focus { border-color: var(--md-sys-color-primary); }
  .text-field::placeholder { color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 55%, transparent); font-style: italic; }
  .types { display: flex; flex-direction: column; gap: 0.35rem; max-height: 18rem; overflow-y: auto; }
  .type-row { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-size: 0.75rem; color: var(--md-sys-color-on-surface); }
  .warn { font-size: 0.625rem; line-height: 1.4; color: var(--md-sys-color-error); }
  .values { display: flex; flex-direction: column; gap: 0.5rem; }
  .value-row { display: flex; flex-direction: column; gap: 0.2rem; }
  .orig { display: flex; align-items: baseline; gap: 0.4rem; font-size: 0.6875rem; color: var(--md-sys-color-on-surface); }
  .orig-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .orig-text.missing { font-style: italic; color: var(--md-sys-color-on-surface-variant); }
  .count { flex-shrink: 0; font-family: ui-monospace, monospace; font-size: 0.625rem; color: var(--md-sys-color-on-surface-variant); }
  .link { align-self: flex-start; font-size: 0.6875rem; color: var(--md-sys-color-primary); text-transform: none; letter-spacing: 0; font-weight: 400; }
  .link:hover { text-decoration: underline; }
  .note { font-size: 0.625rem; font-style: italic; line-height: 1.4; color: var(--md-sys-color-on-surface-variant); }
  .note strong { font-style: normal; color: var(--md-sys-color-on-surface); }
</style>

<script lang="ts">
  import { onMount, tick } from 'svelte';

  interface Props {
    options: string[];
    selected: string[];
    onChange: (next: string[]) => void;
    placeholder?: string;
    /** What is being picked, e.g. "taxa" or "variables". */
    noun?: string;
    /** Display names for options whose value is not meant to be read. */
    labels?: Record<string, string>;
    /** Max matches rendered at once (keeps large taxa lists responsive). */
    limit?: number;
  }

  let { options, selected, onChange, placeholder = 'Select…', noun = 'taxa', labels = {}, limit = 200 }: Props = $props();

  let open = $state(false);
  let query = $state('');
  let rootEl = $state<HTMLDivElement>();
  let searchEl = $state<HTMLInputElement>();

  const labelOf = (o: string) => labels[o] ?? o;
  const selectedSet = $derived(new Set(selected));

  const filtered = $derived((() => {
    const q = query.trim().toLowerCase();
    const matches = q ? options.filter(o => labelOf(o).toLowerCase().includes(q)) : options;
    return { shown: matches.slice(0, limit), total: matches.length };
  })());

  async function toggleOpen() {
    open = !open;
    if (open) {
      await tick();
      searchEl?.focus();
    }
  }

  function toggle(name: string) {
    const next = selectedSet.has(name) ? selected.filter(s => s !== name) : [...selected, name];
    onChange(next);
  }

  function clearAll() {
    onChange([]);
  }

  onMount(() => {
    function handleClickOutside(e: MouseEvent) {
      if (rootEl && !rootEl.contains(e.target as Node)) open = false;
    }
    document.addEventListener('click', handleClickOutside, true);
    return () => document.removeEventListener('click', handleClickOutside, true);
  });
</script>

<div class="taxon-multiselect relative" bind:this={rootEl}>
  <button type="button" onclick={toggleOpen}
    class="trigger select-field flex items-center justify-between gap-2 text-left">
    <span class="truncate {selected.length ? 'text-on-surface' : 'text-on-surface-variant/60'}">
      {selected.length === 0
        ? placeholder
        : selected.length === 1
          ? labelOf(selected[0])
          : `${selected.length} ${noun} selected`}
    </span>
    <span class="material-symbols-outlined flex-shrink-0 text-on-surface-variant" style="font-size:18px">
      {open ? 'expand_less' : 'expand_more'}
    </span>
  </button>

  {#if open}
    <div class="panel absolute left-0 right-0 mt-1 z-50 rounded-lg border border-outline
                bg-surface-container shadow-xl overflow-hidden">
      <div class="p-2 border-b border-outline-variant/30 flex items-center gap-2">
        <span class="material-symbols-outlined text-on-surface-variant" style="font-size:16px">search</span>
        <input bind:this={searchEl} bind:value={query}
          placeholder="Search {noun}…"
          class="flex-1 bg-transparent text-xs text-on-surface outline-none" />
        {#if selected.length}
          <button type="button" onclick={clearAll}
            class="text-[10px] text-on-surface-variant hover:text-primary whitespace-nowrap">Clear ({selected.length})</button>
        {/if}
      </div>

      <div class="options max-h-60 overflow-y-auto custom-scrollbar py-1">
        {#if filtered.shown.length === 0}
          <div class="px-3 py-2 text-[11px] text-on-surface-variant/60 italic">No matches.</div>
        {:else}
          {#each filtered.shown as name (name)}
            <label class="option flex items-center gap-2 px-3 py-1.5 cursor-pointer text-xs text-on-surface">
              <input type="checkbox" checked={selectedSet.has(name)} onchange={() => toggle(name)} />
              <span class="truncate">{labelOf(name)}</span>
            </label>
          {/each}
          {#if filtered.total > filtered.shown.length}
            <div class="px-3 py-2 text-[10px] text-on-surface-variant/60 italic">
              Showing {filtered.shown.length} of {filtered.total} — refine your search to see more.
            </div>
          {/if}
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .text-on-surface { color: var(--md-sys-color-on-surface); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .border-outline { border-color: var(--md-sys-color-outline); }
  .bg-surface-container { background-color: var(--md-sys-color-surface-container); }
  .option:hover { background-color: var(--md-sys-color-surface-container-high); }
</style>

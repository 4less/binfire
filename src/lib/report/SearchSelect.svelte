<script lang="ts">
  /** Single-choice dropdown with a search box, for lists too long for a plain select. */
  import { onMount, tick } from 'svelte';

  interface Option { value: string; label: string }

  interface Props {
    options: (string | Option)[];
    /** Selected value; '' or null = nothing selected. */
    value: string | null | undefined;
    onChange: (value: string) => void;
    /** Shown when nothing is selected. With `clearable` it is also the first entry, which clears the choice. */
    placeholder?: string;
    clearable?: boolean;
    /** What is being picked, e.g. "variables". */
    noun?: string;
    /** Id of the button, so a `<label for>` can point to it. */
    id?: string;
    ariaLabel?: string;
    /** Extra classes for the button. */
    triggerClass?: string;
  }

  let {
    options, value, onChange, placeholder = 'Select…', clearable = false,
    noun = 'variables', id, ariaLabel, triggerClass = ''
  }: Props = $props();

  let open = $state(false);
  let query = $state('');
  /** Entry the keyboard is on. */
  let active = $state(0);
  let rootEl = $state<HTMLDivElement>();
  let triggerEl = $state<HTMLButtonElement>();
  let searchEl = $state<HTMLInputElement>();
  let listEl = $state<HTMLDivElement>();
  const listId = $props.id();

  const entries = $derived<Option[]>(options.map(o => (typeof o === 'string' ? { value: o, label: o } : o)));
  const current = $derived(value ? (entries.find(o => o.value === value)?.label ?? value) : null);
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (q) return entries.filter(o => o.label.toLowerCase().includes(q));
    return clearable ? [{ value: '', label: placeholder }, ...entries] : entries;
  });

  async function scrollToActive() {
    await tick();
    listEl?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  async function show() {
    open = true;
    query = '';
    active = Math.max(0, shown.findIndex(o => o.value === (value ?? '')));
    await tick();
    searchEl?.focus();
    scrollToActive();
  }

  function close() {
    open = false;
    triggerEl?.focus();
  }

  function choose(o: Option | undefined) {
    if (!o) return;
    close();
    if (o.value !== (value ?? '')) onChange(o.value);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') active = Math.min(shown.length - 1, active + 1);
    else if (e.key === 'ArrowUp') active = Math.max(0, active - 1);
    else if (e.key === 'Enter') choose(shown[active]);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') { open = false; return; }
    else return;
    e.preventDefault();
    scrollToActive();
  }

  onMount(() => {
    function handleClickOutside(e: MouseEvent) {
      if (rootEl && !rootEl.contains(e.target as Node)) open = false;
    }
    document.addEventListener('click', handleClickOutside, true);
    return () => document.removeEventListener('click', handleClickOutside, true);
  });
</script>

<div class="search-select" bind:this={rootEl}>
  <button type="button" {id} bind:this={triggerEl} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
    title={current ?? undefined}
    onclick={() => (open ? close() : show())}
    onkeydown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show(); } }}
    class="select-field trigger {triggerClass}">
    <span class="text" class:empty={current === null}>{current ?? placeholder}</span>
    <span class="material-symbols-outlined" style="font-size:16px">{open ? 'expand_less' : 'expand_more'}</span>
  </button>

  {#if open}
    <div class="panel">
      <div class="search">
        <span class="material-symbols-outlined" style="font-size:16px">search</span>
        <input bind:this={searchEl} bind:value={query} oninput={() => (active = 0)} onkeydown={onKey}
          role="combobox" aria-expanded="true" aria-controls={listId}
          aria-activedescendant={shown.length ? `${listId}-${active}` : undefined}
          aria-label="Search {noun}" placeholder="Search {noun}…" />
      </div>
      <div class="list custom-scrollbar" role="listbox" id={listId} bind:this={listEl}>
        {#each shown as o, i (o.value)}
          <button type="button" role="option" id="{listId}-{i}" tabindex="-1" aria-selected={o.value === (value ?? '')}
            class="option" class:active={i === active} class:selected={o.value === (value ?? '')} class:none={o.value === ''}
            title={o.label} onclick={() => choose(o)} onmousemove={() => (active = i)}>{o.label}</button>
        {:else}
          <div class="no-match">No matches.</div>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .search-select { position: relative; min-width: 0; width: 100%; }
  .trigger { display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; text-align: left; }
  .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .text.empty { opacity: 0.7; }
  .material-symbols-outlined { flex-shrink: 0; color: var(--md-sys-color-on-surface-variant); }
  .panel {
    position: absolute; left: 0; top: 100%; z-index: 50; margin-top: 0.25rem;
    width: 100%; min-width: 15rem; overflow: hidden;
    border: 1px solid var(--md-sys-color-outline); border-radius: 0.5rem;
    background: var(--md-sys-color-surface-container); box-shadow: 0 12px 28px rgba(0, 0, 0, 0.4);
  }
  .search {
    display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem;
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
  .search input { flex: 1; min-width: 0; background: transparent; outline: none; font-size: 0.75rem; color: var(--md-sys-color-on-surface); }
  .list { max-height: 15rem; overflow-y: auto; padding: 0.25rem 0; }
  .option {
    display: block; width: 100%; padding: 0.35rem 0.75rem; text-align: left; font-size: 0.75rem;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--md-sys-color-on-surface);
  }
  .option.none { font-style: italic; color: var(--md-sys-color-on-surface-variant); }
  .option.active { background: var(--md-sys-color-surface-container-high); }
  .option.selected { color: var(--md-sys-color-primary); font-weight: 600; }
  .no-match { padding: 0.5rem 0.75rem; font-size: 0.6875rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); }
</style>

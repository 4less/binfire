<script lang="ts">
  import { onMount } from 'svelte';
  import type { PlotType } from '$lib/types.js';
  import { PLOT_TYPES } from './blockMeta.js';

  interface Props {
    /** Insert position in the block array. */
    index: number;
    onAddText: (index: number, style: 'heading' | 'body') => void;
    onAddPlot: (plotType: PlotType, index: number) => void;
    /** Always show the divider line (e.g. empty report) rather than reveal on hover. */
    alwaysVisible?: boolean;
  }

  let { index, onAddText, onAddPlot, alwaysVisible = false }: Props = $props();

  let showMenu = $state(false);
  let menuEl = $state<HTMLDivElement>();

  function close() {
    showMenu = false;
  }

  onMount(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuEl && !menuEl.contains(e.target as Node)) close();
    }
    document.addEventListener('click', handleClickOutside, true);
    return () => document.removeEventListener('click', handleClickOutside, true);
  });
</script>

<div class="add-zone group relative flex items-center {alwaysVisible ? 'is-visible' : ''}">
  <div class="line flex-1 h-px bg-outline-variant transition-opacity duration-200"></div>

  <div class="relative mx-3 flex-shrink-0" bind:this={menuEl}>
    <button
      onclick={(e) => { e.stopPropagation(); showMenu = !showMenu; }}
      class="add-btn w-5 h-5 rounded-full border border-outline-variant flex items-center justify-center
             text-on-surface-variant hover:!opacity-100 hover:border-primary hover:text-primary
             hover:bg-surface-container-high transition-all duration-200 text-sm font-bold leading-none"
      title="Add block here"
      aria-label="Add block here"
    >+</button>

    {#if showMenu}
      <div class="add-menu absolute left-1/2 -translate-x-1/2 mt-1 z-50
                  bg-surface-container border border-outline rounded-lg shadow-xl
                  min-w-56 overflow-hidden py-1">
        <div class="px-3 pt-1.5 pb-1 text-[9px] uppercase tracking-widest text-on-surface-variant/50">Text</div>
        <button class="menu-item" onclick={() => { onAddText(index, 'heading'); close(); }}>
          <span class="material-symbols-outlined" style="font-size:18px">title</span>Heading
        </button>
        <button class="menu-item" onclick={() => { onAddText(index, 'body'); close(); }}>
          <span class="material-symbols-outlined" style="font-size:18px">notes</span>Text block
        </button>

        <div class="px-3 pt-2 pb-1 text-[9px] uppercase tracking-widest text-on-surface-variant/50">Plot</div>
        {#each PLOT_TYPES as p}
          <button class="menu-item" onclick={() => { onAddPlot(p.type, index); close(); }}>
            <span class="material-symbols-outlined" style="font-size:18px">{p.icon}</span>{p.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <div class="line flex-1 h-px bg-outline-variant transition-opacity duration-200"></div>
</div>

<style>
  .bg-outline-variant { background-color: var(--md-sys-color-outline-variant); }
  .border-outline-variant { border-color: var(--md-sys-color-outline-variant); }
  .border-outline { border-color: var(--md-sys-color-outline); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .bg-surface-container { background-color: var(--md-sys-color-surface-container); }
  .hover\:bg-surface-container-high:hover { background-color: var(--md-sys-color-surface-container-high); }
  .hover\:border-primary:hover { border-color: var(--md-sys-color-primary); }
  .hover\:text-primary:hover { color: var(--md-sys-color-primary); }
  .add-menu { top: 100%; }

  /* The button may be taller than the gap: it then overlaps the block edges while hovered. */
  .add-zone { height: var(--block-gap); }
  .add-zone.is-visible { height: 2.25rem; }
  .add-zone:not(:hover):not(:focus-within) .add-btn { pointer-events: none; }
  .add-zone.is-visible .add-btn { pointer-events: auto !important; }

  /* Reveal on hover, unless alwaysVisible */
  .line { opacity: 0; }
  .add-btn { opacity: 0; }
  .group:hover .line { opacity: 0.6; }
  .group:hover .add-btn { opacity: 1; }
  .is-visible .line { opacity: 0.4; }
  .is-visible .add-btn { opacity: 1; }

  :global(.menu-item) {
    width: 100%;
    text-align: left;
    padding: 0.5rem 1rem;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 0.8125rem;
    color: var(--md-sys-color-on-surface);
    transition: background-color 0.12s;
  }
  :global(.menu-item:hover) { background-color: var(--md-sys-color-surface-container-high); }
  :global(.menu-item .material-symbols-outlined) { color: var(--md-sys-color-on-surface-variant); }
</style>

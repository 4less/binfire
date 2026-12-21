<script lang="ts">
  import { onMount } from 'svelte';
  import type { BetaView, PlotType } from '$lib/types.js';
  import { ADD_GROUPS } from './blockMeta.js';

  interface Props {
    /** Insert position in the block array. */
    index: number;
    onAddText: (index: number, style: 'heading' | 'body') => void;
    onAddPlot: (plotType: PlotType, index: number, betaView?: BetaView) => void;
    /** Always show the divider line (e.g. empty report) rather than reveal on hover. */
    alwaysVisible?: boolean;
  }

  let { index, onAddText, onAddPlot, alwaysVisible = false }: Props = $props();

  let showMenu = $state(false);
  let menuEl = $state<HTMLDivElement>();
  /** The group whose blocks are listed; one at a time keeps the menu short. */
  let openGroup = $state<string | null>(null);
  /** Where the submenu of the open group goes: beside its row, on the side that has room. */
  let fly = $state({ top: 0, left: false });
  let flyEl = $state<HTMLDivElement>();

  function openSub(title: string, row: HTMLElement) {
    const box = row.getBoundingClientRect();
    const menu = row.closest('.add-menu')!.getBoundingClientRect();
    fly = { top: box.top - menu.top, left: menu.right + 250 > window.innerWidth };
    openGroup = title;
  }

  /** Top and bottom of what is visible around `el`: the window, cut by the scrolling areas it sits in. */
  function visibleSpan(el: HTMLElement): { top: number; bottom: number } {
    let top = 0, bottom = window.innerHeight;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) continue;
      const box = p.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    // The bars fixed to the top and the bottom of the window lie over the page.
    for (const bar of document.querySelectorAll<HTMLElement>('header, footer')) {
      if (getComputedStyle(bar).position !== 'fixed') continue;
      const box = bar.getBoundingClientRect();
      if (box.top <= 0) top = Math.max(top, box.bottom);
      else if (box.bottom >= window.innerHeight) bottom = Math.min(bottom, box.top);
    }
    return { top: top + 8, bottom: bottom - 8 };
  }

  /** The menu opens above the button when there is more room there. */
  let upward = $state(false);
  let panelEl = $state<HTMLDivElement>();
  /** Tallest the panels may get, so that all of each can be reached, by scrolling if need be. */
  let maxHeight = $state(0);

  $effect(() => {
    if (!showMenu || !menuEl) return;
    const span = visibleSpan(menuEl);
    const button = menuEl.getBoundingClientRect();
    const below = span.bottom - button.bottom - 4, above = button.top - span.top - 4;
    upward = (panelEl?.scrollHeight ?? 0) > below && above > below;
    maxHeight = span.bottom - span.top;
  });

  // Keep the submenu in view: move it up when it would run past the bottom, never past the top.
  $effect(() => {
    if (!openGroup || !flyEl || !menuEl) return;
    const span = visibleSpan(menuEl);
    const box = flyEl.getBoundingClientRect();
    const shift = Math.min(Math.max(0, box.bottom - span.bottom), Math.max(0, box.top - span.top));
    if (shift > 0) fly.top -= shift;
  });

  function close() {
    showMenu = false;
    openGroup = null;
    upward = false;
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
      <div class="add-menu absolute left-1/2 -translate-x-1/2 z-50" class:upward>
        <div class="panel min-w-60 py-1" role="menu" bind:this={panelEl} style:max-height={maxHeight ? `${maxHeight}px` : undefined}>
          <div class="px-3 pt-1.5 pb-1 text-[9px] uppercase tracking-widest text-on-surface-variant/50">Text</div>
          <button class="menu-item" role="menuitem" onmouseenter={() => (openGroup = null)} onclick={() => { onAddText(index, 'heading'); close(); }}>
            <span class="material-symbols-outlined" style="font-size:18px">title</span>Heading
          </button>
          <button class="menu-item" role="menuitem" onmouseenter={() => (openGroup = null)} onclick={() => { onAddText(index, 'body'); close(); }}>
            <span class="material-symbols-outlined" style="font-size:18px">notes</span>Text block
          </button>

          <div class="px-3 pt-2 pb-1 text-[9px] uppercase tracking-widest text-on-surface-variant/50">Plots and tables</div>
          {#each ADD_GROUPS as g}
            {#if g.items.length === 1}
              <button class="menu-item" role="menuitem" data-add={g.items[0].type} onmouseenter={() => (openGroup = null)}
                onclick={() => { onAddPlot(g.items[0].type, index, g.items[0].betaView); close(); }}>
                <span class="material-symbols-outlined" style="font-size:18px">{g.icon}</span>{g.title}
              </button>
            {:else}
              <button class="menu-item" class:active={openGroup === g.title} role="menuitem" aria-haspopup="menu" aria-expanded={openGroup === g.title} data-add-group={g.title}
                onmouseenter={(e) => openSub(g.title, e.currentTarget)} onclick={(e) => openSub(g.title, e.currentTarget)}>
                <span class="material-symbols-outlined" style="font-size:18px">{g.icon}</span>{g.title}
                <span class="material-symbols-outlined ml-auto" style="font-size:18px">chevron_right</span>
              </button>
            {/if}
          {/each}
        </div>
        {#each ADD_GROUPS.filter(g => g.title === openGroup) as g (g.title)}
          <div class="panel fly py-1" class:to-left={fly.left} style:top="{fly.top}px" style:max-height={maxHeight ? `${maxHeight}px` : undefined} role="menu" bind:this={flyEl}>
            {#each g.items as p}
              <button class="menu-item" role="menuitem" data-add={p.betaView ?? p.type} onclick={() => { onAddPlot(p.type, index, p.betaView); close(); }}>
                <span class="material-symbols-outlined" style="font-size:18px">{p.icon}</span>{p.label}
              </button>
            {/each}
          </div>
        {/each}
      </div>
    {/if}
  </div>

  <div class="line flex-1 h-px bg-outline-variant transition-opacity duration-200"></div>
</div>

<style>
  .bg-outline-variant { background-color: var(--md-sys-color-outline-variant); }
  .border-outline-variant { border-color: var(--md-sys-color-outline-variant); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .hover\:bg-surface-container-high:hover { background-color: var(--md-sys-color-surface-container-high); }
  .hover\:border-primary:hover { border-color: var(--md-sys-color-primary); }
  .hover\:text-primary:hover { color: var(--md-sys-color-primary); }
  .add-menu { top: calc(100% + 0.25rem); }
  .add-menu.upward { top: auto; bottom: calc(100% + 0.25rem); }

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
  .panel {
    background-color: var(--md-sys-color-surface-container);
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 0.5rem;
    box-shadow: 0 12px 28px rgb(0 0 0 / 0.25);
    overflow-y: auto;
  }
  /* Beside the main menu, overlapping it by a pixel so the pointer never leaves the menu on the way. */
  .fly { position: absolute; left: calc(100% - 1px); width: max-content; min-width: 14rem; }
  .fly.to-left { left: auto; right: calc(100% - 1px); }
  :global(.menu-item.active) { background-color: var(--md-sys-color-surface-container-high); }
  :global(.menu-item:hover) { background-color: var(--md-sys-color-surface-container-high); }
  :global(.menu-item .material-symbols-outlined) { color: var(--md-sys-color-on-surface-variant); }
</style>

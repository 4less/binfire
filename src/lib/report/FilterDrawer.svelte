<script lang="ts">
  import type { AppStore } from '$lib/store.svelte.js';
  import FilterEditor from './FilterEditor.svelte';

  interface Props {
    store: AppStore;
    onClose: () => void;
  }

  let { store, onClose }: Props = $props();
</script>

<aside class="no-print fixed right-0 top-16 h-[calc(100vh-4rem-2rem)] w-80 z-40 bg-surface-container-low
              border-l border-outline-variant/30 shadow-[-10px_0_30px_rgba(0,0,0,0.15)] flex flex-col
              overflow-y-auto custom-scrollbar">
  <div class="p-5 border-b border-outline-variant/20 flex items-center justify-between">
    <div>
      <h2 class="text-tertiary font-bold text-[10px] uppercase tracking-widest mb-0.5">Filters Library</h2>
      <p class="text-on-surface-variant text-[10px]">Reusable across any plot block</p>
    </div>
    <button onclick={onClose} class="text-on-surface-variant hover:text-on-surface" aria-label="Close">
      <span class="material-symbols-outlined text-sm">close</span>
    </button>
  </div>

  <div class="p-5 space-y-6 flex-1">
    <!-- Sample filters -->
    <section>
      <div class="flex items-center justify-between mb-3">
        <span class="text-[10px] uppercase font-bold tracking-widest text-on-surface-variant">Sample filters</span>
        <button onclick={() => store.addSampleFilter()}
          class="text-primary hover:bg-primary/10 rounded px-2 py-0.5 text-[11px] flex items-center gap-1">
          <span class="material-symbols-outlined text-xs">add</span>New
        </button>
      </div>
      {#if store.sampleFilters.length === 0}
        <p class="text-[11px] text-on-surface-variant/60 italic">No sample filters yet. Filter by metadata columns.</p>
      {:else}
        <div class="space-y-3">
          {#each store.sampleFilters as f (f.id)}
            <FilterEditor filter={f} fields={store.metadataColumns}
              onChange={(u) => store.updateSampleFilter(f.id, u)}
              onRemove={() => store.removeSampleFilter(f.id)} />
          {/each}
        </div>
      {/if}
    </section>

    <!-- Taxon filters -->
    <section>
      <div class="flex items-center justify-between mb-3">
        <span class="text-[10px] uppercase font-bold tracking-widest text-on-surface-variant">Taxon filters</span>
        <button onclick={() => store.addTaxonFilter()}
          class="text-primary hover:bg-primary/10 rounded px-2 py-0.5 text-[11px] flex items-center gap-1">
          <span class="material-symbols-outlined text-xs">add</span>New
        </button>
      </div>
      {#if store.taxonFilters.length === 0}
        <p class="text-[11px] text-on-surface-variant/60 italic">No taxon filters yet. Filter by taxonomy ranks.</p>
      {:else}
        <div class="space-y-3">
          {#each store.taxonFilters as f (f.id)}
            <FilterEditor filter={f} fields={store.taxonomyRanks}
              onChange={(u) => store.updateTaxonFilter(f.id, u)}
              onRemove={() => store.removeTaxonFilter(f.id)} />
          {/each}
        </div>
      {/if}
    </section>
  </div>
</aside>

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .text-tertiary { color: var(--md-sys-color-tertiary); }
  .text-primary { color: var(--md-sys-color-primary); }
  .bg-surface-container-low { background-color: var(--md-sys-color-surface-container-low); }
</style>

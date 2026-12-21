<script lang="ts">
  import { tick } from 'svelte';
  import type { AppStore } from '$lib/store.svelte.js';
  import type { BetaView, PlotType, ReportBlock } from '$lib/types.js';
  import BlockInserter from './BlockInserter.svelte';
  import TextBlockView from './TextBlockView.svelte';
  import PlotBlockView from './PlotBlockView.svelte';

  interface Props {
    store: AppStore;
  }

  let { store }: Props = $props();

  /** Which plot blocks currently have their params panel open. */
  let openParams = $state<Record<string, boolean>>({});

  /** Blocks that need the full page width in a two-column PDF. */
  function isWide(b: ReportBlock): boolean {
    if (b.kind !== 'plot' || (b.params.facetBy?.length ?? 0) > 0) return true;
    if (b.plotType === 'beta-diversity') return ['all', 'drivers', 'simper'].includes(b.params.betaView ?? 'all');
    return ['taxonomic-barplot', 'differential-abundance', 'variable-screen', 'data-table'].includes(b.plotType);
  }

  /** Copy a block; a copied plot opens its parameters, as the next step is to change one. */
  async function duplicate(id: string) {
    const copy = store.duplicateBlock(id);
    if (!copy) return;
    openParams[copy] = true;
    await tick();
    document.getElementById(`block-${copy}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function addText(index: number, style: 'heading' | 'body') {
    store.addTextBlock(index, style);
  }
  function addPlot(plotType: PlotType, index: number, betaView?: BetaView) {
    store.addPlotBlock(plotType, index, betaView ? { betaView } : {});
  }
</script>

<div class="report-canvas">
  {#if store.blocks.length === 0}
    <div class="text-center py-10 text-on-surface-variant/60 text-sm italic">
      Empty report — use the <span class="text-primary">+</span> below to add your first block.
    </div>
    <BlockInserter index={0} onAddText={addText} onAddPlot={addPlot} alwaysVisible />
  {:else}
    <BlockInserter index={0} onAddText={addText} onAddPlot={addPlot} />

    {#each store.blocks as block, i (block.id)}
      <div id="block-{block.id}" data-kind={block.kind} data-wide={isWide(block) || undefined} class="block-row group/block relative scroll-mt-24">
        <!-- Hover toolbar -->
        <div class="block-toolbar absolute -top-3 right-0 z-20 flex items-center gap-1
                    opacity-0 group-hover/block:opacity-100 transition-opacity">
          <button onclick={() => store.moveBlock(block.id, -1)} disabled={i === 0}
            class="toolbar-btn" title="Move up" aria-label="Move up">
            <span class="material-symbols-outlined" style="font-size:16px">arrow_upward</span>
          </button>
          <button onclick={() => store.moveBlock(block.id, 1)} disabled={i === store.blocks.length - 1}
            class="toolbar-btn" title="Move down" aria-label="Move down">
            <span class="material-symbols-outlined" style="font-size:16px">arrow_downward</span>
          </button>
          {#if block.kind === 'plot'}
            <button onclick={() => (openParams[block.id] = !openParams[block.id])}
              class="toolbar-btn {openParams[block.id] ? '!text-primary !border-primary' : ''}"
              title="Parameters" aria-label="Parameters">
              <span class="material-symbols-outlined" style="font-size:16px">tune</span>
            </button>
          {/if}
          <button onclick={() => duplicate(block.id)}
            class="toolbar-btn" title="Duplicate block" aria-label="Duplicate block">
            <span class="material-symbols-outlined" style="font-size:15px">content_copy</span>
          </button>
          <button onclick={() => store.removeBlock(block.id)}
            class="toolbar-btn hover:!text-error hover:!border-error" title="Remove block" aria-label="Remove block">
            <span class="material-symbols-outlined" style="font-size:16px">close</span>
          </button>
        </div>

        {#if block.kind === 'text'}
          <div class="group relative py-1 pl-2">
            <TextBlockView {block} {store} />
          </div>
        {:else if block.kind === 'plot'}
          <section class="module-card">
            <PlotBlockView {block} {store} showParams={!!openParams[block.id]} />
          </section>
        {/if}
      </div>

      <BlockInserter index={i + 1} onAddText={addText} onAddPlot={addPlot} />
    {/each}
  {/if}
</div>

<style>
  :global(.toolbar-btn) {
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 9999px;
    border: 1px solid var(--md-sys-color-outline-variant);
    background-color: var(--md-sys-color-surface-container-high);
    color: var(--md-sys-color-on-surface-variant);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s;
  }
  :global(.toolbar-btn:hover:not(:disabled)) {
    color: var(--md-sys-color-primary);
    border-color: var(--md-sys-color-primary);
  }
  :global(.toolbar-btn:disabled) { opacity: 0.3; cursor: default; }
  .text-primary { color: var(--md-sys-color-primary); }
</style>

<script lang="ts">
  import type { TextBlock } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';

  interface Props {
    block: TextBlock;
    store: AppStore;
    /** Blocks this heading hides while it is collapsed. */
    hiddenBlocks?: number;
  }

  let { block, store, hiddenBlocks = 0 }: Props = $props();

  const level = $derived(block.level ?? 1);
  const SIZE = { 1: 'text-3xl', 2: 'text-2xl', 3: 'text-xl' } as const;
  /** Heading 1 → 2 → 3 → 1. */
  function nextLevel() {
    store.updateBlock(block.id, { level: ((level % 3) + 1) as 1 | 2 | 3 });
  }
  function toggleCollapsed() {
    store.updateBlock(block.id, { collapsed: !block.collapsed });
  }

  let editing = $state(false);
  let editEl = $state<HTMLTextAreaElement | HTMLInputElement>();

  function startEditing() {
    editing = true;
    setTimeout(() => editEl?.focus(), 0);
  }

  function update(content: string) {
    store.updateBlock(block.id, { content });
  }

  function toggleStyle() {
    store.updateBlock(block.id, { style: block.style === 'heading' ? 'body' : 'heading' });
  }

  const placeholder = $derived(block.style === 'heading' ? 'Heading' : 'Write text…');
</script>

<div class="text-block">
  <!-- Style toggle (hover) -->
  <button
    onclick={toggleStyle}
    class="style-toggle opacity-0 group-hover:opacity-100 transition-opacity absolute -left-7 top-1
           text-on-surface-variant hover:text-primary"
    title={block.style === 'heading' ? 'Convert to body text' : 'Convert to heading'}
    aria-label="Toggle text style"
  >
    <span class="material-symbols-outlined" style="font-size:16px">
      {block.style === 'heading' ? 'title' : 'notes'}
    </span>
  </button>
  {#if block.style === 'heading'}
    <button onclick={nextLevel} data-testid="heading-level"
      class="opacity-0 group-hover:opacity-100 transition-opacity absolute -left-8 top-7 text-[10px] font-bold
             text-on-surface-variant hover:text-primary"
      title="Heading level {level} of 3. Click to change: a lower level sits under the heading above it."
      aria-label="Change heading level">H{level}</button>
  {/if}

  {#if block.style === 'heading'}
    <div class="flex items-center gap-1" data-level={level}>
      <button onclick={toggleCollapsed} data-testid="collapse" aria-expanded={!block.collapsed}
        class="text-on-surface-variant hover:text-primary flex-shrink-0 flex items-center"
        title={block.collapsed ? 'Show the blocks under this heading' : 'Hide the blocks under this heading'}
        aria-label={block.collapsed ? 'Expand section' : 'Collapse section'}>
        <span class="material-symbols-outlined" style="font-size:22px">{block.collapsed ? 'chevron_right' : 'expand_more'}</span>
      </button>
      {#if editing}
        <input
          bind:this={editEl}
          value={block.content}
          onblur={() => (editing = false)}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') editing = false; }}
          oninput={(e) => update((e.target as HTMLInputElement).value)}
          {placeholder}
          class="w-full {SIZE[level]} font-headline font-bold bg-transparent border-none outline-none text-on-surface"
        />
      {:else}
        <div
          role="button"
          tabindex="0"
          onclick={startEditing}
          onkeydown={(e) => { if (e.key === 'Enter') startEditing(); }}
          class="{SIZE[level]} font-headline font-bold text-on-surface cursor-text hover:bg-surface-container-high/40 rounded px-1 transition-colors outline-none focus:bg-surface-container-high/40"
        >
          {block.content || placeholder}
        </div>
      {/if}
      {#if block.collapsed}
        <button onclick={toggleCollapsed} class="text-[11px] text-on-surface-variant hover:text-primary whitespace-nowrap ml-2" data-testid="collapsed-count">
          {hiddenBlocks} block{hiddenBlocks === 1 ? '' : 's'} hidden
        </button>
      {/if}
    </div>
  {:else if editing}
      <textarea
        bind:this={editEl}
        value={block.content}
        onblur={() => (editing = false)}
        oninput={(e) => update((e.target as HTMLTextAreaElement).value)}
        {placeholder}
        class="w-full min-h-20 p-2 bg-surface-container-lowest border border-outline rounded resize-y
               text-on-surface text-sm leading-relaxed outline-none"
      ></textarea>
  {:else}
    <div
      role="button"
      tabindex="0"
      onclick={startEditing}
      onkeydown={(e) => { if (e.key === 'Enter') startEditing(); }}
      class="text-sm leading-relaxed text-on-surface-variant whitespace-pre-wrap cursor-text
             hover:bg-surface-container-high/40 rounded p-1 -m-1 transition-colors min-h-6 outline-none focus:bg-surface-container-high/40"
    >
      {block.content || placeholder}
    </div>
  {/if}
</div>

<style>
  .text-on-surface { color: var(--md-sys-color-on-surface); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .border-outline { border-color: var(--md-sys-color-outline); }
  .bg-surface-container-lowest { background-color: var(--md-sys-color-surface-container-lowest); }
</style>

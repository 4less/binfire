<script lang="ts">
  import type { TextBlock } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';

  interface Props {
    block: TextBlock;
    store: AppStore;
  }

  let { block, store }: Props = $props();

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

  {#if editing}
    {#if block.style === 'heading'}
      <input
        bind:this={editEl}
        value={block.content}
        onblur={() => (editing = false)}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') editing = false; }}
        oninput={(e) => update((e.target as HTMLInputElement).value)}
        {placeholder}
        class="w-full text-3xl font-headline font-bold bg-transparent border-none outline-none text-on-surface"
      />
    {:else}
      <textarea
        bind:this={editEl}
        value={block.content}
        onblur={() => (editing = false)}
        oninput={(e) => update((e.target as HTMLTextAreaElement).value)}
        {placeholder}
        class="w-full min-h-20 p-2 bg-surface-container-lowest border border-outline rounded resize-y
               text-on-surface text-sm leading-relaxed outline-none"
      ></textarea>
    {/if}
  {:else if block.style === 'heading'}
    <div
      role="button"
      tabindex="0"
      onclick={startEditing}
      onkeydown={(e) => { if (e.key === 'Enter') startEditing(); }}
      class="text-3xl font-headline font-bold text-on-surface cursor-text hover:bg-surface-container-high/40 rounded px-1 -mx-1 transition-colors outline-none focus:bg-surface-container-high/40"
    >
      {block.content || placeholder}
    </div>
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

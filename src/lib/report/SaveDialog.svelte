<script lang="ts">
  import { onMount } from 'svelte';

  interface Props {
    fileName: string;
    /** Whether any statistics have been computed, and whether some still are. */
    stats: { available: boolean; pending: boolean };
    onSave: (includeStats: boolean) => void;
    onClose: () => void;
  }

  let { fileName, stats, onSave, onClose }: Props = $props();

  let dialog: HTMLDialogElement;
  let includeStats = $state(true);

  onMount(() => dialog.showModal());

  function submit(e: SubmitEvent) {
    e.preventDefault();
    onSave(includeStats && stats.available);
    dialog.close();
  }
</script>

<dialog bind:this={dialog} onclose={onClose} class="save-dialog no-print" aria-labelledby="save-title">
  <form onsubmit={submit}>
    <h2 id="save-title" class="text-base font-headline font-bold mb-1">Save session</h2>
    <p class="file">{fileName}</p>

    <label class="option" class:disabled={!stats.available}>
      <input type="checkbox" checked={includeStats && stats.available} disabled={!stats.available}
        onchange={(e) => (includeStats = e.currentTarget.checked)} />
      <span>
        <strong>Include statistics</strong>
        <small>
          {#if stats.available}
            Plots and tests reopen with exactly these results, without recomputing. Leave it off for a smaller
            file that holds only the data and report.
          {:else}
            Nothing has been computed yet.
          {/if}
        </small>
      </span>
    </label>

    {#if stats.pending}
      <p class="pending">Some statistics are still being computed and will not be in the file.</p>
    {/if}

    <div class="flex justify-end gap-2 mt-5">
      <button type="button" class="btn-ghost text-xs" onclick={() => dialog.close()}>Cancel</button>
      <button type="submit" class="btn-primary text-xs py-1.5 px-4">Save</button>
    </div>
  </form>
</dialog>

<style>
  .save-dialog {
    margin: auto;
    width: min(26rem, calc(100vw - 2rem));
    padding: 1.5rem;
    border-radius: 0.75rem;
    border: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface);
  }
  .save-dialog::backdrop { background: rgb(0 0 0 / 0.6); }
  .file { font-family: monospace; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); margin-bottom: 1.25rem; overflow-wrap: anywhere; }
  .option { display: flex; gap: 0.75rem; align-items: flex-start; cursor: pointer; font-size: 0.8125rem; }
  .option.disabled { cursor: default; opacity: 0.6; }
  .option input { margin-top: 0.2rem; accent-color: var(--md-sys-color-primary); }
  .option small { display: block; margin-top: 0.25rem; font-size: 0.6875rem; line-height: 1.5; color: var(--md-sys-color-on-surface-variant); }
  .pending { margin-top: 1rem; font-size: 0.6875rem; color: var(--md-sys-color-tertiary); }
</style>

<script lang="ts">
  /** Small notice in the corner while blocks are computed for a PDF, and once it can be saved. */
  import { pdfJob } from './pdfJob.svelte.js';

  interface Props { onPrint: () => void }
  let { onPrint }: Props = $props();
</script>

{#if pdfJob.status !== 'idle'}
  <div class="pdf-progress no-print" role="status">
    {#if pdfJob.status === 'computing'}
      <span class="material-symbols-outlined animate-spin">progress_activity</span>
      <div class="text">
        <strong>Preparing PDF: block {Math.min(pdfJob.done + 1, pdfJob.total)} of {pdfJob.total}</strong>
        <span>{pdfJob.current} · you can keep working</span>
        <progress value={pdfJob.done} max={pdfJob.total}></progress>
      </div>
      <button type="button" class="btn-ghost text-xs" onclick={() => pdfJob.cancel()}>Cancel</button>
    {:else}
      <span class="material-symbols-outlined">task_alt</span>
      <div class="text">
        <strong>PDF is ready to save</strong>
        <span>{pdfJob.failed ? `${pdfJob.failed} block${pdfJob.failed === 1 ? '' : 's'} could not be computed and will be left out` : 'All blocks are computed'}</span>
      </div>
      <button type="button" class="btn-primary text-xs py-1.5 px-3" onclick={() => { pdfJob.cancel(); onPrint(); }}>Save PDF</button>
      <button type="button" class="btn-ghost text-xs" onclick={() => pdfJob.cancel()}>Close</button>
    {/if}
  </div>
{/if}

<style>
  .pdf-progress {
    position: fixed; right: 1.25rem; bottom: 2.75rem; z-index: 60;
    display: flex; align-items: center; gap: 0.75rem;
    padding: 0.75rem 1rem;
    border-radius: 0.6rem;
    border: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-surface-container-high);
    color: var(--md-sys-color-on-surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
  }
  .material-symbols-outlined { color: var(--md-sys-color-primary); }
  .text { display: flex; flex-direction: column; gap: 0.15rem; min-width: 13rem; font-size: 0.75rem; }
  .text span { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  progress { width: 100%; height: 4px; margin-top: 0.25rem; accent-color: var(--md-sys-color-primary); }
</style>

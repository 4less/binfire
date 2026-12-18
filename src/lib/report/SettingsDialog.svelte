<script lang="ts">
  /** Settings of the app itself, kept for this browser: they are not part of a report. */
  import { onMount } from 'svelte';
  import { compute } from '$lib/compute.js';
  import { theme } from '$lib/theme.svelte.js';
  import HelpTip from './HelpTip.svelte';

  let { onClose }: { onClose: () => void } = $props();

  let dialog: HTMLDialogElement;
  let threads = $state(compute.threads);
  const cores = typeof navigator === 'undefined' ? 4 : navigator.hardwareConcurrency || 4;

  onMount(() => {
    dialog.showModal();
    // Not the first help button, whose text would pop up at once.
    dialog.querySelector('select')?.focus();
  });
</script>

<dialog bind:this={dialog} onclose={onClose} class="settings-dialog no-print" aria-labelledby="settings-title" data-testid="settings">
  <h2 id="settings-title" class="text-base font-headline font-bold mb-4">Settings</h2>

  <h3>Analyses</h3>
  <div class="row">
    <span class="name">CPU threads <HelpTip text="How many CPU threads the statistics may use at once. More is faster but leaves less for other programs. Auto uses all cores but two, at most 8. Applies from the next run; the results do not depend on it." /></span>
    <select class="select-field" data-testid="threads" value={threads}
      onchange={(e) => { threads = Number(e.currentTarget.value); compute.setThreads(threads); }}>
      <option value={0}>Auto ({compute.automaticThreads} of {cores})</option>
      {#each Array.from({ length: cores }, (_, i) => i + 1) as n}<option value={n}>{n}</option>{/each}
    </select>
  </div>

  <h3>Appearance</h3>
  <div class="row">
    <span class="name">Theme</span>
    <select class="select-field" value={theme.screen} onchange={(e) => { if (e.currentTarget.value !== theme.screen) theme.toggle(); }}>
      <option value="dark">Dark</option>
      <option value="light">Light</option>
    </select>
  </div>

  <p class="note">Kept for this browser, not saved with the report.</p>
  <div class="flex justify-end mt-4">
    <button type="button" class="btn-primary text-xs py-1.5 px-4" onclick={() => dialog.close()}>Done</button>
  </div>
</dialog>

<style>
  .settings-dialog {
    margin: auto;
    width: min(28rem, calc(100vw - 2rem));
    padding: 1.5rem;
    border-radius: 0.75rem;
    border: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface);
    overflow: visible;
  }
  .settings-dialog::backdrop { background: rgb(0 0 0 / 0.6); }
  h3 { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--md-sys-color-on-surface-variant); margin: 1rem 0 0.5rem; }
  h3:first-of-type { margin-top: 0; }
  .row { display: grid; grid-template-columns: 9rem 1fr; align-items: center; gap: 0.75rem; font-size: 0.8125rem; }
  .name { display: flex; align-items: center; gap: 0.375rem; }
  .note { margin-top: 1rem; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
</style>

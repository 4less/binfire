<script lang="ts">
  /** Layout options for the PDF export. Choices are kept in the report. */
  import HelpTip from './HelpTip.svelte';
  import { onMount } from 'svelte';
  import type { PdfOptions } from '$lib/types.js';
  import { DEFAULT_PDF_OPTIONS, PAPER_SIZES, hasMarginText } from './exportPdf.js';
  import { PLOT_META } from './blockMeta.js';
  import type { PdfBlocks } from './pdfJob.svelte.js';

  interface Props {
    options: PdfOptions;
    /** Blocks that have no result yet. */
    blocks: PdfBlocks;
    onChange: (options: PdfOptions) => void;
    /** `computeMissing`: compute the blocks without results first. */
    onExport: (computeMissing: boolean) => void;
    onClose: () => void;
  }

  let { options, blocks, onChange, onExport, onClose }: Props = $props();

  let dialog: HTMLDialogElement;
  let exportOnClose = false;
  let computeMissing = $state(true);

  /** Block names for a sentence: each once, with how often it occurs. */
  function names(list: PdfBlocks['unloaded']): string {
    const counts = new Map<string, number>();
    for (const b of list) counts.set(PLOT_META[b.plotType].label, (counts.get(PLOT_META[b.plotType].label) ?? 0) + 1);
    return [...counts].map(([label, n]) => (n > 1 ? `${label} (${n})` : label)).join(', ');
  }
  const plural = (n: number) => `${n} block${n === 1 ? '' : 's'}`;
  onMount(() => dialog.showModal());

  const set = (changes: Partial<PdfOptions>) => onChange({ ...options, ...changes });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    exportOnClose = true;
    dialog.close();
  }

  type NumberKey = 'marginX' | 'marginY' | 'textScale' | 'chartTextScale' | 'chartHeight';
  const LIMITS: Record<NumberKey, [number, number]> = {
    marginX: [0, 50], marginY: [0, 50], textScale: [50, 200], chartTextScale: [50, 250], chartHeight: [50, 250]
  };
  function setNumber(key: NumberKey, input: HTMLInputElement) {
    const [lo, hi] = LIMITS[key];
    const value = input.value === '' ? NaN : Number(input.value);
    const next = Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : DEFAULT_PDF_OPTIONS[key];
    input.value = String(next);
    set({ [key]: next });
  }

  const LAYOUT_HINTS: Record<PdfOptions['layout'], string> = {
    continuous: 'Blocks follow each other; a block moves to the next page when it does not fit.',
    pages: 'Every plot or table starts a new page, together with the text above it.',
    columns: 'Plots sit side by side. Text, tables and wide plots keep the full width.'
  };
</script>

{#snippet number(key: NumberKey, label: string, unit: string, step: number)}
  <label class="field">
    <span>{label}</span>
    <span class="with-unit">
      <input class="select-field" type="number" min={LIMITS[key][0]} max={LIMITS[key][1]} {step} value={options[key]}
        onchange={(e) => setNumber(key, e.currentTarget)} />
      <em>{unit}</em>
    </span>
  </label>
{/snippet}

<dialog bind:this={dialog} onclose={() => { onClose(); if (exportOnClose) onExport(computeMissing); }} class="pdf-dialog no-print" aria-labelledby="pdf-title">
  <form onsubmit={submit}>
    <h2 id="pdf-title" class="text-base font-headline font-bold">Export PDF</h2>

    {#if blocks.unloaded.length > 0}
      <fieldset class="missing">
        <legend>{plural(blocks.unloaded.length)} not computed yet</legend>
        <p class="hint">{names(blocks.unloaded)}</p>
        <label class="check">
          <input type="radio" name="missing" checked={computeMissing} onchange={() => (computeMissing = true)} />
          Compute {blocks.unloaded.length === 1 ? 'it' : 'them'} first, in the background while I keep working
        </label>
        <label class="check">
          <input type="radio" name="missing" checked={!computeMissing} onchange={() => (computeMissing = false)} />
          Leave {blocks.unloaded.length === 1 ? 'it' : 'them'} out of the PDF
        </label>
      </fieldset>
    {/if}
    {#if blocks.notSetUp.length > 0}
      <p class="hint">Left out until a variable, rank and method are chosen: {names(blocks.notSetUp)}.</p>
    {/if}

    <fieldset>
      <legend>Page</legend>
      <label class="field">
        <span>Paper</span>
        <select class="select-field" value={options.paper} onchange={(e) => set({ paper: e.currentTarget.value as PdfOptions['paper'] })}>
          {#each Object.entries(PAPER_SIZES) as [key, p]}<option value={key}>{p.label}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Orientation</span>
        <select class="select-field" value={options.landscape ? 'landscape' : 'portrait'}
          onchange={(e) => set({ landscape: e.currentTarget.value === 'landscape' })}>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </label>
      {@render number('marginX', 'Left / right margin', 'mm', 1)}
      {@render number('marginY', 'Top / bottom margin', 'mm', 1)}
    </fieldset>

    <fieldset>
      <legend>Layout <HelpTip about="Layout" text={LAYOUT_HINTS[options.layout]} /></legend>
      <label class="field">
        <span>Arrangement</span>
        <select class="select-field" value={options.layout} onchange={(e) => set({ layout: e.currentTarget.value as PdfOptions['layout'] })}>
          <option value="continuous">Continuous</option>
          <option value="pages">One block per page</option>
          <option value="columns">Two columns</option>
        </select>
      </label>
      <label class="field">
        <span>Spacing</span>
        <select class="select-field" value={options.spacing} onchange={(e) => set({ spacing: e.currentTarget.value as PdfOptions['spacing'] })}>
          <option value="tight">Tight</option>
          <option value="normal">Normal</option>
          <option value="roomy">Roomy</option>
        </select>
      </label>
    </fieldset>

    <fieldset class="three">
      <legend>Sizes <HelpTip about="Sizes" text="Tables wider than the page are shrunk to fit. Plots never get taller than a page." /></legend>
      {@render number('textScale', 'Text and tables', '%', 5)}
      {@render number('chartTextScale', 'Text in plots', '%', 5)}
      {@render number('chartHeight', 'Plot height', '%', 5)}
    </fieldset>

    <fieldset>
      <legend>Content</legend>
      <label class="field">
        <span>Title (empty = the report's title)</span>
        <input class="select-field" type="text" value={options.title ?? ''}
          onchange={(e) => set({ title: e.currentTarget.value.trim() || null })} />
      </label>
      <label class="field">
        <span>Colours</span>
        <select class="select-field" value={options.theme} onchange={(e) => set({ theme: e.currentTarget.value as PdfOptions['theme'] })}>
          <option value="light">Light (white paper)</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <label class="check">
        <input type="checkbox" checked={options.details} onchange={(e) => set({ details: e.currentTarget.checked })} />
        Sample counts and date
      </label>
      <label class="check">
        <input type="checkbox" checked={options.pageNumbers && hasMarginText()} disabled={!hasMarginText()} onchange={(e) => set({ pageNumbers: e.currentTarget.checked })} />
        Page numbers{hasMarginText() ? '' : ' (not possible in this browser; use Chrome or Edge)'}
      </label>
    </fieldset>

    <p class="hint">{computeMissing && blocks.unloaded.length > 0 ? 'A notice tells you when the PDF can be saved. The print window then shows a preview.' : 'The print window opens next and shows a preview.'} Choose “Save as PDF” there and leave its own margins and scale on default.</p>

    <div class="flex items-center gap-3 mt-4">
      <button type="button" class="btn-ghost text-xs mr-auto" onclick={() => onChange({ ...DEFAULT_PDF_OPTIONS })}>Reset options</button>
      <button type="button" class="btn-ghost text-xs" onclick={() => dialog.close()}>Cancel</button>
      <button type="submit" class="btn-primary text-xs py-1.5 px-4">{computeMissing && blocks.unloaded.length > 0 ? 'Compute and continue' : 'Continue'}</button>
    </div>
  </form>
</dialog>

<style>
  .pdf-dialog {
    margin: auto;
    width: min(34rem, calc(100vw - 2rem));
    max-height: calc(100vh - 2rem);
    overflow-y: auto;
    padding: 1.25rem 1.5rem;
    border-radius: 0.75rem;
    border: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface);
  }
  .pdf-dialog::backdrop { background: rgb(0 0 0 / 0.6); }
  fieldset { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem 1rem; margin-top: 1rem; }
  fieldset.three { grid-template-columns: 1fr 1fr 1fr; }
  fieldset.missing { grid-template-columns: 1fr; gap: 0.4rem; padding: 0.75rem; border-radius: 0.5rem; background: var(--md-sys-color-surface-container-high); }
  fieldset.missing legend { float: left; padding: 0; }
  fieldset.missing legend + * { clear: both; }
  legend { padding-bottom: 0.4rem; font-size: 0.75rem; font-weight: 700; color: var(--md-sys-color-primary); }
  .field { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  .field .select-field { padding: 0.45rem 0.5rem; }
  .with-unit { display: flex; align-items: center; gap: 0.4rem; }
  .with-unit em { font-style: normal; }
  .check { display: flex; align-items: center; gap: 0.5rem; font-size: 0.75rem; cursor: pointer; }
  .check input { accent-color: var(--md-sys-color-primary); }
  .hint { grid-column: 1 / -1; font-size: 0.6875rem; line-height: 1.4; color: var(--md-sys-color-on-surface-variant); }
  form > .hint { margin-top: 1rem; }
</style>

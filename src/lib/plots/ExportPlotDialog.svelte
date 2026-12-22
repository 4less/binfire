<script lang="ts">
  /** Window to save one plot as a file, with its size, margins and text size set before saving. */
  import { onMount, untrack } from 'svelte';
  import { theme } from '$lib/theme.svelte.js';
  import HelpTip from '$lib/report/HelpTip.svelte';
  import { EXPORT_FORMATS, figureImage, saveFigure, copyFigure, copyFigureSvg, canCopyImage, canCopySvgPicture, canPickDestination, fileName, plotExport, showChart, type ExportFormat, type ExportOptions, type ExportRequest } from './plotExport.svelte.js';

  let { request, onClose }: { request: ExportRequest; onClose: () => void } = $props();

  /** Choices that stay for the next plot, until the page is reloaded. */
  const kept = (globalThis as { __binfireExport?: { format: ExportFormat; scale: number; font: number; transparent: boolean } });
  const last = kept.__binfireExport;

  /** The window is made anew for each plot, so the starting values are read once. */
  const first = untrack(() => request);
  let dialog: HTMLDialogElement;
  /** This plot's last export wins over the choices made for other plots. */
  const mine = first.last;
  let name = $state(mine?.name ?? first.name);
  let format = $state<ExportFormat>(mine?.format ?? last?.format ?? 'svg');
  let width = $state(mine?.width ?? Math.round(first.width));
  let height = $state(mine?.height ?? Math.round(first.height));
  let scale = $state(mine?.scale ?? last?.scale ?? 1);
  let font = $state(mine?.font ?? last?.font ?? 100);
  let light = $state(mine?.light ?? theme.current === 'light');
  let transparent = $state(mine?.transparent ?? last?.transparent ?? false);
  let margin = $state<ExportOptions['margin']>({ l: null, r: null, t: null, b: null, ...mine?.margin });

  function reset() {
    name = first.name; width = Math.round(first.width); height = Math.round(first.height);
    scale = 1; font = 100; light = theme.current === 'light'; transparent = false;
    margin = { l: null, r: null, t: null, b: null };
  }
  let preview = $state('');
  let error = $state('');
  let busy = $state(false);

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
  const figure = $derived(request.build(light, clamp(font, 30, 400) / 100));
  const ownMargin = $derived((figure.layout.margin ?? {}) as Record<string, number | undefined>);
  const options = $derived<ExportOptions>({
    format, width: clamp(Math.round(width), 100, 8000), height: clamp(Math.round(height), 100, 8000), scale: clamp(scale, 0.25, 8),
    margin: { ...margin }, transparent, light
  });
  const SIDES = [['l', 'Left'], ['r', 'Right'], ['t', 'Top'], ['b', 'Bottom']] as const;

  // The preview follows the settings, a moment after the last change.
  let turn = 0;
  $effect(() => {
    const fig = figure;
    const o = options;
    const mine = ++turn;
    const timer = setTimeout(async () => {
      try {
        const url = await figureImage(fig, o, 'svg');
        if (mine === turn) { preview = url; error = ''; }
      } catch (e) {
        if (mine === turn) error = e instanceof Error ? e.message : String(e);
      }
    }, 200);
    return () => clearTimeout(timer);
  });

  const keep = () => { kept.__binfireExport = { format, scale, font, transparent }; };

  /** Keep the settings for this plot and, in part, for the next one. */
  function noteSettings() {
    keep();
    first.remember?.({ name, format, width: options.width, height: options.height, scale: options.scale, font, light, transparent, margin: { ...margin } });
  }

  let copied = $state<'png' | 'svg' | null>(null);
  async function copy(as: 'png' | 'svg') {
    error = '';
    try {
      await (as === 'png' ? copyFigure(figure, options) : copyFigureSvg(figure, options));
      noteSettings();
      copied = as;
      setTimeout(() => (copied = null), 2500);
    } catch (e) {
      error = 'The picture could not be copied: ' + (e instanceof Error ? e.message : String(e));
    }
  }

  async function save() {
    busy = true;
    error = '';
    try {
      if (!(await saveFigure(figure, options, name))) return;
      noteSettings();
      dialog.close();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  // ── Dragging the picture to its size, like a window ──
  let stageW = $state(0);
  let stageH = $state(0);
  /** Zoom of the picture on screen, held while dragging so that the edge follows the pointer. */
  let heldZoom = $state<number | null>(null);
  const zoom = $derived(heldZoom ?? Math.min(1, (stageW - 14) / options.width, (stageH - 14) / options.height));

  function drag(e: PointerEvent, dx: boolean, dy: boolean) {
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const z = zoom;
    heldZoom = z;
    const start = { x: e.clientX, y: e.clientY, w: options.width, h: options.height };
    const move = (m: PointerEvent) => {
      if (dx) width = clamp(Math.round(start.w + (m.clientX - start.x) / z), 100, 8000);
      if (dy) height = clamp(Math.round(start.h + (m.clientY - start.y) / z), 100, 8000);
    };
    const stop = () => {
      heldZoom = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  const setMargin = (side: 'l' | 'r' | 't' | 'b', text: string) => { margin[side] = text.trim() === '' ? null : Math.max(0, Number(text) || 0); };

  onMount(() => dialog.showModal());
</script>

<dialog bind:this={dialog} onclose={onClose} class="export-dialog no-print" aria-labelledby="export-title" data-testid="export-plot">
  <h2 id="export-title" class="text-base font-headline font-bold mb-3">Export plot</h2>
  <div class="body">
    <div class="stage" bind:clientWidth={stageW} bind:clientHeight={stageH} data-testid="export-preview">
      <div class="frame" class:checker={transparent && format !== 'jpg'} style:width="{options.width * zoom}px" style:height="{options.height * zoom}px">
        {#if preview}<img src={preview} alt="Preview of the exported plot" draggable="false" />{:else}<span class="text-xs text-on-surface-variant">Drawing…</span>{/if}
        <div role="button" tabindex="-1" class="grip right" onpointerdown={(e) => drag(e, true, false)} title="Drag to change the width" aria-label="Drag to change the width" data-testid="export-drag-w"></div>
        <div role="button" tabindex="-1" class="grip bottom" onpointerdown={(e) => drag(e, false, true)} title="Drag to change the height" aria-label="Drag to change the height" data-testid="export-drag-h"></div>
        <div role="button" tabindex="-1" class="grip corner" onpointerdown={(e) => drag(e, true, true)} title="Drag to change the size" aria-label="Drag to change the size" data-testid="export-drag"></div>
      </div>
      <p class="size">{options.width} × {options.height} px{zoom < 0.995 ? ` · shown at ${Math.round(zoom * 100)}%` : ''} · drag the edges to resize</p>
    </div>

    <div class="controls">
      {#if plotExport.charts.length > 1}
        <label class="row"><span>Plot</span>
          <select class="select-field" value={plotExport.index} data-testid="export-which"
            onchange={(e) => { keep(); showChart(plotExport.charts, Number(e.currentTarget.value)); }}>
            {#each plotExport.charts as _, i (i)}<option value={i}>{i + 1} of {plotExport.charts.length} in this block</option>{/each}
          </select></label>
      {/if}
      {#if mine}<p class="text-xs text-on-surface-variant" data-testid="export-remembered">Settings of this plot's last export.</p>{/if}
      <label class="row"><span>File name</span>
        <input class="select-field" type="text" bind:value={name} data-testid="export-name" /></label>
      <label class="row"><span>Format</span>
        <select class="select-field" bind:value={format} data-testid="export-format">
          {#each EXPORT_FORMATS as f (f.value)}<option value={f.value}>{f.label}</option>{/each}
        </select></label>

      <h3>Dimensions</h3>
      <div class="row"><span>Width × height</span>
        <span class="pair">
          <input class="select-field" type="number" min="100" max="8000" step="10" bind:value={width} aria-label="Width in pixels" data-testid="export-width" />
          <span>×</span>
          <input class="select-field" type="number" min="100" max="8000" step="10" bind:value={height} aria-label="Height in pixels" data-testid="export-height" />
          <span class="unit">px</span>
        </span></div>
      <label class="row"><span class="name">Scaling <HelpTip text="How large everything in the plot is drawn: text, points, lines and margins. The size of the picture stays the same. 2 draws everything twice as large, 0.5 half as large; use a higher value for a picture with many pixels, so that it stays readable." /></span>
        <span class="pair">
          <input class="select-field" type="number" min="0.25" max="8" step="0.25" bind:value={scale} data-testid="export-scale" />
          <span class="unit">× · size of text and marks</span>
        </span></label>

      <h3>Text and margins</h3>
      <label class="row"><span class="name">Font size <HelpTip text="Only the text, in percent, on top of the scaling. The margins grow with it." /></span>
        <span class="pair"><input class="select-field" type="number" min="30" max="400" step="10" bind:value={font} data-testid="export-font" /><span class="unit">%</span></span></label>
      <div class="row"><span class="name">Margins <HelpTip text="Space around the plot area, in pixels before scaling. Empty keeps the plot's own margin, shown in grey. A margin that is too small for the axis labels is widened by the plot." /></span>
        <span class="margins">
          {#each SIDES as [side, label] (side)}
            <label><span>{label}</span>
              <input class="select-field" type="number" min="0" step="5" placeholder={ownMargin[side] === undefined ? 'auto' : String(Math.round(ownMargin[side]))}
                value={margin[side] ?? ''} oninput={(e) => setMargin(side, e.currentTarget.value)} data-testid="export-margin-{side}" /></label>
          {/each}
        </span></div>

      <h3>Colours</h3>
      <label class="row"><span>Colours</span>
        <select class="select-field" value={light ? 'light' : 'dark'} onchange={(e) => (light = e.currentTarget.value === 'light')}>
          <option value="light">Light</option><option value="dark">Dark</option>
        </select></label>
      <label class="row"><span>Background</span>
        <select class="select-field" value={transparent && format !== 'jpg' ? 'clear' : 'filled'} disabled={format === 'jpg'} onchange={(e) => (transparent = e.currentTarget.value === 'clear')} data-testid="export-background">
          <option value="filled">Filled</option><option value="clear">Transparent</option>
        </select></label>
    </div>
  </div>

  {#if error}<p class="text-xs text-error mt-2" data-testid="export-error">{error}</p>{/if}
  <div class="flex items-center justify-end gap-2 mt-4">
    <span class="text-xs text-on-surface-variant mr-auto" data-testid="export-destination">{fileName(name, format)} ·
      {#if canPickDestination()}you choose the folder in the next step{:else}goes to the browser's download folder
        <HelpTip text="This browser does not let a page ask where to save. To be asked every time in Firefox: Settings → General → Files and Applications → Always ask you where to save files." />{/if}</span>
    <button type="button" class="text-xs text-primary underline mr-2" onclick={reset} data-testid="export-reset" title="Back to the plot's size on screen, scaling 1 and its own margins">Reset</button>
    <button type="button" class="btn-secondary text-xs py-1.5 px-4" onclick={() => dialog.close()}>Cancel</button>
    <button type="button" class="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1" onclick={() => copy('png')} disabled={!canCopyImage()} data-testid="export-copy"
      title={canCopyImage() ? 'Copy the plot as a PNG picture, to paste it into a mail, a slide or a document' : 'This browser cannot copy pictures to the clipboard'}>
      <span class="material-symbols-outlined" style="font-size:15px">{copied === 'png' ? 'check' : 'content_copy'}</span>{copied === 'png' ? 'Copied' : 'Copy PNG'}</button>
    <button type="button" class="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1" onclick={() => copy('svg')} data-testid="export-copy-svg"
      title={canCopySvgPicture() ? 'Copy the plot as an SVG drawing and as SVG code, for programs that take vector graphics when pasted' : 'Copy the plot as SVG code (text). Vector programs such as Inkscape turn it into a drawing when pasted; this browser cannot copy it as a drawing.'}>
      <span class="material-symbols-outlined" style="font-size:15px">{copied === 'svg' ? 'check' : 'content_copy'}</span>{copied === 'svg' ? 'Copied' : 'Copy SVG'}</button>
    <button type="button" class="btn-primary text-xs py-1.5 px-4" onclick={save} disabled={busy} data-testid="export-save">{busy ? 'Saving…' : canPickDestination() ? 'Save as…' : 'Save'}</button>
  </div>
</dialog>

<style>
  .export-dialog {
    margin: auto;
    width: min(64rem, calc(100vw - 2rem));
    max-height: calc(100vh - 2rem);
    padding: 1.25rem;
    border-radius: 0.75rem;
    border: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface);
    overflow: auto;
  }
  .export-dialog::backdrop { background: rgb(0 0 0 / 0.6); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr) 20rem; gap: 1.25rem; align-items: start; }
  @media (max-width: 52rem) { .body { grid-template-columns: 1fr; } }
  .stage {
    position: relative; height: min(62vh, 40rem); min-height: 16rem; overflow: auto; padding: 0.25rem 0.75rem 1.75rem 0.25rem;
    border: 1px solid var(--md-sys-color-outline-variant); border-radius: 0.5rem;
    background: var(--md-sys-color-surface-container-low);
  }
  .frame { position: relative; display: grid; place-items: center; box-shadow: 0 0 0 1px var(--md-sys-color-outline); user-select: none; }
  .frame.checker { background: repeating-conic-gradient(#d0d5d7 0% 25%, #f4f6f7 0% 50%) 50% / 16px 16px; }
  /* Stretched while dragging; the sharp picture follows a moment later. */
  .frame img { display: block; width: 100%; height: 100%; }
  .grip { position: absolute; touch-action: none; }
  .grip.right { top: 0; bottom: 0; right: -5px; width: 10px; cursor: ew-resize; }
  .grip.bottom { left: 0; right: 0; bottom: -5px; height: 10px; cursor: ns-resize; }
  .grip.corner {
    right: -6px; bottom: -6px; width: 14px; height: 14px; cursor: nwse-resize;
    background: var(--md-sys-color-primary); border-radius: 3px; border: 2px solid var(--md-sys-color-surface-container);
  }
  .grip.right:hover, .grip.bottom:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 35%, transparent); }
  .size { position: sticky; left: 0; margin-top: 0.625rem; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  .controls { display: grid; gap: 0.5rem; font-size: 0.8125rem; }
  h3 { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--md-sys-color-on-surface-variant); margin-top: 0.5rem; }
  .row { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); align-items: center; gap: 0.5rem; }
  .name { display: flex; align-items: center; gap: 0.375rem; }
  .pair { display: flex; align-items: center; gap: 0.375rem; min-width: 0; }
  .pair input { width: 5rem; }
  .unit { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); white-space: nowrap; }
  .margins { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.25rem; }
  .margins label { display: grid; gap: 0.125rem; font-size: 0.625rem; color: var(--md-sys-color-on-surface-variant); }
  .margins input { width: 100%; padding-left: 0.375rem; padding-right: 0.25rem; }
</style>

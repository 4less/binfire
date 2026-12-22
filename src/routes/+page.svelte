<script lang="ts">
  import { blockPlaces } from '$lib/report/sections.js';
  import { onMount, tick } from 'svelte';
  import { store } from '$lib/store.svelte.js';
  import { initWebR, parsePhyloseq, parseCSV } from '$lib/webrParser.js';
  import ReportCanvas from '$lib/report/ReportCanvas.svelte';
  import FilterDrawer from '$lib/report/FilterDrawer.svelte';
  import DataDrawer from '$lib/report/DataDrawer.svelte';
  import AnalysisPage from '$lib/report/AnalysisPage.svelte';
  import { analysisView } from '$lib/report/analysisView.svelte.js';
  import SaveDialog from '$lib/report/SaveDialog.svelte';
  import SettingsDialog from '$lib/report/SettingsDialog.svelte';
  import ExportPlotDialog from '$lib/plots/ExportPlotDialog.svelte';
  import { plotExport, closePlotExport } from '$lib/plots/plotExport.svelte.js';
  import VariableSelectDialog from '$lib/report/VariableSelectDialog.svelte';
  import { variablePicker } from '$lib/report/variablePicker.svelte.js';
  import PdfDialog from '$lib/report/PdfDialog.svelte';
  import PdfProgress from '$lib/report/PdfProgress.svelte';
  import { pdfJob, pdfBlocks, type PdfBlocks } from '$lib/report/pdfJob.svelte.js';
  import { theme } from '$lib/theme.svelte.js';
  import { exportReportPdf } from '$lib/report/exportPdf.js';
  import { PLOT_META, BETA_VIEW_LABELS } from '$lib/report/blockMeta.js';
  import type { WebR } from 'webr';

  // ─── WebR instance ──────────────────────────────────────────────────────────
  let webr: WebR | null = null;
  let settingsOpen = $state(false);
  let dragOver = $state(false);
  let shareTooltip = $state(false);

  // ─── Memory usage (JS heap; Chromium-only `performance.memory`) ───────────────
  let memoryMB = $state<number | null>(null);
  let memoryLimitMB = $state<number | null>(null);

  const fmtMem = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
  /** Fraction of the heap limit in use, for colouring the chip when it runs hot. */
  const memoryPct = $derived(memoryMB !== null && memoryLimitMB ? memoryMB / memoryLimitMB : 0);

  onMount(() => {
    const read = () => {
      const mem = (performance as unknown as {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      }).memory;
      if (mem) {
        memoryMB = mem.usedJSHeapSize / 1048576;
        memoryLimitMB = mem.jsHeapSizeLimit / 1048576;
      }
    };
    read();
    const id = setInterval(read, 2000);
    return () => clearInterval(id);
  });

  // Right drawers: one at a time.
  let drawer = $state<'filters' | 'data' | null>(null);
  const toggleDrawer = (which: 'filters' | 'data', open = drawer !== which) => (drawer = open ? which : null);
  /** The Analyses page covers the report, which stays as it is underneath. */
  const showAnalyses = $derived(analysisView.open && store.hasData);
  // Left sidebar retract state
  let sidebarOpen = $state(true);

  /** Smooth-scroll the main canvas to a block and briefly flag it as active. */
  let activeBlockId = $state<string | null>(null);
  let activeFlagTimer: ReturnType<typeof setTimeout> | undefined;
  function scrollToBlock(id: string) {
    document.getElementById(`block-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    activeBlockId = id;
    clearTimeout(activeFlagTimer);
    activeFlagTimer = setTimeout(() => (activeBlockId = null), 1500);
  }

  // ─── Initialization ─────────────────────────────────────────────────────────
  onMount(async () => {
    const hash = window.location.hash.slice(1);
    if (hash.startsWith('config=')) {
      store.loadConfig(hash.slice(7));
    }

    store.setStatus('loading_webr', 'Initializing WebR runtime...');
    try {
      webr = await initWebR(msg => store.setStatus('loading_webr', msg));
      store.webrReady = true;
      store.setStatus('idle', 'Ready — drop a phyloseq .rds or .csv file');
    } catch (err) {
      store.setStatus('error', `WebR init failed: ${err}`);
    }
  });

  // ─── File handling ──────────────────────────────────────────────────────────
  /** A shared bundle carries data + report together; needs no WebR to open. */
  const isBundleName = (name: string) => /\.(binfire|zip)$/i.test(name);

  async function handleFile(file: File) {
    if (!file) return;

    // Shared bundle: restore dataset + report in one step (no parse / WebR).
    if (isBundleName(file.name)) {
      store.setStatus('parsing', `Opening ${file.name}...`);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        store.loadBundle(bytes);
      } catch (err) {
        store.setStatus('error', `Could not open bundle: ${err}`);
      }
      return;
    }

    const isRds = file.name.endsWith('.rds') || file.name.endsWith('.RDS');
    const isCsv = file.name.endsWith('.csv') || file.name.endsWith('.tsv');

    if (!isRds && !isCsv) {
      store.setStatus('error', 'Unsupported file type. Please upload a .rds, .csv/.tsv, or .binfire file.');
      return;
    }

    store.setStatus('parsing', `Parsing ${file.name}...`);

    try {
      let data;
      if (isRds) {
        if (!webr) throw new Error('WebR not yet initialized');
        data = await parsePhyloseq(file, webr, msg => store.setStatus('parsing', msg));
      } else {
        data = await parseCSV(file, msg => store.setStatus('parsing', msg));
      }
      store.setData(data, file.name);
    } catch (err) {
      store.setStatus('error', `Parse failed: ${err}`);
    }
  }

  /** Bundles need no WebR; raw .rds/.csv wait until the runtime is ready. */
  const canAccept = (file: File) => isBundleName(file.name) || store.webrReady || store.hasData;

  function onFileInput(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file && canAccept(file)) handleFile(file);
    // Reset so picking the same file again (e.g. reloading an edited .tsv) refires.
    input.value = '';
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    dragOver = false;
    const file = event.dataTransfer?.files[0];
    if (file && canAccept(file)) handleFile(file);
  }

  // ─── Download shared bundle ───────────────────────────────────────────────────
  /** Set while the save dialog is open. */
  let saveStats = $state<{ available: boolean; pending: boolean } | null>(null);

  function downloadBundle(includeStats: boolean) {
    const blob = store.exportBundle(includeStats);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${reportBaseName}.binfire`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ─── Export PDF ───────────────────────────────────────────────────────────────
  /** Files are named after the report: its title without the characters a file name cannot have. */
  const reportBaseName = $derived(store.title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().replace(/\s+/g, '_').replace(/^\.+/, '').slice(0, 80)
    || (store.fileName ?? 'report').replace(/\.[^.]+$/, ''));
  let exportingPdf = $state(false);
  /** Set while the PDF dialog is open: the blocks without results at that moment. */
  let pdfDialog = $state.raw<PdfBlocks | null>(null);
  /** Stamped into the PDF header; refreshed on each export. */
  let exportDate = $state('');
  /** Export now, or first compute what is missing and let the user save it when done. */
  async function startPdf(computeMissing: boolean) {
    const { unloaded, busy } = pdfBlocks(store);
    const wanted = [...busy, ...(computeMissing ? unloaded : [])];
    if (wanted.length > 0) await pdfJob.run(store, wanted);
    else await exportPdf();
  }
  async function exportPdf() {
    if (exportingPdf) return;
    exportingPdf = true;
    exportDate = new Date().toISOString().slice(0, 10);
    try {
      await tick();
      await exportReportPdf(reportBaseName, $state.snapshot(store.pdf), store.pdf.title || store.title);
    } finally {
      exportingPdf = false;
    }
  }

  // ─── Share ──────────────────────────────────────────────────────────────────
  function shareReport() {
    const config = store.serializeConfig();
    const url = `${window.location.origin}${window.location.pathname}#config=${config}`;
    navigator.clipboard.writeText(url);
    shareTooltip = true;
    setTimeout(() => (shareTooltip = false), 2500);
  }

  // ─── Status helpers ─────────────────────────────────────────────────────────
  const statusColor = $derived(
    store.status === 'ready'
      ? 'text-on-primary-container'
      : store.status === 'error'
        ? 'text-error'
        : store.status === 'loading_webr' || store.status === 'parsing' || store.status === 'computing'
          ? 'text-tertiary'
          : 'text-primary'
  );

  const statusDotColor = $derived(
    store.status === 'error'
      ? 'bg-error'
      : store.status === 'ready'
        ? 'bg-on-primary-container'
        : store.status === 'loading_webr' || store.status === 'parsing' || store.status === 'computing'
          ? 'bg-tertiary'
          : 'bg-primary'
  );

  const isProcessing = $derived(
    store.status === 'loading_webr' || store.status === 'parsing' || store.status === 'computing'
  );

  const outlinePlaces = $derived(blockPlaces(store.blocks));

  /** Short label for a block in the left-sidebar outline. */
  function blockLabel(b: typeof store.blocks[number]): string {
    if (b.kind === 'text') return b.content || (b.style === 'heading' ? 'Heading' : 'Text');
    if (b.kind === 'plot') {
      // Distinguish pulled-apart beta-diversity sub-plots in the outline.
      const type = b.plotType === 'beta-diversity' && b.params.betaView && b.params.betaView !== 'all'
        ? `${PLOT_META[b.plotType].label} · ${BETA_VIEW_LABELS[b.params.betaView]}` : PLOT_META[b.plotType].label;
      return b.title ? `${b.title} (${type})` : type;
    }
    return 'Table';
  }
  function blockIcon(b: typeof store.blocks[number]): string {
    if (b.kind === 'text') return b.style === 'heading' ? 'title' : 'notes';
    if (b.kind === 'plot') return PLOT_META[b.plotType].icon;
    return 'table_chart';
  }
</script>

<!-- ─── Layout Shell ──────────────────────────────────────────────────────── -->
<div class="app-shell min-h-screen bg-surface flex flex-col" data-spacing={theme.print ? store.pdf.spacing : store.spacing}>

<!-- TOP NAVIGATION BAR -->
<header class="no-print fixed top-0 w-full z-50 h-16 bg-surface flex justify-between items-center px-8 border-b border-outline-variant/30">
  <div class="flex items-center gap-8">
    <span class="text-xl font-bold tracking-tighter text-primary font-headline">
      bin<span class="text-tertiary">fire</span>
    </span>
    <nav class="hidden md:flex items-center space-x-6 font-headline text-sm tracking-tight">
      <button type="button" class="nav-tab" class:on={!showAnalyses} aria-current={!showAnalyses ? 'page' : undefined} onclick={() => (analysisView.open = false)}>Report</button>
      {#if store.hasData}
        <button type="button" class="nav-tab" class:on={showAnalyses} aria-current={showAnalyses ? 'page' : undefined} onclick={() => (analysisView.open = true)}
          title="Statistics settings that plots share">Analyses <span class="text-[10px] font-mono">{store.analyses.length}</span></button>
        <span class="hidden xl:inline whitespace-nowrap text-on-surface-variant text-[11px] font-mono">{store.fileName}</span>
        <span class="hidden xl:inline whitespace-nowrap text-on-surface-variant text-[11px] font-mono">
          {store.phyloseqData?.nSamples} samples × {store.phyloseqData?.nTaxa} taxa
        </span>
      {/if}
    </nav>
  </div>

  <div class="flex items-center gap-3">
    {#if memoryMB !== null}
      <div class="flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-mono
        {memoryPct > 0.85 ? 'bg-error/10 border-error/30 text-error'
          : memoryPct > 0.6 ? 'bg-tertiary/10 border-tertiary/30 text-tertiary'
          : 'bg-surface-container-high border-outline-variant text-on-surface-variant'}"
        title={`JS heap in use: ${fmtMem(memoryMB)}${memoryLimitMB ? ` of ${fmtMem(memoryLimitMB)} limit` : ''}\n(Chromium estimate — excludes the WebR/WASM heap)`}>
        <span class="material-symbols-outlined" style="font-size:14px">memory</span>
        {fmtMem(memoryMB)}
      </div>
    {/if}
    {#if store.tasks.length > 0}
      <div class="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-tertiary/10 border border-tertiary/30 text-tertiary text-[11px] font-medium"
        title={store.tasks.map(t => `${t.label} (${t.done}/${t.total})`).join('\n')}>
        <span class="material-symbols-outlined animate-spin" style="font-size:15px">progress_activity</span>
        {store.tasks.length} task{store.tasks.length > 1 ? 's' : ''} running
      </div>
    {/if}
    {#if store.hasData}
      <button onclick={() => toggleDrawer('data')}
        class="btn-secondary flex items-center gap-2 text-xs py-1.5 {drawer === 'data' ? '!text-primary' : ''}"
        title="Edit the dataset — set column types and rename metadata values for all plots">
        <span class="material-symbols-outlined text-sm">edit_note</span>Edit Data
        {#if store.recodes.length > 0}
          <span class="text-[9px] font-mono">{store.recodes.length}</span>
        {/if}
      </button>
      <button onclick={() => toggleDrawer('filters')}
        class="btn-secondary flex items-center gap-2 text-xs py-1.5 {drawer === 'filters' ? '!text-primary' : ''}">
        <span class="material-symbols-outlined text-sm">filter_alt</span>Filters
        {#if store.sampleFilters.length + store.taxonFilters.length + store.variableFilters.length > 0}
          <span class="text-[9px] font-mono">{store.sampleFilters.length + store.taxonFilters.length + store.variableFilters.length}</span>
        {/if}
      </button>
      <label class="btn-secondary flex items-center gap-2 text-xs py-1.5 cursor-pointer"
        title="Load new data — a phyloseq .rds, an OTU .csv/.tsv, or a saved .binfire session — replacing the current one">
        <span class="material-symbols-outlined text-sm">upload_file</span>Load Data
        <input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden" onchange={onFileInput} />
      </label>
      <button onclick={() => (saveStats = store.statsSummary())} class="btn-secondary flex items-center gap-2 text-xs py-1.5"
        title="Save a .binfire file (dataset + report) to share with collaborators — they open it directly, no re-upload or WebR needed">
        <span class="material-symbols-outlined text-sm">download</span>Save
      </button>
      <button onclick={() => (pdfDialog = pdfBlocks(store))} disabled={exportingPdf || pdfJob.status === 'computing'} class="btn-secondary flex items-center gap-2 text-xs py-1.5"
        title="Export the report as a PDF — choose paper, margins, layout and text sizes">
        <span class="material-symbols-outlined text-sm">picture_as_pdf</span>Export PDF
      </button>
      <button onclick={() => store.reset()} class="btn-ghost text-xs">
        <span class="material-symbols-outlined text-sm align-middle mr-1">close</span>Reset
      </button>
    {/if}
    <div class="relative">
      <button onclick={shareReport} class="btn-primary text-xs py-1.5 px-4">
        <span class="material-symbols-outlined text-sm align-middle mr-1">share</span>Share Config
      </button>
      {#if shareTooltip}
        <div class="absolute right-0 top-full mt-2 glass-panel px-3 py-2 text-[11px] text-on-primary-container whitespace-nowrap z-50">
          Link copied to clipboard
        </div>
      {/if}
    </div>
    <button onclick={() => (settingsOpen = true)} data-testid="open-settings" title="Settings" aria-label="Settings"
      class="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-primary/10 transition-colors">
      <span class="material-symbols-outlined" style="font-size:20px">settings</span>
    </button>
    <button onclick={() => theme.toggle()} class="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-primary/10 transition-colors"
      title={theme.screen === 'dark' ? 'Light mode' : 'Dark mode'} aria-label={theme.screen === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
      <span class="material-symbols-outlined" style="font-size:20px">{theme.screen === 'dark' ? 'light_mode' : 'dark_mode'}</span>
    </button>
    <div class="w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center text-on-surface-variant text-xs font-mono">
      BF
    </div>
  </div>
</header>

<!-- Floating reopen button (shown when the sidebar is retracted) -->
{#if !sidebarOpen}
  <button onclick={() => (sidebarOpen = true)}
    class="no-print fixed left-3 top-20 z-40 w-9 h-9 rounded-full bg-surface-container-high border border-outline-variant text-on-surface-variant hover:text-primary hover:border-primary/40 shadow-md flex items-center justify-center transition-all"
    title="Show sidebar" aria-label="Show sidebar">
    <span class="material-symbols-outlined text-lg">menu</span>
  </button>
{/if}

<!-- LEFT SIDEBAR -->
<aside class="no-print fixed left-0 top-16 h-[calc(100vh-4rem-2rem)] w-60 z-40 bg-surface-container-low flex flex-col py-6 overflow-y-auto custom-scrollbar transition-transform duration-300 {sidebarOpen ? 'translate-x-0' : '-translate-x-full'}">
  <div class="px-5 mb-6">
    <div class="flex items-center gap-2.5">
      <div class="w-7 h-7 bg-primary/10 rounded flex items-center justify-center flex-shrink-0">
        <span class="material-symbols-outlined text-primary" style="font-size:14px">science</span>
      </div>
      <div class="min-w-0 flex-grow">
        <div class="text-on-surface font-semibold text-[11px] leading-none">Metagenomics v1</div>
        <div class="text-[9px] text-primary/60 font-mono mt-0.5">
          {store.webrReady ? 'WASM Runtime: Active' : 'WASM Runtime: Loading...'}
        </div>
      </div>
      <button onclick={() => (sidebarOpen = false)}
        class="flex-shrink-0 w-6 h-6 rounded text-on-surface-variant/60 hover:text-primary hover:bg-primary/10 flex items-center justify-center transition-all"
        title="Hide sidebar" aria-label="Hide sidebar">
        <span class="material-symbols-outlined text-lg">left_panel_close</span>
      </button>
    </div>
  </div>

  {#if !store.hasData}
    <div class="px-5 mb-4">
      <label class="w-full bg-primary/10 border border-primary/20 text-primary py-2 px-4 rounded text-[11px] font-bold uppercase tracking-widest hover:bg-primary/20 transition-all cursor-pointer flex items-center justify-center gap-2">
        <span class="material-symbols-outlined text-sm">upload_file</span>
        Upload Data
        <input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden" onchange={onFileInput} />
      </label>
    </div>
  {:else}
    <!-- Report outline -->
    <nav class="flex-grow text-sm font-medium">
      <div class="px-5 py-2 text-[9px] uppercase tracking-widest text-on-surface-variant/50 mb-1 flex items-center justify-between">
        <span>Report Outline</span>
        <span class="font-mono text-on-surface-variant/40">{store.blocks.length}</span>
      </div>
      {#each store.blocks as block (block.id)}
        {@const place = outlinePlaces.get(block.id)}
        {#if !place?.hidden}
          {@const heading = block.kind === 'text' && block.style === 'heading'}
          <div class="outline-item flex items-center transition-colors
                 {activeBlockId === block.id
                   ? 'text-primary border-l-2 border-primary bg-primary/5'
                   : 'text-on-surface-variant border-l-2 border-transparent hover:text-primary hover:bg-primary/5'}"
            style="padding-left: {0.5 + (place?.depth ?? 0) * 0.75}rem" data-depth={place?.depth ?? 0}>
            {#if heading && block.kind === 'text'}
              <button type="button" class="w-5 flex-shrink-0 flex items-center justify-center" data-testid="outline-collapse"
                onclick={() => store.updateBlock(block.id, { collapsed: !block.collapsed })}
                title={block.collapsed ? 'Show the blocks under this heading' : 'Hide the blocks under this heading'}
                aria-label={block.collapsed ? 'Expand section' : 'Collapse section'}>
                <span class="material-symbols-outlined text-[16px]">{block.collapsed ? 'chevron_right' : 'expand_more'}</span>
              </button>
            {:else}
              <span class="w-5 flex-shrink-0"></span>
            {/if}
            <button type="button" onclick={() => scrollToBlock(block.id)} class="flex-1 min-w-0 flex items-center gap-2 pr-4 py-2 text-left">
              <span class="material-symbols-outlined text-[16px] flex-shrink-0">{blockIcon(block)}</span>
              <span class="text-xs truncate {heading ? 'font-semibold text-on-surface' : ''}">
                {blockLabel(block)}
              </span>
              {#if heading && block.kind === 'text' && block.collapsed}<span class="text-[10px] text-on-surface-variant/60 flex-shrink-0">{place?.children ?? 0}</span>{/if}
            </button>
          </div>
        {/if}
      {/each}
    </nav>

    <div class="px-5 mt-4">
      <button onclick={() => toggleDrawer('filters', true)}
        class="w-full bg-surface-container border border-outline-variant/30 text-on-surface-variant py-2 px-3 rounded text-[11px] hover:text-primary hover:border-primary/40 transition-all flex items-center justify-center gap-2">
        <span class="material-symbols-outlined text-sm">filter_alt</span>
        Manage Filters
      </button>
      <div class="flex items-center justify-between gap-2 mt-3 text-[11px] text-on-surface-variant" role="group" aria-label="Report spacing">
        <span title="Space in and between blocks; saved with the report">Spacing</span>
        <div class="flex rounded border border-outline-variant/30 overflow-hidden">
          {#each ['tight', 'normal', 'roomy'] as const as s}
            <button type="button" onclick={() => (store.spacing = s)} aria-pressed={store.spacing === s}
              class="px-2 py-1 capitalize transition-colors {store.spacing === s ? 'bg-primary/15 text-primary font-semibold' : 'hover:text-primary'}">{s}</button>
          {/each}
        </div>
      </div>
    </div>
  {/if}

  <div class="mt-auto px-5 space-y-1 pb-4 pt-4">
    <div class="text-[9px] uppercase tracking-widest text-on-surface-variant/40 mb-2">Best Practices</div>
    <div class="text-[10px] text-on-surface-variant leading-relaxed bg-surface-container p-3 italic border-l-2 border-tertiary">
      Set up an analysis once under Analyses, and let several plots show it. They then always use the
      same samples, rank and adjustment.
    </div>
  </div>
</aside>

<!-- RIGHT DRAWER -->
{#if store.hasData}
  {#if drawer === 'filters'}
    <FilterDrawer {store} onClose={() => toggleDrawer('filters', false)} />
  {:else if drawer === 'data'}
    <DataDrawer {store} onClose={() => toggleDrawer('data', false)} />
  {/if}
{/if}

{#if pdfDialog}
  <PdfDialog options={store.pdf} blocks={pdfDialog} onChange={(o) => (store.pdf = o)}
    onExport={startPdf} onClose={() => (pdfDialog = null)} />
{/if}
<PdfProgress onPrint={exportPdf} />

{#if variablePicker.open}
  <VariableSelectDialog {store} />
{/if}
{#if plotExport.request}
  {#key plotExport.request}
    <ExportPlotDialog request={plotExport.request} onClose={closePlotExport} />
  {/key}
{/if}
{#if settingsOpen}
  <SettingsDialog onClose={() => (settingsOpen = false)} />
{/if}
{#if saveStats}
  <SaveDialog fileName={`${reportBaseName}.binfire`} stats={saveStats} onSave={downloadBundle} onClose={() => (saveStats = null)} />
{/if}

{#if showAnalyses}
  <div class="no-print fixed left-0 {drawer === 'filters' ? 'right-80' : drawer === 'data' ? 'right-96' : 'right-0'} top-16 bottom-8 z-[45] bg-surface-dim">
    <AnalysisPage {store} onOpenFilters={() => toggleDrawer('filters', true)} />
  </div>
{/if}

<!-- MAIN CONTENT AREA -->
<main inert={showAnalyses} class="report-main {sidebarOpen ? 'ml-60' : 'ml-0'} {!store.hasData || !drawer ? 'mr-0' : drawer === 'filters' ? 'mr-80' : 'mr-96'} pt-20 px-8 {store.hasData ? 'pb-[max(50vh,32rem)]' : 'pb-14'} min-h-screen bg-surface-dim transition-all duration-300">
  <div class="max-w-5xl mx-auto">

    <header class="flex justify-between items-end {store.hasData ? 'mb-4' : 'mb-8'}">
      <div class={theme.print && !theme.print.title && !theme.print.details ? 'hidden' : ''}>
        <span class="no-print text-[9px] font-mono text-tertiary uppercase tracking-[0.2em] mb-2 block">Metagenomics · Taxonomic Analysis</span>
        <h1 class="text-4xl font-headline font-bold text-on-surface leading-none tracking-tight">
          {theme.print ? theme.print.title : 'Report Builder'}
        </h1>
        {#if store.hasData && store.phyloseqData && (theme.print?.details ?? true)}
          <p class="text-on-surface-variant text-sm mt-2">
            {store.phyloseqData.nSamples} samples · {store.phyloseqData.nTaxa} taxa ·
            {store.phyloseqData.isRawCounts ? 'raw counts' : 'normalized values'}{theme.print ? ` · ${exportDate}` : ''}
          </p>
        {/if}
      </div>
    </header>

    <!-- UPLOAD ZONE (no data) -->
    {#if !store.hasData}
      <div class="space-y-8">
        <label
          ondragover={(e) => { e.preventDefault(); dragOver = true; }}
          ondragleave={() => dragOver = false}
          ondrop={onDrop}
          class="relative block {dragOver ? 'drop-zone-active' : 'border border-dashed border-outline-variant hover:border-primary'}
                 bg-surface-container transition-all duration-300 cursor-pointer group {isProcessing ? 'wasm-processing pointer-events-none' : ''}"
        >
          <input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden" onchange={onFileInput} />

          <div class="flex flex-col items-center justify-center py-20 px-12 text-center">
            {#if store.status === 'loading_webr'}
              <div class="w-16 h-16 rounded-full border-2 border-tertiary/40 border-t-tertiary flex items-center justify-center mb-6 animate-spin"></div>
              <div class="text-sm font-headline font-semibold text-tertiary mb-2">Initializing R Runtime</div>
              <div class="text-xs font-mono text-on-surface-variant mb-1">{store.statusMessage}</div>
              <div class="text-[11px] text-on-surface-variant/60 max-w-xs">WebAssembly + phyloseq package loading — this only happens once. Subsequent loads use the local cache.</div>
            {:else if store.status === 'parsing' || store.status === 'computing'}
              <div class="w-16 h-16 rounded-full border-2 border-tertiary/30 flex items-center justify-center mb-6 animate-pulse">
                <span class="material-symbols-outlined text-tertiary text-3xl">memory</span>
              </div>
              <div class="text-sm font-mono text-tertiary mb-2">{store.statusMessage}</div>
              <div class="text-[11px] text-on-surface-variant">Processing...</div>
            {:else}
              <div class="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-6 group-hover:bg-primary/20 transition-all duration-300">
                <span class="material-symbols-outlined text-primary text-3xl">upload_file</span>
              </div>
              <h2 class="text-lg font-headline font-semibold text-on-surface mb-2">Drop your phyloseq file here</h2>
              <p class="text-sm text-on-surface-variant mb-1">Accepts <span class="text-primary font-mono">.rds</span> (phyloseq object), <span class="text-primary font-mono">.csv</span>/<span class="text-primary font-mono">.tsv</span> (OTU table), or <span class="text-primary font-mono">.binfire</span> (a saved session — dataset + report)</p>
              <p class="text-[11px] text-on-surface-variant/60">All processing happens locally in your browser — no data is uploaded to any server</p>

              <div class="mt-8 flex items-center gap-3">
                <div class="h-px w-16 bg-outline-variant"></div>
                <span class="text-[10px] text-on-surface-variant uppercase tracking-widest">or</span>
                <div class="h-px w-16 bg-outline-variant"></div>
              </div>

              <button class="btn-primary mt-6 pointer-events-none">
                <span class="material-symbols-outlined text-sm align-middle mr-1">folder_open</span>
                Browse Files
              </button>
            {/if}
          </div>
        </label>

        <div class="bg-surface-container p-4 flex items-start gap-3">
          <span class="material-symbols-outlined text-sm mt-0.5 {store.webrReady ? 'text-on-primary-container' : 'text-tertiary'}">
            {store.webrReady ? 'check_circle' : 'hourglass_empty'}
          </span>
          <div>
            <div class="text-[11px] font-bold text-on-surface uppercase tracking-wider mb-1">
              {store.webrReady ? 'WebR Runtime Ready' : 'Initializing WebR Runtime'}
            </div>
            <div class="text-[10px] text-on-surface-variant leading-relaxed">
              {store.webrReady
                ? 'R is running in your browser via WebAssembly. phyloseq .rds files can be parsed locally — no internet connection required after load.'
                : store.statusMessage}
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4">
          {#each [
            { icon: 'add_box', color: 'text-primary', title: 'Modular Blocks', desc: 'Insert text, headings, and plots anywhere. Reorder freely to compose any report layout.' },
            { icon: 'tune', color: 'text-tertiary', title: 'Per-Block Params', desc: 'Each plot has its own look and grouping. Plots with statistics share them as an analysis.' },
            { icon: 'filter_alt', color: 'text-secondary', title: 'Saved Filters', desc: 'Define named sample and taxon filters once, then apply them to any block on demand.' }
          ] as card}
            <div class="module-card">
              <span class="material-symbols-outlined {card.color} mb-3 block">{ card.icon }</span>
              <h3 class="text-sm font-headline font-semibold text-on-surface mb-2">{card.title}</h3>
              <p class="text-[11px] text-on-surface-variant leading-relaxed">{card.desc}</p>
            </div>
          {/each}
        </div>

        <div class="bg-surface-container p-5">
          <h3 class="text-[10px] uppercase tracking-widest text-on-surface-variant font-bold mb-3">CSV Format</h3>
          <div class="font-mono text-[10px] text-on-surface-variant bg-surface-container-lowest p-3 overflow-x-auto">
            <div class="text-primary/60 mb-1"># OTU table: taxa as rows, samples as columns</div>
            <div>taxon_id,sample_1,sample_2,sample_3</div>
            <div>Bacteroides;Phylum,412,318,502</div>
            <div>Firmicutes;Phylum,228,445,167</div>
            <div class="text-on-surface-variant/40">...</div>
          </div>
          <p class="text-[10px] text-on-surface-variant mt-2">
            Taxonomy can be embedded in taxon IDs using semicolons (Kingdom;Phylum;Class;...).
          </p>
        </div>
      </div>

    <!-- REPORT BUILDER (has data) -->
    {:else}
      <ReportCanvas {store} />
    {/if}

  </div>
</main>

<!-- BOTTOM STATUS BAR -->
<footer class="no-print fixed bottom-0 w-full h-8 z-50 bg-surface border-t border-outline-variant/30 flex items-center justify-between px-6 font-mono text-[10px]">
  <div class="flex items-center gap-6">
    <div class="flex items-center gap-2">
      <span class="text-on-surface-variant/50">STATUS:</span>
      <span class="{statusColor} flex items-center gap-1.5">
        <span class="w-1.5 h-1.5 rounded-full {statusDotColor} {isProcessing ? 'animate-pulse' : ''}"></span>
        {store.statusMessage.toUpperCase()}
      </span>
    </div>

    {#if store.hasData && store.phyloseqData}
      <div class="flex items-center gap-2">
        <span class="text-on-surface-variant/50">FILE:</span>
        <span class="text-on-surface-variant">{store.fileName}</span>
      </div>
    {/if}
  </div>

  <div class="flex items-center gap-6">
    {#if store.tasks.length > 0}
      <div class="flex items-center gap-2">
        <span class="text-on-surface-variant/50">TASKS:</span>
        <span class="text-tertiary flex items-center gap-1.5">
          <span class="w-1.5 h-1.5 rounded-full bg-tertiary animate-pulse"></span>
          {store.tasks.length} RUNNING
        </span>
      </div>
    {/if}
    <div class="flex items-center gap-2">
      <span class="text-on-surface-variant/50">RUNTIME:</span>
      <span class="{store.webrReady ? 'text-on-primary-container' : 'text-on-surface-variant'}">
        WebR {store.webrReady ? 'READY' : 'LOADING'}
      </span>
    </div>
    <div class="flex items-center gap-2">
      <span class="text-on-surface-variant/50">BUILD:</span>
      <span class="text-on-surface-variant">v2.0.0-alpha</span>
    </div>
  </div>
</footer>

</div>

<style>
  .nav-tab { padding-bottom: 0.25rem; border-bottom: 2px solid transparent; white-space: nowrap; color: var(--md-sys-color-on-surface-variant); }
  .nav-tab:hover { color: var(--md-sys-color-primary); }
  .nav-tab.on { color: var(--md-sys-color-primary); border-bottom-color: var(--md-sys-color-primary); }
</style>

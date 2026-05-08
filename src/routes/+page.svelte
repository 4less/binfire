<script lang="ts">
  import { onMount } from 'svelte';
  import { store } from '$lib/store.svelte.js';
  import { initWebR, parsePhyloseq, parseCSV } from '$lib/webrParser.js';
  import SampleQC from '$lib/plots/SampleQC.svelte';
  import AlphaDiversity from '$lib/plots/AlphaDiversity.svelte';
  import BetaDiversity from '$lib/plots/BetaDiversity.svelte';
  import type { WebR } from 'webr';

  // ─── WebR instance ──────────────────────────────────────────────────────────
  let webr: WebR | null = null;
  let dragOver = $state(false);
  let shareTooltip = $state(false);

  // Active sidebar context panel
  type SidebarPanel = 'alpha' | 'beta' | 'modules' | null;
  let activeSidebar = $state<SidebarPanel>(null);

  // ─── Initialization ─────────────────────────────────────────────────────────
  onMount(async () => {
    // Check URL hash for config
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
  async function handleFile(file: File) {
    if (!file) return;
    const isRds = file.name.endsWith('.rds') || file.name.endsWith('.RDS');
    const isCsv = file.name.endsWith('.csv') || file.name.endsWith('.tsv');

    if (!isRds && !isCsv) {
      store.setStatus('error', 'Unsupported file type. Please upload a .rds or .csv file.');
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

  function onFileInput(event: Event) {
    if (!store.webrReady && !store.hasData) return;
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) handleFile(file);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    dragOver = false;
    if (!store.webrReady && !store.hasData) return;
    const file = event.dataTransfer?.files[0];
    if (file) handleFile(file);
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

  // ─── Module sidebar helpers ─────────────────────────────────────────────────
  const NORMALIZATION_LABELS: Record<string, string> = {
    none: 'None (raw counts)',
    rarefaction: 'Rarefaction',
    relative: 'Relative Abundance',
    clr: 'CLR (Aitchison)'
  };

  const DISTANCE_LABELS: Record<string, string> = {
    braycurtis: 'Bray-Curtis',
    jaccard: 'Jaccard (binary)',
    aitchison: 'Aitchison (CLR)'
  };

  const ALPHA_METRIC_LABELS: Record<string, string> = {
    shannon: "Shannon H'",
    simpson: 'Simpson 1-D',
    observed: 'Observed Richness',
    chao1: 'Chao1'
  };

  function toggleAlphaMetric(m: 'shannon' | 'simpson' | 'observed' | 'chao1') {
    const cur = store.alphaParams.metrics;
    const next = cur.includes(m) ? cur.filter(x => x !== m) : [...cur, m];
    if (next.length > 0) store.setAlphaParams({ metrics: next });
  }
</script>

<!-- ─── Layout Shell ──────────────────────────────────────────────────────── -->
<div class="min-h-screen bg-surface flex flex-col">

<!-- ╔══════════════════════════════════════════════════════════════════════╗
     ║  TOP NAVIGATION BAR                                                  ║
     ╚══════════════════════════════════════════════════════════════════════╝ -->
<header class="fixed top-0 w-full z-50 h-16 bg-surface flex justify-between items-center px-8 border-b border-cyan-900/20 shadow-[0_24px_40px_-4px_rgba(226,226,229,0.04)]">
  <div class="flex items-center gap-8">
    <!-- Logo -->
    <span class="text-xl font-bold tracking-tighter text-primary font-headline">
      bin<span class="text-tertiary">fire</span>
    </span>
    <!-- Nav links -->
    <nav class="hidden md:flex items-center space-x-6 font-headline text-sm tracking-tight">
      <span class="text-primary border-b-2 border-primary pb-1 cursor-default">Report Builder</span>
      {#if store.hasData}
        <span class="text-on-surface-variant text-[11px] font-mono">{store.fileName}</span>
        <span class="text-on-surface-variant text-[11px] font-mono">
          {store.phyloseqData?.nSamples} samples × {store.phyloseqData?.nTaxa} taxa
        </span>
      {/if}
    </nav>
  </div>

  <div class="flex items-center gap-3">
    {#if store.hasData}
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
    <div class="w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center text-on-surface-variant text-xs font-mono">
      BF
    </div>
  </div>
</header>

<!-- ╔══════════════════════════════════════════════════════════════════════╗
     ║  LEFT SIDEBAR                                                         ║
     ╚══════════════════════════════════════════════════════════════════════╝ -->
<aside class="fixed left-0 top-16 h-[calc(100vh-4rem-2rem)] w-60 z-40 bg-surface-container-low flex flex-col py-6 overflow-y-auto custom-scrollbar">
  <!-- Runtime badge -->
  <div class="px-5 mb-6">
    <div class="flex items-center gap-2.5">
      <div class="w-7 h-7 bg-primary/10 rounded flex items-center justify-center">
        <span class="material-symbols-outlined text-primary" style="font-size:14px">science</span>
      </div>
      <div>
        <div class="text-on-surface font-semibold text-[11px] leading-none">Metagenomics v1</div>
        <div class="text-[9px] text-primary/60 font-mono mt-0.5">
          {store.webrReady ? 'WASM Runtime: Active' : 'WASM Runtime: Loading...'}
        </div>
      </div>
    </div>
  </div>

  <!-- Upload button (when no data) -->
  {#if !store.hasData}
    <div class="px-5 mb-4">
      <label class="w-full bg-primary/10 border border-primary/20 text-primary py-2 px-4 rounded text-[11px] font-bold uppercase tracking-widest hover:bg-primary/20 transition-all cursor-pointer flex items-center justify-center gap-2">
        <span class="material-symbols-outlined text-sm">upload_file</span>
        Upload Data
        <input type="file" accept=".rds,.RDS,.csv,.tsv" class="hidden" onchange={onFileInput} />
      </label>
    </div>
  {/if}

  <!-- Module navigation -->
  <nav class="flex-grow text-sm font-medium">
    <div class="px-5 py-2 text-[9px] uppercase tracking-widest text-on-surface-variant/50 mb-1">Analysis Modules</div>

    {#each store.sortedModules as mod}
      <button
        onclick={() => activeSidebar = activeSidebar === mod.id ? null : mod.id as 'alpha' | 'beta' | 'modules'}
        class="w-full flex items-center gap-3 px-5 py-3 hover:text-primary hover:bg-surface-container transition-all cursor-pointer text-left
               {activeSidebar === mod.id ? 'bg-gradient-to-r from-primary/15 to-transparent border-l-4 border-primary text-primary' : 'text-on-surface-variant'}"
      >
        <span class="material-symbols-outlined text-[18px]">{mod.icon}</span>
        <span class="text-xs font-medium">{mod.label}</span>
        {#if !mod.enabled}
          <span class="ml-auto text-[9px] text-on-surface-variant/40 font-mono">OFF</span>
        {/if}
      </button>
    {/each}
  </nav>

  <!-- Bottom links -->
  <div class="mt-auto px-5 space-y-1 pb-4">
    <div class="text-[9px] uppercase tracking-widest text-on-surface-variant/40 mb-2">Best Practices</div>
    <div class="text-[10px] text-on-surface-variant leading-relaxed bg-surface-container p-3 italic border-l-2 border-tertiary">
      For 16S rRNA data, rarefaction before alpha diversity is widely used but debated.
      CLR + Aitchison distance is recommended for WGS compositional data.
    </div>
  </div>
</aside>

<!-- ╔══════════════════════════════════════════════════════════════════════╗
     ║  RIGHT CONTEXTUAL SIDEBAR                                            ║
     ╚══════════════════════════════════════════════════════════════════════╝ -->
{#if activeSidebar}
  <aside class="fixed right-0 top-16 h-[calc(100vh-4rem-2rem)] w-72 z-40 bg-surface-container-low border-l border-cyan-900/10 shadow-[-10px_0_30px_rgba(0,0,0,0.3)] flex flex-col overflow-y-auto custom-scrollbar">
    <div class="p-5 border-b border-white/5 flex items-center justify-between">
      <div>
        <h2 class="text-tertiary font-bold text-[10px] uppercase tracking-widest mb-0.5">Parameters</h2>
        <p class="text-on-surface-variant text-[10px]">
          {activeSidebar === 'alpha' ? 'Alpha Diversity Settings' : activeSidebar === 'beta' ? 'Beta Diversity Settings' : 'Module Settings'}
        </p>
      </div>
      <button onclick={() => activeSidebar = null} class="text-on-surface-variant hover:text-on-surface transition-colors">
        <span class="material-symbols-outlined text-sm">close</span>
      </button>
    </div>

    <div class="p-5 space-y-5 flex-1">

      <!-- ── ALPHA PARAMS ────────────────────────────────────────── -->
      {#if activeSidebar === 'alpha'}
        <div>
          <div class="flex items-center gap-2 mb-4">
            <span class="material-symbols-outlined text-tertiary text-sm">lightbulb</span>
            <span class="text-tertiary font-bold text-[10px] uppercase tracking-widest">Alpha Diversity</span>
          </div>

          <!-- Metrics checkboxes -->
          <div class="space-y-1 mb-5">
            <span class="text-[10px] uppercase font-bold text-on-surface-variant tracking-wider block mb-2">Metrics</span>
            {#each Object.entries(ALPHA_METRIC_LABELS) as [key, label]}
              {@const metric = key as 'shannon' | 'simpson' | 'observed' | 'chao1'}
              <label class="flex items-center gap-3 cursor-pointer group py-1" for="metric-{metric}">
                <input
                  id="metric-{metric}"
                  type="checkbox"
                  class="sr-only"
                  checked={store.alphaParams.metrics.includes(metric)}
                  onchange={() => toggleAlphaMetric(metric)}
                />
                <div
                  aria-hidden="true"
                  class="w-4 h-4 bg-surface-container-lowest rounded flex items-center justify-center border cursor-pointer transition-all
                         {store.alphaParams.metrics.includes(metric) ? 'border-tertiary bg-tertiary/20' : 'border-outline-variant group-hover:border-tertiary/40'}"
                >
                  {#if store.alphaParams.metrics.includes(metric)}
                    <span class="material-symbols-outlined text-tertiary" style="font-size:12px">check</span>
                  {/if}
                </div>
                <span class="text-xs text-on-surface-variant group-hover:text-tertiary transition-colors">{label}</span>
              </label>
            {/each}
          </div>

          <!-- Normalization -->
          <div class="space-y-2">
            <div class="flex justify-between items-center">
              <label for="alpha-norm" class="text-[10px] uppercase font-bold text-on-surface-variant tracking-wider">Normalization</label>
              <div class="group relative">
                <span class="material-symbols-outlined text-tertiary text-xs cursor-pointer">info</span>
                <div class="absolute right-0 bottom-full mb-2 w-52 hidden group-hover:block glass-panel p-3 text-[10px] leading-relaxed text-on-surface-variant z-50">
                  Rarefaction: subsample to minimum depth. CLR: compositional log-ratio for WGS data. Relative: proportional counts.
                </div>
              </div>
            </div>
            <select
              id="alpha-norm"
              class="select-field"
              value={store.alphaParams.normalization}
              onchange={(e) => store.setAlphaParams({ normalization: (e.target as HTMLSelectElement).value as 'none' | 'rarefaction' | 'relative' | 'clr' })}
            >
              {#each Object.entries(NORMALIZATION_LABELS) as [key, label]}
                <option value={key}>{label}</option>
              {/each}
            </select>
          </div>

          <!-- Group by -->
          {#if store.metadataColumns.length > 0}
            <div class="space-y-2 mt-4">
              <label for="alpha-groupby" class="text-[10px] uppercase font-bold text-on-surface-variant tracking-wider block">Group By</label>
              <select
                id="alpha-groupby"
                class="select-field"
                value={store.alphaParams.groupBy ?? ''}
                onchange={(e) => store.setAlphaParams({ groupBy: (e.target as HTMLSelectElement).value || null })}
              >
                <option value="">None (all samples)</option>
                {#each store.metadataColumns as col}
                  <option value={col}>{col}</option>
                {/each}
              </select>
            </div>
          {/if}

          <!-- Best practice note -->
          <div class="mt-5 p-3 bg-surface-container-lowest text-[10px] text-on-surface-variant leading-relaxed italic border-l-2 border-tertiary">
            "Rarefaction is the most widely-used normalization for 16S alpha diversity, but relative abundance or phylogenetic approaches may be preferable for shotgun data."
          </div>
        </div>

      <!-- ── BETA PARAMS ─────────────────────────────────────────── -->
      {:else if activeSidebar === 'beta'}
        <div>
          <div class="flex items-center gap-2 mb-4">
            <span class="material-symbols-outlined text-primary text-sm">lightbulb</span>
            <span class="text-primary font-bold text-[10px] uppercase tracking-widest">Beta Diversity</span>
          </div>

          <!-- Distance metric -->
          <div class="space-y-2 mb-4">
            <div class="flex justify-between items-center">
              <label for="beta-dist" class="text-[10px] uppercase font-bold text-on-surface-variant tracking-wider">Distance Metric</label>
              <div class="group relative">
                <span class="material-symbols-outlined text-primary text-xs cursor-pointer">info</span>
                <div class="absolute right-0 bottom-full mb-2 w-52 hidden group-hover:block glass-panel p-3 text-[10px] leading-relaxed text-on-surface-variant z-50">
                  Bray-Curtis: accounts for abundance. Jaccard: presence/absence. Aitchison: compositionally valid (CLR + Euclidean), recommended for WGS.
                </div>
              </div>
            </div>
            <select
              id="beta-dist"
              class="select-field"
              value={store.betaParams.distanceMetric}
              onchange={(e) => store.setBetaParams({ distanceMetric: (e.target as HTMLSelectElement).value as 'braycurtis' | 'jaccard' | 'aitchison' })}
            >
              {#each Object.entries(DISTANCE_LABELS) as [key, label]}
                <option value={key}>{label}</option>
              {/each}
            </select>
          </div>

          <!-- Normalization (for non-Aitchison) -->
          {#if store.betaParams.distanceMetric !== 'aitchison'}
            <div class="space-y-2 mb-4">
              <label for="beta-norm" class="text-[10px] uppercase font-bold text-on-surface-variant tracking-wider block">Preprocessing</label>
              <select
                id="beta-norm"
                class="select-field"
                value={store.betaParams.normalization}
                onchange={(e) => store.setBetaParams({ normalization: (e.target as HTMLSelectElement).value as 'none' | 'rarefaction' | 'relative' | 'clr' })}
              >
                <option value="none">None (raw counts)</option>
                <option value="rarefaction">Rarefaction</option>
                <option value="relative">Relative Abundance</option>
              </select>
            </div>
          {/if}

          <!-- Color by -->
          {#if store.metadataColumns.length > 0}
            <div class="space-y-2 mb-4">
              <label for="beta-colorby" class="text-[10px] uppercase font-bold text-on-surface-variant tracking-wider block">Color Points By</label>
              <select
                id="beta-colorby"
                class="select-field"
                value={store.betaParams.colorBy ?? ''}
                onchange={(e) => store.setBetaParams({ colorBy: (e.target as HTMLSelectElement).value || null })}
              >
                <option value="">None</option>
                {#each store.metadataColumns as col}
                  <option value={col}>{col}</option>
                {/each}
              </select>
            </div>
          {/if}

          <!-- Best practice note -->
          <div class="mt-4 p-3 bg-surface-container-lowest text-[10px] text-on-surface-variant leading-relaxed italic border-l-2 border-primary">
            "Bray-Curtis with rarefied counts is the standard for 16S microbiome studies. For compositional WGS data, Aitchison distance is statistically more appropriate (Gloor et al., 2017)."
          </div>
        </div>

      <!-- ── MODULE TOGGLE ───────────────────────────────────────── -->
      {:else if activeSidebar === 'modules'}
        <div>
          <div class="flex items-center gap-2 mb-4">
            <span class="material-symbols-outlined text-secondary text-sm">view_module</span>
            <span class="text-secondary font-bold text-[10px] uppercase tracking-widest">Module Visibility</span>
          </div>
          {#each store.modules as mod}
            <div class="flex items-center justify-between py-3 border-b border-outline-variant/20">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-on-surface-variant text-sm">{mod.icon}</span>
                <span class="text-xs text-on-surface-variant">{mod.label}</span>
              </div>
              <button
                type="button"
                onclick={() => store.toggleModule(mod.id)}
                aria-pressed={mod.enabled}
                aria-label="Toggle {mod.label}"
                class="w-9 h-5 rounded-full transition-all duration-200 flex items-center cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary
                       {mod.enabled ? 'bg-primary/30' : 'bg-surface-container-highest'}"
              >
                <div class="w-4 h-4 rounded-full transition-all duration-200 mx-0.5 pointer-events-none
                            {mod.enabled ? 'translate-x-4 bg-primary' : 'translate-x-0 bg-on-surface-variant/40'}">
                </div>
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </aside>
{/if}

<!-- ╔══════════════════════════════════════════════════════════════════════╗
     ║  MAIN CONTENT AREA                                                    ║
     ╚══════════════════════════════════════════════════════════════════════╝ -->
<main
  class="ml-60 {activeSidebar ? 'mr-72' : 'mr-0'} pt-20 px-8 pb-14 min-h-screen bg-surface-dim transition-all duration-300"
>
  <div class="max-w-5xl mx-auto">

    <!-- ── Page header ──────────────────────────────────────────── -->
    <header class="flex justify-between items-end mb-10">
      <div>
        <span class="text-[9px] font-mono text-tertiary uppercase tracking-[0.2em] mb-2 block">Metagenomics · Taxonomic Analysis</span>
        <h1 class="text-4xl font-headline font-bold text-on-surface leading-none tracking-tight">
          {store.hasData ? 'Analysis Report' : 'Report Builder'}
        </h1>
        {#if store.hasData && store.phyloseqData}
          <p class="text-on-surface-variant text-sm mt-2">
            {store.phyloseqData.nSamples} samples · {store.phyloseqData.nTaxa} taxa ·
            {store.phyloseqData.isRawCounts ? 'raw counts' : 'normalized values'}
          </p>
        {/if}
      </div>
      <div class="flex gap-3">
        <button
          onclick={() => activeSidebar = activeSidebar === 'modules' ? null : 'modules'}
          class="btn-secondary flex items-center gap-2 text-xs py-1.5"
        >
          <span class="material-symbols-outlined text-sm">view_module</span>Modules
        </button>
      </div>
    </header>

    <!-- ── UPLOAD ZONE (no data) ─────────────────────────────────── -->
    {#if !store.hasData}
      <div class="space-y-8">

        <!-- Drop zone -->
        <label
          ondragover={(e) => { e.preventDefault(); dragOver = true; }}
          ondragleave={() => dragOver = false}
          ondrop={onDrop}
          class="relative block {dragOver ? 'drop-zone-active' : 'border border-dashed border-outline-variant hover:border-primary'}
                 bg-surface-container transition-all duration-300 cursor-pointer group {isProcessing ? 'wasm-processing pointer-events-none' : ''}"
        >
          <input type="file" accept=".rds,.RDS,.csv,.tsv" class="hidden" onchange={onFileInput} />

          <div class="flex flex-col items-center justify-center py-20 px-12 text-center">
            {#if store.status === 'loading_webr'}
              <!-- WebR init state -->
              <div class="w-16 h-16 rounded-full border-2 border-tertiary/40 border-t-tertiary flex items-center justify-center mb-6 animate-spin">
              </div>
              <div class="text-sm font-headline font-semibold text-tertiary mb-2">Initializing R Runtime</div>
              <div class="text-xs font-mono text-on-surface-variant mb-1">{store.statusMessage}</div>
              <div class="text-[11px] text-on-surface-variant/60 max-w-xs">WebAssembly + phyloseq package loading — this only happens once. Subsequent loads use the local cache.</div>
            {:else if store.status === 'parsing' || store.status === 'computing'}
              <!-- Processing state -->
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
              <p class="text-sm text-on-surface-variant mb-1">Accepts <span class="text-primary font-mono">.rds</span> (phyloseq object) or <span class="text-primary font-mono">.csv</span> (OTU table)</p>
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

        <!-- WebR status -->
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

        <!-- Feature overview cards -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4">
          {#each [
            { icon: 'fact_check', color: 'text-primary', title: 'Quality Check', desc: 'Read depth distribution, observed taxa, and phylum-level composition overview per sample.' },
            { icon: 'query_stats', color: 'text-tertiary', title: 'Alpha Diversity', desc: "Shannon H', Simpson 1-D, Chao1, and Pielou's evenness with group comparison plots." },
            { icon: 'scatter_plot', color: 'text-secondary', title: 'Beta Diversity', desc: 'PCoA with Bray-Curtis, Jaccard, or Aitchison distance. 2D, 3D, scree plot, and heatmap.' }
          ] as card}
            <div class="module-card">
              <span class="material-symbols-outlined {card.color} mb-3 block">{ card.icon }</span>
              <h3 class="text-sm font-headline font-semibold text-on-surface mb-2">{card.title}</h3>
              <p class="text-[11px] text-on-surface-variant leading-relaxed">{card.desc}</p>
            </div>
          {/each}
        </div>

        <!-- CSV format hint -->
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

    <!-- ── REPORT VIEW (has data) ─────────────────────────────────── -->
    {:else}
      <div class="space-y-10">

        {#each store.sortedModules.filter(m => m.enabled) as mod}

          <!-- ══ QUALITY CHECK ══ -->
          {#if mod.id === 'qc'}
            <section class="module-card {isProcessing ? 'wasm-processing' : ''}">
              <div class="flex justify-between items-start mb-6">
                <div>
                  <div class="flex items-center gap-2 mb-1">
                    <span class="material-symbols-outlined text-primary text-sm" style="font-variation-settings: 'FILL' 1">check_circle</span>
                    <h3 class="text-base font-headline font-bold text-on-surface">Sample Quality Check</h3>
                  </div>
                  <p class="text-[11px] text-on-surface-variant">Read depth distribution · Observed taxa · Phylum composition</p>
                </div>
                <div class="flex gap-2">
                  <span class="text-[9px] font-mono text-primary/60 bg-primary/5 px-2 py-1">{store.qcMetrics.length} samples</span>
                </div>
              </div>

              <SampleQC qcMetrics={store.qcMetrics} phyloseqData={store.phyloseqData!} />
            </section>
          {/if}

          <!-- ══ ALPHA DIVERSITY ══ -->
          {#if mod.id === 'alpha'}
            <section class="module-card">
              <div class="flex justify-between items-start mb-6">
                <div>
                  <div class="flex items-center gap-2 mb-1">
                    <span class="material-symbols-outlined text-tertiary text-sm" style="font-variation-settings: 'FILL' 1">query_stats</span>
                    <h3 class="text-base font-headline font-bold text-on-surface">Alpha Diversity</h3>
                  </div>
                  <p class="text-[11px] text-on-surface-variant">
                    Within-sample diversity ·
                    {store.alphaParams.metrics.map(m => ALPHA_METRIC_LABELS[m]).join(', ')} ·
                    {NORMALIZATION_LABELS[store.alphaParams.normalization]}
                    {store.alphaParams.groupBy ? `· grouped by ${store.alphaParams.groupBy}` : ''}
                  </p>
                </div>
                <button onclick={() => activeSidebar = activeSidebar === 'alpha' ? null : 'alpha'} class="btn-secondary text-[10px] py-1 px-3 flex items-center gap-1">
                  <span class="material-symbols-outlined text-sm">tune</span>Parameters
                </button>
              </div>

              <AlphaDiversity
                results={store.alphaResults}
                params={store.alphaParams}
                phyloseqData={store.phyloseqData!}
              />
            </section>
          {/if}

          <!-- ══ BETA DIVERSITY ══ -->
          {#if mod.id === 'beta' && store.distanceMatrix && store.pcoaResult}
            <section class="module-card">
              <div class="flex justify-between items-start mb-6">
                <div>
                  <div class="flex items-center gap-2 mb-1">
                    <span class="material-symbols-outlined text-secondary text-sm" style="font-variation-settings: 'FILL' 1">scatter_plot</span>
                    <h3 class="text-base font-headline font-bold text-on-surface">Beta Diversity</h3>
                  </div>
                  <p class="text-[11px] text-on-surface-variant">
                    Between-sample dissimilarity ·
                    {DISTANCE_LABELS[store.betaParams.distanceMetric]} ·
                    PCoA ordination
                    {store.betaParams.colorBy ? `· colored by ${store.betaParams.colorBy}` : ''}
                  </p>
                </div>
                <button onclick={() => activeSidebar = activeSidebar === 'beta' ? null : 'beta'} class="btn-secondary text-[10px] py-1 px-3 flex items-center gap-1">
                  <span class="material-symbols-outlined text-sm">tune</span>Parameters
                </button>
              </div>

              <BetaDiversity
                pcoaResult={store.pcoaResult}
                distanceMatrix={store.distanceMatrix}
                params={store.betaParams}
                phyloseqData={store.phyloseqData!}
              />
            </section>
          {/if}

        {/each}

        <!-- Footer info block -->
        <div class="bg-surface-container p-6 mt-6">
          <div class="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
            <div>
              <div class="text-2xl font-headline font-bold text-primary">{store.phyloseqData?.nSamples}</div>
              <div class="text-[10px] uppercase tracking-widest text-on-surface-variant mt-1">Samples</div>
            </div>
            <div>
              <div class="text-2xl font-headline font-bold text-tertiary">{store.phyloseqData?.nTaxa}</div>
              <div class="text-[10px] uppercase tracking-widest text-on-surface-variant mt-1">Taxa</div>
            </div>
            <div>
              <div class="text-2xl font-headline font-bold text-secondary">{store.metadataColumns.length}</div>
              <div class="text-[10px] uppercase tracking-widest text-on-surface-variant mt-1">Metadata Columns</div>
            </div>
            <div>
              <div class="text-2xl font-headline font-bold text-on-primary-container">{store.sortedModules.filter(m => m.enabled).length}</div>
              <div class="text-[10px] uppercase tracking-widest text-on-surface-variant mt-1">Active Modules</div>
            </div>
          </div>
        </div>

      </div>
    {/if}

  </div>
</main>

<!-- ╔══════════════════════════════════════════════════════════════════════╗
     ║  BOTTOM STATUS BAR                                                    ║
     ╚══════════════════════════════════════════════════════════════════════╝ -->
<footer class="fixed bottom-0 w-full h-8 z-50 bg-surface border-t border-cyan-900/10 flex items-center justify-between px-6 font-mono text-[10px]">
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
    <div class="flex items-center gap-2">
      <span class="text-on-surface-variant/50">RUNTIME:</span>
      <span class="{store.webrReady ? 'text-on-primary-container' : 'text-on-surface-variant'}">
        WebR {store.webrReady ? 'READY' : 'LOADING'}
      </span>
    </div>
    <div class="flex items-center gap-2">
      <span class="text-on-surface-variant/50">BUILD:</span>
      <span class="text-on-surface-variant">v1.0.0-alpha</span>
    </div>
  </div>
</footer>

</div>

<script lang="ts">
  import type { AppStore } from '$lib/store.svelte.js';
  import type { PlotBlock } from '$lib/types.js';
  import { analysisView } from './analysisView.svelte.js';
  import { PLOT_META, BETA_VIEW_LABELS } from './blockMeta.js';
  import { STAT_NAMES } from './blockStats.js';
  import AnalysisEditor from './AnalysisEditor.svelte';
  import HelpTip from './HelpTip.svelte';

  interface Props {
    store: AppStore;
    onOpenFilters: () => void;
  }

  let { store, onOpenFilters }: Props = $props();

  const KINDS = [
    { kind: 'compare', title: 'Beta diversity', blocks: 'Beta Diversity or Variable Screen', terms: 'Multivariate association analysis: which metadata variables explain differences in community composition. PCoA, PERMANOVA, PERMDISP, SIMPER and dbRDA.' },
    { kind: 'taxa', title: 'Differential abundance', blocks: 'Differential Abundance or Abundance Plot', terms: 'Each taxon is tested against one variable: Wilcoxon, Kruskal-Wallis, Spearman or regression, with FDR correction.' },
    { kind: 'metadata', title: 'Metadata associations', blocks: 'Metadata Associations', terms: 'Which metadata variables are related to each other (collinearity): Spearman, Cramér\'s V, Kruskal-Wallis, with hierarchical clustering of the variables.' },
    { kind: 'alpha', title: 'Alpha diversity', blocks: 'Alpha Diversity', terms: 'Diversity within each sample: Shannon, Gini-Simpson, observed richness and Chao1.' }
  ] as const;

  const selected = $derived(store.getAnalysis(analysisView.selected) ?? store.analyses[0] ?? null);
  const blocks = $derived(selected ? store.analysisBlocks(selected.id) : []);
  const outdated = $derived(blocks.filter(b => store.blockIsDirty(b)));
  /** Kinds whose statistics are run here and read by the blocks. */
  const runs = $derived(selected?.kind === 'compare' || selected?.kind === 'metadata');
  const missing = $derived(selected ? store.analysisMissing(selected) : []);
  /** What is still to calculate, by kind: "PCoA 7, Variable fit (envfit) 21". */
  const missingByType = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const m of missing) counts.set(STAT_NAMES[m.request.type], (counts.get(STAT_NAMES[m.request.type]) ?? 0) + 1);
    return [...counts].map(([name, n]) => `${name} ${n}`).join(', ');
  });
  const task = $derived(store.tasks.find(t => t.analysisId === selected?.id) ?? null);

  const blockName = (b: PlotBlock) => (b.title ? `${b.title} (${PLOT_META[b.plotType].label})` : b.plotType === 'beta-diversity' && b.params.betaView && b.params.betaView !== 'all' ? BETA_VIEW_LABELS[b.params.betaView] : PLOT_META[b.plotType].label);

  function goTo(b: PlotBlock) {
    analysisView.open = false;
    document.getElementById(`block-${b.id}`)?.scrollIntoView({ block: 'start' });
  }
</script>

<div class="page" data-testid="analyses">
  <nav class="list custom-scrollbar" aria-label="Analyses">
    {#each KINDS as { kind, title, blocks, terms }}
      <section>
        <div class="flex items-center justify-between">
          <h2>{title} <HelpTip about={title} text={`${terms} Used by ${blocks} blocks.`} /></h2>
          <button type="button" class="link" aria-label="New analysis: {title}" onclick={() => analysisView.show(store.addAnalysis(kind).id)}>+ New</button>
        </div>
        {#each store.analysesOf(kind) as a, i (a.id)}
          {@const n = store.analysisBlocks(a.id).length}
          <button type="button" class="item" class:on={a.id === selected?.id} aria-current={a.id === selected?.id || undefined} onclick={() => (analysisView.selected = a.id)}>
            <strong>{i + 1}. {store.analysisLabel(a)}</strong>
            <span class="small">{n === 0 ? 'Not in the report' : `Shown in ${n} ${n === 1 ? 'block' : 'blocks'}`}{store.analysisIsRunning(a.id) ? ' · running' : ''}</span>
          </button>
        {:else}
          <p class="small italic mt-2">None yet.</p>
        {/each}
      </section>
    {/each}
  </nav>

  <div class="detail custom-scrollbar">
    <div class="inner">
      <button type="button" class="link back" onclick={() => (analysisView.open = false)}>
        <span class="material-symbols-outlined" style="font-size:16px">arrow_back</span>Back to report
      </button>

      {#if selected}
        {@const a = selected}
        <header class="head">
          <div class="min-w-0">
            <h1>{store.analysisLabel(a)}</h1>
            {#if a.name.trim()}<p class="text-sm">{store.describeAnalysis(a)}</p>{/if}
          </div>
          <div class="actions">
            <!-- One run button for every kind of analysis, always in the same place. -->
            {#if runs && task}
              <button type="button" class="link" onclick={() => store.stopAnalysis(a.id)}>Stop</button>
            {:else if a.kind === 'taxa' && store.analysisIsRunning(a.id)}
              <span class="small" data-testid="run-status">Running…</span>
            {:else}
              {@const todo = a.kind === 'taxa'
                ? (!store.canRunDifferentialAbundance(a) ? `Choose ${[!a.variable && 'a variable', a.ranks.length === 0 && 'a rank', a.methods.length === 0 && 'a method'].filter(Boolean).join(' and ') || 'a method'} first` : !store.daRun(a) || store.daIsStale(a) ? '' : 'Results are up to date')
                : a.kind === 'alpha' ? (outdated.length > 0 ? '' : blocks.length === 0 ? 'Calculated automatically once a block shows it' : 'Up to date (calculated automatically)')
                  : missing.length + outdated.length > 0 ? '' : 'Results are up to date'}
              {#if todo}<span class="small" data-testid="run-status">{todo}</span>{/if}
              <button type="button" class="btn-primary text-xs py-1.5 px-4" data-testid="run-button" disabled={todo !== ''} title={todo || 'Calculate the statistics of this analysis'}
                onclick={() => { outdated.forEach(b => store.applyBlock(b.id)); if (a.kind !== 'alpha') void store.runAnalysis(a); }}>
                {a.kind === 'taxa' && store.daRun(a) ? 'Re-run statistics' : 'Run statistics'}
              </button>
            {/if}
            <button type="button" class="link" onclick={() => { const id = store.copyAnalysis(a.id); if (id) analysisView.show(id); }}>Copy</button>
            <button type="button" class="link" data-testid="delete-analysis"
              title={blocks.length > 0 ? `Deletes this analysis and the ${blocks.length === 1 ? 'block' : `${blocks.length} blocks`} that show it` : 'Delete this analysis'}
              onclick={() => {
                // Blocks cannot exist without their analysis, so they go with it, after asking.
                if (blocks.length > 0 && !confirm(`Delete this analysis and the ${blocks.length === 1 ? 'block' : `${blocks.length} blocks`} in the report that ${blocks.length === 1 ? 'shows' : 'show'} it?`)) return;
                blocks.forEach(b => store.removeBlock(b.id));
                store.removeAnalysis(a.id);
              }}>Delete</button>
          </div>
        </header>

        {#if runs && task}
          <p class="progress" data-testid="run-progress">
            <span class="material-symbols-outlined animate-spin" style="font-size:16px">progress_activity</span>
            Step {task.done + 1} of {task.total} · {task.label}
          </p>
        {:else if runs && missing.length > 0}
          <p class="used" data-testid="run-todo">
            {#if a.kind === 'metadata'}Not calculated yet.{:else}Not calculated yet: {missingByType} ({missing.length} of {store.analysisRequests(a).length} statistics; one per rank and distance).{/if}
          </p>
        {/if}
        {#if store.runErrors[a.id]}<p class="used">Could not be calculated: {store.runErrors[a.id]}</p>{/if}
        <p class="used">
          {#if blocks.length > 0}
            Changes apply to: {#each blocks as b, i}{i > 0 ? ', ' : ''}<button type="button" class="link" onclick={() => goTo(b)}>{blockName(b)}</button>{/each}
          {:else}
            Not in the report yet. Pick it under “Analysis” in the parameters of a {KINDS.find(k => k.kind === a.kind)?.blocks} block.
          {/if}
        </p>

        {#key a.id}<AnalysisEditor analysis={a} {store} {onOpenFilters} />{/key}
      {:else}
        <p class="text-sm mt-6">No analyses yet. Create one on the left, or add a Beta Diversity or Differential Abundance block to the report.</p>
      {/if}
    </div>
  </div>
</div>

<style>
  .page { display: flex; height: 100%; color: var(--md-sys-color-on-surface); }
  .list { width: 20rem; flex-shrink: 0; overflow-y: auto; padding: 1rem; display: flex; flex-direction: column; gap: 1.25rem; background: var(--md-sys-color-surface-container-low); border-right: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent); }
  .detail { flex: 1; min-width: 0; overflow-y: auto; padding: 1rem 1.5rem 2rem; }
  .inner { max-width: 44rem; }
  h1 { font-size: 1.0625rem; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
  h2 { display: flex; align-items: center; gap: 0.4rem; font-size: 0.8125rem; font-weight: 700; }
  .small { font-size: 0.75rem; color: var(--md-sys-color-on-surface-variant); }
  .item { display: block; width: 100%; margin-top: 0.35rem; padding: 0.4rem 0.6rem; text-align: left; border-radius: 0.5rem; border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 50%, transparent); background: var(--md-sys-color-surface-container); }
  .item strong { display: block; font-size: 0.8125rem; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
  .item:hover { border-color: var(--md-sys-color-primary); }
  .item.on { border-color: var(--md-sys-color-primary); background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent); }
  .back { display: inline-flex; align-items: center; gap: 0.3rem; }
  .head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 0.5rem 1.5rem; margin-top: 0.5rem; }
  .head > div:first-child { flex: 1 1 20rem; }
  .actions { display: flex; align-items: center; gap: 1rem; }
  .progress { display: flex; align-items: center; gap: 0.4rem; margin-top: 0.5rem; font-size: 0.8125rem; color: var(--md-sys-color-primary); }
  .used { margin: 0.25rem 0 0.75rem; font-size: 0.8125rem; color: var(--md-sys-color-on-surface-variant); }
  .link { font-size: 0.8125rem; color: var(--md-sys-color-primary); }
  .link:hover:not(:disabled) { text-decoration: underline; }
  .link:disabled { opacity: 0.4; cursor: default; }
  @media (max-width: 800px) { .list { width: 13rem; } .detail { padding-inline: 1rem; } }
</style>

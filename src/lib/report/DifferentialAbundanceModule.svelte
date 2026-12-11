<script lang="ts">
  import type { PlotBlock, RankDAResult, TaxonDA } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import TableView, { type TableColumn } from './TableView.svelte';

  interface Props {
    block: PlotBlock;
    store: AppStore;
  }

  let { block, store }: Props = $props();

  /** Which comparison the table ranks/shows: 'omnibus' or a "groupA|||groupB" pair key. */
  let contrastChoice = $state<string>('omnibus');

  const p = $derived(block.params);
  const run = $derived(store.daRun(block.id));
  const running = $derived(store.blockIsRunning(block.id));
  const stale = $derived(store.daIsStale(block));
  const task = $derived(store.tasks.find(t => t.blockId === block.id) ?? null);

  const canRun = $derived(!!p.groupBy && (p.ranks?.length ?? 0) > 0 && !running);
  const topN = $derived(p.topN ?? 20);

  const fmtP = (v: number) => (v < 0.001 ? v.toExponential(1) : v.toFixed(3));
  const fmtEff = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;

  const PAIR_SEP = '|||';
  const pairKey = (a: string, b: string) => `${a}${PAIR_SEP}${b}`;

  /** The strongest pairwise contrast for a taxon (largest |ΔCLR|). */
  function topPair(t: TaxonDA) {
    return t.pairwise.reduce((best, c) =>
      Math.abs(c.effectSize) > Math.abs(best.effectSize) ? c : best, t.pairwise[0]);
  }

  /** Every pairwise contrast available (same set for all taxa/ranks). */
  const contrasts = $derived((() => {
    const rd = run?.ranks.find(r => r.result.test);
    const first = rd ? (rd.result.byTaxon.values().next().value as TaxonDA | undefined) : undefined;
    return first ? first.pairwise.map(c => ({ key: pairKey(c.groupA, c.groupB), label: `${c.groupA} vs ${c.groupB}` })) : [];
  })());

  const multiGroup = $derived(contrasts.length > 1);

  /** Resolve the selection — fall back to 'omnibus' if the chosen pair isn't in this run. */
  const activeContrast = $derived(
    contrastChoice !== 'omnibus' && contrasts.some(c => c.key === contrastChoice) ? contrastChoice : 'omnibus'
  );

  interface DARow {
    rank: string;
    taxon: string;
    prevalence: number;
    pValue: number;
    qValue: number;
    effectSize: number;
    contrast: string;
    direction: string;
    sig: boolean;
  }

  /**
   * Flatten every taxon across every tested rank. In 'omnibus' mode each row uses
   * the Kruskal–Wallis p/q and the taxon's strongest pairwise ΔCLR; when a specific
   * contrast is picked, the row uses that pair's own ΔCLR and BH-FDR p/q.
   */
  const allRows = $derived<DARow[]>((() => {
    if (!run) return [];
    const rows: DARow[] = [];
    for (const rd of run.ranks) {
      if (!rd.result.test) continue;
      for (const t of rd.result.byTaxon.values()) {
        if (activeContrast === 'omnibus') {
          const tp = topPair(t);
          rows.push({
            rank: rd.rankLabel, taxon: t.taxon, prevalence: t.prevalence,
            pValue: t.omnibusP, qValue: t.omnibusQ,
            effectSize: tp.effectSize, contrast: `${tp.groupA} vs ${tp.groupB}`,
            direction: tp.direction, sig: t.omnibusQ < 0.05
          });
        } else {
          const c = t.pairwise.find(pw => pairKey(pw.groupA, pw.groupB) === activeContrast);
          if (!c) continue;
          rows.push({
            rank: rd.rankLabel, taxon: t.taxon, prevalence: t.prevalence,
            pValue: c.pValue, qValue: c.qValue,
            effectSize: c.effectSize, contrast: `${c.groupA} vs ${c.groupB}`,
            direction: c.direction, sig: c.qValue < 0.05
          });
        }
      }
    }
    return rows;
  })());

  /**
   * Table input, pre-ordered by p so that the default sort (q ascending, stable)
   * breaks q ties by p.
   */
  const tableRows = $derived([...allRows].sort((a, b) => a.pValue - b.pValue));

  const columns = $derived<TableColumn<DARow>[]>([
    { key: 'rank', label: 'Rank', type: 'text', value: r => r.rank },
    { key: 'taxon', label: 'Taxon', type: 'text', value: r => r.taxon, truncate: true },
    {
      key: 'prevalence', label: 'Prevalence', type: 'number', filterHint: '>50',
      title: 'Share of samples in which the taxon is present (filter in percent)',
      value: r => r.prevalence * 100, format: v => `${(v as number).toFixed(0)}%`
    },
    {
      key: 'direction', label: multiGroup && activeContrast === 'omnibus' ? 'Higher in (contrast)' : 'Higher in', type: 'text',
      value: r => r.direction,
      ...(multiGroup && activeContrast === 'omnibus' ? { note: (r: DARow) => r.contrast } : {})
    },
    { key: 'effect', label: 'Δ CLR', type: 'number', value: r => r.effectSize, format: v => fmtEff(v as number), filterHint: '>0' },
    { key: 'p', label: 'p', type: 'number', value: r => r.pValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' },
    { key: 'q', label: 'q', type: 'number', value: r => r.qValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' },
    {
      key: 'sig', label: 'Significant', type: 'text', value: r => (r.sig ? 'q<0.05' : 'n.s.'),
      badge: r => ({ on: r.sig }), sortable: false, noExport: true,
      options: [{ value: 'q<0.05', label: 'q<0.05' }, { value: 'n.s.', label: 'n.s.' }]
    }
  ]);

  const nSignificant = $derived(allRows.filter(r => r.sig).length);
  const testLabel = $derived(
    run?.ranks.find(r => r.result.test)?.result.test === 'kruskal-wallis'
      ? 'CLR · Kruskal–Wallis (BH-FDR)'
      : 'CLR · Wilcoxon rank-sum (BH-FDR)'
  );
  const groups = $derived(run?.ranks[0]?.result.groups ?? []);

  // ─── CSV export (full long-format table) ──────────────────────────────────────
  function csvField(v: string | number): string {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function buildCsv(): string {
    if (!run) return '';
    const gCols = groups.map(g => `median_clr_${g}`);
    const header = [
      'rank', 'taxon', 'prevalence', 'test', ...gCols,
      'omnibus_statistic', 'omnibus_p', 'omnibus_q',
      'contrast', 'higher_in', 'delta_clr', 'pair_p', 'pair_q'
    ];
    const lines = [header.map(csvField).join(',')];
    for (const rd of run.ranks) {
      const test = rd.result.test ?? 'n/a';
      for (const t of rd.result.byTaxon.values()) {
        const medians = groups.map(g => (Number.isFinite(t.groupMedians[g]) ? t.groupMedians[g].toFixed(6) : ''));
        // One row per pairwise contrast (long format) keeps it tidy for 3+ groups.
        for (const c of t.pairwise) {
          lines.push([
            rd.rankLabel, t.taxon, t.prevalence.toFixed(4), test, ...medians,
            t.omnibusStatistic.toFixed(6), t.omnibusP.toExponential(6), t.omnibusQ.toExponential(6),
            `${c.groupA} vs ${c.groupB}`, c.direction, c.effectSize.toFixed(6),
            c.pValue.toExponential(6), c.qValue.toExponential(6)
          ].map(csvField).join(','));
        }
      }
    }
    return lines.join('\n');
  }

  function downloadCsv() {
    if (!run) return;
    const blob = new Blob([buildCsv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const date = new Date(run.computedAt).toISOString().slice(0, 10);
    a.href = url;
    a.download = `differential-abundance_${run.groupBy}_${date}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /** Groups dropped from the comparison (same for every rank of a run). */
  const excludedGroups = $derived(run?.ranks[0]?.result.excluded ?? []);

  /** Per-rank notes for ranks that couldn't be tested. */
  const rankNotes = $derived<RankDAResult[]>(run ? run.ranks.filter(r => r.result.note) : []);
</script>

<div class="da-module">
  <!-- Run control row -->
  <div class="run-row">
    <button class="run-btn" disabled={!canRun} onclick={() => store.runDifferentialAbundance(block)}>
      {#if running}
        <span class="material-symbols-outlined animate-spin" style="font-size:16px">progress_activity</span>
        Running…
      {:else}
        <span class="material-symbols-outlined" style="font-size:16px">play_arrow</span>
        {run ? 'Re-run statistics' : 'Run statistics'}
      {/if}
    </button>

    {#if running && task}
      <span class="run-progress">Rank {Math.min(task.done + 1, task.total)} of {task.total}…</span>
    {/if}

    {#if run && !running}
      <button class="dl-btn" onclick={downloadCsv}>
        <span class="material-symbols-outlined" style="font-size:15px">download</span>
        Download full table (CSV)
      </button>
    {/if}
  </div>

  {#if !p.groupBy}
    <p class="da-hint">Pick a <strong>Group / color by</strong> variable in the parameters (tune icon) — taxa are tested pairwise across its groups.</p>
  {:else if (p.ranks?.length ?? 0) === 0}
    <p class="da-hint">Select one or more <strong>ranks to test</strong> in the parameters, then run.</p>
  {:else if !run && !running}
    <p class="da-hint">Submit the run to compute differential abundance across {p.ranks?.length} rank{(p.ranks?.length ?? 0) > 1 ? 's' : ''} for <strong>{p.groupBy}</strong>. Computation runs in the background — the table appears here when it returns.</p>
  {/if}

  {#if running && !run}
    <div class="da-computing">
      <span class="material-symbols-outlined animate-spin">progress_activity</span>
      Computing differential abundance{task ? ` (rank ${Math.min(task.done + 1, task.total)} / ${task.total})` : ''}…
    </div>
  {/if}

  {#if run}
    {#if stale}
      <div class="stale-banner">
        <span class="material-symbols-outlined" style="font-size:15px">update</span>
        Parameters changed since this run — re-run to refresh the table.
      </div>
    {/if}

    <!-- Summary -->
    <div class="summary">
      <span class="sum-label">{testLabel}</span>
      <span class="sum-meta">{run.groupBy}: {groups.join(', ')}</span>
      <span class="sum-meta">{run.ranks.filter(r => r.result.test).length} rank{run.ranks.filter(r => r.result.test).length > 1 ? 's' : ''} · {allRows.length} taxa tested</span>
      <span class="sum-sig">{nSignificant} significant (q &lt; 0.05)</span>
    </div>

    {#if excludedGroups.length > 0}
      <p class="da-hint">
        Left out of the test:
        {#each excludedGroups as e, i}{i > 0 ? '; ' : ''}{#if e.reason === 'missing'}<strong>{e.n}</strong> sample{e.n === 1 ? '' : 's'} with no value{:else}<strong>{e.group}</strong> (only {e.n} sample){/if}{/each}.
        Groups need at least two samples.
      </p>
    {/if}

    {#each rankNotes as rn}
      <p class="da-hint">{rn.rankLabel}: {rn.result.note}</p>
    {/each}

    {#if multiGroup}
      <!-- Comparison picker: omnibus (all groups) or a specific pairwise contrast -->
      <div class="sort-row">
        <span class="sort-caption">Comparison</span>
        <select class="contrast-select" value={activeContrast} onchange={(e) => (contrastChoice = (e.target as HTMLSelectElement).value)}>
          <option value="omnibus">Omnibus · all groups (Kruskal–Wallis)</option>
          {#each contrasts as c}<option value={c.key}>{c.label}</option>{/each}
        </select>
      </div>
    {/if}

    {#if allRows.length > 0}
      <TableView {columns} rows={tableRows} rowKey={(r) => `${r.rank}\u0000${r.taxon}`}
        sort={{ key: 'q', dir: 1 }} pageSize={topN} searchable searchPlaceholder="Search taxa…"
        noun="taxa" csvName={`differential-abundance_${run.groupBy}_shown`} maxHeight="36rem"
        emphasize={(r) => r.sig} emptyText="No taxa match the current filters." />

      {#if multiGroup && activeContrast === 'omnibus'}
        <p class="foot-note">Omnibus view: p/q are the Kruskal–Wallis test across all groups; Δ CLR is each taxon's strongest pairwise contrast (shown beside “higher in”). Pick a specific comparison above to rank by that pair's own Δ CLR and BH-FDR. The CSV holds every pairwise contrast.</p>
      {:else if multiGroup}
        <p class="foot-note">Showing the <strong>{contrasts.find(c => c.key === activeContrast)?.label}</strong> contrast. Δ CLR is the difference in median CLR (positive = higher in the “higher in” group); q is the Benjamini–Hochberg FDR across taxa for this contrast.</p>
      {:else}
        <p class="foot-note">Δ CLR is the difference in median CLR between groups (positive = higher in the “higher in” group). q is the Benjamini–Hochberg FDR across taxa within each rank.</p>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .da-module { display: flex; flex-direction: column; gap: 0.75rem; }
  .run-row { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
  .run-btn {
    display: inline-flex; align-items: center; gap: 0.35rem;
    padding: 0.4rem 0.9rem; border-radius: 0.5rem;
    font-size: 0.75rem; font-weight: 600;
    color: var(--md-sys-color-on-primary);
    background: var(--md-sys-color-primary);
    transition: filter 0.15s;
  }
  .run-btn:hover:not(:disabled) { filter: brightness(1.08); }
  .run-btn:disabled { opacity: 0.4; cursor: default; }
  .run-progress { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); font-variant-numeric: tabular-nums; }
  .dl-btn {
    margin-left: auto;
    display: inline-flex; align-items: center; gap: 0.3rem;
    padding: 0.35rem 0.75rem; border-radius: 0.5rem;
    font-size: 0.6875rem; font-weight: 600;
    color: var(--md-sys-color-primary);
    border: 1px solid color-mix(in srgb, var(--md-sys-color-primary) 40%, transparent);
    transition: background 0.15s;
  }
  .dl-btn:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent); }
  .da-hint {
    font-size: 0.6875rem; line-height: 1.5; font-style: italic;
    color: var(--md-sys-color-on-surface-variant);
    border-left: 2px solid color-mix(in srgb, var(--md-sys-color-tertiary) 60%, transparent);
    padding-left: 0.6rem;
  }
  .da-hint strong { color: var(--md-sys-color-on-surface); font-style: normal; }
  .da-computing {
    display: flex; align-items: center; gap: 0.5rem;
    padding: 2rem; justify-content: center;
    font-size: 0.8125rem; color: var(--md-sys-color-on-surface-variant);
  }
  .da-computing .material-symbols-outlined { color: var(--md-sys-color-tertiary); }
  .stale-banner {
    display: flex; align-items: center; gap: 0.4rem;
    font-size: 0.6875rem; padding: 0.4rem 0.65rem; border-radius: 0.4rem;
    color: var(--md-sys-color-tertiary);
    background: color-mix(in srgb, var(--md-sys-color-tertiary) 12%, transparent);
  }
  .summary {
    display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.9rem;
    font-size: 0.6875rem; padding-bottom: 0.5rem;
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
  .sum-label { font-weight: 700; color: var(--md-sys-color-on-surface); }
  .sum-meta { color: var(--md-sys-color-on-surface-variant); }
  .sum-sig { margin-left: auto; font-weight: 600; color: var(--md-sys-color-primary); }
  .sort-row { display: flex; align-items: center; gap: 0.6rem; }
  .sort-caption { font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--md-sys-color-on-surface-variant); }
  .contrast-select {
    font-size: 0.6875rem; padding: 0.25rem 0.5rem; border-radius: 0.4rem;
    background: var(--md-sys-color-surface-container);
    border: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface);
  }
  .foot-note strong { color: var(--md-sys-color-on-surface); font-style: normal; }
  .foot-note { font-size: 0.625rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); line-height: 1.4; }
</style>

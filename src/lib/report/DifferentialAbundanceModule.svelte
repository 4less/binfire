<script lang="ts">
  import type { PlotBlock, RankDAResult, TaxonDA } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { matchNumeric, matchText, NUMERIC_FILTER_HINT } from './tableFilter.js';

  interface Props {
    block: PlotBlock;
    store: AppStore;
  }

  let { block, store }: Props = $props();

  type SortCol = 'rank' | 'taxon' | 'prevalence' | 'effect' | 'p' | 'q';
  let sortCol = $state<SortCol>('q');
  let sortDir = $state<1 | -1>(1); // 1 = ascending, -1 = descending
  let search = $state('');
  /** Per-column filter expressions (keyed by column id). Empty = no filter. */
  let colFilters = $state<Record<string, string>>({});
  let showColFilters = $state(false);
  /** Which comparison the table ranks/shows: 'omnibus' or a "groupA|||groupB" pair key. */
  let contrastChoice = $state<string>('omnibus');

  const anyColFilter = $derived(Object.values(colFilters).some(v => v.trim().length > 0));

  /** Sensible default direction when switching to a column (significance asc, magnitude desc). */
  const DEFAULT_DIR: Record<SortCol, 1 | -1> = { rank: 1, taxon: 1, prevalence: -1, effect: -1, p: 1, q: 1 };
  function sortByCol(col: SortCol) {
    if (sortCol === col) sortDir = (sortDir === 1 ? -1 : 1) as 1 | -1;
    else { sortCol = col; sortDir = DEFAULT_DIR[col]; }
  }
  const sortArrow = (col: SortCol) => (sortCol === col ? (sortDir === 1 ? ' ▲' : ' ▼') : '');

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

  /** Rows after the global search + every active per-column filter. */
  const filteredRows = $derived((() => {
    const q = search.trim().toLowerCase();
    const f = colFilters;
    return allRows.filter(r => {
      if (q && !(r.taxon.toLowerCase().includes(q) || r.rank.toLowerCase().includes(q))) return false;
      if (!matchText(f.rank ?? '', r.rank)) return false;
      if (!matchText(f.taxon ?? '', r.taxon)) return false;
      // Prevalence is stored 0–1 but shown as a percentage — filter in percent so ">50" reads naturally.
      if (!matchNumeric(f.prevalence ?? '', r.prevalence * 100)) return false;
      if (!matchText(f.direction ?? '', `${r.direction} ${r.contrast}`)) return false;
      if (!matchNumeric(f.effect ?? '', r.effectSize)) return false;
      if (!matchNumeric(f.p ?? '', r.pValue)) return false;
      if (!matchNumeric(f.q ?? '', r.qValue)) return false;
      const sig = f.sig ?? '';
      if (sig === 'sig' && !r.sig) return false;
      if (sig === 'ns' && r.sig) return false;
      return true;
    });
  })());

  const sortedRows = $derived((() => {
    const rows = [...filteredRows];
    const dir = sortDir;
    const cmp: Record<SortCol, (a: DARow, b: DARow) => number> = {
      rank: (a, b) => a.rank.localeCompare(b.rank) || a.taxon.localeCompare(b.taxon),
      taxon: (a, b) => a.taxon.localeCompare(b.taxon),
      prevalence: (a, b) => a.prevalence - b.prevalence,
      effect: (a, b) => a.effectSize - b.effectSize,
      p: (a, b) => a.pValue - b.pValue,
      q: (a, b) => (a.qValue - b.qValue) || (a.pValue - b.pValue)
    };
    rows.sort((a, b) => cmp[sortCol](a, b) * dir);
    return rows;
  })());

  const visibleRows = $derived(sortedRows.slice(0, topN));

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
      <!-- Search + result count -->
      <div class="sort-row">
        <div class="search-box">
          <span class="material-symbols-outlined" style="font-size:15px">search</span>
          <input type="text" placeholder="Filter taxa…" value={search}
            oninput={(e) => (search = (e.target as HTMLInputElement).value)} />
          {#if search}
            <button class="clear-search" onclick={() => (search = '')} aria-label="Clear search">
              <span class="material-symbols-outlined" style="font-size:15px">close</span>
            </button>
          {/if}
        </div>
        <button class="colfilter-toggle {showColFilters ? 'on' : ''}" onclick={() => (showColFilters = !showColFilters)}>
          <span class="material-symbols-outlined" style="font-size:14px">filter_alt</span>
          Column filters{anyColFilter ? ' ·' : ''}
        </button>
        {#if anyColFilter}
          <button class="clear-colfilters" onclick={() => (colFilters = {})}>Clear</button>
        {/if}
        <span class="sort-caption">
          Showing {Math.min(topN, sortedRows.length)} of {sortedRows.length}{search || anyColFilter ? ` matched` : ''} · click a column to sort
        </span>
      </div>

      <div class="table-wrap">
        <table class="da-table">
          <thead>
            <tr>
              <th class="left sortable" onclick={() => sortByCol('rank')}>Rank{sortArrow('rank')}</th>
              <th class="left sortable" onclick={() => sortByCol('taxon')}>Taxon{sortArrow('taxon')}</th>
              <th class="sortable" onclick={() => sortByCol('prevalence')}>Prevalence{sortArrow('prevalence')}</th>
              <th class="left">Higher in{multiGroup && activeContrast === 'omnibus' ? ' (contrast)' : ''}</th>
              <th class="sortable" onclick={() => sortByCol('effect')}>Δ CLR{sortArrow('effect')}</th>
              <th class="sortable" onclick={() => sortByCol('p')}>p{sortArrow('p')}</th>
              <th class="sortable" onclick={() => sortByCol('q')}>q{sortArrow('q')}</th>
              <th></th>
            </tr>
            {#if showColFilters}
              <tr class="filter-row">
                <th class="left"><input class="col-filter" type="text" placeholder="contains…"
                  value={colFilters.rank ?? ''} oninput={(e) => (colFilters = { ...colFilters, rank: (e.target as HTMLInputElement).value })} /></th>
                <th class="left"><input class="col-filter" type="text" placeholder="contains…"
                  value={colFilters.taxon ?? ''} oninput={(e) => (colFilters = { ...colFilters, taxon: (e.target as HTMLInputElement).value })} /></th>
                <th><input class="col-filter" type="text" placeholder=">50" title={NUMERIC_FILTER_HINT + ' (percent)'}
                  value={colFilters.prevalence ?? ''} oninput={(e) => (colFilters = { ...colFilters, prevalence: (e.target as HTMLInputElement).value })} /></th>
                <th class="left"><input class="col-filter" type="text" placeholder="contains…"
                  value={colFilters.direction ?? ''} oninput={(e) => (colFilters = { ...colFilters, direction: (e.target as HTMLInputElement).value })} /></th>
                <th><input class="col-filter" type="text" placeholder=">0" title={NUMERIC_FILTER_HINT}
                  value={colFilters.effect ?? ''} oninput={(e) => (colFilters = { ...colFilters, effect: (e.target as HTMLInputElement).value })} /></th>
                <th><input class="col-filter" type="text" placeholder="<0.05" title={NUMERIC_FILTER_HINT}
                  value={colFilters.p ?? ''} oninput={(e) => (colFilters = { ...colFilters, p: (e.target as HTMLInputElement).value })} /></th>
                <th><input class="col-filter" type="text" placeholder="<0.05" title={NUMERIC_FILTER_HINT}
                  value={colFilters.q ?? ''} oninput={(e) => (colFilters = { ...colFilters, q: (e.target as HTMLInputElement).value })} /></th>
                <th>
                  <select class="col-filter" value={colFilters.sig ?? ''}
                    onchange={(e) => (colFilters = { ...colFilters, sig: (e.target as HTMLSelectElement).value })}>
                    <option value="">All</option>
                    <option value="sig">q&lt;0.05</option>
                    <option value="ns">n.s.</option>
                  </select>
                </th>
              </tr>
            {/if}
          </thead>
          <tbody>
            {#each visibleRows as row}
              <tr class={row.sig ? 'sig' : ''}>
                <td class="left rank-cell">{row.rank}</td>
                <td class="left taxon-cell" title={row.taxon}>{row.taxon}</td>
                <td>{(row.prevalence * 100).toFixed(0)}%</td>
                <td class="left">
                  {row.direction}
                  {#if multiGroup && activeContrast === 'omnibus'}<span class="contrast">· {row.contrast}</span>{/if}
                </td>
                <td>{fmtEff(row.effectSize)}</td>
                <td>{fmtP(row.pValue)}</td>
                <td>{fmtP(row.qValue)}</td>
                <td><span class="badge {row.sig ? 'on' : 'off'}">{row.sig ? 'q<0.05' : 'n.s.'}</span></td>
              </tr>
            {/each}
            {#if visibleRows.length === 0}
              <tr><td class="left empty-row" colspan="8">{search ? `No taxa match “${search}”.` : 'No taxa match the current filters.'}</td></tr>
            {/if}
          </tbody>
        </table>
      </div>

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
  .search-box {
    display: inline-flex; align-items: center; gap: 0.3rem;
    padding: 0.2rem 0.5rem; border-radius: 0.4rem;
    background: var(--md-sys-color-surface-container);
    border: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface-variant);
  }
  .search-box input {
    font-size: 0.6875rem; background: transparent; border: none; outline: none;
    color: var(--md-sys-color-on-surface); width: 12rem;
  }
  .clear-search { display: inline-flex; color: var(--md-sys-color-on-surface-variant); }
  .colfilter-toggle {
    display: inline-flex; align-items: center; gap: 0.25rem;
    padding: 0.25rem 0.55rem; border-radius: 0.4rem;
    font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600;
    color: var(--md-sys-color-on-surface-variant);
    border: 1px solid var(--md-sys-color-outline-variant);
    transition: all 0.12s;
  }
  .colfilter-toggle:hover, .colfilter-toggle.on {
    color: var(--md-sys-color-primary);
    border-color: color-mix(in srgb, var(--md-sys-color-primary) 45%, transparent);
    background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);
  }
  .clear-colfilters { font-size: 0.625rem; color: var(--md-sys-color-primary); text-decoration: underline; }
  .da-table tr.filter-row th { padding: 0.2rem 0.4rem; border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 22%, transparent); }
  .col-filter {
    width: 100%; min-width: 3.5rem; font-size: 0.625rem;
    padding: 0.12rem 0.3rem; border-radius: 0.3rem;
    background: var(--md-sys-color-surface-container-low);
    border: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface); outline: none;
  }
  .col-filter:focus { border-color: color-mix(in srgb, var(--md-sys-color-primary) 55%, transparent); }
  .da-table th.sortable { cursor: pointer; user-select: none; white-space: nowrap; }
  .da-table th.sortable:hover { color: var(--md-sys-color-primary); }
  .empty-row { padding: 0.75rem 0.6rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); }
  .foot-note strong { color: var(--md-sys-color-on-surface); font-style: normal; }
  .table-wrap { overflow-x: auto; }
  .da-table { width: 100%; border-collapse: collapse; font-size: 0.6875rem; font-variant-numeric: tabular-nums; }
  .da-table th, .da-table td { padding: 0.3rem 0.6rem; text-align: right; color: var(--md-sys-color-on-surface-variant); white-space: nowrap; }
  .da-table th.left, .da-table td.left { text-align: left; }
  .da-table thead th {
    font-weight: 600; font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.04em;
    color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 75%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
  .da-table tbody tr:not(:last-child) td { border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 18%, transparent); }
  .da-table tbody tr.sig td { color: var(--md-sys-color-on-surface); font-weight: 600; }
  .taxon-cell { max-width: 18rem; overflow: hidden; text-overflow: ellipsis; }
  .rank-cell { color: var(--md-sys-color-tertiary); }
  .contrast { color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 70%, transparent); }
  .badge { padding: 0.05rem 0.4rem; border-radius: 999px; font-weight: 600; font-size: 0.6rem; }
  .badge.on { color: var(--md-sys-color-primary); background: color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent); }
  .badge.off { color: var(--md-sys-color-on-surface-variant); background: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 12%, transparent); }
  .foot-note { font-size: 0.625rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); line-height: 1.4; }
</style>

<script lang="ts">
  import type { PairwiseComparison, TaxaAnalysis, TaxonDA } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { analysisView } from './analysisView.svelte.js';
  import { DA_METHODS, blockMethods, describeRun } from './daMethods.js';
  import GroupDifferences from './GroupDifferences.svelte';
  import { applySampleFilter } from '$lib/computations.js';
  import TableView, { type TableColumn } from './TableView.svelte';
  import PlotlyChart from '$lib/plots/PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '$lib/plotTheme.js';
  import type { Data } from 'plotly.js';

  interface Props {
    analysis: TaxaAnalysis;
    /** Rows per page of the table. */
    topN: number;
    store: AppStore;
  }

  let { analysis, topN, store }: Props = $props();

  /** Which comparison the table ranks/shows: 'omnibus' or a "groupA|||groupB" pair key. */
  let contrastChoice = $state<string>('omnibus');

  const run = $derived(store.daRun(analysis));
  const running = $derived(store.analysisIsRunning(analysis.id));
  const stale = $derived(store.daIsStale(analysis));
  const task = $derived(store.tasks.find(t => t.analysisId === analysis.id) ?? null);

  /** Metadata of the samples in this analysis. */
  const blockSamples = $derived.by(() => {
    const data = store.phyloseqData;
    if (!data) return [];
    const filter = store.getSampleFilter(analysis.sampleFilter);
    return filter ? applySampleFilter(data, filter).map(i => data.sampleData[i]) : data.sampleData;
  });

  const methods = $derived(blockMethods(analysis.methods));
  const canRun = $derived(store.canRunDifferentialAbundance(analysis) && !running);
  const covariates = $derived(analysis.covariates.filter(c => c !== analysis.variable));

  const fmtP = (v: number) => (v < 0.001 ? v.toExponential(1) : v.toFixed(3));
  const fmtEff = (v: number) => {
    // A taxon found in only one of the groups has no finite odds ratio.
    if (effectLabel === 'log odds ratio' && Math.abs(v) >= 10) return v > 0 ? '>10' : '<−10';
    return `${v >= 0 ? '+' : ''}${v.toFixed(Math.abs(v) >= 100 ? 0 : 2)}`;
  };

  const PAIR_SEP = '|||';
  const pairKey = (a: string, b: string) => `${a}${PAIR_SEP}${b}`;

  /** The strongest pairwise contrast for a taxon (largest effect). */
  function topPair(t: TaxonDA): PairwiseComparison | undefined {
    return [...t.pairwise].sort((a, b) => Math.abs(b.effectSize) - Math.abs(a.effectSize))[0];
  }

  /** Any completed result; variable, groups and samples are the same for every rank and method. */
  const sample = $derived(run?.ranks.flatMap(r => r.results).find(r => r.test) ?? run?.ranks[0]?.results[0]);
  const groups = $derived(sample?.groups ?? []);
  /** Numeric variable: taxa were tested for a trend instead of compared between groups. */
  const trend = $derived(sample?.numeric ?? false);
  /** Several methods side by side: the table counts how many agree. */
  const compare = $derived((run?.methods.length ?? 0) > 1);
  /** Type of the selected variable, which decides the test the next run uses. */
  const variableType = $derived(store.columnInfo.find(c => c.name === analysis.variable)?.type);

  const contrasts = $derived(
    groups.flatMap((a, i) => groups.slice(i + 1).map(b => ({ key: pairKey(a, b), label: `${a} vs ${b}` })))
  );
  const multiGroup = $derived(contrasts.length > 1);

  /** Resolve the selection — fall back to 'omnibus' if the chosen pair isn't in this run. */
  const activeContrast = $derived(
    contrastChoice !== 'omnibus' && contrasts.some(c => c.key === contrastChoice) ? contrastChoice : 'omnibus'
  );
  /** All groups at once: "higher in" is then each taxon's strongest pair and may differ between methods. */
  const omnibus = $derived(multiGroup && activeContrast === 'omnibus');

  interface Cell {
    pValue: number;
    qValue: number;
    effect: number;
    direction: string;
    contrast: string;
    sig: boolean;
  }
  interface DARow {
    rank: string;
    taxon: string;
    prevalence: number;
    /** One per method; null where the method could not test the taxon. */
    cells: (Cell | null)[];
    nTested: number;
    /** Methods with q < 0.05 that agree on the direction. */
    nSig: number;
    direction: string;
    contrast: string;
  }

  function cellOf(t: TaxonDA | undefined): Cell | null {
    if (!t) return null;
    if (trend) {
      return {
        pValue: t.omnibusP, qValue: t.omnibusQ, effect: t.omnibusStatistic, contrast: '',
        direction: t.omnibusStatistic >= 0 ? 'increases' : 'decreases', sig: t.omnibusQ < 0.05
      };
    }
    const pair = activeContrast === 'omnibus' ? topPair(t) : t.pairwise.find(c => pairKey(c.groupA, c.groupB) === activeContrast);
    if (!pair) return null;
    const { pValue, qValue } = omnibus ? { pValue: t.omnibusP, qValue: t.omnibusQ } : pair;
    return {
      pValue, qValue, effect: pair.effectSize, contrast: `${pair.groupA} vs ${pair.groupB}`,
      direction: pair.direction, sig: qValue < 0.05
    };
  }

  function rowOf(rank: string, taxon: string, cells: (Cell | null)[], prevalence: number): DARow {
    const done = cells.filter(c => c !== null);
    const sig = done.filter(c => c.sig);
    const counts = new Map<string, number>();
    for (const c of sig) counts.set(c.direction, (counts.get(c.direction) ?? 0) + 1);
    const agreeing = Math.max(0, ...counts.values());
    const lead = (sig[0] ?? done[0]);
    return {
      rank, taxon, prevalence, cells, nTested: done.length,
      nSig: omnibus ? sig.length : agreeing,
      direction: !omnibus && counts.size > 1 ? 'methods disagree' : lead.direction,
      contrast: lead.contrast
    };
  }

  /** Every tested taxon at every rank, most convincing first (breaks ties of the table's sort). */
  const allRows = $derived<DARow[]>((() => {
    if (!run) return [];
    const rows: DARow[] = [];
    for (const rd of run.ranks) {
      const taxa = new Set(rd.results.flatMap(r => [...r.byTaxon.keys()]));
      for (const taxon of taxa) {
        const entries = rd.results.map(r => r.byTaxon.get(taxon));
        const cells = entries.map(cellOf);
        if (cells.some(c => c)) rows.push(rowOf(rd.rankLabel, taxon, cells, entries.find(e => e)!.prevalence));
      }
    }
    const typicalP = (r: DARow) => {
      const ps = r.cells.flatMap(c => (c ? [c.pValue] : [])).sort((a, b) => a - b);
      return ps[ps.length >> 1];
    };
    return rows.sort((a, b) => typicalP(a) - typicalP(b));
  })());

  /** The effect column shows one method: the fold change when available, else the first method's effect. */
  const effectIndex = $derived(Math.max(0, run?.methods.indexOf('rel-lm') ?? 0));
  const effectLabel = $derived(run?.ranks[0]?.results[effectIndex]?.effectLabel ?? 'Effect');
  const EFFECT_NAMES: Record<string, string> = { 'Spearman ρ': 'Correlation', 'partial correlation': 'Correlation' };

  const columns = $derived<TableColumn<DARow>[]>([
    { key: 'rank', label: 'Rank', type: 'text', value: r => r.rank },
    { key: 'taxon', label: 'Taxon', type: 'text', value: r => r.taxon, truncate: true },
    ...(anySets() ? [{
      key: 'sets', label: 'Taxon sets', type: 'text', value: r => setsOf(r), truncate: true,
      title: 'Taxon sets the taxon is in. Type a set name under Column filters to see only its taxa.'
    } satisfies TableColumn<DARow>] : []),
    {
      key: 'prevalence', label: 'Prevalence', type: 'number', filterHint: '>50',
      title: 'Share of tested samples in which the taxon is present (filter in percent)',
      value: r => r.prevalence * 100, format: v => `${(v as number).toFixed(0)}%`
    },
    trend ? {
      key: 'direction', label: `As ${run?.groupBy} rises`, type: 'text', value: r => r.direction
    } : {
      key: 'direction', label: omnibus ? 'Higher in (contrast)' : 'Higher in', type: 'text', value: r => r.direction,
      ...(omnibus ? { note: (r: DARow) => r.contrast } : {})
    },
    ...(compare ? [{
      key: 'agree', label: 'Significant in', type: 'number', value: r => r.nSig, format: (_, r) => `${r.nSig} of ${r.nTested}`,
      filterHint: '>=3', title: 'Methods with q < 0.05 that agree on the direction, out of those that could test the taxon'
    } satisfies TableColumn<DARow>] : []),
    {
      key: 'effect', label: EFFECT_NAMES[effectLabel] ?? effectLabel, type: 'number', filterHint: '>0',
      title: `${effectLabel}${compare && run ? ` (${DA_METHODS[run.methods[effectIndex]].label})` : ''}`,
      value: r => r.cells[effectIndex]?.effect ?? null, format: v => (v == null ? '–' : fmtEff(v as number))
    },
    ...(compare ? [] : [{
      key: 'p', label: 'p', type: 'number', value: r => r.cells[0]?.pValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05'
    } satisfies TableColumn<DARow>]),
    ...(run?.methods ?? []).map((m, i): TableColumn<DARow> => ({
      key: `q-${m}`, label: compare ? `q ${DA_METHODS[m].short}` : 'q', type: 'number', defaultDir: 1, filterHint: '<0.05',
      title: `${DA_METHODS[m].label}: q-value (Benjamini–Hochberg)`,
      value: r => r.cells[i]?.qValue ?? null, format: v => (v == null ? '–' : fmtP(v as number)),
      ...(compare ? { badge: (r: DARow) => ({ on: r.cells[i]?.sig ?? false }) } : {})
    })),
    ...(compare ? [] : [{
      key: 'sig', label: 'Significant', type: 'text', value: r => (r.nSig ? 'q<0.05' : 'n.s.'),
      badge: r => ({ on: r.nSig > 0 }), sortable: false, noExport: true,
      options: [{ value: 'q<0.05', label: 'q<0.05' }, { value: 'n.s.', label: 'n.s.' }]
    } satisfies TableColumn<DARow>])
  ]);

  // ─── Volcano plot: one point per taxon; marked taxa can be saved as a taxon set ───
  /** Rank of each row label, as taxon sets name it ('' = taxa as loaded). */
  const rankOfLabel = $derived(new Map((run?.ranks ?? []).map(rd => [rd.rankLabel, rd.rank ?? ''])));
  let rankChoice = $state('');
  const volcanoRank = $derived(run?.ranks.some(rd => rd.rankLabel === rankChoice) ? rankChoice : run?.ranks[run.ranks.length - 1]?.rankLabel ?? '');
  let methodChoice = $state<number | null>(null);
  const volcanoMethod = $derived(methodChoice !== null && methodChoice < (run?.methods.length ?? 0) ? methodChoice : effectIndex);
  /** Taxon sets of the rank shown, which can colour the points. */
  const rankSets = $derived(store.taxonSets.filter(s => s.rank === (rankOfLabel.get(volcanoRank) ?? '')));
  let highlightChoice = $state('');
  const highlight = $derived(rankSets.find(s => s.id === highlightChoice) ?? null);
  let markedTaxa = $state<string[]>([]);
  let chart = $state<{ clearSelection: () => void } | null>(null);

  /** Largest effect drawn; a taxon found in one group only has no finite odds ratio. */
  const EFFECT_CAP = 10;
  const volcano = $derived.by(() => {
    if (!run) return null;
    const label = run.ranks[0]?.results[volcanoMethod]?.effectLabel ?? 'Effect';
    const cap = label === 'log odds ratio' ? EFFECT_CAP : Infinity;
    const points = allRows.filter(r => r.rank === volcanoRank).flatMap(r => {
      const c = r.cells[volcanoMethod];
      if (!c || !Number.isFinite(c.qValue)) return [];
      return [{ taxon: r.taxon, x: Math.max(-cap, Math.min(cap, c.effect)), y: -Math.log10(Math.max(c.qValue, 1e-300)), sig: c.sig, hover: `${r.taxon}<br>effect ${fmtEff(c.effect)} · q ${fmtP(c.qValue)}<br>${trend ? c.direction : `higher in ${c.direction}`}` }];
    });
    if (points.length === 0) return null;
    const members = highlight ? new Set(highlight.taxa) : null;
    const groupsOf: { name: string; color: string; pick: (p: typeof points[number]) => boolean; top?: boolean }[] = members
      ? [{ name: 'other taxa', color: COLORS.outline, pick: p => !members.has(p.taxon) }, { name: highlight!.name, color: CATEGORICAL_PALETTE[1], pick: p => members.has(p.taxon), top: true }]
      : [{ name: 'not significant', color: COLORS.outline, pick: p => !p.sig }, { name: 'q < 0.05', color: CATEGORICAL_PALETTE[0], pick: p => p.sig, top: true }];
    const data = groupsOf.map(g => {
      const ps = points.filter(g.pick);
      return {
        type: 'scatter', mode: 'markers', name: `${g.name} (${ps.length})`, x: ps.map(p => p.x), y: ps.map(p => p.y),
        customdata: ps.map(p => p.taxon), text: ps.map(p => p.hover), hoverinfo: 'text',
        marker: { color: g.color, size: g.top ? 7 : 5, opacity: g.top ? 0.9 : 0.55 }
      } as unknown as Data;
    });
    const line = -Math.log10(0.05);
    const layout = themedLayout({
      margin: { l: 60, r: 20, t: 30, b: 50 }, showlegend: true, dragmode: 'select',
      // Above the plot area, where it is in the way of neither the toolbar nor a marking.
      legend: { orientation: 'h', x: 0, y: 1.02, xanchor: 'left', yanchor: 'bottom' },
      xaxis: { title: { text: EFFECT_NAMES[label] ?? label }, zeroline: true },
      yaxis: { title: { text: '−log₁₀ q' }, rangemode: 'tozero' },
      shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: line, y1: line, line: { color: COLORS.outline, width: 1, dash: 'dot' } }]
    });
    return { data, layout, n: points.length };
  });

  // Marked taxa belong to the points shown.
  $effect(() => { void volcanoRank; void volcanoMethod; void activeContrast; markedTaxa = []; });

  let naming = $state(false);
  let setName = $state('');
  let savedAs = $state('');
  const replaces = $derived(store.taxonSets.some(s => s.name === setName.trim()));
  function saveSet() {
    const column = store.saveTaxonSet(setName, rankOfLabel.get(volcanoRank) ?? '', markedTaxa);
    if (!column) return;
    savedAs = setName.trim();
    highlightChoice = store.taxonSets.find(s => s.name === savedAs)?.id ?? '';
    naming = false;
    setName = '';
  }

  /** Names of the taxon sets a taxon of the table is in. */
  function setsOf(r: DARow): string {
    const rank = rankOfLabel.get(r.rank) ?? '';
    return store.taxonSets.filter(s => s.rank === rank && s.taxa.includes(r.taxon)).map(s => s.name).join(', ');
  }
  /** A function, as the table's columns are declared above. */
  function anySets(): boolean { return store.taxonSets.some(s => [...rankOfLabel.values()].includes(s.rank)); }

  const inAll = (r: DARow) => r.nTested > 0 && r.nSig === r.nTested;
  const nAll = $derived(allRows.filter(inAll).length);
  const nAny = $derived(allRows.filter(r => r.nSig > 0).length);

  const methodsText = $derived(run ? describeRun(run) : '');
  let copied = $state(false);
  async function copyMethods() {
    await navigator.clipboard.writeText(methodsText);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }

  // ─── CSV export: every method, taxon and pair of groups in long format ─────────
  function csvField(v: string | number): string {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function buildCsv(): string {
    if (!run) return '';
    const lines: (string | number)[][] = [[
      'rank', 'taxon', 'prevalence', 'variable', 'adjusted_for', 'method', 'test', 'n_samples',
      'contrast', 'direction', 'effect_type', 'effect', 'p', 'q', 'overall_p', 'overall_q'
    ]];
    for (const rd of run.ranks) {
      for (const res of rd.results) {
        for (const t of res.byTaxon.values()) {
          const head = [
            rd.rankLabel, t.taxon, t.prevalence.toFixed(4), run.groupBy, run.covariates.join('; '),
            DA_METHODS[res.method].label, res.test ?? '', res.nTested ?? ''
          ];
          const overall = [t.omnibusP.toExponential(6), t.omnibusQ.toExponential(6)];
          if (res.numeric) {
            lines.push([...head, '', t.omnibusStatistic >= 0 ? 'increases' : 'decreases', res.effectLabel, t.omnibusStatistic.toFixed(6), ...overall, ...overall]);
          }
          for (const c of t.pairwise) {
            lines.push([
              ...head, `${c.groupA} vs ${c.groupB}`, `higher in ${c.direction}`, res.effectLabel, c.effectSize.toFixed(6),
              c.pValue.toExponential(6), c.qValue.toExponential(6), ...overall
            ]);
          }
        }
      }
    }
    return lines.map(l => l.map(csvField).join(',')).join('\n');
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

  const excludedGroups = $derived(sample?.excluded ?? []);
  /** Why a rank or method could not be tested. */
  const notes = $derived(run ? [...new Set(run.ranks.flatMap(rd => rd.results.filter(r => r.note).map(r => r.note!)))] : []);
</script>

<div class="da-module">
  <!-- Run control row -->
  <div class="run-row">
    <button class="run-btn" disabled={!canRun} onclick={() => store.runDifferentialAbundance(analysis)}>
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

  {#if !store.canRunDifferentialAbundance(analysis)}
    <p class="da-hint">
      Choose {!analysis.variable ? 'the variable to test' : analysis.ranks.length === 0 ? 'at least one rank' : 'at least one method'} first.
      <button type="button" class="setup" onclick={() => analysisView.show(analysis.id)}>Set up this analysis</button>
    </p>
  {:else if !run && !running}
    <p class="da-hint">
      Tests each taxon at {analysis.ranks.length} rank{analysis.ranks.length > 1 ? 's' : ''} for <strong>{analysis.variable}</strong>
      with {methods.length === 1 ? DA_METHODS[methods[0]].label.toLowerCase() : `${methods.length} methods`}{#if covariates.length}, adjusted for <strong>{covariates.join(', ')}</strong>{/if}.
      {#if variableType === 'numeric'}
        <strong>{analysis.variable}</strong> is numeric, so taxa are tested for a trend. If its numbers are codes for groups, set it to Categorical in Edit Data.
      {:else}
        <strong>{analysis.variable}</strong> is {variableType === 'logical' ? 'logical' : 'categorical'}, so its groups are compared.
      {/if}
    </p>
  {/if}

  {#if analysis.variable && blockSamples.length > 0}
    <GroupDifferences sampleData={blockSamples} groupBy={analysis.variable} numeric={variableType === 'numeric'} {covariates} />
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
        The data or the analysis changed since this run. Re-run to refresh the table.
      </div>
    {/if}

    <!-- Summary -->
    <div class="summary">
      <span class="sum-label">{compare ? `${run.methods.length} methods` : DA_METHODS[run.methods[0]].label}{run.covariates.length ? ` · adjusted for ${run.covariates.join(', ')}` : ' · unadjusted'}</span>
      <span class="sum-meta">{run.groupBy}{trend ? '' : `: ${groups.join(', ')}`} · {sample?.nTested ?? 0} samples</span>
      <span class="sum-meta">{run.ranks.length} rank{run.ranks.length > 1 ? 's' : ''} · {allRows.length} taxa tested</span>
      <span class="sum-sig">{compare ? `${nAll} significant in all methods · ${nAny} in at least one` : `${nAny} significant (q < 0.05)`}</span>
    </div>

    {#if excludedGroups.length > 0}
      <p class="da-hint">
        Left out of the test:
        {#each excludedGroups as e, i}{i > 0 ? '; ' : ''}{#if e.reason === 'missing'}<strong>{e.n}</strong> sample{e.n === 1 ? '' : 's'} with no value{:else if e.reason === 'no-covariate'}<strong>{e.n}</strong> sample{e.n === 1 ? '' : 's'} without a value for {e.group}{:else}<strong>{e.group}</strong> (only {e.n} sample){/if}{/each}.
        {#if excludedGroups.some(e => e.reason === 'too-small')}Groups need at least two samples.{/if}
      </p>
    {/if}

    {#each notes as note}
      <p class="da-hint">{note}</p>
    {/each}

    {#if multiGroup}
      <!-- Comparison picker: all groups at once or a specific pair -->
      <div class="sort-row">
        <span class="sort-caption">Comparison</span>
        <select class="contrast-select" value={activeContrast} onchange={(e) => (contrastChoice = (e.target as HTMLSelectElement).value)}>
          <option value="omnibus">All groups at once</option>
          {#each contrasts as c}<option value={c.key}>{c.label}</option>{/each}
        </select>
      </div>
    {/if}

    {#if volcano}
      <div class="sort-row flex-wrap" data-testid="volcano-controls">
        <span class="sort-caption">Plot</span>
        {#if run.ranks.length > 1}
          <select class="contrast-select" value={volcanoRank} onchange={(e) => (rankChoice = e.currentTarget.value)} aria-label="Rank shown in the plot" data-testid="volcano-rank">
            {#each run.ranks as rd (rd.rankLabel)}<option value={rd.rankLabel}>{rd.rankLabel}</option>{/each}
          </select>
        {/if}
        {#if compare}
          <select class="contrast-select" value={volcanoMethod} onchange={(e) => (methodChoice = Number(e.currentTarget.value))} aria-label="Method shown in the plot">
            {#each run.methods as m, i (m)}<option value={i}>{DA_METHODS[m].label}</option>{/each}
          </select>
        {/if}
        <select class="contrast-select" value={highlight?.id ?? ''} onchange={(e) => (highlightChoice = e.currentTarget.value)} aria-label="Colour of the points" data-testid="volcano-highlight">
          <option value="">Colour: significance</option>
          {#each rankSets as s (s.id)}<option value={s.id}>Colour: taxon set “{s.name}”</option>{/each}
        </select>
      </div>
      <div data-testid="volcano">
        <PlotlyChart bind:this={chart} data={volcano.data} layout={volcano.layout} height={340} class="w-full"
          onSelect={(points) => { markedTaxa = points.filter((p): p is string => typeof p === 'string'); }} selected={markedTaxa} />
      </div>
      <p class="foot-note">
        One point per taxon at the rank {volcanoRank}: effect against significance; taxa above the dotted line have q &lt; 0.05.
        {#if omnibus}With all groups at once, the effect is each taxon's strongest pair.{/if}
      </p>
      <div class="marked no-print" data-testid="taxa-marked">
        {#if markedTaxa.length === 0}
          Mark taxa with the box or lasso tool in the plot's toolbar to save them as a taxon set.
        {:else}
          <strong>{markedTaxa.length} of {volcano.n} taxa marked.</strong>
          {#if !naming}<button type="button" class="setup" onclick={() => { naming = true; savedAs = ''; }} data-testid="taxa-save-set">Save as taxon set…</button>{/if}
          <button type="button" class="setup" onclick={() => { markedTaxa = []; chart?.clearSelection(); }}>Clear</button>
        {/if}
      </div>
      {#if naming && markedTaxa.length > 0}
        <form class="marked no-print" onsubmit={(e) => { e.preventDefault(); saveSet(); }}>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="contrast-select !w-56" placeholder="Name of the set" bind:value={setName} autofocus aria-label="Name of the taxon set" data-testid="taxon-set-name" />
          <button type="submit" class="setup" disabled={!setName.trim()} data-testid="taxon-set-save">{replaces ? 'Replace the set' : 'Save'}</button>
          <button type="button" class="setup" onclick={() => (naming = false)}>Cancel</button>
          {#if replaces}<span>A set of this name exists; its taxa are replaced.</span>{/if}
        </form>
      {/if}
      {#if savedAs}
        <p class="marked no-print" data-testid="taxon-set-saved">Saved as taxon set <strong>{savedAs}</strong>. It now colours this plot and has its own column in the table. Make a taxon filter from it under Edit Data.</p>
      {/if}
    {/if}

    {#if allRows.length > 0}
      {#key `${compare}|${anySets()}`}
        <TableView {columns} rows={allRows} rowKey={(r) => `${r.rank}\u0000${r.taxon}`}
          sort={compare ? { key: 'agree', dir: -1 } : { key: `q-${run.methods[0]}`, dir: 1 }} pageSize={topN} searchable searchPlaceholder="Search taxa…"
          noun="taxa" csvName={`differential-abundance_${run.groupBy}_shown`} maxHeight="36rem"
          emphasize={inAll} emptyText="No taxa match the current filters." />
      {/key}

      <p class="foot-note">
        {#if compare}
          Bold taxa are significant in every method that could test them. The methods share the same data, so agreement shows
          that a result does not depend on the analysis choice; it is not independent confirmation.
        {/if}
        {#if trend}
          Positive effects mean the taxon rises with {run.groupBy}. Effects that go up and then down are missed.
        {:else if omnibus}
          q tests all groups at once; “higher in” is the taxon’s strongest pair. Pick a comparison above for one pair.
        {:else}
          The effect compares the second group with the first in “{activeContrast === 'omnibus' ? contrasts[0]?.label : contrasts.find(c => c.key === activeContrast)?.label}”.
        {/if}
      </p>
    {/if}

    {#if methodsText}
      <details class="methods">
        <summary>How this was computed</summary>
        <p>{methodsText}</p>
        <button class="dl-btn" onclick={copyMethods}>
          <span class="material-symbols-outlined" style="font-size:15px">content_copy</span>{copied ? 'Copied' : 'Copy for a methods section'}
        </button>
      </details>
    {/if}
  {/if}
</div>

<style>
  .methods { font-size: 0.6875rem; line-height: 1.5; color: var(--md-sys-color-on-surface-variant); }
  .methods summary { cursor: pointer; font-weight: 600; color: var(--md-sys-color-on-surface); }
  .methods p { margin: 0.5rem 0; }
  .methods .dl-btn { margin-left: 0; }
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
  .setup { color: var(--md-sys-color-primary); font-weight: 600; text-decoration: underline; }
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
  .marked { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: baseline; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  .marked strong { color: var(--md-sys-color-on-surface); }
  .foot-note { font-size: 0.625rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); line-height: 1.4; }
</style>

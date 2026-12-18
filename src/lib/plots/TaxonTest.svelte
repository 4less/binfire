<script lang="ts">
  /** What a differential abundance analysis found for one taxon. */
  import type { DifferentialAbundance, SampleView, TaxaAnalysis, TaxonDA } from '../types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { groupLabel } from '../metadata.js';
  import { DA_METHODS } from '$lib/report/daMethods.js';

  interface Props {
    analysis: TaxaAnalysis;
    store: AppStore;
    taxon: string;
    /** Rank of the taxon; null = OTU / ASV. */
    rank: string | null;
    /** Variable the plot is grouped by. */
    groupBy: string | null;
    data: SampleView;
    /** Abundance of the taxon in each sample of `data`. */
    values: number[];
  }

  let { analysis, store, taxon, rank, groupBy, data, values }: Props = $props();

  const run = $derived(store.daRun(analysis));
  const running = $derived(store.analysisIsRunning(analysis.id));
  const atRank = $derived(run?.ranks.find(r => r.rank === rank)?.results ?? []);
  /** Numbers from other settings than the plot's would contradict it. */
  const outdated = $derived(!!run && (store.daIsStale(analysis) || run.groupBy !== groupBy));
  const tested = $derived(atRank.flatMap((r): { r: DifferentialAbundance; t: TaxonDA }[] => {
    const t = r.byTaxon.get(taxon);
    return t ? [{ r, t }] : [];
  }));
  const numeric = $derived(tested[0]?.r.numeric ?? false);
  const groups = $derived(tested[0]?.r.groups ?? []);
  const pairs = $derived(groups.length > 2 ? groups.flatMap((a, i) => groups.slice(i + 1).map(b => ({ a, b }))) : []);

  const groupRows = $derived.by(() => {
    if (numeric || !groupBy) return [];
    const byGroup = new Map<string, number[]>(groups.map(g => [g, []]));
    values.forEach((v, i) => byGroup.get(groupLabel(data.sampleData[i]?.[groupBy]))?.push(v));
    return [...byGroup].map(([group, vs]) => ({
      group, n: vs.length, median: median(vs), prevalence: vs.length ? vs.filter(v => v > 0).length / vs.length : 0
    }));
  });

  function median(vs: number[]): number {
    const s = [...vs].sort((a, b) => a - b), m = s.length >> 1;
    return s.length === 0 ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  const pairOf = (t: TaxonDA, a: string, b: string) => t.pairwise.find(c => c.groupA === a && c.groupB === b);

  const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
  const fmtAbund = (v: number) => (Number.isNaN(v) ? '–' : v === 0 ? '0' : v < 0.001 ? v.toExponential(1) : v.toPrecision(3));
  const fmtEffect = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
</script>

<div class="test" data-testid="taxon-test">
  {#if running}
    <p>Running the test…</p>
  {:else if !run || outdated}
    <p>
      {#if !analysis.variable}The test has no variable yet.{:else if run}The settings changed since this test ran.{:else}This test has not been run yet.{/if}
      {#if store.canRunDifferentialAbundance(analysis)}
        <button type="button" class="run" onclick={() => store.runDifferentialAbundance(analysis)}>{run ? 'Run again' : 'Run test'}</button>
      {/if}
    </p>
  {:else if tested.length === 0}
    <p>{atRank.find(r => r.note)?.note ?? 'This taxon was not tested, e.g. because too few samples contain it.'}</p>
  {:else}
    <table>
      <thead><tr><th>Test for {run.groupBy}</th>{#if pairs.length === 0}<th>Effect</th>{/if}<th>p</th><th>q</th></tr></thead>
      <tbody>
        {#each tested as { r, t }}
          <tr class:sig={t.omnibusQ < 0.05}>
            <td>{DA_METHODS[r.method].label}</td>
            {#if pairs.length === 0}
              <td>{r.effectLabel} {numeric ? fmtEffect(t.omnibusStatistic) : `${Math.abs(t.pairwise[0].effectSize).toFixed(2)}, higher in ${t.pairwise[0].direction}`}</td>
            {/if}
            <td>{fmtP(t.omnibusP)}</td><td>{fmtP(t.omnibusQ)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if groupRows.length > 0}
      <table>
        <thead><tr><th>Group</th><th>Samples</th><th>Prevalence</th><th>Median abundance</th></tr></thead>
        <tbody>
          {#each groupRows as g}
            <tr><td>{g.group}</td><td>{g.n}</td><td>{(g.prevalence * 100).toFixed(0)}%</td><td>{fmtAbund(g.median)}</td></tr>
          {/each}
        </tbody>
      </table>
    {/if}
    {#if pairs.length > 0}
      <table>
        <thead><tr><th>Pair of groups</th><th>Higher in</th>{#each tested as { r }}<th>q {DA_METHODS[r.method].short}</th>{/each}</tr></thead>
        <tbody>
          {#each pairs as { a, b }}
            {@const found = tested.map(({ t }) => pairOf(t, a, b))}
            {@const directions = [...new Set(found.flatMap(c => (c ? [c.direction] : [])))]}
            <tr>
              <td>{a} vs {b}</td>
              <td>{directions.length > 1 ? 'methods disagree' : directions[0] ?? '–'}</td>
              {#each found as c}<td class:sig={c && c.qValue < 0.05}>{c ? fmtP(c.qValue) : '–'}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  {/if}
</div>

<style>
  .test { margin-bottom: 0.75rem; overflow-x: auto; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  table { width: 100%; border-collapse: collapse; margin-bottom: 0.5rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.25rem 0.6rem; text-align: right; border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent); }
  th:first-child, td:first-child { text-align: left; }
  th { font-weight: 600; }
  .sig, .sig td { color: var(--md-sys-color-on-surface); font-weight: 600; }
  .run { margin-left: 0.5rem; color: var(--md-sys-color-primary); font-weight: 600; }
  .run:hover { text-decoration: underline; }
</style>

<script lang="ts">
  /** Draws how metadata variables relate to each other: a clustered heatmap, groups of related variables and the tested pairs. */
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import TableView, { type TableColumn } from '../report/TableView.svelte';
  import { themedLayout, COLORS } from '../plotTheme.js';
  import type { AssociationsResult } from '../types.js';

  interface Props {
    result: AssociationsResult;
    /** Variables at least this strongly related form a group. */
    cutoff?: number;
  }
  let { result, cutoff = 0.7 }: Props = $props();

  type Pair = AssociationsResult['pairs'][number];
  const k = $derived(result.variables.length);
  const names = $derived(result.order.map(i => result.variables[i]));
  const short = (s: string) => (s.length > 28 ? s.slice(0, 27) + '…' : s);
  const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));

  /** Position of each variable in the tree. */
  const position = $derived.by(() => {
    const at = new Array<number>(k);
    result.order.forEach((v, i) => { at[v] = i; });
    return at;
  });

  const byPair = $derived(new Map(result.pairs.map(p => [p.a * k + p.b, p])));
  const pairOf = (a: number, b: number) => byPair.get(Math.min(a, b) * k + Math.max(a, b));

  /** Groups of variables joined at or above the cut-off, in the order of the tree. */
  const groups = $derived.by(() => {
    const parent = Array.from({ length: 2 * k }, (_, i) => i);
    const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const node = (v: number) => (v < 0 ? -v - 1 : k + v - 1);
    result.merge.forEach(([a, b, height], m) => {
      const ra = root(node(a)), rb = root(node(b));
      if (height <= 1 - cutoff + 1e-12) { parent[ra] = k + m; parent[rb] = k + m; }
    });
    const found = new Map<number, number[]>();
    for (const v of result.order) {
      const r = root(v);
      found.set(r, [...(found.get(r) ?? []), v]);
    }
    return [...found.values()].filter(g => g.length > 1);
  });

  const chart = $derived.by(() => {
    const z: (number | null)[][] = [], text: string[][] = [];
    for (let r = 0; r < k; r++) {
      const row: (number | null)[] = [], labels: string[] = [];
      for (let c = 0; c < k; c++) {
        const a = result.order[r], b = result.order[c];
        const pair = a === b ? null : pairOf(a, b);
        row.push(a === b ? 1 : pair ? pair.strength : null);
        labels.push(a === b ? `<b>${names[r]}</b>` : pair
          ? `<b>${names[r]}</b> and <b>${names[c]}</b><br>strength ${pair.strength.toFixed(2)}<br>${pair.test}, p = ${fmtP(pair.pValue)}, q = ${fmtP(pair.qValue)}<br>${pair.n} samples`
          : `<b>${names[r]}</b> and <b>${names[c]}</b><br>not testable: too few samples with both values`);
      }
      z.push(row);
      text.push(labels);
    }
    // The tree: every merge is a bracket from its two parts up to its height.
    const xs: number[] = [], treeX: (number | null)[] = [], treeY: (number | null)[] = [];
    result.merge.forEach(([a, b, height]) => {
      const part = (v: number): [number, number] => (v < 0 ? [position[-v - 1], 0] : [xs[v - 1], result.merge[v - 1][2]]);
      const [xa, ya] = part(a), [xb, yb] = part(b);
      xs.push((xa + xb) / 2);
      treeX.push(xa, xa, xb, xb, null);
      treeY.push(ya, height, height, yb, null);
    });
    const ticks = Array.from({ length: k }, (_, i) => i);
    const data: Data[] = [
      {
        type: 'heatmap', z, x: ticks, y: ticks, text: text as unknown as string[], hoverinfo: 'text', zmin: 0, zmax: 1, xgap: 1, ygap: 1,
        colorscale: [[0, COLORS.surfaceContainerLow], [0.5, COLORS.primaryContainer], [1, COLORS.primary]],
        colorbar: { title: { text: 'Strength', side: 'right' }, thickness: 10, len: 0.6, y: 0.4, tickfont: { color: COLORS.onSurfaceVariant, size: 10 } }
      },
      { type: 'scatter', mode: 'lines', x: treeX, y: treeY, yaxis: 'y2', line: { color: COLORS.onSurfaceVariant, width: 1.2 }, hoverinfo: 'skip', showlegend: false }
    ];
    const axis = { tickmode: 'array' as const, tickvals: ticks, ticktext: names.map(short), tickfont: { color: COLORS.onSurfaceVariant, size: k > 40 ? 8 : 10 }, showgrid: false, zeroline: false };
    const layout = themedLayout({
      xaxis: { ...axis, tickangle: -50, range: [-0.5, k - 0.5] },
      yaxis: { ...axis, domain: [0, 0.82], range: [k - 0.5, -0.5] },
      yaxis2: { domain: [0.84, 1], range: [0, 1.02], showticklabels: false, showgrid: false, zeroline: false },
      showlegend: false,
      margin: { l: 170, r: 30, t: 10, b: 120 },
      shapes: [
        // The cut-off across the tree, and a frame around each group.
        { type: 'line', xref: 'paper', x0: 0, x1: 1, yref: 'y2', y0: 1 - cutoff, y1: 1 - cutoff, line: { color: COLORS.tertiary, width: 1, dash: 'dot' } },
        ...groups.map(g => {
          const at = g.map(v => position[v]);
          const lo = Math.min(...at) - 0.5, hi = Math.max(...at) + 0.5;
          return { type: 'rect' as const, xref: 'x' as const, yref: 'y' as const, x0: lo, x1: hi, y0: lo, y1: hi, line: { color: COLORS.tertiary, width: 2 } };
        })
      ]
    });
    return { data, layout, height: Math.max(380, Math.min(1100, 240 + 20 * k)) };
  });

  const columns = $derived<TableColumn<Pair>[]>([
    { key: 'a', label: 'Variable', type: 'text', value: r => result.variables[r.a], truncate: true },
    { key: 'b', label: 'Related to', type: 'text', value: r => result.variables[r.b], truncate: true },
    { key: 'strength', label: 'Strength', type: 'number', bar: true, filterHint: '>0.5', title: '0 = unrelated, 1 = one determines the other. Comparable between types of variables.', value: r => r.strength, format: v => (v as number).toFixed(2) },
    { key: 'test', label: 'Test', type: 'text', value: r => r.test, options: [...new Set(result.pairs.map(p => p.test))].map(t => ({ value: t, label: t })) },
    { key: 'n', label: 'Samples', type: 'number', value: r => r.n, title: 'Samples with a value for both variables' },
    { key: 'p', label: 'p', type: 'number', value: r => r.pValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' },
    { key: 'q', label: 'q (BH)', type: 'number', value: r => r.qValue, format: v => fmtP(v as number), defaultDir: 1, filterHint: '<0.05' }
  ]);
</script>

<div class="space-y-8" data-testid="associations">
  {#if k < 2}
    <p class="text-[11px] text-on-surface-variant italic">Fewer than two variables can be compared in these samples.</p>
  {:else}
    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Related metadata variables</h4>
      <p class="text-[11px] text-on-surface-variant mb-3 italic">
        Every pair of the {k} variables, tested on the samples that have both values. Strength runs from 0 (unrelated) to 1 (one determines the other):
        |Spearman's rho| for two numeric variables, Cramér's V for two categorical ones, and the rank-based share of variation between groups for one of each.
        Variables are ordered by average-linkage clustering on 1 − strength (as <code>hclust</code> in R); the tree above the heatmap shows how they join.
      </p>
      <PlotlyChart data={chart.data} layout={chart.layout} height={chart.height} class="w-full" />
    </div>

    <div data-testid="association-groups">
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Groups at strength ≥ {cutoff.toFixed(2)}</h4>
      {#if groups.length === 0}
        <p class="text-[11px] text-on-surface-variant italic">No variables are related this strongly. Lower the cut-off in the parameters of the block to form groups.</p>
      {:else}
        <ol class="text-[12px] text-on-surface list-decimal pl-5 space-y-0.5">
          {#each groups as g}<li>{g.map(v => result.variables[v]).join(', ')}</li>{/each}
        </ol>
        <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
          Variables of a group carry largely the same information (framed in the heatmap; the dotted line marks the cut-off in the tree). In a model, use one variable per group:
          adjusting for several of them at once makes their effects impossible to tell apart. A group is formed by average strength, so single pairs in it can lie below the cut-off.
        </p>
      {/if}
    </div>

    <div>
      <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">All pairs</h4>
      <TableView {columns} rows={result.pairs} rowKey={(r) => `${r.a}-${r.b}`} sort={{ key: 'strength', dir: -1 }} pageSize={15}
        searchable searchPlaceholder="Search variables…" noun="pairs" csvName="metadata_associations" maxHeight="28rem"
        emphasize={(r) => r.qValue < 0.05} emptyText="No pair matches the current filters." />
      <p class="text-[10px] text-on-surface-variant mt-2 italic leading-snug">
        Two categories: chi-square test, Fisher's exact test for 2 × 2 tables with small counts, permutations for larger sparse tables. A numeric variable and groups: Wilcoxon rank-sum (2 groups) or Kruskal-Wallis.
        Two numeric variables: Spearman. q-values are Benjamini-Hochberg corrected over all pairs; bold rows have q &lt; 0.05. With many samples, weak relations become significant too, so judge by strength.
        {#if result.skipped.length > 0}Left out: {result.skipped.map(s => `${s.variable} (${s.reason})`).join('; ')}.{/if}
      </p>
    </div>
  {/if}
</div>

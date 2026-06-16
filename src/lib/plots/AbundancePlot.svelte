<script lang="ts">
  import type { Data } from 'plotly.js';
  import PlotlyChart from './PlotlyChart.svelte';
  import { themedLayout, COLORS, CATEGORICAL_PALETTE } from '../plotTheme.js';
  import type { PhyloseqData, DifferentialAbundance } from '../types.js';

  interface Props {
    data: PhyloseqData;
    /** Metadata column to group / colour by, or null for a single group. */
    groupBy?: string | null;
    /** Taxon name (at the view's rank) to plot. */
    taxon?: string | null;
    /** Overlay a violin behind the box + points. */
    showViolin?: boolean;
    /** log10 y-axis; zeros are replaced by a pseudocount unless excluded. */
    logScale?: boolean;
    /** Drop absent (zero) samples instead of using a pseudocount. */
    excludeAbsent?: boolean;
    /** Differential-abundance result (CLR + Wilcoxon/Kruskal-Wallis, BH-FDR). */
    da?: DifferentialAbundance | null;
    daComputing?: boolean;
  }

  let {
    data,
    groupBy = null,
    taxon = null,
    showViolin = false,
    logScale = false,
    excludeAbsent = false,
    da = null,
    daComputing = false
  }: Props = $props();

  const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
  const fmtAbund = (v: number) => (v === 0 ? '0' : v < 0.001 ? v.toExponential(1) : v.toPrecision(3));

  function median(values: number[]): number {
    if (values.length === 0) return NaN;
    const s = [...values].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  const taxonIdx = $derived(taxon ? data.taxaNames.indexOf(taxon) : -1);

  /** Raw per-sample abundance for the selected taxon (parallel to sampleNames). */
  const rawValues = $derived((() => {
    if (taxonIdx < 0) return [] as number[];
    const { nSamples } = data;
    return Array.from({ length: nSamples }, (_, j) => data.otuMatrix[taxonIdx * nSamples + j]);
  })());

  /**
   * Differential-abundance summary: an overall test line plus a per-group table
   * (n, prevalence, median abundance, median CLR) so every group is shown — not
   * just the most-abundant one.
   */
  const daStats = $derived((() => {
    if (!groupBy) return null;
    if (daComputing) return { state: 'computing' as const };
    if (!da) return null;
    if (da.note) return { state: 'note' as const, note: da.note };
    const r = taxon ? da.byTaxon.get(taxon) : null;
    if (!r) return null;

    // Group with the highest median CLR — flagged in the per-group table.
    const topGroup = da.groups.reduce((a, b) => (r.groupMedians[b] > r.groupMedians[a] ? b : a), da.groups[0]);

    // Per-group raw stats for the selected taxon (all samples, incl. absent).
    const buckets = new Map<string, number[]>(da.groups.map(g => [g, []]));
    for (let j = 0; j < rawValues.length; j++) {
      const g = data.sampleData[j]?.[groupBy]?.toString() ?? 'Unknown';
      buckets.get(g)?.push(rawValues[j]);
    }
    const rows = da.groups.map(g => {
      const vals = buckets.get(g) ?? [];
      const present = vals.filter(v => v > 0).length;
      return {
        group: g,
        n: vals.length,
        prevalence: vals.length ? present / vals.length : 0,
        medianAbundance: median(vals),
        medianClr: r.groupMedians[g] ?? NaN,
        isTop: g === topGroup
      };
    });

    const multiGroup = da.groups.length > 2;
    const pairs = r.pairwise.map(c => ({
      label: `${c.groupA} vs ${c.groupB}`,
      direction: c.direction,
      effectSize: c.effectSize,
      pValue: c.pValue,
      qValue: c.qValue,
      sig: c.qValue < 0.05
    }));

    return {
      state: 'ok' as const,
      multiGroup,
      label: da.test === 'wilcoxon' ? 'CLR · Wilcoxon rank-sum' : 'CLR · Kruskal–Wallis (omnibus)',
      statText: da.test === 'wilcoxon'
        ? `Δ CLR = ${r.pairwise[0].effectSize >= 0 ? '+' : ''}${r.pairwise[0].effectSize.toFixed(2)}`
        : `H = ${r.omnibusStatistic.toFixed(2)}`,
      pValue: r.omnibusP,
      qValue: r.omnibusQ,
      sig: r.omnibusQ < 0.05,
      rows,
      pairs
    };
  })());

  /** Half the minimum detected (non-zero) abundance of this taxon — the log pseudocount. */
  const pseudocount = $derived((() => {
    let min = Infinity;
    for (const v of rawValues) if (v > 0 && v < min) min = v;
    return Number.isFinite(min) ? min / 2 : 0.5;
  })());

  /** Map a raw abundance to its plotted value, or null to drop the point. */
  function plotted(v: number): number | null {
    if (excludeAbsent && v <= 0) return null;
    if (logScale && v <= 0) return pseudocount;
    return v;
  }

  const traces = $derived((() => {
    if (taxonIdx < 0) return [] as Data[];

    // Bucket samples into groups (one synthetic group when ungrouped).
    const groups = new Map<string, { y: number[]; names: string[] }>();
    for (let j = 0; j < rawValues.length; j++) {
      const y = plotted(rawValues[j]);
      if (y === null) continue;
      const g = groupBy ? (data.sampleData[j]?.[groupBy]?.toString() ?? 'Unknown') : 'All samples';
      if (!groups.has(g)) groups.set(g, { y: [], names: [] });
      const entry = groups.get(g)!;
      entry.y.push(y);
      entry.names.push(data.sampleNames[j]);
    }

    return Array.from(groups.entries()).map(([group, d], i) => {
      const color = groupBy ? CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length] : COLORS.primary;
      const common = {
        y: d.y,
        name: group,
        text: d.names,
        marker: { color, size: 5, opacity: 0.75, line: { color: COLORS.surfaceContainerHigh, width: 1 } },
        line: { color, width: 2 },
        fillcolor: color + '20',
        hovertemplate: `<b>%{text}</b><br>Abundance: %{y}<br>${groupBy ?? 'Group'}: ${group}<extra></extra>`
      };
      if (showViolin) {
        return {
          ...common,
          type: 'violin' as const,
          points: 'all' as const,
          jitter: 0.3,
          pointpos: 0,
          box: { visible: true },
          meanline: { visible: false },
          spanmode: 'hard' as const
        };
      }
      return {
        ...common,
        type: 'box' as const,
        boxpoints: 'all' as const,
        jitter: 0.3,
        pointpos: 0
      };
    });
  })());

  const layout = $derived(themedLayout({
    xaxis: { tickfont: { color: COLORS.onSurfaceVariant, size: 11 }, automargin: true },
    yaxis: {
      title: { text: logScale ? 'Abundance (log10)' : 'Abundance' },
      type: logScale ? ('log' as const) : ('linear' as const),
      gridcolor: COLORS.outlineVariant + '40',
      linecolor: COLORS.outlineVariant,
      tickcolor: COLORS.outlineVariant,
      tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
      zerolinecolor: COLORS.outlineVariant
    },
    showlegend: !!groupBy,
    margin: { l: 70, r: 20, t: 10, b: 40 }
  }));

  const caption = $derived((() => {
    const parts: string[] = [];
    if (logScale && !excludeAbsent) parts.push(`Absent samples plotted at a pseudocount of ${pseudocount.toPrecision(3)} (½ the minimum detected abundance).`);
    if (excludeAbsent) parts.push('Samples where the taxon is absent are excluded.');
    return parts.join(' ');
  })());
</script>

{#if !taxon}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">Select a taxon to plot its abundance.</p>
{:else if taxonIdx < 0}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">
    "{taxon}" is not present at this rank level or after filtering.
  </p>
{:else if traces.length === 0}
  <p class="text-on-surface-variant text-sm p-6 text-center italic">No samples to display for this taxon.</p>
{:else}
  <div>
    <h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">{taxon}</h4>
    {#if daStats}
      {#if daStats.state === 'computing'}
        <p class="da-note">Computing differential abundance…</p>
      {:else if daStats.state === 'note'}
        <p class="da-note">{daStats.note}</p>
      {:else if daStats.state === 'ok'}
        <div class="da-card mb-3">
          <div class="da-head">
            <span class="da-label">{daStats.label}</span>
            <span class="da-stat">{daStats.statText}</span>
            <span class="da-p">p = {fmtP(daStats.pValue)} · q = {fmtP(daStats.qValue)}</span>
            <span class="da-badge {daStats.sig ? 'sig' : 'ns'}">{daStats.sig ? 'q < 0.05' : 'n.s.'}</span>
          </div>
          <table class="da-table">
            <thead>
              <tr>
                <th class="left">Group</th>
                <th>n</th>
                <th>Prevalence</th>
                <th>Median abund.</th>
                <th>Median CLR</th>
              </tr>
            </thead>
            <tbody>
              {#each daStats.rows as row}
                <tr class={row.isTop ? 'top' : ''}>
                  <td class="left">{row.group}{row.isTop ? ' ▲' : ''}</td>
                  <td>{row.n}</td>
                  <td>{(row.prevalence * 100).toFixed(0)}%</td>
                  <td>{fmtAbund(row.medianAbundance)}</td>
                  <td>{Number.isNaN(row.medianClr) ? '—' : row.medianClr.toFixed(2)}</td>
                </tr>
              {/each}
            </tbody>
          </table>

          {#if daStats.multiGroup}
            <div class="da-subhead">Pairwise contrasts (CLR · Wilcoxon, BH-FDR per contrast)</div>
            <table class="da-table">
              <thead>
                <tr>
                  <th class="left">Comparison</th>
                  <th class="left">Higher in</th>
                  <th>Δ CLR</th>
                  <th>p</th>
                  <th>q</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {#each daStats.pairs as pair}
                  <tr class={pair.sig ? 'top' : ''}>
                    <td class="left">{pair.label}</td>
                    <td class="left">{pair.direction}</td>
                    <td>{pair.effectSize >= 0 ? '+' : ''}{pair.effectSize.toFixed(2)}</td>
                    <td>{fmtP(pair.pValue)}</td>
                    <td>{fmtP(pair.qValue)}</td>
                    <td><span class="da-badge {pair.sig ? 'sig' : 'ns'}">{pair.sig ? 'q<0.05' : 'n.s.'}</span></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </div>
      {/if}
    {/if}
    <PlotlyChart data={traces} {layout} height={300} class="w-full" />
    {#if caption}
      <p class="text-[11px] text-on-surface-variant mt-2 italic">{caption}</p>
    {/if}
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .da-note {
    font-size: 0.6875rem;
    font-style: italic;
    color: var(--md-sys-color-on-surface-variant);
    margin-bottom: 0.5rem;
  }
  .da-card {
    border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 40%, transparent);
    border-radius: 0.5rem;
    background: color-mix(in srgb, var(--md-sys-color-surface-container-low) 70%, transparent);
    overflow: hidden;
  }
  .da-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
    padding: 0.45rem 0.65rem;
    font-size: 0.6875rem;
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
  .da-label { font-weight: 700; color: var(--md-sys-color-on-surface); }
  .da-stat, .da-p { color: var(--md-sys-color-on-surface-variant); font-variant-numeric: tabular-nums; }
  .da-badge {
    margin-left: auto;
    padding: 0.05rem 0.4rem;
    border-radius: 999px;
    font-weight: 600;
    font-size: 0.625rem;
  }
  .da-badge.sig {
    color: var(--md-sys-color-primary);
    background: color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent);
  }
  .da-badge.ns {
    color: var(--md-sys-color-on-surface-variant);
    background: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 12%, transparent);
  }
  .da-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.6875rem;
    font-variant-numeric: tabular-nums;
  }
  .da-table th, .da-table td {
    padding: 0.3rem 0.65rem;
    text-align: right;
    color: var(--md-sys-color-on-surface-variant);
  }
  .da-table th.left, .da-table td.left { text-align: left; }
  .da-table thead th {
    font-weight: 600;
    font-size: 0.625rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 75%, transparent);
  }
  .da-table tbody tr:not(:last-child) td {
    border-top: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 20%, transparent);
  }
  .da-table tbody tr.top td { color: var(--md-sys-color-on-surface); font-weight: 600; }
  .da-subhead {
    padding: 0.4rem 0.65rem 0.15rem;
    font-size: 0.625rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 75%, transparent);
    border-top: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent);
  }
</style>

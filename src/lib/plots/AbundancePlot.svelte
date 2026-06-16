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

  /** Differential-abundance summary line for the selected taxon. */
  const daSummary = $derived((() => {
    if (!groupBy) return null;
    if (daComputing) return { text: 'Computing differential abundance…', sig: false, muted: true };
    if (!da) return null;
    if (da.note) return { text: da.note, sig: false, muted: true };
    const r = taxon ? da.byTaxon.get(taxon) : null;
    if (!r) return null;
    const sig = r.qValue < 0.05;
    const label = da.test === 'wilcoxon' ? 'CLR · Wilcoxon rank-sum' : 'CLR · Kruskal–Wallis';
    const stat = da.test === 'wilcoxon'
      ? `Δ CLR = ${r.effectSize >= 0 ? '+' : ''}${r.effectSize.toFixed(2)}`
      : `H = ${r.statistic.toFixed(2)}`;
    const dir = r.direction ? ` · higher in ${r.direction}` : '';
    return {
      text: `${label}: ${stat}${dir} · p = ${fmtP(r.pValue)}, q = ${fmtP(r.qValue)} ${sig ? '(significant, q<0.05)' : '(n.s.)'}`,
      sig,
      muted: false
    };
  })());

  const taxonIdx = $derived(taxon ? data.taxaNames.indexOf(taxon) : -1);

  /** Raw per-sample abundance for the selected taxon (parallel to sampleNames). */
  const rawValues = $derived((() => {
    if (taxonIdx < 0) return [] as number[];
    const { nSamples } = data;
    return Array.from({ length: nSamples }, (_, j) => data.otuMatrix[taxonIdx * nSamples + j]);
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
    {#if daSummary}
      <p class="da-summary mb-2 {daSummary.muted ? 'muted' : daSummary.sig ? 'sig' : 'ns'}">
        {daSummary.text}
      </p>
    {/if}
    <PlotlyChart data={traces} {layout} height={300} class="w-full" />
    {#if caption}
      <p class="text-[11px] text-on-surface-variant mt-2 italic">{caption}</p>
    {/if}
  </div>
{/if}

<style>
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .da-summary {
    font-size: 0.6875rem;
    line-height: 1.4;
    padding: 0.3rem 0.6rem;
    border-radius: 0.35rem;
    border-left: 2px solid transparent;
  }
  .da-summary.sig {
    color: var(--md-sys-color-primary);
    background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
    border-left-color: var(--md-sys-color-primary);
    font-weight: 600;
  }
  .da-summary.ns {
    color: var(--md-sys-color-on-surface-variant);
    background: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 8%, transparent);
    border-left-color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 50%, transparent);
  }
  .da-summary.muted {
    color: var(--md-sys-color-on-surface-variant);
    font-style: italic;
  }
</style>

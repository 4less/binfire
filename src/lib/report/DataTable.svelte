<script lang="ts">
  import type { PhyloseqData } from '$lib/types.js';
  import { buildFeatureTable, type FeatureField, type FeatureRow } from './customPlot.js';
  import { matchNumeric, matchText, NUMERIC_FILTER_HINT } from './tableFilter.js';

  interface Props {
    /** Filtered, self-contained view for this block. */
    data: PhyloseqData;
    /** Field keys to show (in order); undefined/empty = all. Sample is always shown. */
    columns?: string[];
    /** Base name for the exported CSV. */
    fileName?: string | null;
  }

  let { data, columns, fileName = null }: Props = $props();

  interface Column { key: string; label: string; type: 'numeric' | 'categorical'; }

  const SAMPLE_COL: Column = { key: '__sample', label: 'Sample', type: 'categorical' };

  /** The full per-sample feature table for this view (metadata + computed metrics). */
  const table = $derived(buildFeatureTable(data));

  /** Columns to render: the Sample column, then the selected fields (or all), in order. */
  const cols = $derived<Column[]>((() => {
    const fields = table.fields;
    const chosen = columns && columns.length
      ? columns
          .map(k => fields.find(f => f.key === k))
          .filter((f): f is FeatureField => !!f)
      : fields;
    return [SAMPLE_COL, ...chosen.map(f => ({ key: f.key, label: f.label, type: f.type }))];
  })());

  // ─── Sort / filter / selection (ephemeral, per-session like the DA table) ────
  let sortKey = $state<string>('__sample');
  let sortDir = $state<1 | -1>(1);
  let colFilters = $state<Record<string, string>>({});
  let showFilters = $state(false);
  let selected = $state<Set<string>>(new Set());

  function sortBy(key: string) {
    if (sortKey === key) sortDir = (sortDir === 1 ? -1 : 1) as 1 | -1;
    else { sortKey = key; sortDir = 1; }
  }
  const sortArrow = (key: string) => (sortKey === key ? (sortDir === 1 ? ' ▲' : ' ▼') : '');

  const num = (v: string | number | null): number | null =>
    typeof v === 'number' ? v : (v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null);

  /** Rows passing every active per-column filter. */
  const filteredRows = $derived<FeatureRow[]>((() => {
    const active = cols
      .map(c => [c, (colFilters[c.key] ?? '').trim()] as const)
      .filter(([, expr]) => expr.length > 0);
    if (active.length === 0) return table.rows;
    return table.rows.filter(row =>
      active.every(([c, expr]) =>
        c.type === 'numeric' ? matchNumeric(expr, num(row[c.key])) : matchText(expr, row[c.key])
      )
    );
  })());

  const sortedRows = $derived<FeatureRow[]>((() => {
    const col = cols.find(c => c.key === sortKey) ?? SAMPLE_COL;
    const rows = [...filteredRows];
    rows.sort((a, b) => {
      if (col.type === 'numeric') {
        const na = num(a[col.key]);
        const nb = num(b[col.key]);
        if (na == null && nb == null) return 0;
        if (na == null) return 1;   // nulls sort last regardless of direction
        if (nb == null) return -1;
        return (na - nb) * sortDir;
      }
      return String(a[col.key] ?? '').localeCompare(String(b[col.key] ?? '')) * sortDir;
    });
    return rows;
  })());

  const anyFilter = $derived(Object.values(colFilters).some(v => v.trim().length > 0));

  // ─── Selection ───────────────────────────────────────────────────────────────
  const filteredNames = $derived(new Set(sortedRows.map(r => String(r.__sample))));
  /** Selected rows that are still visible under the current filters. */
  const selectedVisible = $derived(sortedRows.filter(r => selected.has(String(r.__sample))).length);
  const allVisibleSelected = $derived(sortedRows.length > 0 && selectedVisible === sortedRows.length);

  function toggleRow(name: string) {
    const next = new Set(selected);
    if (next.has(name)) next.delete(name); else next.add(name);
    selected = next;
  }
  function toggleAll() {
    if (allVisibleSelected) {
      // Clear only the currently-visible selection.
      const next = new Set(selected);
      for (const n of filteredNames) next.delete(n);
      selected = next;
    } else {
      selected = new Set([...selected, ...filteredNames]);
    }
  }
  function clearSelection() { selected = new Set(); }

  const fmt = (v: string | number | null): string => {
    if (v == null || v === '') return '';
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return String(v);
      return Math.abs(v) < 0.001 && v !== 0 ? v.toExponential(2) : v.toPrecision(4);
    }
    return String(v);
  };

  // ─── CSV export (selected rows if any, else all filtered rows) ────────────────
  function csvField(v: string | number | null): string {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function downloadCsv() {
    const exportRows = selected.size
      ? sortedRows.filter(r => selected.has(String(r.__sample)))
      : sortedRows;
    const header = cols.map(c => c.label);
    const lines = [header.map(csvField).join(',')];
    for (const r of exportRows) {
      lines.push(cols.map(c => csvField(c.key === '__sample' ? String(r.__sample) : (r[c.key] ?? ''))).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const base = (fileName ?? 'table').replace(/\.[^.]+$/, '');
    a.href = url;
    a.download = `${base}_table.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
</script>

<div class="dt">
  <!-- Toolbar -->
  <div class="dt-toolbar">
    <button class="dt-btn {showFilters ? 'on' : ''}" onclick={() => (showFilters = !showFilters)}>
      <span class="material-symbols-outlined" style="font-size:15px">filter_alt</span>
      Column filters{anyFilter ? ' ·' : ''}
    </button>
    {#if anyFilter}
      <button class="dt-link" onclick={() => (colFilters = {})}>Clear filters</button>
    {/if}
    <span class="dt-count">
      {sortedRows.length} of {table.rows.length} rows{selected.size ? ` · ${selected.size} selected` : ''}
    </span>
    {#if selected.size}
      <button class="dt-link" onclick={clearSelection}>Clear selection</button>
    {/if}
    <button class="dt-btn dl" onclick={downloadCsv}>
      <span class="material-symbols-outlined" style="font-size:15px">download</span>
      Export {selected.size ? 'selected' : 'CSV'}
    </button>
  </div>

  {#if cols.length <= 1}
    <p class="dt-empty">No columns selected — pick columns in the parameters (tune icon).</p>
  {:else}
    <div class="dt-wrap">
      <table class="dt-table">
        <thead>
          <tr>
            <th class="sel-col">
              <input type="checkbox" aria-label="Select all rows"
                checked={allVisibleSelected}
                indeterminate={selectedVisible > 0 && !allVisibleSelected}
                onchange={toggleAll} />
            </th>
            {#each cols as c}
              <th class="sortable {c.type === 'numeric' ? 'num' : 'left'}" onclick={() => sortBy(c.key)}>
                {c.label}{sortArrow(c.key)}
              </th>
            {/each}
          </tr>
          {#if showFilters}
            <tr class="filter-row">
              <th class="sel-col"></th>
              {#each cols as c}
                <th class={c.type === 'numeric' ? 'num' : 'left'}>
                  <input class="filter-input" type="text"
                    placeholder={c.type === 'numeric' ? NUMERIC_FILTER_HINT : 'contains…'}
                    value={colFilters[c.key] ?? ''}
                    oninput={(e) => (colFilters = { ...colFilters, [c.key]: (e.target as HTMLInputElement).value })} />
                </th>
              {/each}
            </tr>
          {/if}
        </thead>
        <tbody>
          {#each sortedRows as row (row.__sample)}
            {@const name = String(row.__sample)}
            <tr class={selected.has(name) ? 'on' : ''}>
              <td class="sel-col">
                <input type="checkbox" aria-label="Select row {name}"
                  checked={selected.has(name)} onchange={() => toggleRow(name)} />
              </td>
              {#each cols as c}
                <td class={c.type === 'numeric' ? 'num' : 'left'} title={c.key === '__sample' ? name : undefined}>
                  {c.key === '__sample' ? name : fmt(row[c.key])}
                </td>
              {/each}
            </tr>
          {/each}
          {#if sortedRows.length === 0}
            <tr><td class="left empty-row" colspan={cols.length + 1}>No rows match the current filters.</td></tr>
          {/if}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .dt { display: flex; flex-direction: column; gap: 0.6rem; }
  .dt-toolbar { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
  .dt-btn {
    display: inline-flex; align-items: center; gap: 0.3rem;
    padding: 0.3rem 0.65rem; border-radius: 0.45rem;
    font-size: 0.6875rem; font-weight: 600;
    color: var(--md-sys-color-on-surface-variant);
    border: 1px solid var(--md-sys-color-outline-variant);
    transition: all 0.12s;
  }
  .dt-btn:hover { color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 45%, transparent); }
  .dt-btn.on { color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 45%, transparent); background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent); }
  .dt-btn.dl { margin-left: auto; color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 40%, transparent); }
  .dt-btn.dl:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent); }
  .dt-link { font-size: 0.6875rem; color: var(--md-sys-color-primary); text-decoration: underline; }
  .dt-count { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); font-variant-numeric: tabular-nums; }
  .dt-empty { font-size: 0.75rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); padding: 1rem; text-align: center; }
  .dt-wrap { overflow: auto; max-height: 32rem; border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent); border-radius: 0.5rem; }
  .dt-table { width: 100%; border-collapse: collapse; font-size: 0.6875rem; font-variant-numeric: tabular-nums; }
  .dt-table th, .dt-table td { padding: 0.3rem 0.6rem; text-align: right; color: var(--md-sys-color-on-surface-variant); white-space: nowrap; }
  .dt-table th.left, .dt-table td.left { text-align: left; }
  .dt-table th.num, .dt-table td.num { text-align: right; }
  .dt-table thead th {
    position: sticky; top: 0; z-index: 1;
    background: var(--md-sys-color-surface-container);
    font-weight: 600; font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.04em;
    color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 80%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 35%, transparent);
  }
  .dt-table thead tr.filter-row th { top: 1.55rem; padding: 0.25rem 0.4rem; text-transform: none; letter-spacing: normal; border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 25%, transparent); }
  .dt-table th.sortable { cursor: pointer; user-select: none; }
  .dt-table th.sortable:hover { color: var(--md-sys-color-primary); }
  .filter-input {
    width: 100%; min-width: 5rem; font-size: 0.6875rem;
    padding: 0.15rem 0.35rem; border-radius: 0.3rem;
    background: var(--md-sys-color-surface-container-low);
    border: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface); outline: none;
  }
  .filter-input:focus { border-color: color-mix(in srgb, var(--md-sys-color-primary) 55%, transparent); }
  .sel-col { width: 1.6rem; text-align: center !important; padding-left: 0.4rem; padding-right: 0.4rem; }
  .sel-col input { accent-color: var(--md-sys-color-primary); cursor: pointer; }
  .dt-table tbody tr:not(:last-child) td { border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 16%, transparent); }
  .dt-table tbody tr:hover td { background: color-mix(in srgb, var(--md-sys-color-on-surface) 4%, transparent); }
  .dt-table tbody tr.on td { background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent); color: var(--md-sys-color-on-surface); }
  .empty-row { padding: 0.9rem 0.6rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); }
</style>

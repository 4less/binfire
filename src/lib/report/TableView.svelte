<script lang="ts" module>
  /**
   * Column definition for {@link TableView}. `value` is the single source for
   * sorting, filtering and CSV export; `format` only changes how it is shown.
   */
  export interface TableColumn<T> {
    key: string;
    label: string;
    type: 'number' | 'text';
    value: (row: T) => string | number | null | undefined;
    /** Display text (defaults to a compact number format / the raw text). */
    format?: (value: string | number | null | undefined, row: T) => string;
    /** Header tooltip. */
    title?: string;
    /** Direction used when the column is first clicked (default: text ascending, numbers descending). */
    defaultDir?: 1 | -1;
    sortable?: boolean;
    filterable?: boolean;
    /** Filter with a dropdown of these exact values instead of a free-text expression. */
    options?: { value: string; label: string }[];
    /** Placeholder for the column's filter input. */
    filterHint?: string;
    /** Draw an inline bar scaled to the column's largest value. */
    bar?: boolean;
    /** Muted text appended after the value (not sorted / filtered on). */
    note?: (row: T) => string;
    /** Render the value as a pill; `on` picks the highlighted style. */
    badge?: (row: T) => { on: boolean };
    /** Make the cell a button. */
    onClick?: (row: T) => void;
    clickTitle?: (row: T) => string;
    /** Truncate long text with an ellipsis (full text in the tooltip). */
    truncate?: boolean;
    /** Leave the column out of the CSV export. */
    noExport?: boolean;
  }
</script>

<script lang="ts" generics="T">
  import type { Snippet } from 'svelte';
  import { matchNumeric, matchText, NUMERIC_FILTER_HINT } from './tableFilter.js';

  interface Props {
    columns: TableColumn<T>[];
    rows: T[];
    rowKey: (row: T) => string;
    /** Initial sort column + direction. */
    sort?: { key: string; dir: 1 | -1 };
    /** Rows rendered at once; a "show more" control reveals the rest. */
    pageSize?: number;
    /** Show a quick-search box over all text columns. */
    searchable?: boolean;
    searchPlaceholder?: string;
    /** Bold rows (e.g. statistically significant). */
    emphasize?: (row: T) => boolean;
    /** Tinted rows (e.g. the one currently in use). */
    highlight?: (row: T) => boolean;
    /** Row checkboxes; the selection is exported instead of all rows when non-empty. */
    selectable?: boolean;
    selected?: Set<string>;
    /** Base file name for the CSV export; omit to hide the export button. */
    csvName?: string | null;
    /** Noun for the row counter ("rows", "taxa", "variables"). */
    noun?: string;
    /** Max height of the scroll area (CSS length). */
    maxHeight?: string;
    emptyText?: string;
    /** Extra controls placed in the toolbar. */
    toolbar?: Snippet;
  }

  let {
    columns, rows, rowKey,
    sort = undefined,
    pageSize = 25,
    searchable = false,
    searchPlaceholder = 'Search…',
    emphasize, highlight,
    selectable = false,
    selected = $bindable(new Set<string>()),
    csvName = null,
    noun = 'rows',
    maxHeight = '32rem',
    emptyText = 'No rows match the current filters.',
    toolbar
  }: Props = $props();

  // ─── Sort / filter state (ephemeral, per table) ──────────────────────────────
  // `sort` is only the starting point; the user's clicks own it afterwards.
  // svelte-ignore state_referenced_locally
  let sortKey = $state<string | null>(sort?.key ?? null);
  // svelte-ignore state_referenced_locally
  let sortDir = $state<1 | -1>(sort?.dir ?? 1);
  let search = $state('');
  let colFilters = $state<Record<string, string>>({});
  let showFilters = $state(false);
  // svelte-ignore state_referenced_locally
  let limit = $state(pageSize);
  // Follow a changed page size (e.g. the block's "rows to show" setting).
  $effect(() => { limit = pageSize; });

  const anyFilter = $derived(Object.values(colFilters).some(v => v.trim().length > 0));
  const narrowed = $derived(anyFilter || search.trim().length > 0);

  function sortBy(col: TableColumn<T>) {
    if (col.sortable === false) return;
    if (sortKey === col.key) sortDir = (sortDir === 1 ? -1 : 1) as 1 | -1;
    else { sortKey = col.key; sortDir = col.defaultDir ?? (col.type === 'number' ? -1 : 1); }
  }
  const sortArrow = (col: TableColumn<T>) => (sortKey === col.key ? (sortDir === 1 ? ' ▲' : ' ▼') : '');

  const num = (v: string | number | null | undefined): number | null =>
    typeof v === 'number' ? (Number.isNaN(v) ? null : v) : v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null;

  const filteredRows = $derived<T[]>((() => {
    const q = search.trim().toLowerCase();
    const textCols = columns.filter(c => c.type === 'text');
    const active = columns
      .map(c => [c, (colFilters[c.key] ?? '').trim()] as const)
      .filter(([, expr]) => expr.length > 0);
    if (!q && active.length === 0) return rows;
    return rows.filter(row => {
      if (q && !textCols.some(c => String(c.value(row) ?? '').toLowerCase().includes(q))) return false;
      return active.every(([c, expr]) => {
        const v = c.value(row);
        if (c.options) return String(v ?? '') === expr;
        if (c.type === 'number') return matchNumeric(expr, num(v));
        return matchText(expr, c.note ? `${v ?? ''} ${c.note(row)}` : v);
      });
    });
  })());

  const sortedRows = $derived<T[]>((() => {
    const col = columns.find(c => c.key === sortKey);
    if (!col) return filteredRows;
    const dir = sortDir;
    // Decorate so each row's value is read once; index keeps the sort stable.
    const keyed = filteredRows.map((row, i) => ({ row, i, v: col.type === 'number' ? num(col.value(row)) : String(col.value(row) ?? '') }));
    keyed.sort((a, b) => {
      if (col.type === 'number') {
        const na = a.v as number | null, nb = b.v as number | null;
        if (na == null && nb == null) return a.i - b.i;
        if (na == null) return 1; // blanks last, whatever the direction
        if (nb == null) return -1;
        return (na - nb) * dir || a.i - b.i;
      }
      return (a.v as string).localeCompare(b.v as string, undefined, { numeric: true }) * dir || a.i - b.i;
    });
    return keyed.map(k => k.row);
  })());

  const visibleRows = $derived(sortedRows.slice(0, limit));

  /** Largest value per bar column, over all rows (so bars don't rescale while filtering). */
  const barMax = $derived<Record<string, number>>((() => {
    const out: Record<string, number> = {};
    for (const c of columns) {
      if (!c.bar) continue;
      let m = 0;
      for (const r of rows) { const v = num(c.value(r)); if (v != null && v > m) m = v; }
      out[c.key] = m;
    }
    return out;
  })());

  const fmtDefault = (v: string | number | null | undefined): string => {
    if (v == null || v === '') return '';
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return String(v);
      return Math.abs(v) < 0.001 && v !== 0 ? v.toExponential(2) : v.toPrecision(4);
    }
    return String(v);
  };
  const show = (c: TableColumn<T>, row: T) => {
    const v = c.value(row);
    return c.format ? c.format(v, row) : fmtDefault(v);
  };

  // ─── Selection ───────────────────────────────────────────────────────────────
  const visibleKeys = $derived(new Set(sortedRows.map(rowKey)));
  const selectedVisible = $derived(selectable ? sortedRows.filter(r => selected.has(rowKey(r))).length : 0);
  const allVisibleSelected = $derived(sortedRows.length > 0 && selectedVisible === sortedRows.length);
  function toggleRow(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    selected = next;
  }
  function toggleAll() {
    const next = new Set(selected);
    if (allVisibleSelected) for (const k of visibleKeys) next.delete(k);
    else for (const k of visibleKeys) next.add(k);
    selected = next;
  }

  // ─── CSV export: selected rows if any, else everything passing the filters ───
  function csvField(v: string | number | null | undefined): string {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function downloadCsv() {
    const cols = columns.filter(c => !c.noExport);
    const out = selectable && selected.size ? sortedRows.filter(r => selected.has(rowKey(r))) : sortedRows;
    const lines = [cols.map(c => csvField(c.label)).join(',')];
    for (const r of out) lines.push(cols.map(c => csvField(c.value(r))).join(','));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(csvName ?? 'table').replace(/\.[^.]+$/, '')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const nCols = $derived(columns.length + (selectable ? 1 : 0));
</script>

<div class="tv">
  <div class="tv-toolbar">
    {#if searchable}
      <div class="tv-search">
        <span class="material-symbols-outlined" style="font-size:15px">search</span>
        <input type="text" placeholder={searchPlaceholder} value={search}
          oninput={(e) => { search = (e.target as HTMLInputElement).value; limit = pageSize; }} />
        {#if search}
          <button class="tv-clear" onclick={() => (search = '')} aria-label="Clear search">
            <span class="material-symbols-outlined" style="font-size:15px">close</span>
          </button>
        {/if}
      </div>
    {/if}
    <button class="tv-btn {showFilters ? 'on' : ''}" onclick={() => (showFilters = !showFilters)}>
      <span class="material-symbols-outlined" style="font-size:15px">filter_alt</span>
      Column filters{anyFilter ? ' ·' : ''}
    </button>
    {#if anyFilter}
      <button class="tv-link" onclick={() => (colFilters = {})}>Clear filters</button>
    {/if}
    {#if toolbar}{@render toolbar()}{/if}
    <span class="tv-count">
      {#if narrowed}{sortedRows.length} of {rows.length} {noun}{:else}{rows.length} {noun}{/if}{selectable && selected.size ? ` · ${selected.size} selected` : ''}
    </span>
    {#if selectable && selected.size}
      <button class="tv-link" onclick={() => (selected = new Set())}>Clear selection</button>
    {/if}
    {#if csvName !== null}
      <button class="tv-btn dl" onclick={downloadCsv}>
        <span class="material-symbols-outlined" style="font-size:15px">download</span>
        Export {selectable && selected.size ? 'selected' : 'CSV'}
      </button>
    {/if}
  </div>

  <div class="tv-wrap" style:max-height={maxHeight}>
    <table class="tv-table">
      <thead>
        <tr>
          {#if selectable}
            <th class="sel-col">
              <input type="checkbox" aria-label="Select all rows"
                checked={allVisibleSelected}
                indeterminate={selectedVisible > 0 && !allVisibleSelected}
                onchange={toggleAll} />
            </th>
          {/if}
          {#each columns as c}
            <th class="{c.type === 'number' && !c.bar ? 'num' : 'left'} {c.sortable === false ? '' : 'sortable'} {c.bar ? 'bar-col' : ''}"
              title={c.title} onclick={() => sortBy(c)}>{c.label}{sortArrow(c)}</th>
          {/each}
        </tr>
        {#if showFilters}
          <tr class="filter-row">
            {#if selectable}<th class="sel-col"></th>{/if}
            {#each columns as c}
              <th class={c.type === 'number' && !c.bar ? 'num' : 'left'}>
                {#if c.filterable === false}
                  <!-- not filterable -->
                {:else if c.options}
                  <select class="filter-input" aria-label="Filter {c.label}" value={colFilters[c.key] ?? ''}
                    onchange={(e) => { colFilters = { ...colFilters, [c.key]: (e.target as HTMLSelectElement).value }; limit = pageSize; }}>
                    <option value="">All</option>
                    {#each c.options as o}<option value={o.value}>{o.label}</option>{/each}
                  </select>
                {:else}
                  <input class="filter-input" type="text" aria-label="Filter {c.label}"
                    placeholder={c.filterHint ?? (c.type === 'number' ? '>0.5' : 'contains…')}
                    title={c.type === 'number' ? NUMERIC_FILTER_HINT : undefined}
                    value={colFilters[c.key] ?? ''}
                    oninput={(e) => { colFilters = { ...colFilters, [c.key]: (e.target as HTMLInputElement).value }; limit = pageSize; }} />
                {/if}
              </th>
            {/each}
          </tr>
        {/if}
      </thead>
      <tbody>
        {#each visibleRows as row (rowKey(row))}
          {@const key = rowKey(row)}
          <tr class:em={emphasize?.(row)} class:hl={highlight?.(row)} class:on={selectable && selected.has(key)}>
            {#if selectable}
              <td class="sel-col">
                <input type="checkbox" aria-label="Select row {key}" checked={selected.has(key)} onchange={() => toggleRow(key)} />
              </td>
            {/if}
            {#each columns as c}
              {@const text = show(c, row)}
              <td class="{c.type === 'number' && !c.bar ? 'num' : 'left'} {c.bar ? 'bar-col' : ''} {c.truncate ? 'trunc' : ''}"
                title={c.truncate ? text : undefined}>
                {#if c.bar}
                  {@const v = num(c.value(row)) ?? 0}
                  <span class="bar-wrap"><span class="bar" style="width:{barMax[c.key] > 0 ? Math.max(0, v) / barMax[c.key] * 100 : 0}%"></span></span>
                  <span class="bar-val">{text}</span>
                {:else if c.onClick}
                  <button type="button" class="cell-btn" title={c.clickTitle?.(row)} onclick={() => c.onClick?.(row)}>{text}</button>
                {:else if c.badge}
                  <span class="badge {c.badge(row).on ? 'on' : 'off'}">{text}</span>
                {:else}
                  {text}{#if c.note}{@const n = c.note(row)}{#if n}<span class="note"> · {n}</span>{/if}{/if}
                {/if}
              </td>
            {/each}
          </tr>
        {/each}
        {#if visibleRows.length === 0}
          <tr><td class="left empty-row" colspan={nCols}>{rows.length === 0 ? 'No rows.' : emptyText}</td></tr>
        {/if}
      </tbody>
    </table>
  </div>

  {#if sortedRows.length > limit}
    <div class="tv-more">
      <span>Showing {limit} of {sortedRows.length}</span>
      <button class="tv-link" onclick={() => (limit += pageSize)}>Show {Math.min(pageSize, sortedRows.length - limit)} more</button>
      <button class="tv-link" onclick={() => (limit = sortedRows.length)}>Show all</button>
    </div>
  {:else if limit > pageSize && sortedRows.length > pageSize}
    <div class="tv-more">
      <button class="tv-link" onclick={() => (limit = pageSize)}>Show fewer</button>
    </div>
  {/if}
</div>

<style>
  .tv { display: flex; flex-direction: column; gap: 0.6rem; }
  .tv-toolbar { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
  .tv-btn {
    display: inline-flex; align-items: center; gap: 0.3rem;
    padding: 0.3rem 0.65rem; border-radius: 0.45rem;
    font-size: 0.6875rem; font-weight: 600;
    color: var(--md-sys-color-on-surface-variant);
    border: 1px solid var(--md-sys-color-outline-variant);
    transition: all 0.12s;
  }
  .tv-btn:hover { color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 45%, transparent); }
  .tv-btn.on { color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 45%, transparent); background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent); }
  .tv-btn.dl { margin-left: auto; color: var(--md-sys-color-primary); border-color: color-mix(in srgb, var(--md-sys-color-primary) 40%, transparent); }
  .tv-btn.dl:hover { background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent); }
  .tv-link { font-size: 0.6875rem; color: var(--md-sys-color-primary); text-decoration: underline; }
  .tv-count { font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); font-variant-numeric: tabular-nums; }
  .tv-search {
    display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.25rem 0.5rem; border-radius: 0.45rem; min-width: 12rem;
    color: var(--md-sys-color-on-surface-variant);
    background: var(--md-sys-color-surface-container-low);
    border: 1px solid var(--md-sys-color-outline-variant);
  }
  .tv-search:focus-within { border-color: color-mix(in srgb, var(--md-sys-color-primary) 55%, transparent); }
  .tv-search input { flex: 1; min-width: 0; background: transparent; border: none; outline: none; font-size: 0.6875rem; color: var(--md-sys-color-on-surface); }
  .tv-clear { display: inline-flex; color: var(--md-sys-color-on-surface-variant); }
  .tv-clear:hover { color: var(--md-sys-color-primary); }

  .tv-wrap { overflow: auto; border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 30%, transparent); border-radius: 0.5rem; }
  .tv-table { width: 100%; border-collapse: collapse; font-size: 0.6875rem; font-variant-numeric: tabular-nums; }
  .tv-table th, .tv-table td { padding: 0.3rem 0.6rem; text-align: right; color: var(--md-sys-color-on-surface-variant); white-space: nowrap; }
  .tv-table th.left, .tv-table td.left { text-align: left; }
  .tv-table thead th {
    position: sticky; top: 0; z-index: 1;
    background: var(--md-sys-color-surface-container);
    font-weight: 600; font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.04em;
    color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 80%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 35%, transparent);
  }
  .tv-table thead tr.filter-row th { top: 1.55rem; padding: 0.25rem 0.4rem; text-transform: none; letter-spacing: normal; border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 25%, transparent); }
  .tv-table th.sortable { cursor: pointer; user-select: none; }
  .tv-table th.sortable:hover { color: var(--md-sys-color-primary); }
  .filter-input {
    width: 100%; min-width: 4.5rem; font-size: 0.6875rem;
    padding: 0.15rem 0.35rem; border-radius: 0.3rem;
    background: var(--md-sys-color-surface-container-low);
    border: 1px solid var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface); outline: none;
  }
  .filter-input:focus { border-color: color-mix(in srgb, var(--md-sys-color-primary) 55%, transparent); }
  .sel-col { width: 1.6rem; text-align: center !important; padding-left: 0.4rem; padding-right: 0.4rem; }
  .sel-col input { accent-color: var(--md-sys-color-primary); cursor: pointer; }
  .tv-table tbody tr:not(:last-child) td { border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 16%, transparent); }
  .tv-table tbody tr:hover td { background: color-mix(in srgb, var(--md-sys-color-on-surface) 4%, transparent); }
  .tv-table tbody tr.em td { color: var(--md-sys-color-on-surface); font-weight: 600; }
  .tv-table tbody tr.hl td,
  .tv-table tbody tr.on td { background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent); color: var(--md-sys-color-on-surface); }
  .trunc { max-width: 18rem; overflow: hidden; text-overflow: ellipsis; }
  .note { font-weight: 400; color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 75%, transparent); }
  .bar-col { min-width: 11rem; }
  .bar-wrap {
    display: inline-block; vertical-align: middle; width: calc(100% - 3.6rem); height: 0.5rem; border-radius: 2px;
    background: color-mix(in srgb, var(--md-sys-color-outline-variant) 22%, transparent);
  }
  .bar { display: block; height: 100%; border-radius: 2px; background: var(--md-sys-color-primary); }
  .bar-val { display: inline-block; width: 3.2rem; text-align: right; }
  .cell-btn { color: inherit; font: inherit; text-align: left; cursor: pointer; text-decoration: underline dotted; text-underline-offset: 2px; }
  .cell-btn:hover { color: var(--md-sys-color-primary); }
  .badge { display: inline-block; padding: 0.05rem 0.4rem; border-radius: 999px; font-size: 0.625rem; font-weight: 600; }
  .badge.on { color: var(--md-sys-color-primary); background: color-mix(in srgb, var(--md-sys-color-primary) 15%, transparent); }
  .badge.off { color: color-mix(in srgb, var(--md-sys-color-on-surface-variant) 70%, transparent); background: color-mix(in srgb, var(--md-sys-color-outline-variant) 25%, transparent); }
  .empty-row { padding: 0.9rem 0.6rem; font-style: italic; color: var(--md-sys-color-on-surface-variant); }
  .tv-more { display: flex; align-items: center; gap: 0.8rem; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
</style>

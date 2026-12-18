<script lang="ts">
  import SearchSelect from './SearchSelect.svelte';
  import type { SavedFilter, FilterCondition } from '$lib/types.js';

  interface Props {
    filter: SavedFilter;
    /** Field options to filter on (metadata columns or taxonomy ranks). */
    fields: string[];
    onChange: (updates: Partial<SavedFilter>) => void;
    onRemove: () => void;
    /** What the filter keeps, of how many, and what is counted ("samples" or "taxa"). */
    kept?: { kept: number; total: number; noun: string } | null;
  }

  let { filter, fields, onChange, onRemove, kept = null }: Props = $props();

  const OPS: { op: FilterCondition['op']; label: string }[] = [
    { op: 'eq', label: '=' },
    { op: 'neq', label: '≠' },
    { op: 'in', label: 'in' },
    { op: 'nin', label: 'not in' },
    { op: 'gt', label: '>' },
    { op: 'gte', label: '≥' },
    { op: 'lt', label: '<' },
    { op: 'lte', label: '≤' }
  ];

  function updateCondition(i: number, patch: Partial<FilterCondition>) {
    const conditions = filter.conditions.map((c, idx) => (idx === i ? { ...c, ...patch } : c));
    onChange({ conditions });
  }

  function addCondition() {
    const field = fields[0] ?? '';
    onChange({ conditions: [...filter.conditions, { field, op: 'eq', value: '' }] });
  }

  function removeCondition(i: number) {
    onChange({ conditions: filter.conditions.filter((_, idx) => idx !== i) });
  }

  function valueToString(v: FilterCondition['value']): string {
    return Array.isArray(v) ? v.join(', ') : String(v ?? '');
  }

  function parseValue(op: FilterCondition['op'], raw: string): FilterCondition['value'] {
    if (op === 'in' || op === 'nin') return raw.split(',').map(s => s.trim()).filter(Boolean);
    return raw;
  }
</script>

<div class="rounded-lg bg-surface-container-lowest border border-outline-variant/20 p-3 space-y-3">
  <div class="flex items-center gap-2">
    <input
      value={filter.name}
      oninput={(e) => onChange({ name: (e.target as HTMLInputElement).value })}
      class="flex-1 bg-transparent text-sm font-semibold text-on-surface border-b border-outline-variant/40
             focus:border-primary outline-none pb-0.5"
      placeholder="Filter name"
    />
    <button onclick={onRemove} title="Delete filter" aria-label="Delete filter"
      class="text-on-surface-variant hover:text-error">
      <span class="material-symbols-outlined text-sm">delete</span>
    </button>
  </div>

  {#each filter.conditions as cond, i}
    <div class="flex items-center gap-1.5">
      <div class="flex-1 min-w-0">
        <SearchSelect options={fields} value={cond.field} onChange={(field) => updateCondition(i, { field })}
          noun="fields" ariaLabel="Field to filter on" triggerClass="!py-1" />
      </div>
      <button onclick={() => removeCondition(i)} title="Remove condition" aria-label="Remove condition"
        class="text-on-surface-variant hover:text-error flex-shrink-0">
        <span class="material-symbols-outlined text-sm">close</span>
      </button>
    </div>
    <div class="flex items-center gap-1.5 !mt-1.5">
      <select class="select-field !py-1 !w-auto text-xs"
        value={cond.op}
        onchange={(e) => {
          const op = (e.target as HTMLSelectElement).value as FilterCondition['op'];
          updateCondition(i, { op, value: parseValue(op, valueToString(cond.value)) });
        }}>
        {#each OPS as o}<option value={o.op}>{o.label}</option>{/each}
      </select>
      <input
        value={valueToString(cond.value)}
        oninput={(e) => updateCondition(i, { value: parseValue(cond.op, (e.target as HTMLInputElement).value) })}
        class="select-field !py-1 flex-1 min-w-0 text-xs"
        placeholder={cond.op === 'in' || cond.op === 'nin' ? 'a, b, c' : 'value'}
      />
    </div>
  {/each}

  <div class="flex items-center justify-between">
    <button onclick={addCondition}
      class="text-[11px] text-primary hover:underline flex items-center gap-1">
      <span class="material-symbols-outlined text-xs">add</span>Add condition
    </button>
    {#if filter.conditions.length > 1}
      <div class="flex items-center gap-1 text-[10px] text-on-surface-variant">
        <span>Match</span>
        <select class="select-field !py-0.5 !w-auto text-[10px]"
          value={filter.combine}
          onchange={(e) => onChange({ combine: (e.target as HTMLSelectElement).value as 'and' | 'or' })}>
          <option value="and">all (AND)</option>
          <option value="or">any (OR)</option>
        </select>
      </div>
    {/if}
  </div>
  {#if kept}
    <p class="text-[10px] text-on-surface-variant mt-2" data-testid="filter-count">
      {#if filter.conditions.length === 0}
        No condition yet: all {kept.total.toLocaleString()} {kept.noun} are kept.
      {:else}
        Keeps <strong class:none={kept.kept === 0}>{kept.kept.toLocaleString()}</strong> of {kept.total.toLocaleString()} {kept.noun}
        ({kept.total > 0 ? Math.round((100 * kept.kept) / kept.total) : 0}%), removes {(kept.total - kept.kept).toLocaleString()}.
      {/if}
    </p>
  {/if}
</div>

<style>
  strong.none { color: var(--md-sys-color-error); }
  .text-on-surface { color: var(--md-sys-color-on-surface); }
  .text-on-surface-variant { color: var(--md-sys-color-on-surface-variant); }
  .bg-surface-container-lowest { background-color: var(--md-sys-color-surface-container-lowest); }
  .hover\:text-error:hover { color: var(--md-sys-color-error); }
</style>

/**
 * Data type of each sample-metadata column. The type is inferred from the
 * values unless the user sets one, and the values are converted to match:
 * numeric → numbers, logical → "TRUE"/"FALSE", text → strings. Plots and tests
 * therefore only need to look at the values.
 */
import type { ColumnType, SampleMetadata } from './types.js';
import { isMissing } from './metadata.js';

export const COLUMN_TYPE_LABELS: Record<ColumnType, string> = {
  numeric: 'Numeric',
  logical: 'Logical',
  text: 'Categorical'
};

export interface ColumnInfo {
  name: string;
  /** Type in use: the user's choice, else the inferred one. */
  type: ColumnType;
  inferred: ColumnType;
  /** Values the chosen type cannot represent; these became missing. */
  unreadable: number;
}

type Value = string | number;

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function toNumber(v: Value): number | null {
  if (typeof v === 'number') return v;
  const s = v.trim();
  return NUMBER.test(s) && Number.isFinite(Number(s)) ? Number(s) : null;
}

const TRUE_WORDS = new Set(['true', 't', '1', 'yes', 'y']);
const FALSE_WORDS = new Set(['false', 'f', '0', 'no', 'n']);

/** "TRUE" / "FALSE" for anything that reads as a logical value, else null. */
export function toLogical(v: Value): 'TRUE' | 'FALSE' | null {
  const s = String(v).trim().toLowerCase();
  return TRUE_WORDS.has(s) ? 'TRUE' : FALSE_WORDS.has(s) ? 'FALSE' : null;
}

/** Infer a column's type from its values, ignoring missing ones. */
export function inferColumnType(values: (Value | undefined)[]): ColumnType {
  const distinct = new Set<string>();
  let numeric = true;
  for (const v of values) {
    if (v === undefined || isMissing(v)) continue;
    distinct.add(String(v).trim().toLowerCase());
    if (numeric && toNumber(v) === null) numeric = false;
  }
  if (distinct.size === 0) return 'text';
  const only = (...words: string[]) => [...distinct].every(d => words.includes(d));
  // A column holding just "F" or just 0 says too little: require both values there.
  // Yes/No stays text so plots keep those words; it can still be set to logical.
  if (only('true', 'false') || (distinct.size === 2 && (only('t', 'f') || only('0', '1')))) return 'logical';
  return numeric ? 'numeric' : 'text';
}

/** Convert every metadata column to its type. `overrides` holds the user's choices by column name. */
export function applyColumnTypes(
  sampleData: SampleMetadata[],
  overrides: Record<string, ColumnType>
): { sampleData: SampleMetadata[]; columns: ColumnInfo[] } {
  const out = sampleData.map(rec => ({ ...rec }));
  const columns = Object.keys(sampleData[0] ?? {}).filter(k => k !== 'sample_id').map(name => {
    const inferred = inferColumnType(sampleData.map(rec => rec[name]));
    const type = overrides[name] ?? inferred;
    let unreadable = 0;
    for (const rec of out) {
      const v = rec[name];
      if (v === undefined) continue;
      if (type === 'text') { rec[name] = String(v); continue; }
      if (isMissing(v)) { rec[name] = ''; continue; }
      const converted = type === 'numeric' ? toNumber(v) : toLogical(v);
      if (converted === null) unreadable++;
      rec[name] = converted ?? '';
    }
    return { name, type, inferred, unreadable };
  });
  return { sampleData: out, columns };
}

/** Whether a column of the working dataset is numeric: every value present is a number. */
export function isNumericColumn(sampleData: SampleMetadata[], name: string): boolean {
  const present = sampleData.map(rec => rec?.[name]).filter(v => v !== undefined && !isMissing(v));
  return present.length > 0 && present.every(v => typeof v === 'number');
}

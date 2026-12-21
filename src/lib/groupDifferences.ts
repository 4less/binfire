/**
 * How strongly is each other metadata variable tied to the one being tested?
 * Variables that differ between the compared groups can confound a result, and
 * variables that overlap with them completely cannot be adjusted for.
 *
 * The tests run in the statistics library (rust/binfire-stats); this file chooses the
 * samples and words the result.
 */
import type { SampleMetadata } from './types.js';
import { isMissing } from './metadata.js';
import { isNumericColumn } from './columnTypes.js';
import { withStats } from './stats/wasm.js';

export interface GroupDifference {
  variable: string;
  test: string;
  /** Samples with a value for both variables. */
  n: number;
  /** 0 (unrelated) to 1 (one determines the other), comparable between the tests. */
  strength: number;
  pValue: number;
  /** What differs, in words: medians or shares per group. */
  summary: string;
  /** False when the variable overlaps so much that adjusting for it is impossible. */
  separable: boolean;
}

export interface GroupDifferences {
  rows: GroupDifference[];
  skipped: { variable: string; reason: string }[];
}

type Value = string | number;

/** Above this many groups a per-group summary is unreadable. */
const MAX_SUMMARY_GROUPS = 6;
const TESTS = ['Chi-square', 'Fisher exact', 'Chi-square (permutation)', 'Wilcoxon', 'Kruskal-Wallis', 'Spearman'];
const SEED = 20240611;

const compact = (v: number) => String(Number(v.toPrecision(3)));

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Integer code per value, with the distinct values in order of appearance. */
function encode(values: Value[]): { codes: Int32Array; levels: string[] } {
  const index = new Map<string, number>();
  const codes = Int32Array.from(values, v => {
    const key = String(v);
    if (!index.has(key)) index.set(key, index.size);
    return index.get(key)!;
  });
  return { codes, levels: [...index.keys()] };
}

/** A variable as the library takes it: its numbers, or a code per group. */
const numbers = (values: Value[], numeric: boolean): Float64Array =>
  numeric ? Float64Array.from(values as number[]) : Float64Array.from(encode(values).codes);

/** Numeric values split by a categorical variable. */
function splitBy(numbers: Value[], categories: Value[]): { levels: string[]; groups: number[][] } {
  const { codes, levels } = encode(categories);
  const groups: number[][] = levels.map(() => []);
  numbers.forEach((v, i) => groups[codes[i]].push(v as number));
  return { levels, groups };
}

/** Share per group of the level whose share differs most between the groups. */
function describeShares(groupValues: Value[], values: Value[]): string {
  const g = encode(groupValues), v = encode(values);
  if (g.levels.length > MAX_SUMMARY_GROUPS) return '';
  const sizes = new Float64Array(g.levels.length);
  const counts = v.levels.map(() => new Float64Array(g.levels.length));
  values.forEach((_, i) => { sizes[g.codes[i]]++; counts[v.codes[i]][g.codes[i]]++; });
  const shares = counts.map(c => Array.from(c, (x, i) => x / sizes[i]));
  const spread = shares.map(s => Math.max(...s) - Math.min(...s));
  // Of a TRUE/FALSE pair, show TRUE.
  const best = v.levels.length === 2 && v.levels.includes('TRUE') ? v.levels.indexOf('TRUE') : spread.indexOf(Math.max(...spread));
  return `${v.levels[best]}: ${g.levels.map((l, i) => `${l} ${Math.round(shares[best][i] * 100)}%`).join(' · ')}`;
}

const describeMedians = (levels: string[], groups: number[][]) =>
  levels.length > MAX_SUMMARY_GROUPS ? '' : `median: ${levels.map((l, i) => `${l} ${compact(median(groups[i]))}`).join(' · ')}`;

export interface SelectionDifference extends GroupDifference { qValue: number }

/** Name of the made-up variable that says whether a sample is in a selection. */
const SELECTION = 'Selection';

/**
 * Which metadata variables set some samples apart from the others? Every variable is compared
 * between the selected samples and the rest; q-values are corrected over the variables.
 * Needs the statistics library to be loaded (`mainStats.ready`).
 */
export function compareSelection(sampleData: SampleMetadata[], selected: boolean[]): { rows: SelectionDifference[]; skipped: GroupDifferences['skipped'] } {
  // The made-up column goes last, so that the columns keep the place the tests number them by.
  const records = sampleData.map((r, i) => ({ ...r, [SELECTION]: selected[i] ? 'marked' : 'others' }));
  const { rows, skipped } = computeGroupDifferences(records, SELECTION);
  const q = rows.length > 0 ? withStats(call => call.run('fdr', call.put(rows.map(r => r.pValue)), rows.length)) : new Float64Array(0);
  return { rows: rows.map((r, i) => ({ ...r, qValue: q[i] })), skipped };
}

/**
 * Compare every other metadata variable with `groupBy`, strongest relation first.
 * Needs the statistics library to be loaded (`mainStats.ready`).
 */
export function computeGroupDifferences(sampleData: SampleMetadata[], groupBy: string): GroupDifferences {
  const numericGroup = isNumericColumn(sampleData, groupBy);
  let records = sampleData.filter(r => !isMissing(r[groupBy]));
  if (!numericGroup) {
    // Groups with a single sample are left out of the abundance tests as well.
    const sizes = new Map<string, number>();
    for (const r of records) sizes.set(String(r[groupBy]), (sizes.get(String(r[groupBy])) ?? 0) + 1);
    records = records.filter(r => sizes.get(String(r[groupBy]))! >= 2);
  }

  const rows: GroupDifference[] = [];
  const skipped: GroupDifferences['skipped'] = [];
  const variables = Object.keys(sampleData[0] ?? {}).filter(k => k !== 'sample_id' && k !== groupBy);
  for (const [index, variable] of variables.entries()) {
    const pairs = records.filter(r => !isMissing(r[variable]));
    const g = pairs.map(r => r[groupBy]) as Value[];
    const v = pairs.map(r => r[variable]) as Value[];
    const n = pairs.length;
    const numeric = isNumericColumn(sampleData, variable);
    const distinct = new Set(v.map(String)).size;
    const skip = (reason: string) => skipped.push({ variable, reason });

    if (n === 0) { skip('no values in these samples'); continue; }
    if (distinct < 2) { skip('only one distinct value'); continue; }
    if (!numeric && distinct === n) { skip('every sample has a unique value'); continue; }
    if (new Set(g.map(String)).size < 2) { skip(`its samples all have the same ${groupBy}`); continue; }
    if (numeric && numericGroup && n < 10) { skip('fewer than 10 samples with both values'); continue; }

    // The variable first: "can adjust" asks whether groupBy can still be tested in a model that holds it.
    const out = withStats(call => call.run('association_pair', call.put(numbers(v, numeric)), numeric ? 0 : 1, call.put(numbers(g, numericGroup)), numericGroup ? 0 : 1, n, SEED + index));
    if (out[0] !== 0) { skip(out[0] === 1 ? 'fewer than 5 samples with both values' : 'cannot be tested in these samples'); continue; }
    const [, , strength, pValue, test, statistic, separable] = out;

    let summary: string;
    if (numeric && numericGroup) summary = `${statistic >= 0 ? 'rises' : 'falls'} as ${groupBy} rises`;
    else if (numeric || numericGroup) {
      const { levels, groups } = numeric ? splitBy(v, g) : splitBy(g, v);
      summary = levels.length > MAX_SUMMARY_GROUPS ? '' : (numeric ? '' : `${groupBy} `) + describeMedians(levels, groups);
    } else summary = describeShares(g, v);
    rows.push({ variable, test: TESTS[test], n, strength, pValue, summary, separable: separable === 1 });
  }
  rows.sort((a, b) => b.strength - a.strength || a.pValue - b.pValue);
  return { rows, skipped };
}

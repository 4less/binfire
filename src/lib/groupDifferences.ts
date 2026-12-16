/**
 * How strongly is each other metadata variable tied to the one being tested?
 * Variables that differ between the compared groups can confound a result, and
 * variables that overlap with them completely cannot be adjusted for.
 */
import type { SampleMetadata } from './types.js';
import { isMissing } from './metadata.js';
import { isNumericColumn } from './columnTypes.js';
import { buildDesign } from './design.js';
import { mulberry32 } from './permanova.js';
import { chiSquareSurvival, kruskalWallis, mannWhitneyU, spearman } from './stats.js';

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

/** Expected counts below this make the chi-square approximation unreliable. */
const MIN_EXPECTED = 5;
const PERMUTATIONS = 1999;
/** Above this many groups a per-group summary is unreadable. */
const MAX_SUMMARY_GROUPS = 6;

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

/** Two-sided Fisher exact test of a 2×2 table: all tables at most as likely as the observed one. */
function fisherExact(a: number, b: number, c: number, d: number): number {
  const n = a + b + c + d;
  const logFactorial = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) logFactorial[i] = logFactorial[i - 1] + Math.log(i);
  const row = a + b, col = a + c;
  const choose = (m: number, k: number) => logFactorial[m] - logFactorial[k] - logFactorial[m - k];
  const prob = (x: number) => Math.exp(choose(row, x) + choose(n - row, col - x) - choose(n, col));
  const observed = prob(a) * (1 + 1e-7);
  let p = 0;
  for (let x = Math.max(0, col - (n - row)); x <= Math.min(row, col); x++) {
    const px = prob(x);
    if (px <= observed) p += px;
  }
  return Math.min(1, p);
}

/** Categorical against categorical. */
function compareCategories(x: Value[], y: Value[]): { test: string; pValue: number; strength: number } {
  const n = x.length;
  const { codes: a, levels: la } = encode(x);
  const { codes: b, levels: lb } = encode(y);
  const R = la.length, C = lb.length;
  const rows = new Float64Array(R), cols = new Float64Array(C), table = new Float64Array(R * C);
  for (let i = 0; i < n; i++) { rows[a[i]]++; cols[b[i]]++; table[a[i] * C + b[i]]++; }
  const statisticOf = (t: Float64Array) => {
    let s = 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) s += t[r * C + c] ** 2 / (rows[r] * cols[c]);
    return n * (s - 1);
  };
  const chi2 = Math.max(0, statisticOf(table));

  // Cramér's V, corrected for the number of levels: many small levels otherwise look strong by chance.
  const phi2 = Math.max(0, chi2 / n - ((R - 1) * (C - 1)) / (n - 1));
  const size = Math.min(R - (R - 1) ** 2 / (n - 1), C - (C - 1) ** 2 / (n - 1)) - 1;
  const strength = size > 0 ? Math.min(1, Math.sqrt(phi2 / size)) : 0;

  const smallestExpected = (Math.min(...rows) * Math.min(...cols)) / n;
  if (smallestExpected >= MIN_EXPECTED) {
    return { test: 'Chi-square', pValue: chiSquareSurvival(chi2, (R - 1) * (C - 1)), strength };
  }
  if (R === 2 && C === 2) {
    return { test: 'Fisher exact', pValue: fisherExact(table[0], table[1], table[2], table[3]), strength };
  }
  const rand = mulberry32(20240611);
  const shuffled = Int32Array.from(b);
  let exceed = 0;
  for (let k = 0; k < PERMUTATIONS; k++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
    }
    table.fill(0);
    for (let i = 0; i < n; i++) table[a[i] * C + shuffled[i]]++;
    if (statisticOf(table) >= chi2 - 1e-9 * Math.max(1, chi2)) exceed++;
  }
  return { test: 'Chi-square (permutation)', pValue: (exceed + 1) / (PERMUTATIONS + 1), strength };
}

/** Numeric values split by a categorical variable. */
function splitBy(numbers: Value[], categories: Value[]): { levels: string[]; groups: number[][] } {
  const { codes, levels } = encode(categories);
  const groups: number[][] = levels.map(() => []);
  numbers.forEach((v, i) => groups[codes[i]].push(v as number));
  return { levels, groups };
}

function compareNumbers(groups: number[][], n: number): { test: string; pValue: number; strength: number } {
  const k = groups.length;
  const kw = kruskalWallis(groups);
  // Share of rank variance between groups, corrected for their number, on the scale of a correlation.
  const strength = n > k ? Math.sqrt(Math.min(1, Math.max(0, (kw.statistic - k + 1) / (n - k)))) : 0;
  return k === 2
    ? { test: 'Wilcoxon', pValue: mannWhitneyU(groups[0], groups[1]).pValue, strength }
    : { test: 'Kruskal-Wallis', pValue: kw.pValue, strength };
}

/**
 * Whether two categorical variables can be told apart in one model. Linking
 * every group to the levels it occurs with must join all groups; otherwise some
 * groups never share a level and their difference is also a difference in level.
 */
function categoriesSeparable(x: Value[], y: Value[]): boolean {
  const a = encode(x), b = encode(y);
  const R = a.levels.length;
  const parent = Array.from({ length: R + b.levels.length }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  let parts = parent.length;
  for (let i = 0; i < x.length; i++) {
    const r = find(a.codes[i]), c = find(R + b.codes[i]);
    if (r !== c) { parent[r] = c; parts--; }
  }
  return parts === 1 && x.length - (parent.length - 1) >= 3;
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

/** Compare every other metadata variable with `groupBy`, strongest relation first. */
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
  for (const variable of variables) {
    const pairs = records.filter(r => !isMissing(r[variable]));
    const g = pairs.map(r => r[groupBy]);
    const v = pairs.map(r => r[variable]);
    const n = pairs.length;
    const numeric = isNumericColumn(sampleData, variable);
    const distinct = new Set(v.map(String)).size;
    const skip = (reason: string) => skipped.push({ variable, reason });

    if (n === 0) { skip('no values in these samples'); continue; }
    if (distinct < 2) { skip('only one distinct value'); continue; }
    if (!numeric && distinct === n) { skip('every sample has a unique value'); continue; }
    if (new Set(g.map(String)).size < 2) { skip(`its samples all have the same ${groupBy}`); continue; }

    if (numeric && numericGroup) {
      if (n < 10) { skip('fewer than 10 samples with both values'); continue; }
      const x = g as number[], y = v as number[];
      const { rho, pValue } = spearman(x, y);
      const separable = !('problem' in buildDesign([Float64Array.from(x)], [Float64Array.from(y)], n));
      rows.push({
        variable, test: 'Spearman', n, strength: Math.abs(rho), pValue, separable,
        summary: `${rho >= 0 ? 'rises' : 'falls'} as ${groupBy} rises`
      });
    } else if (numeric || numericGroup) {
      const { levels, groups } = numeric ? splitBy(v, g) : splitBy(g, v);
      rows.push({
        variable, n, ...compareNumbers(groups, n),
        // Constant within every group: the number is only another name for the group.
        separable: groups.some(xs => xs.some(x => x !== xs[0])) && n - levels.length - 1 >= 3,
        summary: (numeric ? '' : `${groupBy} `) + describeMedians(levels, groups)
      });
      if (levels.length > MAX_SUMMARY_GROUPS) rows[rows.length - 1].summary = '';
    } else {
      rows.push({ variable, n, ...compareCategories(g, v), separable: categoriesSeparable(g, v), summary: describeShares(g, v) });
    }
  }
  rows.sort((a, b) => b.strength - a.strength || a.pValue - b.pValue);
  return { rows, skipped };
}

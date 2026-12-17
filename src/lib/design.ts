/**
 * Design matrices for models that test one variable while adjusting for others.
 * Everything is expressed as orthonormal bases: one for the covariates (with the
 * intercept) and one for what the variable adds to them.
 */
import type { SampleMetadata } from './types.js';

export interface Design {
  /** Orthonormal basis of intercept + covariates; the first column is the intercept. */
  base: Float64Array[];
  /** Orthonormal basis of the tested variable after removing the covariates. */
  tested: Float64Array[];
  dfResidual: number;
  /** For a single-column variable: multiply a coefficient on `tested[0]` by this to get units of the variable. */
  scale: number;
}

/** Dummy columns (all levels but the first) for a categorical variable. */
export function dummyColumns(values: (string | number)[]): Float64Array[] {
  const levels = [...new Set(values.map(String))];
  return levels.slice(1).map(level => Float64Array.from(values, v => (String(v) === level ? 1 : 0)));
}

/** Model columns of one metadata column: the values when numeric, dummies otherwise. */
export function variableColumns(values: (string | number)[]): Float64Array[] {
  return values.every(v => typeof v === 'number') ? [Float64Array.from(values as number[])] : dummyColumns(values);
}

/** Covariate columns for the given samples. `transform` is applied to numeric covariates (e.g. ranking). */
export function covariateColumns(
  records: SampleMetadata[],
  covariates: string[],
  transform: (x: Float64Array) => Float64Array = x => x
): Float64Array[] {
  return covariates.flatMap(name => {
    const values = records.map(r => r[name]);
    const columns = variableColumns(values);
    return values.every(v => typeof v === 'number') ? columns.map(transform) : columns;
  });
}

export const dot = (a: Float64Array, b: Float64Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** What is left of `column` after projecting out `basis`, or null when nothing is. */
export function residual(column: Float64Array, basis: Float64Array[]): { unit: Float64Array; norm: number } | null {
  const r = Float64Array.from(column);
  // Twice, so rounding errors of the first pass are removed as well.
  for (let pass = 0; pass < 2; pass++) {
    for (const q of basis) {
      const c = dot(r, q);
      for (let i = 0; i < r.length; i++) r[i] -= c * q[i];
    }
  }
  const norm = Math.sqrt(dot(r, r));
  if (!(norm > 1e-7 * Math.sqrt(dot(column, column)))) return null;
  return { unit: r.map(v => v / norm), norm };
}

/**
 * Build the design, or explain why the variable cannot be tested next to these covariates.
 * Redundant covariate columns are dropped; a variable the covariates (partly) determine is not testable.
 */
export function buildDesign(variable: Float64Array[], covariates: Float64Array[], n: number): Design | { problem: string } {
  const base: Float64Array[] = [new Float64Array(n).fill(1 / Math.sqrt(n))];
  for (const column of covariates) {
    const r = residual(column, base);
    if (r) base.push(r.unit);
  }
  const tested: Float64Array[] = [];
  let scale = 1;
  for (const column of variable) {
    const r = residual(column, [...base, ...tested]);
    if (!r) return { problem: covariates.length ? 'cannot be separated from the adjustment variables' : 'has only one distinct value' };
    tested.push(r.unit);
    scale = 1 / r.norm;
  }
  const dfResidual = n - base.length - tested.length;
  if (dfResidual < 3) return { problem: 'has too few samples for this many adjustment variables' };
  return { base, tested, dfResidual, scale };
}

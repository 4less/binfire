/**
 * Per-column filter matchers shared by the report tables (differential-abundance
 * summary + the generic Data Table module). Each column keeps a short text
 * expression; these turn it into a predicate.
 *
 * Numeric expressions: `>x`, `>=x`, `<x`, `<=x`, `=x`, a bare number (exact), or
 * a range `a..b` (also `a:b`). Text expressions are case-insensitive substring
 * matches. An empty or unparseable expression matches everything (never hides
 * rows on a typo).
 */

// A JS number literal (int/float, optional sign + exponent).
const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const RANGE_RE = new RegExp(`^(${NUM})\\s*(?:\\.\\.|:)\\s*(${NUM})$`);
const CMP_RE = new RegExp(`^(>=|<=|>|<|=)?\\s*(${NUM})$`);

/** Does `value` satisfy the numeric filter `expr`? Empty/unparseable → true. */
export function matchNumeric(expr: string, value: number | null | undefined): boolean {
  const e = expr.trim();
  if (!e) return true;
  if (value == null || Number.isNaN(value)) return false;

  const range = e.match(RANGE_RE);
  if (range) {
    const lo = Number(range[1]);
    const hi = Number(range[2]);
    return value >= Math.min(lo, hi) && value <= Math.max(lo, hi);
  }

  const cmp = e.match(CMP_RE);
  if (cmp) {
    const op = cmp[1] || '=';
    const n = Number(cmp[2]);
    switch (op) {
      case '>': return value > n;
      case '>=': return value >= n;
      case '<': return value < n;
      case '<=': return value <= n;
      default: return value === n;
    }
  }

  // Not a recognised numeric expression — don't filter on it.
  return true;
}

/** Case-insensitive substring match. Empty → true. */
export function matchText(expr: string, value: string | number | null | undefined): boolean {
  const e = expr.trim().toLowerCase();
  if (!e) return true;
  if (value == null) return false;
  return String(value).toLowerCase().includes(e);
}

/** Placeholder hint shown in a numeric column's filter input. */
export const NUMERIC_FILTER_HINT = 'e.g. >0.5, <0.05, 1..10';

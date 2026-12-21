/**
 * Shared handling of missing sample-metadata values. A missing value (R `NA`)
 * is stored as an empty string; plots that group by a column put those samples
 * in a group with this label.
 */
export const MISSING_LABEL = 'Unknown';

/** Group label for a metadata value: its text, or {@link MISSING_LABEL} when missing. */
export function groupLabel(value: string | number | null | undefined): string {
  return value == null || value === '' ? MISSING_LABEL : String(value);
}

/** Group of a numeric value split at `cut` ("≤ 250" or "> 250"), or {@link MISSING_LABEL}. */
export function cutLabel(value: string | number | null | undefined, cut: number): string {
  return typeof value !== 'number' || !Number.isFinite(value) ? MISSING_LABEL : value <= cut ? `≤ ${cut}` : `> ${cut}`;
}

// Only unambiguous "no value" markers. Words like "None" or "Unknown" are real
// answers in clinical metadata (e.g. dysplasia: None) and must stay as groups.
const MISSING = new Set(['', 'na', 'nan', 'n/a']);

export function isMissing(v: string | number | undefined | null): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'number') return !Number.isFinite(v);
  return MISSING.has(v.trim().toLowerCase());
}

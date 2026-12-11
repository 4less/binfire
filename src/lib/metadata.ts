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

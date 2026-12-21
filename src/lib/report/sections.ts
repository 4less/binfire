/**
 * The report's hierarchy: a heading owns the blocks after it, up to the next heading of its
 * own or a higher level. A collapsed heading hides the blocks it owns.
 */
import type { ReportBlock } from '$lib/types.js';

export interface BlockPlace {
  /** Number of headings the block sits under. */
  depth: number;
  /** Inside a collapsed section. */
  hidden: boolean;
  /** Blocks a heading owns (0 for other blocks). */
  children: number;
}

export const headingLevel = (b: ReportBlock): number | null => (b.kind === 'text' && b.style === 'heading' ? b.level ?? 1 : null);

export function blockPlaces(blocks: ReportBlock[]): Map<string, BlockPlace> {
  const places = new Map<string, BlockPlace>();
  const open: { level: number; collapsed: boolean; place: BlockPlace }[] = [];
  for (const b of blocks) {
    const level = headingLevel(b);
    if (level !== null) while (open.length > 0 && open[open.length - 1].level >= level) open.pop();
    const place: BlockPlace = { depth: open.length, hidden: open.some(h => h.collapsed), children: 0 };
    for (const h of open) h.place.children++;
    places.set(b.id, place);
    if (level !== null) open.push({ level, collapsed: b.kind === 'text' && !!b.collapsed, place });
  }
  return places;
}

/** The blocks in runs that move together: each visible block with the hidden blocks that follow it. */
export function visibleUnits(blocks: ReportBlock[]): ReportBlock[][] {
  const places = blockPlaces(blocks);
  const units: ReportBlock[][] = [];
  for (const b of blocks) {
    if (places.get(b.id)?.hidden && units.length > 0) units[units.length - 1].push(b);
    else units.push([b]);
  }
  return units;
}

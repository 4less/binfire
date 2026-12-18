import type { AssociationsResult } from './types.js';

/**
 * Groups of variables that the clustering joins at or above a strength (0 to 1), in the order of the
 * tree. Variables that join nothing at that strength are not in any group.
 */
export function groupsAt(result: AssociationsResult, cutoff: number): number[][] {
  const k = result.variables.length;
  const parent = Array.from({ length: 2 * k }, (_, i) => i);
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const node = (v: number) => (v < 0 ? -v - 1 : k + v - 1);
  result.merge.forEach(([a, b, height], m) => {
    const ra = root(node(a)), rb = root(node(b));
    if (height <= 1 - cutoff + 1e-12) { parent[ra] = k + m; parent[rb] = k + m; }
  });
  const found = new Map<number, number[]>();
  for (const v of result.order) {
    const r = root(v);
    found.set(r, [...(found.get(r) ?? []), v]);
  }
  return [...found.values()].filter(g => g.length > 1);
}

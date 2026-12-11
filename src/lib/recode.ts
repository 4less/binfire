/**
 * Metadata value remapping ("recode"): rename the values of a sample-metadata
 * column, e.g. long questionnaire answers → short labels. Recodes are part of
 * the report config and are applied to the dataset itself, so every plot,
 * filter and statistical test works with the new values from then on.
 */
import type { PhyloseqData, SampleMetadata, ValueRecode } from './types.js';

/** The column a recode writes to. */
export const recodeTarget = (r: ValueRecode): string => r.target?.trim() || r.column;

/** Apply recodes, in order, to the sample metadata. Returns the input array when there is nothing to do. */
export function applyRecodesToSamples(sampleData: SampleMetadata[], recodes: ValueRecode[]): SampleMetadata[] {
  const active = recodes.filter(r => r.column);
  if (active.length === 0) return sampleData;
  return sampleData.map(rec => {
    const out: SampleMetadata = { ...rec };
    for (const r of active) {
      const value = out[r.column];
      if (value === undefined) continue;
      const mapped = r.map[String(value)];
      out[recodeTarget(r)] = mapped !== undefined && mapped.trim() !== '' ? mapped.trim() : value;
    }
    return out;
  });
}

/** Dataset with recodes applied (shares the abundance matrix; only metadata is copied). */
export function applyRecodes(data: PhyloseqData, recodes: ValueRecode[]): PhyloseqData {
  const sampleData = applyRecodesToSamples(data.sampleData, recodes);
  return sampleData === data.sampleData ? data : { ...data, sampleData };
}

/**
 * Distinct values (with sample counts) of a recode's source column as they are
 * just before that recode runs — i.e. after any earlier recodes — most frequent first.
 */
export function recodeSourceValues(
  sampleData: SampleMetadata[],
  recodes: ValueRecode[],
  id: string
): { value: string; count: number }[] {
  const idx = recodes.findIndex(r => r.id === id);
  if (idx < 0 || !recodes[idx].column) return [];
  const before = applyRecodesToSamples(sampleData, recodes.slice(0, idx));
  const counts = new Map<string, number>();
  for (const rec of before) {
    const v = rec[recodes[idx].column];
    if (v === undefined) continue;
    const key = String(v);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

/**
 * Sample sets: samples the user marked in a plot and named. Each set is a metadata variable of its
 * own, `Set: <name>`, with the set's name for its members and "other" for the rest, so that it can
 * colour, group or filter anything a metadata column can.
 *
 * Taxon sets work the same way on the taxonomy: `Set: <name>` is a column of the taxonomy table that
 * a taxon filter can ask for. A set names taxa of one rank; every taxon below them belongs to it.
 */
import type { PhyloseqData, SampleSet, TaxonSet, TaxonomyRow } from './types.js';

const PREFIX = 'Set: ';
/** Value of the samples that are not in the set. */
export const OUTSIDE = 'other';

export const setColumn = (name: string): string => PREFIX + name;
export const isSetColumn = (column: string): boolean => column.startsWith(PREFIX);

/** The dataset with one column per set. */
export function applySampleSets(data: PhyloseqData, sets: SampleSet[]): PhyloseqData {
  if (sets.length === 0) return data;
  const members = sets.map(s => ({ column: setColumn(s.name), name: s.name, in: new Set(s.samples) }));
  const sampleData = data.sampleData.map((rec, i) => {
    const out = { ...rec };
    for (const m of members) out[m.column] = m.in.has(data.sampleNames[i]) ? m.name : OUTSIDE;
    return out;
  });
  return { ...data, sampleData };
}

/** Whether each taxon of the dataset belongs to the set: by its name at the set's rank ('' = its own name). */
export function taxonSetMembers(data: PhyloseqData, set: TaxonSet): boolean[] {
  const names = new Set(set.taxa);
  return data.taxonomy.map((row, i) => names.has(set.rank ? String((row as Record<string, unknown>)[set.rank] ?? '') : data.taxaNames[i]));
}

/** The dataset with one taxonomy column per taxon set. */
export function applyTaxonSets(data: PhyloseqData, sets: TaxonSet[]): PhyloseqData {
  if (sets.length === 0) return data;
  const members = sets.map(s => ({ column: setColumn(s.name), name: s.name, in: taxonSetMembers(data, s) }));
  const taxonomy = data.taxonomy.map((row, i) => {
    const out = { ...row } as Record<string, string | undefined>;
    for (const m of members) out[m.column] = m.in[i] ? m.name : OUTSIDE;
    return out as TaxonomyRow;
  });
  return { ...data, taxonomy };
}

/** Names from pasted text: one per line, or separated by commas, semicolons or tabs. */
export function parseNames(text: string): string[] {
  return [...new Set(text.split(/[\n,;\t]+/).map(s => s.trim()).filter(Boolean))];
}

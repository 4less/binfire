/**
 * Results currently shown by the report's blocks, keyed by the exact request
 * that produced them.
 *
 * Every block keeps one slot per kind of result (SIMPER: one per group pair), so
 * the cache never outgrows the report. A request with the same key as any slot
 * is answered from the cache; that is what lets a saved .binfire with statistics
 * reopen without recomputing anything.
 */

/**
 * Version of the saved statistics. Increase it whenever an algorithm or result
 * shape changes: files saved with another version then recompute on open
 * instead of showing outdated numbers.
 */
export const STATS_VERSION = 5;

/** Largest sample count for which the distance heatmap is drawn (and its matrix worth saving). */
export const HEATMAP_MAX_SAMPLES = 80;

export interface CacheEntry {
  /** Block that shows this result. */
  owner: string;
  /** Kind of result within the block. */
  slot: string;
  /** Serialized request. */
  key: string;
  value: unknown;
}

/** Results kept after the block that asked for them moved on, so going back to earlier settings is instant. */
const RECENT_MAX = 40;

export class ResultCache {
  private entries = new Map<string, CacheEntry>();
  private recent = new Map<string, CacheEntry>();
  /** Bumped when the dataset changes, so late results of the old one are discarded. */
  epoch = 0;

  /** Returns the entry (its value may be null), or undefined when nothing matches. */
  find(key: string): CacheEntry | undefined {
    for (const e of this.entries.values()) if (e.key === key) return e;
    return this.recent.get(key);
  }

  set(entry: CacheEntry): void {
    this.entries.set(`${entry.owner}|${entry.slot}`, entry);
    this.recent.delete(entry.key);
    this.recent.set(entry.key, entry);
    if (this.recent.size > RECENT_MAX) this.recent.delete(this.recent.keys().next().value!);
  }

  /** Drop a block's slots that match, e.g. SIMPER pairs of earlier settings. */
  drop(owner: string, match: (e: CacheEntry) => boolean = () => true): void {
    for (const [id, e] of this.entries) if (e.owner === owner && match(e)) this.entries.delete(id);
  }

  /** Forget the results that match for good, also those kept for going back to earlier settings. */
  forget(match: (e: CacheEntry) => boolean): void {
    for (const [id, e] of this.entries) if (match(e)) this.entries.delete(id);
    for (const [key, e] of this.recent) if (match(e)) this.recent.delete(key);
  }

  /** Drop the entries that match, whoever owns them. */
  dropWhere(match: (e: CacheEntry) => boolean): void {
    for (const [id, e] of this.entries) if (match(e)) this.entries.delete(id);
  }

  /** Forget everything, except results matching `keep`: those remain available to the next request. */
  clear(keep: (e: CacheEntry) => boolean = () => false): void {
    this.epoch++;
    this.entries.clear();
    for (const [key, e] of this.recent) if (!keep(e)) this.recent.delete(key);
  }

  list(): CacheEntry[] {
    return [...this.entries.values()];
  }
}

// ─── Serialization (JSON + raw bytes for typed arrays) ─────────────────────────

/** Plain-JSON form of a result. Float64Arrays go to `arrays`; Maps and non-finite numbers are tagged. */
export function encodeValue(v: unknown, arrays: Float64Array[]): unknown {
  if (typeof v === 'number') return Number.isFinite(v) ? v : { $num: String(v) };
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Float64Array) return { $f64: arrays.push(v) - 1 };
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [k, encodeValue(x, arrays)]) };
  if (Array.isArray(v)) return v.map(x => encodeValue(x, arrays));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encodeValue(x, arrays)]));
}

export function decodeValue(v: unknown, arrays: Float64Array[]): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(x => decodeValue(x, arrays));
  const o = v as Record<string, unknown>;
  if ('$num' in o) return Number(o.$num);
  if ('$f64' in o) {
    const a = arrays[o.$f64 as number];
    if (!a) throw new Error('Saved statistics are incomplete.');
    return a;
  }
  if ('$map' in o) return new Map((o.$map as [unknown, unknown][]).map(([k, x]) => [k, decodeValue(x, arrays)]));
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decodeValue(x, arrays)]));
}

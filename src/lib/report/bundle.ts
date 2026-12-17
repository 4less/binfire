/**
 * Shared-bundle (.binfire) collaborator data model.
 *
 * A single self-contained artifact carrying BOTH the parsed dataset and the
 * report config, so a collaborator opens one file and sees the full report —
 * no re-upload of the original .rds/.csv and no WebR re-parse required.
 *
 * It's a plain ZIP (via fflate) with four entries:
 *   manifest.json — format tag + version + provenance
 *   report.json   — the ReportConfig (blocks + filters), same shape as the share link
 *   data.json     — PhyloseqData minus the OTU matrix (names, taxonomy, metadata, …)
 *   otu.bin       — the Float64Array matrix as raw little-endian bytes; the zip
 *                   deflates it (float count data compresses well).
 * and, when saved with statistics, two more:
 *   stats.json    — the computed results and which plots were rendered
 *   stats.bin     — the results' numeric arrays, back to back
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { PhyloseqData, ReportConfig, DifferentialAbundanceRun } from '$lib/types.js';
import { STATS_VERSION, encodeValue, decodeValue, type CacheEntry } from '$lib/resultCache.js';

/** File extension / suffix for a shared bundle. */
export const BUNDLE_EXT = 'binfire';
const MANIFEST = 'manifest.json';
const REPORT = 'report.json';
const DATA = 'data.json';
const OTU = 'otu.bin';
const STATS = 'stats.json';
const STATS_BIN = 'stats.bin';

export interface BundleManifest {
  format: 'binfire-bundle';
  version: number;
  createdAt: string;
  /** Original source filename, for display after import. */
  fileName: string | null;
}

/** Computed results saved alongside the report, so opening it recomputes nothing. */
export interface BundleStats {
  /** Committed inputs of manually rendered blocks; these reopen as rendered. */
  appliedInputs: Record<string, string>;
  daResults: Record<string, DifferentialAbundanceRun>;
  results: CacheEntry[];
}

export interface BinfireBundle {
  data: PhyloseqData;
  config: ReportConfig;
  fileName: string | null;
  /** Null when saved without statistics, or with ones this version cannot use. */
  stats: BundleStats | null;
}

function packStats(stats: BundleStats): Record<string, Uint8Array> {
  const arrays: Float64Array[] = [];
  // Blocks showing the same result share one copy.
  const values = new Map<string, unknown>();
  for (const r of stats.results) if (!values.has(r.key)) values.set(r.key, r.value);
  const keys = [...values.keys()];
  const body = encodeValue({
    appliedInputs: stats.appliedInputs,
    daResults: stats.daResults,
    values: keys.map(key => ({ key, value: values.get(key) })),
    slots: stats.results.map(r => ({ owner: r.owner, slot: r.slot, value: keys.indexOf(r.key) }))
  }, arrays) as object;

  const all = new Float64Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) { all.set(a, at); at += a.length; }
  const json = { version: STATS_VERSION, arrayLengths: arrays.map(a => a.length), body };
  return { [STATS]: strToU8(JSON.stringify(json)), [STATS_BIN]: new Uint8Array(all.buffer) };
}

/** Saved statistics are optional: anything unreadable or outdated is ignored and recomputed. */
function unpackStats(files: Record<string, Uint8Array>): BundleStats | null {
  if (!files[STATS] || !files[STATS_BIN]) return null;
  try {
    const json = JSON.parse(strFromU8(files[STATS])) as { version: number; arrayLengths: number[]; body: unknown };
    // Version 4 differs only in the Aitchison distance, so its other results are still right.
    if (json.version !== STATS_VERSION && json.version !== 4) return null;
    const all = new Float64Array(files[STATS_BIN].slice().buffer);
    if (all.length !== json.arrayLengths.reduce((n, x) => n + x, 0)) return null;
    let at = 0;
    const arrays = json.arrayLengths.map(n => all.slice(at, (at += n)));
    const body = decodeValue(json.body, arrays) as Omit<BundleStats, 'results'> & {
      values: { key: string; value: unknown }[];
      slots: { owner: string; slot: string; value: number }[];
    };
    return {
      appliedInputs: body.appliedInputs,
      daResults: body.daResults,
      results: body.slots.map(s => ({ owner: s.owner, slot: s.slot, ...body.values[s.value] }))
        .filter(r => json.version === STATS_VERSION || !r.key.includes('aitchison'))
    };
  } catch {
    return null;
  }
}

/** Pack a dataset + report config into a single compressed .binfire (zip) blob. */
export function packBundle(
  data: PhyloseqData,
  config: ReportConfig,
  fileName: string | null,
  stats: BundleStats | null = null
): Uint8Array {
  const { otuMatrix, ...meta } = data;
  const otuBytes = new Uint8Array(otuMatrix.buffer, otuMatrix.byteOffset, otuMatrix.byteLength);
  const manifest: BundleManifest = {
    format: 'binfire-bundle',
    version: 1,
    createdAt: new Date().toISOString(),
    fileName
  };
  return zipSync(
    {
      [MANIFEST]: strToU8(JSON.stringify(manifest)),
      [REPORT]: strToU8(JSON.stringify(config)),
      [DATA]: strToU8(JSON.stringify(meta)),
      // Copy the matrix bytes so the zip owns a standalone buffer.
      [OTU]: otuBytes.slice(),
      ...(stats ? packStats(stats) : {})
    },
    { level: 6 }
  );
}

/** Read a .binfire (zip) blob back into a dataset + report config. */
export function unpackBundle(bytes: Uint8Array): BinfireBundle {
  const files = unzipSync(bytes);

  const manifestRaw = files[MANIFEST];
  if (!manifestRaw) throw new Error('Not a binfire bundle (missing manifest).');
  const manifest = JSON.parse(strFromU8(manifestRaw)) as BundleManifest;
  if (manifest.format !== 'binfire-bundle') throw new Error('Unrecognized bundle format.');

  const reportRaw = files[REPORT];
  const dataRaw = files[DATA];
  const otuRaw = files[OTU];
  if (!reportRaw || !dataRaw || !otuRaw) throw new Error('Bundle is incomplete.');

  const config = JSON.parse(strFromU8(reportRaw)) as ReportConfig;
  const meta = JSON.parse(strFromU8(dataRaw)) as Omit<PhyloseqData, 'otuMatrix'>;

  // Copy into a fresh, 8-byte-aligned buffer before viewing as Float64Array.
  const copy = otuRaw.slice();
  const otuMatrix = new Float64Array(copy.buffer);

  return { data: { ...meta, otuMatrix }, config, fileName: manifest.fileName, stats: unpackStats(files) };
}

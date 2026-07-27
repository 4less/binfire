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
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { PhyloseqData, ReportConfig } from '$lib/types.js';

/** File extension / suffix for a shared bundle. */
export const BUNDLE_EXT = 'binfire';
const MANIFEST = 'manifest.json';
const REPORT = 'report.json';
const DATA = 'data.json';
const OTU = 'otu.bin';

export interface BundleManifest {
  format: 'binfire-bundle';
  version: number;
  createdAt: string;
  /** Original source filename, for display after import. */
  fileName: string | null;
}

export interface BinfireBundle {
  data: PhyloseqData;
  config: ReportConfig;
  fileName: string | null;
}

/** Pack a dataset + report config into a single compressed .binfire (zip) blob. */
export function packBundle(data: PhyloseqData, config: ReportConfig, fileName: string | null): Uint8Array {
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
      [OTU]: otuBytes.slice()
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

  return { data: { ...meta, otuMatrix }, config, fileName: manifest.fileName };
}

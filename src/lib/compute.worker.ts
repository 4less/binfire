/**
 * Off-main-thread compute worker.
 *
 * Holds a copy of the parsed dataset and runs the expensive beta-diversity
 * pipeline (distance matrix O(n²·taxa) + PCoA) so the UI stays responsive.
 * Plain TypeScript — no WASM threads needed; a dedicated Worker is enough.
 */
import type { PhyloseqData, BetaParams, SavedFilter, RankLevel } from './types.js';
import { deriveView, computeDistanceMatrix, computePCoA, computeDifferentialAbundance } from './computations.js';

interface ViewSpec {
  sampleFilter: SavedFilter | null;
  taxonFilter: SavedFilter | null;
  rankLevel: RankLevel;
}

type InMsg =
  | { type: 'setData'; id: number; data: PhyloseqData }
  | { type: 'beta'; id: number; viewSpec: ViewSpec; betaParams: BetaParams }
  | { type: 'diff'; id: number; viewSpec: ViewSpec; groupBy: string };

let dataset: PhyloseqData | null = null;

self.onmessage = (e: MessageEvent<InMsg>) => {
  const msg = e.data;

  if (msg.type === 'setData') {
    dataset = msg.data;
    (self as unknown as Worker).postMessage({ id: msg.id, ok: true });
    return;
  }

  if (msg.type === 'beta') {
    try {
      if (!dataset) {
        (self as unknown as Worker).postMessage({ id: msg.id, result: null });
        return;
      }
      const view = deriveView(dataset, msg.viewSpec);
      if (view.nSamples < 3) {
        (self as unknown as Worker).postMessage({ id: msg.id, result: null });
        return;
      }
      const dist = computeDistanceMatrix(view, msg.betaParams);
      const pcoa = computePCoA(dist, msg.betaParams.nAxes);
      const result = {
        sampleNames: view.sampleNames,
        n: dist.n,
        distanceValues: dist.values,
        coordinates: pcoa.coordinates,
        nAxes: pcoa.nAxes,
        varianceExplained: pcoa.varianceExplained
      };
      // Transfer the large typed arrays to avoid a copy back.
      (self as unknown as Worker).postMessage(
        { id: msg.id, result },
        [dist.values.buffer, pcoa.coordinates.buffer]
      );
    } catch (err) {
      (self as unknown as Worker).postMessage({ id: msg.id, error: String(err) });
    }
  }

  if (msg.type === 'diff') {
    try {
      if (!dataset) {
        (self as unknown as Worker).postMessage({ id: msg.id, result: null });
        return;
      }
      const view = deriveView(dataset, msg.viewSpec);
      const result = computeDifferentialAbundance(view, msg.groupBy);
      (self as unknown as Worker).postMessage({ id: msg.id, result });
    } catch (err) {
      (self as unknown as Worker).postMessage({ id: msg.id, error: String(err) });
    }
  }
};

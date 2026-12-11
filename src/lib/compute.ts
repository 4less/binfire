/**
 * Main-thread handle to the compute worker — a small promise-based RPC.
 *
 * The dataset is sent to the worker once per upload and cached there, so each
 * beta request only ships the (small) spec and gets typed-array results back.
 */
import type { SampleMetadata, PhyloseqData, BetaParams, SavedFilter, RankLevel, DistanceMatrix, PCoAResult, DifferentialAbundance, PermanovaResult, SimperResult } from './types.js';
import type { BarplotResult, BarplotOptions } from './computations.js';

interface ViewSpec {
  sampleFilter: SavedFilter | null;
  taxonFilter: SavedFilter | null;
  rankLevel: RankLevel;
}

interface BetaWorkerResult {
  sampleNames: string[];
  n: number;
  distanceValues: Float64Array;
  coordinates: Float64Array;
  nAxes: number;
  varianceExplained: number[];
  permanova: PermanovaResult;
}

export interface BetaResult {
  distanceMatrix: DistanceMatrix;
  pcoaResult: PCoAResult;
  /** Per-metadata-variable PERMANOVA on the same distance matrix. */
  permanova: PermanovaResult;
}

class ComputeService {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (value: unknown) => void>();
  private dataReady: Promise<void> | null = null;

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null; // SSR / unsupported
    if (!this.worker) {
      this.worker = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ id: number }>) => {
        const { id, ...rest } = e.data;
        const resolve = this.pending.get(id);
        if (resolve) {
          this.pending.delete(id);
          resolve(rest);
        }
      };
    }
    return this.worker;
  }

  private call<T>(payload: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
    const worker = this.ensureWorker();
    const id = ++this.seq;
    if (!worker) return Promise.resolve({} as T);
    return new Promise<T>((resolve) => {
      this.pending.set(id, resolve as (v: unknown) => void);
      worker.postMessage({ ...payload, id }, transfer);
    });
  }

  /** Send the dataset to the worker (copied via structured clone). Call once per upload. */
  setData(data: PhyloseqData): void {
    this.dataReady = this.call<{ ok: boolean }>({ type: 'setData', data }).then(() => undefined);
  }

  /** Replace only the sample metadata (after a value recode) — avoids re-sending the matrix. */
  setSampleData(sampleData: SampleMetadata[]): void {
    const ready = this.dataReady ?? Promise.resolve();
    this.dataReady = ready
      .then(() => this.call<{ ok: boolean }>({ type: 'setSampleData', sampleData }))
      .then(() => undefined);
  }

  /** Run the count-free differential-abundance test off the main thread. */
  async diff(viewSpec: ViewSpec, groupBy: string): Promise<DifferentialAbundance | null> {
    if (this.dataReady) await this.dataReady;
    const res = await this.call<{ result: DifferentialAbundance | null; error?: string }>({
      type: 'diff',
      viewSpec,
      groupBy
    });
    if (res.error) throw new Error(res.error);
    return res.result;
  }

  /** SIMPER: taxa contributions to the Bray-Curtis dissimilarity between two groups. */
  async simper(viewSpec: ViewSpec, betaParams: BetaParams, groupBy: string, groupA: string, groupB: string): Promise<SimperResult | null> {
    if (this.dataReady) await this.dataReady;
    const res = await this.call<{ result: SimperResult | null; error?: string }>({
      type: 'simper', viewSpec, betaParams, groupBy, groupA, groupB
    });
    if (res.error) throw new Error(res.error);
    return res.result ?? null;
  }

  /** Build the taxonomic-barplot series off the main thread. */
  async barplot(viewSpec: ViewSpec, options: BarplotOptions): Promise<BarplotResult | null> {
    if (this.dataReady) await this.dataReady;
    const res = await this.call<{ result: BarplotResult | null; error?: string }>({
      type: 'barplot',
      viewSpec,
      options
    });
    if (res.error) throw new Error(res.error);
    return res.result;
  }

  /** Taxa names ordered by total abundance (for the taxon / focus pickers). */
  async taxaList(viewSpec: ViewSpec): Promise<string[]> {
    if (this.dataReady) await this.dataReady;
    const res = await this.call<{ result: string[] | null; error?: string }>({
      type: 'taxaList',
      viewSpec
    });
    if (res.error) throw new Error(res.error);
    return res.result ?? [];
  }

  /** Compute distance matrix + PCoA off the main thread. Resolves null if < 3 samples. */
  async beta(viewSpec: ViewSpec, betaParams: BetaParams): Promise<BetaResult | null> {
    if (this.dataReady) await this.dataReady;
    const res = await this.call<{ result: BetaWorkerResult | null; error?: string }>({
      type: 'beta',
      viewSpec,
      betaParams
    });
    if (res.error) throw new Error(res.error);
    if (!res.result) return null;
    const r = res.result;
    return {
      distanceMatrix: { sampleNames: r.sampleNames, values: r.distanceValues, n: r.n },
      pcoaResult: {
        coordinates: r.coordinates,
        nSamples: r.n,
        nAxes: r.nAxes,
        varianceExplained: r.varianceExplained
      },
      permanova: r.permanova
    };
  }
}

export const compute = new ComputeService();

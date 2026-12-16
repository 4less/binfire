/**
 * Main-thread handle to the compute worker — a small promise-based RPC.
 *
 * The dataset is sent to the worker once per upload and cached there, so each
 * beta request only ships the (small) spec and gets typed-array results back.
 */
import type { DAOptions, SampleMetadata, PhyloseqData, BetaParams, SavedFilter, RankLevel, DistanceMatrix, PCoAResult, DifferentialAbundance, PermanovaResult, SimperResult } from './types.js';
import type { BarplotResult, BarplotOptions } from './computations.js';
import { ResultCache, HEATMAP_MAX_SAMPLES, type CacheEntry } from './resultCache.js';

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
  /** Results the report currently shows; saved with the session on request. */
  private cache = new ResultCache();
  /** Cacheable requests still running. */
  private running = 0;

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

  // ─── Result cache ───────────────────────────────────────────────────────────

  /**
   * Answer a block's request from the cache, or run it and remember the result.
   * `owner` is the block id; without one the request is never cached.
   */
  private async cached<T>(owner: string | undefined, slot: string, request: unknown[], run: () => Promise<T>): Promise<T> {
    if (!owner) return run();
    const key = JSON.stringify(request);
    const epoch = this.cache.epoch;
    const hit = this.cache.find(key);
    if (hit) {
      this.cache.set({ owner, slot, key, value: hit.value });
      return hit.value as T;
    }
    this.running++;
    try {
      const value = await run();
      if (this.cache.epoch === epoch) this.cache.set({ owner, slot, key, value });
      return value;
    } finally {
      this.running--;
    }
  }

  /** Same as `cached` for statistics computed on the main thread. */
  cachedSync<T>(owner: string, slot: string, request: unknown[], run: () => T): T {
    const key = JSON.stringify([slot, ...request]);
    const hit = this.cache.find(key);
    const value = hit ? (hit.value as T) : run();
    this.cache.set({ owner, slot, key, value });
    return value;
  }

  /** True while statistics that could be saved are still being computed. */
  get isBusy(): boolean {
    return this.running > 0;
  }

  /** Results of the given blocks, ready to save. */
  exportResults(owners: Set<string>): CacheEntry[] {
    return this.cache.list().filter(e => owners.has(e.owner)).map(e => {
      const beta = e.slot === 'beta' ? (e.value as BetaResult | null) : null;
      if (!beta || beta.distanceMatrix.n <= HEATMAP_MAX_SAMPLES) return e;
      // Only the heatmap reads the n × n matrix, and it is not drawn for this many samples.
      return { ...e, value: { ...beta, distanceMatrix: { ...beta.distanceMatrix, values: new Float64Array(0) } } };
    });
  }

  /** Restore saved results. Call after `setData`, which clears the cache. */
  importResults(entries: CacheEntry[]): void {
    for (const e of entries) this.cache.set(e);
  }

  /** Drop the results of one block, or of all blocks. */
  forgetResults(owner?: string): void {
    if (owner === undefined) this.cache.clear();
    else this.cache.drop(owner);
  }

  /** Send the dataset to the worker (copied via structured clone). Call once per upload. */
  setData(data: PhyloseqData): void {
    this.cache.clear();
    this.dataReady = this.call<{ ok: boolean }>({ type: 'setData', data }).then(() => undefined);
  }

  /** Replace only the sample metadata (after a value recode) — avoids re-sending the matrix. */
  setSampleData(sampleData: SampleMetadata[]): void {
    this.cache.clear();
    const ready = this.dataReady ?? Promise.resolve();
    this.dataReady = ready
      .then(() => this.call<{ ok: boolean }>({ type: 'setSampleData', sampleData }))
      .then(() => undefined);
  }

  /** Run the differential-abundance methods off the main thread; one result per method. */
  diff(viewSpec: ViewSpec, options: DAOptions, owner?: string): Promise<DifferentialAbundance[] | null> {
    return this.cached(owner, 'diff', ['diff', viewSpec, options], async () => {
      if (this.dataReady) await this.dataReady;
      const res = await this.call<{ result: DifferentialAbundance[] | null; error?: string }>({
        type: 'diff',
        viewSpec,
        options
      });
      if (res.error) throw new Error(res.error);
      return res.result;
    });
  }

  /** SIMPER: taxa contributions to the Bray-Curtis dissimilarity between two groups. */
  simper(viewSpec: ViewSpec, betaParams: BetaParams, groupBy: string, groupA: string, groupB: string, owner?: string): Promise<SimperResult | null> {
    // Every pair viewed under the current settings is kept; pairs of earlier settings are dropped.
    const context = JSON.stringify([viewSpec, betaParams.normalization, groupBy]);
    if (owner) this.cache.drop(owner, e => e.slot.startsWith('simper') && JSON.parse(e.key)[1] !== context);
    return this.cached(owner, `simper${JSON.stringify([groupA, groupB])}`, ['simper', context, groupA, groupB], async () => {
      if (this.dataReady) await this.dataReady;
      const res = await this.call<{ result: SimperResult | null; error?: string }>({
        type: 'simper', viewSpec, betaParams, groupBy, groupA, groupB
      });
      if (res.error) throw new Error(res.error);
      return res.result ?? null;
    });
  }

  /** Build the taxonomic-barplot series off the main thread. */
  barplot(viewSpec: ViewSpec, options: BarplotOptions, owner?: string): Promise<BarplotResult | null> {
    return this.cached(owner, 'barplot', ['barplot', viewSpec, options], async () => {
      if (this.dataReady) await this.dataReady;
      const res = await this.call<{ result: BarplotResult | null; error?: string }>({
        type: 'barplot',
        viewSpec,
        options
      });
      if (res.error) throw new Error(res.error);
      return res.result;
    });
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
  beta(viewSpec: ViewSpec, betaParams: BetaParams, owner?: string): Promise<BetaResult | null> {
    // The colour-by variable only affects drawing, so it is not part of the request key.
    const { colorBy: _, ...statParams } = betaParams;
    return this.cached(owner, 'beta', ['beta', viewSpec, statParams], () => this.runBeta(viewSpec, betaParams));
  }

  private async runBeta(viewSpec: ViewSpec, betaParams: BetaParams): Promise<BetaResult | null> {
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

/**
 * Main-thread handle to the compute workers — a small promise-based RPC.
 *
 * The dataset is sent to the workers once per upload and cached there, so each
 * beta request only ships the (small) spec and gets typed-array results back.
 */
import type { AlphaDiversityResult, AlphaParams, SampleQCMetrics, TaxonScale, DAOptions, SampleMetadata, PhyloseqData, BetaParams, SavedFilter, RankLevel, DistanceMatrix, PCoAResult, DifferentialAbundance, PermanovaResult, SimperResult, DbrdaResult, EnvfitResult, AssociationsResult } from './types.js';
import { type BarplotResult, type BarplotOptions } from './computations.js';
import type { SampleFeatures, TaxonValues } from './sampleFeatures.js';
import type { ScreenOptions, VariableScreenResult } from './types.js';
import { ResultCache, HEATMAP_MAX_SAMPLES, type CacheEntry } from './resultCache.js';

export interface ViewSpec {
  sampleFilter: SavedFilter | null;
  taxonFilter: SavedFilter | null;
  rankLevel: RankLevel;
}

export interface OrdinationResult {
  /** Without its values when there are too many samples for the heatmap, the only view that shows them. */
  distanceMatrix: DistanceMatrix;
  pcoaResult: PCoAResult;
}

/**
 * Three workers: `slow` runs the statistics that can take many seconds (PERMANOVA,
 * SIMPER, differential abundance) and `ordination` distances and PCoA, so that
 * plots never wait for statistics they do not show.
 */
type Lane = 'fast' | 'ordination' | 'slow';

/** Distance matrices kept for reuse; each has samples × samples values. */
const DISTANCES_MAX = 3;

/** Results that depend on metadata only through the sample filter survive a metadata change. */
const METADATA_FREE = new Set(['ordination', 'qc', 'alpha', 'taxa']);

/** Message of the error a stopped screen ends with. */
export const STOPPED = 'stopped';

/** A statistic that an analysis runs and blocks read. */
export type StatRequest =
  | { type: 'ordination'; viewSpec: ViewSpec; params: DistanceParams & { nAxes: number; covariates?: string[] } }
  | { type: 'permanova'; viewSpec: ViewSpec; params: DistanceParams & { covariates?: string[]; variables?: string[] } }
  | { type: 'screen'; viewSpec: ViewSpec; options: ScreenOptions }
  | { type: 'associations'; viewSpec: ViewSpec; variables: string[] }
  | { type: 'dbrda'; viewSpec: ViewSpec; params: DbrdaParams }
  | { type: 'envfit'; viewSpec: ViewSpec; params: EnvfitParams };

/** A running variable screen and the blocks waiting for it. */
interface ScreenJob {
  owners: Map<string, (progress: string) => void>;
  stop: () => void;
}

type DistanceParams = Pick<BetaParams, 'distanceMetric' | 'normalization'>;
type EnvfitParams = DistanceParams & { nAxes: number; covariates?: string[]; variables?: string[] };
type DbrdaParams = DistanceParams & { nAxes: number; constraints: string[]; covariates: string[] };

/** A dbRDA as blocks draw it: with the sample names its positions refer to. */
export interface DbrdaOrdination extends DbrdaResult {
  sampleNames: string[];
}

const permanovaRequest = (viewSpec: ViewSpec, p: DistanceParams & { covariates?: string[]; variables?: string[] }): unknown[] =>
  ['permanova', viewSpec, p.distanceMetric, p.normalization, p.covariates ?? [], ...(p.variables ? [p.variables] : [])];

const envfitRequest = (viewSpec: ViewSpec, p: EnvfitParams): unknown[] =>
  ['envfit', ...ordinationRequest(viewSpec, p).slice(1), ...(p.variables ? [{ variables: p.variables }] : [])];

const dbrdaRequest = (viewSpec: ViewSpec, p: DbrdaParams): unknown[] =>
  ['dbrda', viewSpec, p.distanceMetric, p.normalization, p.nAxes, p.constraints, p.covariates];

function ordinationRequest(viewSpec: ViewSpec, p: DistanceParams & { nAxes: number; covariates?: string[] }): unknown[] {
  const covariates = p.covariates ?? [];
  return ['ordination', viewSpec, p.distanceMetric, p.normalization, p.nAxes, ...(covariates.length > 0 ? [covariates] : [])];
}

/** Identifies the result of a statistic in the cache. */
export function statKey(r: StatRequest): string {
  return JSON.stringify(r.type === 'screen' ? ['screen', r.viewSpec, r.options]
    : r.type === 'associations' ? ['associations', r.viewSpec, r.variables]
    : r.type === 'permanova' ? permanovaRequest(r.viewSpec, r.params)
    : r.type === 'dbrda' ? dbrdaRequest(r.viewSpec, r.params)
    : r.type === 'envfit' ? envfitRequest(r.viewSpec, r.params)
    : ordinationRequest(r.viewSpec, r.params));
}

class ComputeService {
  private workers: Partial<Record<Lane, Worker>> = {};
  private seq = 0;
  private pending = new Map<number, { lane: Lane; resolve: (value: unknown) => void }>();
  private dataReady: Promise<void> | null = null;
  /** Results the report currently shows; saved with the session on request. */
  private cache = new ResultCache();
  /** Cacheable requests still running, so that an identical one waits for the same result. */
  private inFlight = new Map<string, Promise<unknown>>();
  /** Number of unanswered requests per block. */
  private busy = new Map<string, number>();
  /** The dataset as sent to the workers. */
  private data: PhyloseqData | null = null;
  private screens = new Map<string, ScreenJob>();
  private distances = new Map<string, Promise<DistanceMatrix | null>>();
  /** Called when results were added or dropped. */
  onChange: () => void = () => {};

  /** Whether the result of a statistic is available. */
  has(r: StatRequest): boolean {
    return this.cache.find(statKey(r)) !== undefined;
  }

  /** The result of a statistic that was already calculated; null otherwise. Never calculates. */
  peek<T>(r: StatRequest): T | null {
    return (this.cache.find(statKey(r))?.value as T | undefined) ?? null;
  }

  /** Calculate a statistic for an analysis. Its result stays until `keepRuns` drops it. */
  run(r: StatRequest, analysisId: string, onProgress: (progress: string) => void): Promise<unknown> {
    const owner = `${analysisId}:${statKey(r)}`;
    if (r.type === 'screen') return this.screen(r.viewSpec, r.options, owner, onProgress);
    if (r.type === 'associations') return this.associations(r.viewSpec, r.variables, owner);
    if (r.type === 'dbrda') return this.dbrda(r.viewSpec, r.params, owner);
    if (r.type === 'envfit') return this.envfit(r.viewSpec, r.params, owner);
    return r.type === 'permanova' ? this.permanova(r.viewSpec, r.params, owner) : this.ordination(r.viewSpec, r.params, owner);
  }

  /**
   * Stop what an analysis is calculating, at once. A variable screen has a worker of its own; every
   * other statistic runs on the shared workers for heavy work, which are ended and started again.
   * Whatever else was running on them ends as stopped too.
   */
  stopRun(r: StatRequest | null, analysisId: string): void {
    if (r?.type === 'screen') this.stopScreen(`${analysisId}:${statKey(r)}`);
    else this.stopHeavy();
  }

  /** End the workers for heavy statistics in the middle of their work and replace them. */
  private stopHeavy(): void {
    const lanes: Lane[] = ['ordination', 'slow'];
    for (const lane of lanes) {
      // Its helpers for several cores end with it.
      this.workers[lane]?.terminate();
      this.workers[lane] = undefined;
    }
    for (const [id, waiting] of [...this.pending]) {
      if (!lanes.includes(waiting.lane)) continue;
      this.pending.delete(id);
      waiting.resolve({ error: STOPPED });
    }
    // The new workers need the dataset before the next request.
    if (this.data) {
      const data = this.data;
      const ready = this.dataReady ?? Promise.resolve();
      this.dataReady = ready.then(() => Promise.all(lanes.map(lane => this.call(lane, { type: 'setData', data })))).then(() => undefined);
    }
  }

  /** Of the results an analysis calculated, keep only those for `requests`. */
  keepRuns(analysisId: string, requests: StatRequest[]): void {
    const keys = new Set(requests.map(statKey));
    this.cache.dropWhere(e => e.owner.startsWith(`${analysisId}:`) && !keys.has(e.key));
  }

  /** Most CPU threads the statistics may use at once; 0 = automatic. Kept per browser, not in the report. */
  threads = typeof localStorage === 'undefined' ? 0 : Math.max(0, Number(localStorage.getItem('binfire-threads')) || 0);

  /** What "automatic" comes to on this machine: all cores but two, at most 8. */
  get automaticThreads(): number {
    return Math.max(1, Math.min(8, (typeof navigator === 'undefined' ? 4 : navigator.hardwareConcurrency || 4) - 2));
  }

  /** Applies from the next run on. */
  setThreads(threads: number): void {
    this.threads = Math.max(0, Math.floor(threads) || 0);
    if (typeof localStorage !== 'undefined') localStorage.setItem('binfire-threads', String(this.threads));
    for (const worker of Object.values(this.workers)) worker?.postMessage({ type: 'threads', id: 0, threads: this.threads });
  }

  private ensureWorker(lane: Lane): Worker | null {
    if (typeof Worker === 'undefined') return null; // SSR / unsupported
    let worker = this.workers[lane];
    if (!worker) {
      worker = this.workers[lane] = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
      worker.postMessage({ type: 'threads', id: 0, threads: this.threads });
      worker.onmessage = (e: MessageEvent<{ id: number }>) => {
        const { id, ...rest } = e.data;
        const waiting = this.pending.get(id);
        if (waiting) {
          this.pending.delete(id);
          waiting.resolve(rest);
        }
      };
    }
    return worker;
  }

  private call<T>(lane: Lane, payload: Record<string, unknown>): Promise<T> {
    const worker = this.ensureWorker(lane);
    const id = ++this.seq;
    if (!worker) return Promise.resolve({} as T);
    return new Promise<T>((resolve) => {
      this.pending.set(id, { lane, resolve: resolve as (v: unknown) => void });
      worker.postMessage({ ...payload, id });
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
    this.busy.set(owner, (this.busy.get(owner) ?? 0) + 1);
    try {
      return await this.share(owner, slot, key, epoch, run);
    } finally {
      this.busy.set(owner, this.busy.get(owner)! - 1);
    }
  }

  /** Run a request, or wait for an identical one that is already running. */
  private async share<T>(owner: string, slot: string, key: string, epoch: number, run: () => Promise<T>): Promise<T> {
    const flight = `${epoch}|${key}`;
    let promise = this.inFlight.get(flight) as Promise<T> | undefined;
    if (!promise) {
      promise = run().finally(() => this.inFlight.delete(flight));
      this.inFlight.set(flight, promise);
    }
    const value = await promise;
    if (this.cache.epoch === epoch) { this.cache.set({ owner, slot, key, value }); this.onChange(); }
    return value;
  }

  /** Ask a worker, once it has the dataset. */
  private async ask<T>(lane: Lane, payload: Record<string, unknown>): Promise<T> {
    if (this.dataReady) await this.dataReady;
    const res = await this.call<{ result: T; error?: string }>(lane, payload);
    if (res.error) throw new Error(res.error);
    return res.result;
  }

  private fast<T>(payload: Record<string, unknown>): Promise<T> {
    return this.ask('fast', payload);
  }

  /** True while statistics that could be saved are still being computed. */
  get isBusy(): boolean {
    return this.inFlight.size > 0;
  }

  /** True while a block waits for a result. */
  isBusyFor(owner: string): boolean {
    return (this.busy.get(owner) ?? 0) > 0;
  }

  /** Results of the given blocks and analyses, ready to save. */
  exportResults(owners: Set<string>): CacheEntry[] {
    return this.cache.list().filter(e => owners.has(e.owner) || owners.has(e.owner.slice(0, e.owner.indexOf(':'))));
  }

  /** Restore saved results. Call after `setData`, which clears the cache. */
  importResults(entries: CacheEntry[]): void {
    for (const e of entries) {
      if (e.slot !== 'beta') { this.cache.set(e); continue; }
      // Files from before PCoA and PERMANOVA were separate. Their axis percentages were relative
      // to the first three axes only, so the PCoA is computed again and only the tests are kept.
      const [, viewSpec, p] = JSON.parse(e.key) as [string, ViewSpec, BetaParams];
      const value = (e.value as { permanova: PermanovaResult } | null)?.permanova;
      if (value) this.cache.set({ owner: e.owner, slot: 'permanova', key: JSON.stringify(permanovaRequest(viewSpec, p)), value });
    }
    this.onChange();
  }

  /** Drop the results of one block, or of all blocks. */
  forgetResults(owner?: string): void {
    if (owner === undefined) { this.cache.clear(); this.stopAllScreens(); }
    else { this.cache.drop(owner); this.stopScreen(owner); }
    this.onChange();
  }

  /** Send a message that all workers need. */
  private broadcast(payload: Record<string, unknown>): Promise<void> {
    return Promise.all([this.call('fast', payload), this.call('ordination', payload), this.call('slow', payload)]).then(() => undefined);
  }

  /** Send the dataset to the workers. Call once per upload. */
  setData(data: PhyloseqData): void {
    this.cache.clear();
    this.distances.clear();
    this.stopAllScreens();
    let otuMatrix = data.otuMatrix;
    // Where the browser allows it, all workers read one copy of the matrix.
    if (typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated) {
      otuMatrix = new Float64Array(new SharedArrayBuffer(data.otuMatrix.byteLength));
      otuMatrix.set(data.otuMatrix);
    }
    this.data = { ...data, otuMatrix };
    this.dataReady = this.broadcast({ type: 'setData', data: this.data });
    this.onChange();
  }

  /** Replace only the sample metadata (after a value recode) — avoids re-sending the matrix. */
  setSampleData(sampleData: SampleMetadata[]): void {
    this.cache.clear(e => {
      if (!METADATA_FREE.has(e.slot)) return false;
      const request = JSON.parse(e.key) as [string, ViewSpec, ...unknown[]];
      // An adjusted PCoA (it lists its covariates last) depends on their values.
      return request[1].sampleFilter === null && !(e.slot === 'ordination' && request.length > 5);
    });
    for (const key of [...this.distances.keys()]) {
      if ((JSON.parse(key)[0] as ViewSpec).sampleFilter !== null) this.distances.delete(key);
    }
    this.stopAllScreens();
    if (this.data) this.data = { ...this.data, sampleData };
    const ready = this.dataReady ?? Promise.resolve();
    this.dataReady = ready.then(() => this.broadcast({ type: 'setSampleData', sampleData }));
    this.onChange();
  }

  /**
   * New metadata in which only `changed` columns differ from before (sample sets): the workers get
   * it, and only the results that name one of these columns are forgotten. Everything else stays.
   */
  updateSampleColumns(sampleData: SampleMetadata[], changed: string[]): void {
    this.forgetColumns(changed);
    if (this.data) this.data = { ...this.data, sampleData };
    const ready = this.dataReady ?? Promise.resolve();
    this.dataReady = ready.then(() => this.broadcast({ type: 'setSampleData', sampleData }));
    this.onChange();
  }

  /** The same for the taxonomy table, in which only `changed` columns differ (taxon sets). */
  updateTaxonomyColumns(taxonomy: PhyloseqData['taxonomy'], changed: string[]): void {
    this.forgetColumns(changed);
    if (this.data) this.data = { ...this.data, taxonomy };
    const ready = this.dataReady ?? Promise.resolve();
    this.dataReady = ready.then(() => this.broadcast({ type: 'setTaxonomy', taxonomy }));
    this.onChange();
  }

  /** Forget the results whose request names one of the columns. */
  private forgetColumns(changed: string[]): void {
    const names = changed.map(c => JSON.stringify(c));
    const touches = (key: string) => names.some(n => key.includes(n));
    this.cache.forget(e => touches(e.key));
    for (const key of [...this.distances.keys()]) if (touches(key)) this.distances.delete(key);
  }

  /** Run the differential-abundance methods off the main thread; one result per method. */
  diff(viewSpec: ViewSpec, options: DAOptions): Promise<DifferentialAbundance[] | null> {
    return this.ask('slow', { type: 'diff', viewSpec, options });
  }

  /**
   * Screen all metadata variables. This can take minutes, so each run gets a
   * worker of its own: nothing else waits for it, and it can be stopped.
   * Rejects with {@link STOPPED} when that happens.
   */
  screen(viewSpec: ViewSpec, options: ScreenOptions, owner: string, onProgress: (progress: string) => void): Promise<VariableScreenResult | null> {
    const request = ['screen', viewSpec, options];
    const key = JSON.stringify(request);
    this.stopScreen(owner, key);
    this.screens.get(key)?.owners.set(owner, onProgress);
    return this.cached(owner, 'screen', request, () => new Promise((resolve, reject) => {
      let worker: Worker | null = null;
      let ended = false;
      const end = () => { ended = true; worker?.terminate(); if (this.screens.get(key) === job) this.screens.delete(key); };
      const fail = (e: unknown) => { end(); reject(e instanceof Error ? e : new Error(String(e))); };
      const job: ScreenJob = { owners: new Map([[owner, onProgress]]), stop: () => { end(); reject(new Error(STOPPED)); } };
      this.screens.set(key, job);
      onProgress('Computing distances');
      this.getDistances(viewSpec, options).then(dist => {
        if (ended) return;
        if (!dist || dist.n < 5) { end(); resolve(null); return; }
        worker = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<{ id: number; progress?: string; error?: string; result?: VariableScreenResult | null }>) => {
          if (e.data.id !== 2) return;
          if (e.data.progress !== undefined) { for (const report of job.owners.values()) report(e.data.progress); return; }
          end();
          if (e.data.error) reject(new Error(e.data.error));
          else resolve(e.data.result ?? null);
        };
        worker.onerror = e => fail(e.message || 'the worker failed');
        worker.postMessage({ type: 'threads', id: 0, threads: this.threads });
        worker.postMessage({ type: 'setData', id: 1, data: this.data });
        worker.postMessage({ type: 'screen', id: 2, viewSpec, dist, options });
      }).catch(fail);
    }));
  }

  /** A block no longer needs its screen (other than `except`); stops it unless another block waits for it. */
  stopScreen(owner: string, except?: string): void {
    for (const [key, job] of [...this.screens]) {
      if (key !== except && job.owners.delete(owner) && job.owners.size === 0) job.stop();
    }
  }

  private stopAllScreens(): void {
    for (const job of [...this.screens.values()]) job.stop();
  }

  /** SIMPER: taxa contributions to the Bray-Curtis dissimilarity between two groups. */
  simper(viewSpec: ViewSpec, betaParams: BetaParams, groupBy: string, groupA: string, groupB: string, owner?: string, cut?: number): Promise<SimperResult | null> {
    // Every pair viewed under the current settings is kept; pairs of earlier settings are dropped.
    const context = JSON.stringify([viewSpec, betaParams.normalization, groupBy]);
    if (owner) this.cache.drop(owner, e => e.slot.startsWith('simper') && JSON.parse(e.key)[1] !== context);
    return this.cached(owner, `simper${JSON.stringify([groupA, groupB])}`, ['simper-w', context, groupA, groupB, cut ?? null], async () => {
      if (this.dataReady) await this.dataReady;
      const res = await this.call<{ result: SimperResult | null; error?: string }>('slow', {
        type: 'simper', viewSpec, betaParams, groupBy, groupA, groupB, cut
      });
      if (res.error) throw new Error(res.error);
      return res.result ?? null;
    });
  }

  /** Build the taxonomic-barplot series off the main thread. */
  barplot(viewSpec: ViewSpec, options: BarplotOptions, owner?: string): Promise<BarplotResult | null> {
    return this.cached(owner, 'barplot', ['barplot', viewSpec, options], () => this.fast({ type: 'barplot', viewSpec, options }));
  }

  /** Read depth and richness per sample. */
  qc(viewSpec: ViewSpec, owner?: string): Promise<SampleQCMetrics[]> {
    return this.cached(owner, 'qc', ['qc', viewSpec], () => this.fast({ type: 'qc', viewSpec }));
  }

  /** Alpha diversity per sample. */
  alpha(viewSpec: ViewSpec, params: AlphaParams, owner?: string): Promise<AlphaDiversityResult[]> {
    // Grouping only affects drawing, so it is not part of the request key.
    return this.cached(owner, 'alpha', ['alpha', viewSpec, params.metrics, params.normalization], () => this.fast({ type: 'alpha', viewSpec, params }));
  }

  /** Computed diversity / QC features per sample, for custom plots and data tables. */
  features(viewSpec: ViewSpec, owner?: string): Promise<SampleFeatures> {
    return this.cached(owner, 'features', ['features', viewSpec], () => this.fast({ type: 'features', viewSpec }));
  }

  /** Abundances of single taxa per sample. */
  taxa(viewSpec: ViewSpec, taxa: string[], scale: TaxonScale, owner?: string): Promise<TaxonValues[]> {
    if (taxa.length === 0) return Promise.resolve([]);
    return this.cached(owner, 'taxa', ['taxa', viewSpec, taxa, scale], () => this.fast({ type: 'taxa', viewSpec, taxa, scale }));
  }

  /** Taxa names ordered by total abundance (for the taxon / focus pickers). */
  async taxaList(viewSpec: ViewSpec): Promise<string[]> {
    return (await this.fast<string[] | null>({ type: 'taxaList', viewSpec })) ?? [];
  }

  /** Distances between samples, shared by everything that is computed from them. Null for fewer than 3 samples. */
  private getDistances(viewSpec: ViewSpec, p: DistanceParams): Promise<DistanceMatrix | null> {
    const key = JSON.stringify([viewSpec, p.distanceMetric, p.normalization]);
    let promise = this.distances.get(key);
    this.distances.delete(key);
    if (!promise) {
      promise = this.ask<DistanceMatrix | null>('ordination', { type: 'distances', viewSpec, distanceMetric: p.distanceMetric, normalization: p.normalization });
      promise.catch(() => this.distances.delete(key));
    }
    this.distances.set(key, promise);
    if (this.distances.size > DISTANCES_MAX) this.distances.delete(this.distances.keys().next().value!);
    return promise;
  }

  /** PCoA of the samples, optionally without the effect of some metadata columns. Resolves null if < 3 samples. */
  ordination(viewSpec: ViewSpec, p: DistanceParams & { nAxes: number; covariates?: string[] }, owner?: string): Promise<OrdinationResult | null> {
    const covariates = p.covariates ?? [];
    return this.cached(owner, 'ordination', ordinationRequest(viewSpec, p), async () => {
      const dist = await this.getDistances(viewSpec, p);
      if (!dist) return null;
      const pcoaResult = await this.ask<PCoAResult>('ordination', { type: 'pcoa', viewSpec, dist, nAxes: p.nAxes, covariates });
      const values = dist.n <= HEATMAP_MAX_SAMPLES ? dist.values.slice() : new Float64Array(0);
      return { distanceMatrix: { ...dist, values }, pcoaResult };
    });
  }

  /** Every pair of metadata variables tested against each other, and the variables clustered. */
  associations(viewSpec: ViewSpec, variables: string[], owner?: string): Promise<AssociationsResult | null> {
    return this.cached(owner, 'associations', ['associations', viewSpec, variables], () => this.ask('slow', { type: 'associations', viewSpec, variables }));
  }

  /** Ordination constrained by metadata variables, with its tests. Resolves null if < 3 samples. */
  dbrda(viewSpec: ViewSpec, p: DbrdaParams, owner?: string): Promise<DbrdaOrdination | null> {
    return this.cached(owner, 'dbrda', dbrdaRequest(viewSpec, p), async () => {
      const dist = await this.getDistances(viewSpec, p);
      if (!dist) return null;
      const result = await this.ask<DbrdaResult>('slow', { type: 'dbrda', viewSpec, dist, nAxes: p.nAxes, constraints: p.constraints, covariates: p.covariates });
      return { ...result, sampleNames: dist.sampleNames };
    });
  }

  /** Every metadata variable fitted onto the first two axes of the PCoA. Resolves null if < 3 samples. */
  envfit(viewSpec: ViewSpec, p: EnvfitParams, owner?: string): Promise<EnvfitResult | null> {
    return this.cached(owner, 'envfit', envfitRequest(viewSpec, p), async () => {
      // Not under this owner: the PCoA is only needed here, and a block that shows it asks for it itself.
      const ordination = await this.ordination(viewSpec, p);
      return ordination && this.ask<EnvfitResult>('slow', { type: 'envfit', viewSpec, pcoa: ordination.pcoaResult, variables: p.variables });
    });
  }

  /** PERMANOVA of every metadata variable. Resolves null if < 3 samples. */
  permanova(viewSpec: ViewSpec, p: DistanceParams & { covariates?: string[]; variables?: string[] }, owner?: string): Promise<PermanovaResult | null> {
    return this.cached(owner, 'permanova', permanovaRequest(viewSpec, p), async () => {
      const dist = await this.getDistances(viewSpec, p);
      return dist && this.ask<PermanovaResult>('slow', { type: 'permanova', viewSpec, dist, covariates: p.covariates ?? [], variables: p.variables });
    });
  }
}

export const compute = new ComputeService();

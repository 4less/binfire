/**
 * Global app state using Svelte 5 runes.
 * Single source of truth for parsed data, computed results, and UI params.
 */
import type {
  PhyloseqData,
  SampleQCMetrics,
  AlphaDiversityResult,
  DistanceMatrix,
  PCoAResult,
  ReportConfig,
  AlphaParams,
  BetaParams,
  AppStatus,
  ModuleConfig
} from './types.js';

import {
  computeSampleQC,
  computeAlphaDiversity,
  computeDistanceMatrix,
  computePCoA
} from './computations.js';

class AppStore {
  // ─── Status ───────────────────────────────────────────────────────────────
  status = $state<AppStatus>('idle');
  statusMessage = $state('Ready');
  webrReady = $state(false);

  // ─── Data ─────────────────────────────────────────────────────────────────
  phyloseqData = $state<PhyloseqData | null>(null);
  fileName = $state<string | null>(null);

  // ─── Computed results (cached) ────────────────────────────────────────────
  qcMetrics = $state<SampleQCMetrics[]>([]);
  alphaResults = $state<AlphaDiversityResult[]>([]);
  distanceMatrix = $state<DistanceMatrix | null>(null);
  pcoaResult = $state<PCoAResult | null>(null);

  // ─── Module configuration ─────────────────────────────────────────────────
  modules = $state<ModuleConfig[]>([
    { id: 'qc', label: 'Quality Check', icon: 'fact_check', enabled: true, order: 0 },
    { id: 'alpha', label: 'Alpha Diversity', icon: 'query_stats', enabled: true, order: 1 },
    { id: 'beta', label: 'Beta Diversity', icon: 'scatter_plot', enabled: true, order: 2 }
  ]);

  // ─── Analysis parameters ──────────────────────────────────────────────────
  alphaParams = $state<AlphaParams>({
    metrics: ['shannon', 'simpson', 'observed', 'chao1'],
    groupBy: null,
    normalization: 'rarefaction'
  });

  betaParams = $state<BetaParams>({
    distanceMetric: 'braycurtis',
    ordinationMethod: 'pcoa',
    colorBy: null,
    normalization: 'rarefaction',
    nAxes: 3
  });

  // ─── Derived ──────────────────────────────────────────────────────────────
  get hasData(): boolean {
    return this.phyloseqData !== null;
  }

  get sortedModules(): ModuleConfig[] {
    return [...this.modules].sort((a, b) => a.order - b.order);
  }

  get metadataColumns(): string[] {
    const data = this.phyloseqData;
    if (!data || data.sampleData.length === 0) return [];
    return Object.keys(data.sampleData[0]).filter(k => k !== 'sample_id');
  }

  // ─── Actions ──────────────────────────────────────────────────────────────

  setData(data: PhyloseqData, fileName: string) {
    this.phyloseqData = data;
    this.fileName = fileName;
    this.status = 'computing';
    this.statusMessage = 'Running computations...';

    // Run all computations synchronously (they're fast TypeScript)
    try {
      this.qcMetrics = computeSampleQC(data);
      this.alphaResults = computeAlphaDiversity(data, this.alphaParams);
      this.distanceMatrix = computeDistanceMatrix(data, this.betaParams);
      this.pcoaResult = this.distanceMatrix
        ? computePCoA(this.distanceMatrix, this.betaParams.nAxes)
        : null;
      this.status = 'ready';
      this.statusMessage = `Loaded ${data.nSamples} samples × ${data.nTaxa} taxa`;
    } catch (err) {
      this.status = 'error';
      this.statusMessage = `Computation error: ${err}`;
    }
  }

  recomputeAlpha() {
    if (!this.phyloseqData) return;
    this.alphaResults = computeAlphaDiversity(this.phyloseqData, this.alphaParams);
  }

  recomputeBeta() {
    if (!this.phyloseqData) return;
    this.distanceMatrix = computeDistanceMatrix(this.phyloseqData, this.betaParams);
    if (this.distanceMatrix) {
      this.pcoaResult = computePCoA(this.distanceMatrix, this.betaParams.nAxes);
    }
  }

  setAlphaParams(params: Partial<AlphaParams>) {
    this.alphaParams = { ...this.alphaParams, ...params };
    this.recomputeAlpha();
  }

  setBetaParams(params: Partial<BetaParams>) {
    this.betaParams = { ...this.betaParams, ...params };
    this.recomputeBeta();
  }

  toggleModule(id: ModuleConfig['id']) {
    const mod = this.modules.find(m => m.id === id);
    if (mod) mod.enabled = !mod.enabled;
  }

  setStatus(status: AppStatus, message: string) {
    this.status = status;
    this.statusMessage = message;
  }

  reset() {
    this.phyloseqData = null;
    this.fileName = null;
    this.qcMetrics = [];
    this.alphaResults = [];
    this.distanceMatrix = null;
    this.pcoaResult = null;
    this.status = this.webrReady ? 'idle' : 'loading_webr';
    this.statusMessage = this.webrReady ? 'Ready' : 'Loading WebR...';
  }

  /** Serialize config to URL-safe base64 */
  serializeConfig(): string {
    const config: ReportConfig = {
      modules: this.modules,
      alphaParams: this.alphaParams,
      betaParams: this.betaParams,
      version: 1
    };
    return btoa(JSON.stringify(config));
  }

  /** Restore config from URL-safe base64 */
  loadConfig(encoded: string) {
    try {
      const config: ReportConfig = JSON.parse(atob(encoded));
      if (config.modules) this.modules = config.modules;
      if (config.alphaParams) this.alphaParams = config.alphaParams;
      if (config.betaParams) this.betaParams = config.betaParams;
    } catch {
      // Ignore malformed config
    }
  }
}

export const store = new AppStore();

/** Core data extracted from phyloseq object (or CSV import) */
export interface PhyloseqData {
  /** OTU/ASV table: rows = taxa, cols = samples. Row-major Float64Array for perf. */
  otuMatrix: Float64Array;
  nTaxa: number;
  nSamples: number;
  sampleNames: string[];
  taxaNames: string[];
  /** Taxonomic ranks per taxon. Keys: Kingdom,Phylum,Class,Order,Family,Genus,Species */
  taxonomy: TaxonomyRow[];
  /** Sample metadata. Keys = column names, values = string | number */
  sampleData: SampleMetadata[];
  /** Are read counts integers (16S/WGS) or normalized? */
  isRawCounts: boolean;
}

export interface TaxonomyRow {
  Kingdom?: string;
  Phylum?: string;
  Class?: string;
  Order?: string;
  Family?: string;
  Genus?: string;
  Species?: string;
  [key: string]: string | undefined;
}

export type SampleMetadata = Record<string, string | number>;

/** Computed quality metrics per sample */
export interface SampleQCMetrics {
  sampleName: string;
  totalReads: number;
  nObservedTaxa: number;
  meanReadPerTaxon: number;
  /** Proportion of reads attributed to top taxon */
  dominance: number;
}

/** Alpha diversity results per sample */
export interface AlphaDiversityResult {
  sampleName: string;
  shannon: number;
  simpson: number;
  observed: number;
  chao1: number;
  evenness: number;
}

/** Distance matrix (lower triangle, row-major) */
export interface DistanceMatrix {
  sampleNames: string[];
  /** Full n×n matrix as Float64Array */
  values: Float64Array;
  n: number;
}

/** PCoA result */
export interface PCoAResult {
  /** n×k matrix: n samples × k axes. Row-major. */
  coordinates: Float64Array;
  nSamples: number;
  nAxes: number;
  /** Proportion of variance explained by each axis */
  varianceExplained: number[];
}

/** Module types shown in the report */
export type ModuleId = 'qc' | 'alpha' | 'beta';

export interface ModuleConfig {
  id: ModuleId;
  label: string;
  icon: string;
  enabled: boolean;
  order: number;
}

/** Parameters for normalization */
export type NormalizationMethod = 'none' | 'rarefaction' | 'relative' | 'clr';

/** Alpha diversity parameters */
export interface AlphaParams {
  metrics: ('shannon' | 'simpson' | 'observed' | 'chao1')[];
  groupBy: string | null;
  normalization: NormalizationMethod;
}

/** Beta diversity parameters */
export interface BetaParams {
  distanceMetric: 'braycurtis' | 'jaccard' | 'aitchison';
  ordinationMethod: 'pcoa' | 'nmds' | 'tsne';
  colorBy: string | null;
  normalization: NormalizationMethod;
  nAxes: number;
}

/** Full persisted report configuration (URL-serializable) */
export interface ReportConfig {
  modules: ModuleConfig[];
  alphaParams: AlphaParams;
  betaParams: BetaParams;
  version: number;
}

export type AppStatus = 'idle' | 'loading_webr' | 'parsing' | 'computing' | 'ready' | 'error';

export interface WebRStatus {
  status: AppStatus;
  message: string;
  memoryMB?: number;
}

import { J as is_array, G as get_prototype_of, y as object_prototype, a0 as ssr_context, a1 as attr_class, a2 as stringify, a3 as attr, e as escape_html, $ as derived, _ as setContext, a4 as attr_style, g as getContext, a5 as clsx, a6 as ensure_array_like } from "../../chunks/index.js";
import "clsx";
import { zipSync, strToU8, unzipSync, strFromU8 } from "fflate";
const empty$1 = [];
function snapshot(value, skip_warning = false, no_tojson = false) {
  return clone(value, /* @__PURE__ */ new Map(), "", empty$1, null, no_tojson);
}
function clone(value, cloned, path, paths, original = null, no_tojson = false) {
  if (typeof value === "object" && value !== null) {
    var unwrapped = cloned.get(value);
    if (unwrapped !== void 0) return unwrapped;
    if (value instanceof Map) return (
      /** @type {Snapshot<T>} */
      new Map(value)
    );
    if (value instanceof Set) return (
      /** @type {Snapshot<T>} */
      new Set(value)
    );
    if (is_array(value)) {
      var copy = (
        /** @type {Snapshot<any>} */
        Array(value.length)
      );
      cloned.set(value, copy);
      if (original !== null) {
        cloned.set(original, copy);
      }
      for (var i = 0; i < value.length; i += 1) {
        var element = value[i];
        if (i in value) {
          copy[i] = clone(element, cloned, path, paths, null, no_tojson);
        }
      }
      return copy;
    }
    if (get_prototype_of(value) === object_prototype) {
      copy = {};
      cloned.set(value, copy);
      if (original !== null) {
        cloned.set(original, copy);
      }
      for (var key of Object.keys(value)) {
        copy[key] = clone(
          // @ts-expect-error
          value[key],
          cloned,
          path,
          paths,
          null,
          no_tojson
        );
      }
      return copy;
    }
    if (value instanceof Date) {
      return (
        /** @type {Snapshot<T>} */
        structuredClone(value)
      );
    }
    if (typeof /** @type {T & { toJSON?: any } } */
    value.toJSON === "function" && !no_tojson) {
      return clone(
        /** @type {T & { toJSON(): any } } */
        value.toJSON(),
        cloned,
        path,
        paths,
        // Associate the instance with the toJSON clone
        value
      );
    }
  }
  if (value instanceof EventTarget) {
    return (
      /** @type {Snapshot<T>} */
      value
    );
  }
  try {
    return (
      /** @type {Snapshot<T>} */
      structuredClone(value)
    );
  } catch (e) {
    return (
      /** @type {Snapshot<T>} */
      value
    );
  }
}
function onDestroy(fn) {
  /** @type {SSRContext} */
  ssr_context.r.on_destroy(fn);
}
function getSampleVector(data, sampleIdx) {
  const vec = new Float64Array(data.nTaxa);
  for (let t = 0; t < data.nTaxa; t++) {
    vec[t] = data.otuMatrix[t * data.nSamples + sampleIdx];
  }
  return vec;
}
function normalizeRelative(data) {
  const normalized = new Float64Array(data.nTaxa * data.nSamples);
  for (let s = 0; s < data.nSamples; s++) {
    let colSum = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      colSum += data.otuMatrix[t * data.nSamples + s];
    }
    if (colSum === 0) continue;
    for (let t = 0; t < data.nTaxa; t++) {
      normalized[t * data.nSamples + s] = data.otuMatrix[t * data.nSamples + s] / colSum;
    }
  }
  return normalized;
}
function rarefy(data, depth) {
  const libSizes = new Float64Array(data.nSamples);
  for (let s = 0; s < data.nSamples; s++) {
    let sum = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      sum += data.otuMatrix[t * data.nSamples + s];
    }
    libSizes[s] = sum;
  }
  const minLib = Math.min(...Array.from(libSizes));
  const rarefied = new Float64Array(data.nTaxa * data.nSamples);
  for (let s = 0; s < data.nSamples; s++) {
    const vec = getSampleVector(data, s);
    const libSize = libSizes[s];
    if (libSize <= minLib) {
      for (let t = 0; t < data.nTaxa; t++) {
        rarefied[t * data.nSamples + s] = vec[t];
      }
      continue;
    }
    const cumulative = new Float64Array(data.nTaxa);
    cumulative[0] = vec[0];
    for (let t = 1; t < data.nTaxa; t++) {
      cumulative[t] = cumulative[t - 1] + vec[t];
    }
    const counts = new Float64Array(data.nTaxa);
    for (let i = 0; i < minLib; i++) {
      const r = Math.random() * libSize;
      let lo = 0, hi = data.nTaxa - 1;
      while (lo < hi) {
        const mid = lo + hi >> 1;
        if (cumulative[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      counts[lo]++;
    }
    for (let t = 0; t < data.nTaxa; t++) {
      rarefied[t * data.nSamples + s] = counts[t];
    }
  }
  return rarefied;
}
function clrTransform(data) {
  const clr = new Float64Array(data.nTaxa * data.nSamples);
  for (let s = 0; s < data.nSamples; s++) {
    const logVec = new Float64Array(data.nTaxa);
    let logSum = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      const val = data.otuMatrix[t * data.nSamples + s] + 0.5;
      logVec[t] = Math.log(val);
      logSum += logVec[t];
    }
    const geoMean = logSum / data.nTaxa;
    for (let t = 0; t < data.nTaxa; t++) {
      clr[t * data.nSamples + s] = logVec[t] - geoMean;
    }
  }
  return clr;
}
function applyNormalization(data, method) {
  switch (method) {
    case "relative":
      return normalizeRelative(data);
    case "rarefaction":
      return rarefy(data);
    case "clr":
      return clrTransform(data);
    default:
      return data.otuMatrix;
  }
}
function computeSampleQC(data) {
  const results = [];
  for (let s = 0; s < data.nSamples; s++) {
    let totalReads = 0;
    let nObservedTaxa = 0;
    let maxReads = 0;
    for (let t = 0; t < data.nTaxa; t++) {
      const val = data.otuMatrix[t * data.nSamples + s];
      totalReads += val;
      if (val > 0) nObservedTaxa++;
      if (val > maxReads) maxReads = val;
    }
    results.push({
      sampleName: data.sampleNames[s],
      totalReads,
      nObservedTaxa,
      meanReadPerTaxon: nObservedTaxa > 0 ? totalReads / nObservedTaxa : 0,
      dominance: totalReads > 0 ? maxReads / totalReads : 0
    });
  }
  return results.sort((a, b) => b.totalReads - a.totalReads);
}
function shannon(counts) {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i];
  if (total === 0) return 0;
  let h = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) {
      const p = counts[i] / total;
      h -= p * Math.log(p);
    }
  }
  return h;
}
function simpson(counts) {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i];
  if (total <= 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < counts.length; i++) {
    const p = counts[i] / total;
    sumSquares += p * p;
  }
  return 1 - sumSquares;
}
function observedRichness(counts) {
  let obs = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) obs++;
  }
  return obs;
}
function chao1(counts) {
  let obs = 0, n1 = 0, n2 = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) obs++;
    if (counts[i] === 1) n1++;
    if (counts[i] === 2) n2++;
  }
  if (n2 === 0) return obs + n1 * (n1 - 1) / 2;
  return obs + n1 * n1 / (2 * n2);
}
function evenness(counts) {
  const s = observedRichness(counts);
  if (s <= 1) return 0;
  return shannon(counts) / Math.log(s);
}
function computeAlphaDiversity(data, params) {
  const matrix = applyNormalization(data, params.normalization);
  const results = [];
  for (let s = 0; s < data.nSamples; s++) {
    const vec = new Float64Array(data.nTaxa);
    for (let t = 0; t < data.nTaxa; t++) {
      vec[t] = matrix[t * data.nSamples + s];
    }
    results.push({
      sampleName: data.sampleNames[s],
      shannon: shannon(vec),
      simpson: simpson(vec),
      observed: observedRichness(vec),
      chao1: chao1(vec),
      evenness: evenness(vec)
    });
  }
  return results;
}
function evalCondition(raw, cond) {
  const s = raw === void 0 ? "" : String(raw);
  switch (cond.op) {
    case "eq":
      return s === String(cond.value);
    case "neq":
      return s !== String(cond.value);
    case "in":
      return Array.isArray(cond.value) && cond.value.map(String).includes(s);
    case "nin":
      return Array.isArray(cond.value) && !cond.value.map(String).includes(s);
    case "gt":
      return Number(raw) > Number(cond.value);
    case "gte":
      return Number(raw) >= Number(cond.value);
    case "lt":
      return Number(raw) < Number(cond.value);
    case "lte":
      return Number(raw) <= Number(cond.value);
    default:
      return true;
  }
}
function matchesFilter(record, filter) {
  if (!filter.conditions.length) return true;
  const results = filter.conditions.map((c) => evalCondition(record[c.field], c));
  return filter.combine === "or" ? results.some(Boolean) : results.every(Boolean);
}
function applySampleFilter(data, filter) {
  const idx = [];
  for (let s = 0; s < data.nSamples; s++) {
    if (matchesFilter(data.sampleData[s] ?? {}, filter)) idx.push(s);
  }
  return idx;
}
function applyTaxonFilter(data, filter) {
  const idx = [];
  for (let t = 0; t < data.nTaxa; t++) {
    if (matchesFilter(data.taxonomy[t] ?? {}, filter)) idx.push(t);
  }
  return idx;
}
const rangeArr = (n) => Array.from({ length: n }, (_, i) => i);
function deriveView(data, spec) {
  const taxonIdx = spec.taxonFilter ? applyTaxonFilter(data, spec.taxonFilter) : rangeArr(data.nTaxa);
  const sCols = spec.sampleFilter ? applySampleFilter(data, spec.sampleFilter) : rangeArr(data.nSamples);
  const nSamples = sCols.length;
  const sampleNames = sCols.map((s) => data.sampleNames[s]);
  const sampleData = sCols.map((s) => data.sampleData[s]);
  const rank = spec.rankLevel ?? null;
  if (!rank) {
    const nTaxa2 = taxonIdx.length;
    const otuMatrix2 = new Float64Array(nTaxa2 * nSamples);
    for (let ti = 0; ti < nTaxa2; ti++) {
      const t = taxonIdx[ti];
      for (let si = 0; si < nSamples; si++) {
        otuMatrix2[ti * nSamples + si] = data.otuMatrix[t * data.nSamples + sCols[si]];
      }
    }
    return {
      otuMatrix: otuMatrix2,
      nTaxa: nTaxa2,
      nSamples,
      sampleNames,
      taxaNames: taxonIdx.map((t) => data.taxaNames[t]),
      taxonomy: taxonIdx.map((t) => data.taxonomy[t]),
      ranks: data.ranks,
      sampleData,
      isRawCounts: data.isRawCounts
    };
  }
  const groups = /* @__PURE__ */ new Map();
  const order = [];
  for (const t of taxonIdx) {
    const name = data.taxonomy[t]?.[rank] ?? "Unknown";
    let arr = groups.get(name);
    if (!arr) {
      arr = new Float64Array(nSamples);
      groups.set(name, arr);
      order.push(name);
    }
    for (let si = 0; si < nSamples; si++) {
      arr[si] += data.otuMatrix[t * data.nSamples + sCols[si]];
    }
  }
  const nTaxa = order.length;
  const otuMatrix = new Float64Array(nTaxa * nSamples);
  const taxaNames = [];
  const taxonomy = [];
  order.forEach((name, ti) => {
    otuMatrix.set(groups.get(name), ti * nSamples);
    taxaNames.push(name);
    taxonomy.push({ [rank]: name === "Unknown" ? void 0 : name });
  });
  return { otuMatrix, nTaxa, nSamples, sampleNames, taxaNames, taxonomy, ranks: [rank], sampleData, isRawCounts: data.isRawCounts };
}
const LINEAGE_SEP = "";
function lineageOf(row, ranks) {
  const lin = [];
  for (const r of ranks) {
    const v = row[r];
    if (v == null || v === "" || v === "NA") break;
    lin.push(String(v));
  }
  return lin;
}
function collapseToLeafTaxa(data) {
  if (data.nTaxa === 0) return data;
  const lineages = data.taxonomy.map((row) => lineageOf(row, data.ranks));
  const hasChild = /* @__PURE__ */ new Set();
  for (const lin of lineages) {
    for (let d = 1; d < lin.length; d++) {
      hasChild.add(lin.slice(0, d).join(LINEAGE_SEP));
    }
  }
  const keep = [];
  for (let t = 0; t < data.nTaxa; t++) {
    const lin = lineages[t];
    if (lin.length === 0) {
      keep.push(t);
      continue;
    }
    if (!hasChild.has(lin.join(LINEAGE_SEP))) keep.push(t);
  }
  if (keep.length === data.nTaxa) return data;
  const nTaxa = keep.length;
  const nSamples = data.nSamples;
  const otuMatrix = new Float64Array(nTaxa * nSamples);
  const taxaNames = [];
  const taxonomy = [];
  keep.forEach((t, ti) => {
    for (let s = 0; s < nSamples; s++) {
      otuMatrix[ti * nSamples + s] = data.otuMatrix[t * nSamples + s];
    }
    taxaNames.push(data.taxaNames[t]);
    taxonomy.push(data.taxonomy[t]);
  });
  return {
    otuMatrix,
    nTaxa,
    nSamples,
    sampleNames: data.sampleNames,
    taxaNames,
    taxonomy,
    ranks: data.ranks,
    sampleData: data.sampleData,
    isRawCounts: data.isRawCounts
  };
}
class ComputeService {
  worker = null;
  seq = 0;
  pending = /* @__PURE__ */ new Map();
  dataReady = null;
  ensureWorker() {
    if (typeof Worker === "undefined") return null;
    if (!this.worker) {
      this.worker = new Worker(new URL("./compute.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e) => {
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
  call(payload, transfer = []) {
    const worker = this.ensureWorker();
    const id = ++this.seq;
    if (!worker) return Promise.resolve({});
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      worker.postMessage({ ...payload, id }, transfer);
    });
  }
  /** Send the dataset to the worker (copied via structured clone). Call once per upload. */
  setData(data) {
    this.dataReady = this.call({ type: "setData", data }).then(() => void 0);
  }
  /** Run the count-free differential-abundance test off the main thread. */
  async diff(viewSpec, groupBy) {
    if (this.dataReady) await this.dataReady;
    const res = await this.call({
      type: "diff",
      viewSpec,
      groupBy
    });
    if (res.error) throw new Error(res.error);
    return res.result;
  }
  /** Build the taxonomic-barplot series off the main thread. */
  async barplot(viewSpec, options) {
    if (this.dataReady) await this.dataReady;
    const res = await this.call({
      type: "barplot",
      viewSpec,
      options
    });
    if (res.error) throw new Error(res.error);
    return res.result;
  }
  /** Taxa names ordered by total abundance (for the taxon / focus pickers). */
  async taxaList(viewSpec) {
    if (this.dataReady) await this.dataReady;
    const res = await this.call({
      type: "taxaList",
      viewSpec
    });
    if (res.error) throw new Error(res.error);
    return res.result ?? [];
  }
  /** Compute distance matrix + PCoA off the main thread. Resolves null if < 3 samples. */
  async beta(viewSpec, betaParams) {
    if (this.dataReady) await this.dataReady;
    const res = await this.call({
      type: "beta",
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
      }
    };
  }
}
const compute = new ComputeService();
const MANIFEST = "manifest.json";
const REPORT = "report.json";
const DATA = "data.json";
const OTU = "otu.bin";
function packBundle(data, config, fileName) {
  const { otuMatrix, ...meta } = data;
  const otuBytes = new Uint8Array(otuMatrix.buffer, otuMatrix.byteOffset, otuMatrix.byteLength);
  const manifest = {
    format: "binfire-bundle",
    version: 1,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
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
function unpackBundle(bytes) {
  const files = unzipSync(bytes);
  const manifestRaw = files[MANIFEST];
  if (!manifestRaw) throw new Error("Not a binfire bundle (missing manifest).");
  const manifest = JSON.parse(strFromU8(manifestRaw));
  if (manifest.format !== "binfire-bundle") throw new Error("Unrecognized bundle format.");
  const reportRaw = files[REPORT];
  const dataRaw = files[DATA];
  const otuRaw = files[OTU];
  if (!reportRaw || !dataRaw || !otuRaw) throw new Error("Bundle is incomplete.");
  const config = JSON.parse(strFromU8(reportRaw));
  const meta = JSON.parse(strFromU8(dataRaw));
  const copy = otuRaw.slice();
  const otuMatrix = new Float64Array(copy.buffer);
  return { data: { ...meta, otuMatrix }, config, fileName: manifest.fileName };
}
let idCounter = 0;
function uid(prefix = "b") {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${prefix}_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;
}
function defaultPlotParams(plotType) {
  const base = { groupBy: null, sampleFilter: null, taxonFilter: null };
  switch (plotType) {
    case "alpha-diversity":
      return {
        ...base,
        rankLevel: null,
        normalization: "rarefaction",
        metrics: ["shannon"]
      };
    case "beta-diversity":
      return {
        ...base,
        rankLevel: null,
        normalization: "rarefaction",
        distanceMetric: "braycurtis",
        ordinationMethod: "pcoa",
        nAxes: 3
      };
    case "taxonomic-barplot":
      return {
        ...base,
        rankLevel: "Phylum",
        topN: 9,
        focusTaxa: [],
        summarizeOther: false
      };
    case "observed-taxa":
      return {
        ...base,
        rankLevel: null,
        chartStyle: "bar",
        sortByGroup: false
      };
    case "abundance-plot":
      return {
        ...base,
        rankLevel: null,
        taxon: null,
        showViolin: false,
        logScale: false,
        excludeAbsent: false,
        diffAbundance: true
      };
    case "differential-abundance":
      return { ...base, ranks: [], topN: 20 };
    case "custom":
      return {
        ...base,
        geom: "point",
        aes: {
          x: null,
          y: null,
          color: null,
          fill: null,
          shape: null,
          size: null,
          group: null
        },
        yTrans: "linear",
        legendPos: "bottom"
      };
    case "data-table":
      return { ...base, tableColumns: void 0 };
    case "sequencing-depth":
    default:
      return base;
  }
}
class AppStore {
  // ─── Status ───────────────────────────────────────────────────────────────
  status = "idle";
  statusMessage = "Ready";
  webrReady = false;
  // ─── Data ─────────────────────────────────────────────────────────────────
  phyloseqData = null;
  fileName = null;
  // ─── Report model ───────────────────────────────────────────────────────────
  blocks = [];
  sampleFilters = [];
  taxonFilters = [];
  // ─── Apply mode (per block) ──────────────────────────────────────────────────
  /** Committed input snapshot per plot block (JSON), used when its autoApply is off. */
  appliedInputs = {};
  // ─── Compute queue (off-main-thread, submit-to-run) ───────────────────────────
  /** Currently-running compute jobs, surfaced by the global activity indicator. */
  tasks = [];
  /** Last completed differential-abundance run per block (runtime only; not serialized). */
  daResults = {};
  /** Monotonic run token per block so a superseded run discards its (late) result. */
  daRunToken = {};
  // ─── Derived ──────────────────────────────────────────────────────────────
  get hasData() {
    return this.phyloseqData !== null;
  }
  /**
   * Whether the loaded matrix holds raw integer counts. False for
   * relative-abundance input, which makes rarefaction and Chao1 invalid.
   * Defaults to true when no data is loaded.
   */
  get isRawCounts() {
    return this.phyloseqData?.isRawCounts ?? true;
  }
  /** Metadata columns usable for grouping / sample filters (excludes the id column). */
  get metadataColumns() {
    const data = this.phyloseqData;
    if (!data || data.sampleData.length === 0) return [];
    return Object.keys(data.sampleData[0]).filter((k) => k !== "sample_id");
  }
  /** Taxonomy ranks available for aggregation — the tax_table columns that hold values. */
  get taxonomyRanks() {
    const data = this.phyloseqData;
    if (!data) return [];
    return data.ranks.filter((r) => data.taxonomy.some((row) => row[r] != null && row[r] !== ""));
  }
  // ─── Lifecycle ──────────────────────────────────────────────────────────────
  setData(data, fileName) {
    this.phyloseqData = collapseToLeafTaxa(data);
    this.fileName = fileName;
    compute.setData(snapshot(this.phyloseqData));
    if (this.blocks.length === 0) this.blocks = this.defaultBlocks();
    this.status = "ready";
    this.statusMessage = `Loaded ${data.nSamples} samples × ${data.nTaxa} taxa`;
  }
  // ─── Apply mode (per block) ──────────────────────────────────────────────────
  /** Resolve a plot block's full computation input (params + filter definitions). */
  blockInput(block) {
    return {
      plotType: block.plotType,
      params: block.params,
      sampleFilter: this.getSampleFilter(block.params.sampleFilter),
      taxonFilter: this.getTaxonFilter(block.params.taxonFilter)
    };
  }
  blockInputKey(block) {
    return JSON.stringify(this.blockInput(block));
  }
  isAutoApply(block) {
    return block.autoApply !== false;
  }
  // ─── Auto-render heuristics ───────────────────────────────────────────────────
  // Above these sizes, or for inherently expensive plot types, new blocks default
  // to manual render so a big dataset doesn't jank the UI computing every plot at
  // once. The user can flip "Auto-apply changes" on per block.
  static HEAVY_SAMPLE_COUNT = 200;
  static HEAVY_TAXA_COUNT = 8e3;
  /** Plot types whose compute is expensive regardless of dataset size. */
  static HEAVY_PLOT_TYPES = ["beta-diversity", "taxonomic-barplot"];
  /** Whether the current dataset is large enough to defer auto-render by default. */
  get isLargeDataset() {
    const d = this.phyloseqData;
    return !!d && (d.nSamples > AppStore.HEAVY_SAMPLE_COUNT || d.nTaxa > AppStore.HEAVY_TAXA_COUNT);
  }
  /**
   * Default auto-apply for a freshly-added plot of this type: off (manual render)
   * when the dataset is large or the plot type is heavy, on otherwise.
   * Differential abundance has its own explicit Run, so it's always left on.
   */
  autoRenderDefault(plotType) {
    if (plotType === "differential-abundance") return true;
    return !(this.isLargeDataset || AppStore.HEAVY_PLOT_TYPES.includes(plotType));
  }
  /** True when a plot block should compute now: auto-apply, or a manual block already rendered once. */
  shouldRender(block) {
    return this.isAutoApply(block) || this.appliedInputs[block.id] !== void 0;
  }
  /** True when a manual block is waiting for the user to hit Render (never computed yet). */
  blockAwaitingRender(block) {
    return !this.isAutoApply(block) && this.appliedInputs[block.id] === void 0;
  }
  /** True when a manual block's live input differs from what's currently applied. */
  blockIsDirty(block) {
    if (this.isAutoApply(block)) return false;
    const applied = this.appliedInputs[block.id];
    return applied !== void 0 && applied !== this.blockInputKey(block);
  }
  /** Commit a single block's current input, triggering its recompute. */
  applyBlock(id) {
    const block = this.blocks.find((b) => b.id === id);
    if (block && block.kind === "plot") {
      this.appliedInputs = { ...this.appliedInputs, [id]: this.blockInputKey(block) };
    }
  }
  // ─── Differential abundance: explicit submit-to-queue run ─────────────────────
  /** True while any compute job for this block is in flight. */
  blockIsRunning(id) {
    return this.tasks.some((t) => t.blockId === id);
  }
  /** The completed run for a block, or null if it hasn't been run yet. */
  daRun(id) {
    return this.daResults[id] ?? null;
  }
  /** Signature of the compute-relevant inputs only (so display tweaks like row count don't flag staleness). */
  daComputeKey(block) {
    return JSON.stringify({
      groupBy: block.params.groupBy ?? null,
      ranks: [...block.params.ranks ?? []].sort(),
      sampleFilter: this.getSampleFilter(block.params.sampleFilter),
      taxonFilter: this.getTaxonFilter(block.params.taxonFilter)
    });
  }
  /** True when a block has a result but the live compute inputs have drifted from it. */
  daIsStale(block) {
    const run = this.daResults[block.id];
    return run !== void 0 && run.inputKey !== this.daComputeKey(block);
  }
  /**
   * Run the differential-abundance test for a block across every selected rank,
   * off the main thread. Registers a task for the activity indicator, streams
   * progress per rank, and stores the result when done. Never auto-runs — the
   * module's "Run" button is the only caller.
   */
  async runDifferentialAbundance(block) {
    const data = this.phyloseqData;
    const groupBy = block.params.groupBy;
    const ranks = block.params.ranks ?? [];
    if (!data || !groupBy || ranks.length === 0) return;
    const inputKey = this.daComputeKey(block);
    const token = (this.daRunToken[block.id] ?? 0) + 1;
    this.daRunToken[block.id] = token;
    const sampleFilter = this.getSampleFilter(block.params.sampleFilter);
    const taxonFilter = this.getTaxonFilter(block.params.taxonFilter);
    const taskId = uid("t");
    this.tasks = [
      ...this.tasks,
      {
        id: taskId,
        blockId: block.id,
        label: `Differential abundance · ${groupBy}`,
        done: 0,
        total: ranks.length
      }
    ];
    const collected = [];
    try {
      for (const rank of ranks) {
        const rankLevel = rank === "" ? null : rank;
        const result = await compute.diff({ sampleFilter, taxonFilter, rankLevel }, groupBy);
        if (this.daRunToken[block.id] !== token) return;
        if (result) collected.push({
          rank: rankLevel,
          rankLabel: rank === "" ? "OTU / ASV" : rank,
          result
        });
        this.tasks = this.tasks.map((t) => t.id === taskId ? { ...t, done: collected.length } : t);
      }
      this.daResults = {
        ...this.daResults,
        [block.id]: { groupBy, ranks: collected, computedAt: Date.now(), inputKey }
      };
    } finally {
      this.tasks = this.tasks.filter((t) => t.id !== taskId);
    }
  }
  setBlockAutoApply(id, value) {
    const block = this.blocks.find((b) => b.id === id);
    if (block && block.kind === "plot") {
      block.autoApply = value;
      if (!value) this.applyBlock(id);
    }
  }
  /** A sensible starter report so users see something on first load. */
  defaultBlocks() {
    const make = (b) => b;
    const blocks = [
      make({
        id: uid(),
        kind: "text",
        order: 0,
        style: "heading",
        content: "Analysis Report"
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 1,
        plotType: "observed-taxa",
        params: defaultPlotParams("observed-taxa"),
        autoApply: this.autoRenderDefault("observed-taxa")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 2,
        plotType: "taxonomic-barplot",
        params: defaultPlotParams("taxonomic-barplot"),
        autoApply: this.autoRenderDefault("taxonomic-barplot")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 3,
        plotType: "alpha-diversity",
        params: defaultPlotParams("alpha-diversity"),
        autoApply: this.autoRenderDefault("alpha-diversity")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 4,
        plotType: "beta-diversity",
        params: defaultPlotParams("beta-diversity"),
        autoApply: this.autoRenderDefault("beta-diversity")
      })
    ];
    return blocks;
  }
  // ─── Block CRUD ───────────────────────────────────────────────────────────
  renumber() {
    this.blocks.forEach((b, i) => b.order = i);
  }
  /** Insert a new text block at `index` (default: append). */
  addTextBlock(index, style = "body") {
    const block = { id: uid(), kind: "text", order: 0, style, content: "" };
    this.insertBlock(block, index);
  }
  /** Insert a new plot block at `index` (default: append). */
  addPlotBlock(plotType, index) {
    const block = {
      id: uid(),
      kind: "plot",
      order: 0,
      plotType,
      params: defaultPlotParams(plotType),
      autoApply: this.autoRenderDefault(plotType)
    };
    this.insertBlock(block, index);
  }
  insertBlock(block, index) {
    const at = index === void 0 ? this.blocks.length : Math.max(0, Math.min(index, this.blocks.length));
    this.blocks.splice(at, 0, block);
    this.renumber();
  }
  removeBlock(id) {
    this.blocks = this.blocks.filter((b) => b.id !== id);
    if (this.daResults[id]) {
      const { [id]: _, ...rest } = this.daResults;
      this.daResults = rest;
    }
    this.renumber();
  }
  /**
   * "Pull apart" a combined beta-diversity block into one block per sub-plot.
   * The source block keeps the first view (ordination); the remaining applicable
   * views (3D, scree, heatmap) become sibling blocks right after it, so each can
   * be reordered, resized, and filtered independently. Views that can't render
   * for the current dataset (3D without enough axes/samples, heatmap for n > 80)
   * are skipped.
   */
  splitBetaViews(id) {
    const idx = this.blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const block = this.blocks[idx];
    if (block.kind !== "plot" || block.plotType !== "beta-diversity") return;
    const data = this.phyloseqData;
    const nAxes = block.params.nAxes ?? 3;
    const views = ["ordination"];
    if (data && nAxes >= 3 && data.nSamples >= 4) views.push("ordination3d");
    views.push("scree");
    if (data && data.nSamples <= 80) views.push("heatmap");
    const wasRendered = this.appliedInputs[id] !== void 0;
    block.params = { ...snapshot(block.params), betaView: views[0] };
    const clones = views.slice(1).map((v) => ({
      id: uid(),
      kind: "plot",
      order: 0,
      plotType: "beta-diversity",
      params: { ...snapshot(block.params), betaView: v },
      autoApply: block.autoApply
    }));
    this.blocks.splice(idx + 1, 0, ...clones);
    this.renumber();
    if (wasRendered) {
      this.applyBlock(id);
      for (const c of clones) {
        this.appliedInputs = { ...this.appliedInputs, [c.id]: this.blockInputKey(c) };
      }
    }
  }
  /** Move a block up (-1) or down (+1). */
  moveBlock(id, dir) {
    const i = this.blocks.findIndex((b) => b.id === id);
    if (i === -1) return;
    const j = i + dir;
    if (j < 0 || j >= this.blocks.length) return;
    [this.blocks[i], this.blocks[j]] = [this.blocks[j], this.blocks[i]];
    this.renumber();
  }
  updateBlock(id, updates) {
    const block = this.blocks.find((b) => b.id === id);
    if (block) Object.assign(block, updates);
  }
  /** Shallow-merge into a plot block's params. */
  updatePlotParams(id, changes) {
    const block = this.blocks.find((b) => b.id === id);
    if (block && block.kind === "plot") {
      block.params = { ...block.params, ...changes };
    }
  }
  // ─── Filter CRUD ──────────────────────────────────────────────────────────
  newFilter(name) {
    return { id: uid("f"), name, conditions: [], combine: "and" };
  }
  addSampleFilter() {
    const f = this.newFilter(`Sample filter ${this.sampleFilters.length + 1}`);
    this.sampleFilters.push(f);
    return f;
  }
  addTaxonFilter() {
    const f = this.newFilter(`Taxon filter ${this.taxonFilters.length + 1}`);
    this.taxonFilters.push(f);
    return f;
  }
  updateSampleFilter(id, updates) {
    const f = this.sampleFilters.find((x) => x.id === id);
    if (f) Object.assign(f, updates);
  }
  updateTaxonFilter(id, updates) {
    const f = this.taxonFilters.find((x) => x.id === id);
    if (f) Object.assign(f, updates);
  }
  removeSampleFilter(id) {
    this.sampleFilters = this.sampleFilters.filter((x) => x.id !== id);
    for (const b of this.blocks) {
      if (b.kind === "plot" && b.params.sampleFilter === id) b.params.sampleFilter = null;
    }
  }
  removeTaxonFilter(id) {
    this.taxonFilters = this.taxonFilters.filter((x) => x.id !== id);
    for (const b of this.blocks) {
      if (b.kind === "plot" && b.params.taxonFilter === id) b.params.taxonFilter = null;
    }
  }
  getSampleFilter(id) {
    return id ? this.sampleFilters.find((f) => f.id === id) ?? null : null;
  }
  getTaxonFilter(id) {
    return id ? this.taxonFilters.find((f) => f.id === id) ?? null : null;
  }
  // ─── Misc ─────────────────────────────────────────────────────────────────
  setStatus(status, message) {
    this.status = status;
    this.statusMessage = message;
  }
  reset() {
    this.phyloseqData = null;
    this.fileName = null;
    this.blocks = [];
    this.sampleFilters = [];
    this.taxonFilters = [];
    this.appliedInputs = {};
    this.tasks = [];
    this.daResults = {};
    this.daRunToken = {};
    this.status = this.webrReady ? "idle" : "loading_webr";
    this.statusMessage = this.webrReady ? "Ready" : "Loading WebR...";
  }
  /** Serialize config to URL-safe base64 */
  serializeConfig() {
    const config = {
      blocks: this.blocks,
      sampleFilters: this.sampleFilters,
      taxonFilters: this.taxonFilters,
      version: 2
    };
    return btoa(encodeURIComponent(JSON.stringify(config)));
  }
  /** Restore config from URL-safe base64 */
  loadConfig(encoded) {
    try {
      const config = JSON.parse(decodeURIComponent(atob(encoded)));
      if (config.blocks) this.blocks = config.blocks;
      if (config.sampleFilters) this.sampleFilters = config.sampleFilters;
      if (config.taxonFilters) this.taxonFilters = config.taxonFilters;
    } catch {
    }
  }
  // ─── Shared bundle (data + report in one .binfire file) ───────────────────────
  /** Current report config (blocks + filters), the same shape a share link uses. */
  currentConfig() {
    return {
      blocks: this.blocks,
      sampleFilters: this.sampleFilters,
      taxonFilters: this.taxonFilters,
      version: 2
    };
  }
  /** Pack the loaded dataset + current report into a downloadable .binfire blob. */
  exportBundle() {
    if (!this.phyloseqData) return null;
    const bytes = packBundle(this.phyloseqData, this.currentConfig(), this.fileName);
    return new Blob([bytes], { type: "application/zip" });
  }
  /** Restore a full session (dataset + report) from a .binfire bundle's bytes. */
  loadBundle(bytes) {
    const { data, config, fileName } = unpackBundle(bytes);
    this.blocks = config.blocks ?? [];
    this.sampleFilters = config.sampleFilters ?? [];
    this.taxonFilters = config.taxonFilters ?? [];
    this.appliedInputs = {};
    this.daResults = {};
    this.setData(data, fileName ?? "shared-bundle");
  }
}
const store = new AppStore();
const PLOT_TYPES = [
  {
    type: "sequencing-depth",
    label: "Sequencing Depth",
    icon: "bar_chart",
    desc: "Total reads per sample (raw-count data only).",
    rank: false,
    groupBy: false,
    normalization: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false
  },
  {
    type: "observed-taxa",
    label: "Observed Taxa",
    icon: "insights",
    desc: "Number of taxa with at least one read per sample.",
    rank: true,
    groupBy: true,
    normalization: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    chartStyle: true
  },
  {
    type: "taxonomic-barplot",
    label: "Taxonomic Composition",
    icon: "stacked_bar_chart",
    desc: "Stacked relative-abundance bars at a chosen rank.",
    rank: true,
    groupBy: true,
    normalization: false,
    metrics: false,
    distance: false,
    topN: true,
    focus: true
  },
  {
    type: "alpha-diversity",
    label: "Alpha Diversity",
    icon: "query_stats",
    desc: "Within-sample diversity metrics, optionally grouped.",
    rank: true,
    groupBy: true,
    normalization: true,
    metrics: true,
    distance: false,
    topN: false,
    focus: false
  },
  {
    type: "beta-diversity",
    label: "Beta Diversity",
    icon: "scatter_plot",
    desc: "Between-sample dissimilarity (PCoA ordination).",
    rank: true,
    groupBy: true,
    normalization: true,
    metrics: false,
    distance: true,
    topN: false,
    focus: false
  },
  {
    type: "abundance-plot",
    label: "Abundance Plot",
    icon: "candlestick_chart",
    desc: "Abundance of a single taxon compared across groups.",
    rank: true,
    groupBy: true,
    normalization: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    abundance: true
  },
  {
    type: "differential-abundance",
    label: "Differential Abundance",
    icon: "science",
    desc: "Test every taxon across groups at one or more ranks (CLR · Wilcoxon / Kruskal–Wallis, BH-FDR).",
    rank: false,
    groupBy: true,
    normalization: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    da: true
  },
  {
    type: "custom",
    label: "Custom Plot",
    icon: "tune",
    desc: "Build a plot from the dataset: pick a geom and map columns to aesthetics (ggplot-style).",
    rank: false,
    groupBy: false,
    normalization: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    custom: true
  },
  {
    type: "data-table",
    label: "Data Table",
    icon: "table_rows",
    desc: "Tabulate the dataset per sample: pick columns, filter and sort rows, select and export.",
    rank: false,
    groupBy: false,
    normalization: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    dataTable: true
  }
];
const PLOT_META = Object.fromEntries(
  PLOT_TYPES.map((p) => [p.type, p])
);
const NORMALIZATION_LABELS = {
  none: "None (raw counts)",
  rarefaction: "Rarefaction",
  relative: "Relative Abundance",
  clr: "CLR (Aitchison)"
};
const DISTANCE_LABELS = {
  braycurtis: "Bray-Curtis",
  jaccard: "Jaccard (binary)",
  aitchison: "Aitchison (CLR)"
};
const BETA_VIEW_LABELS = {
  all: "All views",
  ordination: "Ordination (2D)",
  ordination3d: "Ordination (3D)",
  scree: "Scree plot",
  heatmap: "Distance heatmap"
};
const ALPHA_METRIC_LABELS = {
  shannon: "Shannon H'",
  simpson: "Simpson 1-D",
  observed: "Observed Richness",
  chao1: "Chao1"
};
const ALPHA_NORMALIZATION_EFFECTS = {
  none: "Metrics are computed on the values exactly as loaded.",
  relative: "Samples are scaled to proportions. Shannon and Simpson are scale-invariant, so they are identical to “None”, and Observed richness is unchanged. (Chao1 needs raw integer counts.)",
  rarefaction: "Each sample is randomly subsampled to the smallest library size to equalize sequencing depth. Affects every metric — most strongly Observed richness and Chao1; Shannon and Simpson shift as rare taxa drop out."
};
function BlockInserter($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { index, onAddText, onAddPlot, alwaysVisible = false } = $$props;
    $$renderer2.push(`<div${attr_class(`add-zone group relative flex items-center py-1.5 ${stringify(alwaysVisible ? "is-visible" : "")}`, "svelte-lq4gnx")}><div class="line flex-1 h-px bg-outline-variant transition-opacity duration-200 svelte-lq4gnx"></div> <div class="relative mx-3 flex-shrink-0"><button class="add-btn w-6 h-6 rounded-full border border-outline-variant flex items-center justify-center text-on-surface-variant hover:!opacity-100 hover:border-primary hover:text-primary hover:bg-surface-container-high transition-all duration-200 text-sm font-bold leading-none svelte-lq4gnx" title="Add block here" aria-label="Add block here">+</button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> <div class="line flex-1 h-px bg-outline-variant transition-opacity duration-200 svelte-lq4gnx"></div></div>`);
  });
}
function TextBlockView($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { block } = $$props;
    const placeholder = derived(() => block.style === "heading" ? "Heading" : "Write text…");
    $$renderer2.push(`<div class="text-block"><button class="style-toggle opacity-0 group-hover:opacity-100 transition-opacity absolute -left-7 top-1 text-on-surface-variant hover:text-primary svelte-kn67gb"${attr("title", block.style === "heading" ? "Convert to body text" : "Convert to heading")} aria-label="Toggle text style"><span class="material-symbols-outlined" style="font-size:16px">${escape_html(block.style === "heading" ? "title" : "notes")}</span></button> `);
    if (block.style === "heading") {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<div role="button" tabindex="0" class="text-3xl font-headline font-bold text-on-surface cursor-text hover:bg-surface-container-high/40 rounded px-1 -mx-1 transition-colors outline-none focus:bg-surface-container-high/40 svelte-kn67gb">${escape_html(block.content || placeholder())}</div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div role="button" tabindex="0" class="text-sm leading-relaxed text-on-surface-variant whitespace-pre-wrap cursor-text hover:bg-surface-container-high/40 rounded p-1 -m-1 transition-colors min-h-6 outline-none focus:bg-surface-container-high/40 svelte-kn67gb">${escape_html(block.content || placeholder())}</div>`);
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
const COLORS = {
  primary: "#55d7ed",
  primaryContainer: "#005f6b",
  onPrimaryContainer: "#5bdcf2",
  secondary: "#bbc8d0",
  tertiary: "#d4bbff",
  tertiaryContainer: "#663fa9",
  surfaceContainer: "#1e2022",
  surfaceContainerLow: "#1a1c1e",
  surfaceContainerHigh: "#282a2c",
  surfaceBright: "#38393c",
  onSurface: "#e2e2e5",
  onSurfaceVariant: "#bec8c9",
  outlineVariant: "#3f4949",
  error: "#ffb4ab"
};
const CATEGORICAL_PALETTE = [
  "#55d7ed",
  // primary (teal)
  "#d4bbff",
  // tertiary (purple)
  "#bbc8d0",
  // secondary (slate-blue)
  "#005f6b",
  // primary-container (deep teal)
  "#663fa9",
  // tertiary-container (deep purple)
  "#9eefff",
  // primary-fixed (light teal)
  "#aab7bf",
  // on-secondary-container
  "#8c9ea6",
  // muted blue-grey
  "#3c8ea6",
  // mid teal
  "#a06ec9",
  // mid purple
  "#5bdcf2",
  // on-primary-container
  "#d8c1ff"
  // on-tertiary-container
];
const BASE_LAYOUT = {
  paper_bgcolor: COLORS.surfaceContainer,
  plot_bgcolor: COLORS.surfaceContainerLow,
  font: {
    family: "Inter, sans-serif",
    color: COLORS.onSurface,
    size: 12
  },
  title: {
    font: {
      family: "Space Grotesk, sans-serif",
      color: COLORS.onSurface,
      size: 16
    }
  },
  xaxis: {
    gridcolor: COLORS.outlineVariant + "40",
    linecolor: COLORS.outlineVariant,
    tickcolor: COLORS.outlineVariant,
    tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
    title: { font: { color: COLORS.secondary, size: 12 } },
    zerolinecolor: COLORS.outlineVariant,
    zerolinewidth: 1
  },
  yaxis: {
    gridcolor: COLORS.outlineVariant + "40",
    linecolor: COLORS.outlineVariant,
    tickcolor: COLORS.outlineVariant,
    tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
    title: { font: { color: COLORS.secondary, size: 12 } },
    zerolinecolor: COLORS.outlineVariant,
    zerolinewidth: 1
  },
  legend: {
    bgcolor: COLORS.surfaceContainerHigh,
    bordercolor: COLORS.outlineVariant,
    borderwidth: 0,
    font: { color: COLORS.onSurfaceVariant, size: 11 }
  },
  hoverlabel: {
    bgcolor: COLORS.surfaceBright,
    bordercolor: COLORS.outlineVariant,
    font: { color: COLORS.onSurface, size: 12, family: "Inter, sans-serif" }
  },
  margin: { l: 60, r: 20, t: 20, b: 60 }
};
function mergeAxisTitle(base, override) {
  const baseTitle = base?.title ?? {};
  const overTitle = override?.title ?? {};
  return { ...baseTitle, ...overTitle };
}
function themedLayout(overrides = {}) {
  return {
    ...BASE_LAYOUT,
    ...overrides,
    xaxis: {
      ...BASE_LAYOUT.xaxis,
      ...overrides.xaxis,
      title: mergeAxisTitle(BASE_LAYOUT.xaxis, overrides.xaxis)
    },
    yaxis: {
      ...BASE_LAYOUT.yaxis,
      ...overrides.yaxis,
      title: mergeAxisTitle(BASE_LAYOUT.yaxis, overrides.yaxis)
    },
    font: { ...BASE_LAYOUT.font, ...overrides.font },
    hoverlabel: { ...BASE_LAYOUT.hoverlabel, ...overrides.hoverlabel },
    legend: { ...BASE_LAYOUT.legend, ...overrides.legend },
    margin: { ...BASE_LAYOUT.margin, ...overrides.margin }
  };
}
const PLOT_SCALE = Symbol("plot-height-scale");
function getPlotScaleCtx() {
  return getContext(PLOT_SCALE);
}
function ResizablePlot($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { scale = 1, targetScale, onScaleChange, children } = $$props;
    setContext(PLOT_SCALE, { get: () => scale });
    let dragging = false;
    const pinnedHeight = derived(() => null);
    $$renderer2.push(`<div${attr_class("plot-wrap svelte-1kugv9w", void 0, { "dragging": dragging, "pinned": pinnedHeight() != null })}${attr_style("", {
      height: pinnedHeight() != null ? `${pinnedHeight()}px` : void 0
    })}><div>`);
    children($$renderer2);
    $$renderer2.push(`<!----></div></div> <div${attr_class("resize-handle svelte-1kugv9w", void 0, { "active": dragging })} role="separator" aria-orientation="horizontal" aria-label="Drag to resize plot" title="Drag to resize"><span class="material-symbols-outlined svelte-1kugv9w">drag_handle</span></div>`);
  });
}
function PlotlyChart($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      data,
      layout = {},
      config = {},
      class: className = "",
      height = 320
    } = $$props;
    const scaleCtx = getPlotScaleCtx();
    const effHeight = derived(() => Math.round(height * (scaleCtx?.get() ?? 1)));
    onDestroy(() => {
    });
    $$renderer2.push(`<div${attr_class(clsx(
      // Re-render when data/layout change
      // Access reactive inputs so this effect reruns when they change
      // Resize the Plotly canvas when the container height changes. `react()` keeps
      // the previous size, so a height change needs an explicit re-measure.
      className
    ))}${attr_style("", { height: `${stringify(effHeight())}px` })}></div>`);
  });
}
function SequencingDepthPlot($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { qcMetrics, isRawCounts } = $$props;
    const sorted = derived(() => [...qcMetrics].sort((a, b) => b.totalReads - a.totalReads));
    const median = derived(() => sorted()[Math.floor(sorted().length / 2)]?.totalReads ?? 0);
    const stats = derived(() => (() => {
      if (qcMetrics.length === 0) return null;
      const reads = qcMetrics.map((m) => m.totalReads);
      const min = Math.min(...reads);
      const max = Math.max(...reads);
      const mean = reads.reduce((a, b) => a + b, 0) / reads.length;
      const cv = mean > 0 ? Math.sqrt(reads.reduce((s, r) => s + (r - mean) ** 2, 0) / reads.length) / mean * 100 : 0;
      return {
        min,
        max,
        cv,
        nLow: reads.filter((r) => r < median() * 0.5).length
      };
    })());
    const data = derived(() => [
      {
        type: "bar",
        x: sorted().map((m) => m.sampleName),
        y: sorted().map((m) => m.totalReads),
        marker: {
          color: sorted().map((m) => m.totalReads < median() * 0.5 ? COLORS.error : COLORS.primary),
          opacity: 0.85,
          line: { width: 0 }
        },
        hovertemplate: "<b>%{x}</b><br>Reads: %{y:,.0f}<extra></extra>",
        name: "Total Reads"
      }
    ]);
    const layout = derived(() => themedLayout({
      xaxis: {
        title: { text: "Sample" },
        tickangle: -45,
        automargin: true,
        tickfont: { color: COLORS.onSurfaceVariant, size: 10 }
      },
      yaxis: { title: { text: "Total Reads" } },
      shapes: median() > 0 ? [
        {
          type: "line",
          x0: -0.5,
          x1: sorted().length - 0.5,
          y0: median(),
          y1: median(),
          line: { color: COLORS.tertiary, width: 1.5, dash: "dot" }
        }
      ] : [],
      annotations: median() > 0 ? [
        {
          x: sorted().length * 0.98,
          y: median(),
          xref: "x",
          yref: "y",
          text: `Median: ${median().toLocaleString()}`,
          showarrow: false,
          font: { color: COLORS.tertiary, size: 10, family: "JetBrains Mono" },
          xanchor: "right",
          yanchor: "bottom"
        }
      ] : [],
      margin: { l: 70, r: 20, t: 10, b: 90 }
    }));
    if (!isRawCounts) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="rounded-lg bg-surface-container-low border-l-2 border-tertiary p-4 flex items-start gap-3 svelte-1vd7hge"><span class="material-symbols-outlined text-tertiary text-base mt-0.5 svelte-1vd7hge">info</span> <div><div class="text-sm font-semibold text-on-surface mb-1 svelte-1vd7hge">Not applicable to relative-abundance data</div> <p class="text-[12px] text-on-surface-variant leading-relaxed svelte-1vd7hge">Sequencing depth (library size) is only meaningful for raw counts. This dataset holds
        normalized / relative abundances, so every sample sums to the same total and read depth
        carries no information. Use <span class="text-on-surface svelte-1vd7hge">Observed Taxa</span> for a richness
        overview instead.</p></div></div>`);
    } else if (qcMetrics.length === 0) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-1vd7hge">No samples to display.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div class="space-y-6">`);
      if (stats()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="grid grid-cols-2 md:grid-cols-4 gap-4"><!--[-->`);
        const each_array = ensure_array_like([
          {
            label: "Median Depth",
            value: median().toLocaleString(),
            sub: "reads",
            color: "text-primary"
          },
          {
            label: "Depth Range",
            value: `${(stats().min / 1e3).toFixed(1)}k – ${(stats().max / 1e3).toFixed(1)}k`,
            sub: "reads",
            color: "text-secondary"
          },
          {
            label: "CV",
            value: `${stats().cv.toFixed(1)}%`,
            sub: "library size variation",
            color: stats().cv > 50 ? "text-error" : "text-on-primary-container"
          },
          {
            label: "Low-depth Samples",
            value: stats().nLow.toString(),
            sub: "< 50% median",
            color: stats().nLow > 0 ? "text-error" : "text-on-primary-container"
          }
        ]);
        for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
          let stat = each_array[$$index];
          $$renderer2.push(`<div class="bg-surface-container-low p-4 svelte-1vd7hge"><div class="text-[10px] uppercase tracking-widest text-on-surface-variant mb-1 svelte-1vd7hge">${escape_html(stat.label)}</div> <div${attr_class(`text-2xl font-headline font-bold ${stringify(stat.color)}`, "svelte-1vd7hge")}>${escape_html(stat.value)}</div> <div class="text-[10px] text-on-surface-variant mt-1 svelte-1vd7hge">${escape_html(stat.sub)}</div></div>`);
        }
        $$renderer2.push(`<!--]--></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> <div>`);
      PlotlyChart($$renderer2, { data: data(), layout: layout(), height: 280, class: "w-full" });
      $$renderer2.push(`<!----> <p class="text-[11px] text-on-surface-variant mt-2 italic svelte-1vd7hge">Dashed line = median. Samples below 50% of median are flagged in <span class="text-error svelte-1vd7hge">error color</span>.</p></div></div>`);
    }
    $$renderer2.push(`<!--]-->`);
  });
}
const GEOM_AES = {
  point: ["x", "y", "color", "shape", "size"],
  line: ["x", "y", "color", "group"],
  boxplot: ["x", "y", "color", "fill"],
  violin: ["x", "y", "color", "fill"],
  density: ["x", "color", "fill"]
};
const GEOM_LABELS = {
  point: "Points (geom_point)",
  line: "Line (geom_line)",
  boxplot: "Box plot (geom_boxplot)",
  violin: "Violin (geom_violin)",
  density: "Density (geom_density)"
};
const SHAPE_SYMBOLS = [
  "circle",
  "square",
  "diamond",
  "triangle-up",
  "cross",
  "x",
  "star",
  "triangle-down",
  "pentagon",
  "hexagon"
];
const COMPUTED_FIELDS = [
  { key: "totalReads", label: "Total reads", type: "numeric" },
  { key: "observedTaxa", label: "Observed taxa", type: "numeric" },
  { key: "meanReadsPerTaxon", label: "Mean reads / taxon", type: "numeric" },
  { key: "dominance", label: "Dominance (top taxon)", type: "numeric" },
  { key: "shannon", label: "Shannon H'", type: "numeric" },
  { key: "simpson", label: "Simpson 1-D", type: "numeric" },
  { key: "evenness", label: "Pielou evenness", type: "numeric" },
  { key: "chao1", label: "Chao1", type: "numeric" }
];
function featureFields(view) {
  const meta = view.sampleData;
  const metaKeys = meta.length ? Object.keys(meta[0]).filter((k) => k !== "sample_id") : [];
  const metaFields = metaKeys.map((key) => {
    let sawValue = false;
    let allNumeric = true;
    for (const row of meta) {
      const v = row?.[key];
      if (v == null || v === "") continue;
      sawValue = true;
      if (typeof v !== "number") {
        allNumeric = false;
        break;
      }
    }
    return { key, label: key, type: sawValue && allNumeric ? "numeric" : "categorical" };
  });
  const taken = new Set(metaKeys);
  return [...metaFields, ...COMPUTED_FIELDS.filter((f) => !taken.has(f.key))];
}
function buildFeatureTable(view) {
  const fields = featureFields(view);
  const meta = view.sampleData;
  const metaKeys = meta.length ? Object.keys(meta[0]).filter((k) => k !== "sample_id") : [];
  const qc = computeSampleQC(view);
  const alpha = computeAlphaDiversity(view, { normalization: "none" });
  const qcBy = new Map(qc.map((m) => [m.sampleName, m]));
  const alphaBy = new Map(alpha.map((a) => [a.sampleName, a]));
  const rows = view.sampleNames.map((name, i) => {
    const m = qcBy.get(name);
    const a = alphaBy.get(name);
    const row = { __sample: name };
    for (const key of metaKeys) {
      const v = meta[i]?.[key];
      row[key] = v == null ? null : v;
    }
    row.totalReads = m?.totalReads ?? null;
    row.observedTaxa = m?.nObservedTaxa ?? null;
    row.meanReadsPerTaxon = m?.meanReadPerTaxon ?? null;
    row.dominance = m?.dominance ?? null;
    row.shannon = a?.shannon ?? null;
    row.simpson = a?.simpson ?? null;
    row.evenness = a?.evenness ?? null;
    row.chao1 = a?.chao1 ?? null;
    return row;
  });
  return { fields, rows };
}
const labelOf = (fields, key) => key ? fields.find((f) => f.key === key)?.label ?? key : "";
const typeOf = (fields, key) => key ? fields.find((f) => f.key === key)?.type : void 0;
const axisVal = (fields, key, r) => typeOf(fields, key) === "numeric" ? asNum(r[key]) : asCat(r[key]);
const asNum = (v) => typeof v === "number" ? v : v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : null;
const asCat = (v) => v == null || v === "" ? "Unknown" : String(v);
const color = (i) => CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length];
function categories(rows, key) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const r of rows) {
    const c = asCat(r[key]);
    if (!seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}
function empty(warning) {
  return { data: [], layout: themedLayout({}), warning };
}
function buildCustomTraces(table, spec) {
  const { fields, rows } = table;
  const xLabel = labelOf(fields, spec.x);
  const yLabel = labelOf(fields, spec.y);
  let res;
  switch (spec.geom) {
    case "point":
      res = !spec.x || !spec.y ? empty("Map fields to both the X and Y aesthetics.") : buildPoint(fields, rows, spec, xLabel, yLabel);
      break;
    case "line":
      res = !spec.x || !spec.y ? empty("Map fields to both the X and Y aesthetics.") : buildLine(rows, spec, xLabel, yLabel);
      break;
    case "boxplot":
    case "violin":
      res = !spec.y ? empty("Map a numeric field to the Y aesthetic.") : buildBoxViolin(rows, spec, xLabel, yLabel);
      break;
    case "density":
      res = !spec.x ? empty("Map a numeric field to the X aesthetic.") : buildDensity(fields, rows, spec, xLabel);
      break;
  }
  return applyLayoutOptions(res, spec);
}
function applyLayoutOptions(res, spec) {
  const L = res.layout;
  const boxlike = spec.geom === "boxplot" || spec.geom === "violin";
  const ya = L.yaxis ?? (L.yaxis = {});
  if (spec.yTrans === "log" && !boxlike) ya.type = "log";
  else if (spec.yTrans === "reverse") ya.autorange = "reversed";
  if (L.showlegend) {
    const pos = spec.legendPos ?? "bottom";
    if (pos === "hidden") {
      L.showlegend = false;
    } else if (pos === "bottom") {
      L.legend = { ...L.legend, orientation: "h", x: 0.5, xanchor: "center", y: -0.2, yanchor: "top" };
      L.margin = { ...L.margin, b: Math.max(L.margin?.b ?? 60, 100) };
    } else if (pos === "top") {
      L.legend = { ...L.legend, orientation: "h", x: 0.5, xanchor: "center", y: 1.15, yanchor: "bottom" };
      L.margin = { ...L.margin, t: Math.max(L.margin?.t ?? 10, 30) };
    } else {
      L.legend = { ...L.legend, orientation: "v", x: 1.02, xanchor: "left", y: 0.98, yanchor: "top" };
    }
  }
  return res;
}
function buildPoint(fields, rows, spec, xLabel, yLabel) {
  const { x, y, color: colorAes, shape, size } = spec;
  const colorType = typeOf(fields, colorAes);
  const shapes = shape ? categories(rows, shape) : [];
  const symbolFor = (r) => shape ? SHAPE_SYMBOLS[shapes.indexOf(asCat(r[shape])) % SHAPE_SYMBOLS.length] : "circle";
  const sizeVals = size ? rows.map((r) => asNum(r[size])).filter((v) => v != null) : [];
  const sMin = sizeVals.length ? Math.min(...sizeVals) : 0;
  const sMax = sizeVals.length ? Math.max(...sizeVals) : 0;
  const sizeFor = (r) => {
    if (!size) return 8;
    const v = asNum(r[size]);
    if (v == null || sMax === sMin) return 10;
    return 6 + (v - sMin) / (sMax - sMin) * 16;
  };
  const hover = (r, extra) => `<b>${r.__sample}</b><br>${xLabel}: ${fmt(r[x])}<br>${yLabel}: ${fmt(r[y])}` + (size ? `<br>${labelOf(fields, size)}: ${fmt(r[size])}` : "") + (shape ? `<br>${labelOf(fields, shape)}: ${asCat(r[shape])}` : "") + `<extra>${extra}</extra>`;
  let data;
  if (colorAes && colorType === "categorical") {
    const cats = categories(rows, colorAes);
    data = cats.map((cat, i) => {
      const sub = rows.filter((r) => asCat(r[colorAes]) === cat);
      const c = color(i);
      return {
        type: "scatter",
        mode: "markers",
        name: cat,
        x: sub.map((r) => axisVal(fields, x, r)),
        y: sub.map((r) => axisVal(fields, y, r)),
        marker: {
          color: c,
          opacity: 0.85,
          line: { color: COLORS.surfaceContainerHigh, width: 1 },
          size: sub.map(sizeFor),
          symbol: sub.map(symbolFor)
        },
        text: sub.map((r) => hover(r, cat)),
        hovertemplate: "%{text}"
      };
    });
  } else {
    const numericColor = colorAes && colorType === "numeric";
    data = [{
      type: "scatter",
      mode: "markers",
      name: yLabel,
      x: rows.map((r) => axisVal(fields, x, r)),
      y: rows.map((r) => axisVal(fields, y, r)),
      marker: {
        opacity: 0.85,
        line: { color: COLORS.surfaceContainerHigh, width: 1 },
        size: rows.map(sizeFor),
        symbol: rows.map(symbolFor),
        ...numericColor ? {
          color: rows.map((r) => asNum(r[colorAes])),
          colorscale: [[0, COLORS.tertiaryContainer], [0.5, COLORS.primary], [1, COLORS.onPrimaryContainer]],
          showscale: true,
          colorbar: { title: { text: labelOf(fields, colorAes) }, thickness: 12, outlinewidth: 0 }
        } : { color: COLORS.primary }
      },
      text: rows.map((r) => hover(r, "")),
      hovertemplate: "%{text}"
    }];
  }
  return {
    data,
    layout: themedLayout({
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis: { title: { text: yLabel } },
      showlegend: !!(colorAes && colorType === "categorical"),
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}
function buildLine(rows, spec, xLabel, yLabel) {
  const { x, y, color: colorAes, group } = spec;
  const splitBy = colorAes ?? group;
  const xVal = (r) => asNum(r[x]) ?? asCat(r[x]);
  const sortRows = (rs) => [...rs].sort((a, b) => {
    const na = asNum(a[x]);
    const nb = asNum(b[x]);
    if (na != null && nb != null) return na - nb;
    return asCat(a[x]).localeCompare(asCat(b[x]));
  });
  let data;
  if (splitBy) {
    const cats = categories(rows, splitBy);
    data = cats.map((cat, i) => {
      const sub = sortRows(rows.filter((r) => asCat(r[splitBy]) === cat));
      const c = color(i);
      return {
        type: "scatter",
        mode: "lines+markers",
        name: cat,
        x: sub.map(xVal),
        y: sub.map((r) => asNum(r[y])),
        text: sub.map((r) => String(r.__sample)),
        line: { color: c, width: 2 },
        marker: { color: c, size: 6 },
        hovertemplate: `<b>%{text}</b><br>${xLabel}: %{x}<br>${yLabel}: %{y}<extra>${cat}</extra>`
      };
    });
  } else {
    const sub = sortRows(rows);
    data = [{
      type: "scatter",
      mode: "lines+markers",
      name: yLabel,
      x: sub.map(xVal),
      y: sub.map((r) => asNum(r[y])),
      text: sub.map((r) => String(r.__sample)),
      line: { color: COLORS.primary, width: 2 },
      marker: { color: COLORS.primary, size: 6 },
      hovertemplate: `<b>%{text}</b><br>${xLabel}: %{x}<br>${yLabel}: %{y}<extra></extra>`
    }];
  }
  return {
    data,
    layout: themedLayout({
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis: { title: { text: yLabel } },
      showlegend: !!splitBy,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}
function log10Ticks(minL, maxL) {
  const lo = Math.floor(minL);
  const hi = Math.ceil(maxL);
  const tickvals = [];
  const ticktext = [];
  for (let e = lo; e <= hi; e++) {
    const v = Math.pow(10, e);
    tickvals.push(e);
    ticktext.push(v >= 1 ? String(v) : v.toPrecision(1));
  }
  return { tickvals, ticktext };
}
function buildBoxViolin(rows, spec, xLabel, yLabel) {
  const { x, y, color: colorAes, fill, geom } = spec;
  const isViolin = geom === "violin";
  const logY = spec.yTrans === "log";
  const yValid = (r) => {
    const v = asNum(r[y]);
    return v != null && (!logY || v > 0);
  };
  const yVal = (r) => {
    const v = asNum(r[y]);
    return logY ? Math.log10(v) : v;
  };
  rows = rows.filter(yValid);
  const base = (extra) => isViolin ? { type: "violin", points: "all", jitter: 0.3, pointpos: 0, meanline: { visible: true }, ...extra } : { type: "box", boxpoints: "all", jitter: 0.3, pointpos: 0, ...extra };
  const fillCats = fill ? categories(rows, fill) : [];
  const colorCats = colorAes ? categories(rows, colorAes) : [];
  const splitFields = [...new Set([fill, colorAes].filter((f) => !!f))];
  const dodge = !!x && splitFields.some((f) => f !== x);
  const legendWorthy = splitFields.some((f) => f !== x);
  const interiorFor = (r, lineCol) => fill ? color(fillCats.indexOf(asCat(r[fill]))) + "40" : colorAes ? lineCol + "1a" : COLORS.primary + "20";
  const outlineFor = (r) => colorAes ? color(colorCats.indexOf(asCat(r[colorAes]))) : fill ? COLORS.onSurfaceVariant : COLORS.primary;
  const yTok = logY ? "%{customdata}" : "%{y}";
  let data;
  if (splitFields.length === 0) {
    const c = COLORS.primary;
    data = [base({
      name: yLabel,
      y: rows.map(yVal),
      x: x ? rows.map((r) => asCat(r[x])) : void 0,
      text: rows.map((r) => String(r.__sample)),
      customdata: rows.map((r) => asNum(r[y])),
      marker: { color: c, size: 5, opacity: 0.7, line: { color: COLORS.primaryContainer, width: 1 } },
      line: { color: c, width: 2 },
      fillcolor: c + "20",
      hovertemplate: `<b>%{text}</b><br>${yLabel}: ${yTok}<extra></extra>`
    })];
  } else {
    const combos = /* @__PURE__ */ new Map();
    for (const r of rows) {
      const key = splitFields.map((f) => asCat(r[f])).join(" · ");
      (combos.get(key) ?? combos.set(key, []).get(key)).push(r);
    }
    data = [...combos.entries()].map(([key, sub]) => {
      const rep = sub[0];
      const lineCol = outlineFor(rep);
      return base({
        name: key,
        y: sub.map(yVal),
        x: sub.map((r) => x ? asCat(r[x]) : key),
        text: sub.map((r) => String(r.__sample)),
        customdata: sub.map((r) => asNum(r[y])),
        marker: { color: lineCol, size: 5, opacity: 0.8, line: { color: COLORS.surfaceContainerHigh, width: 1 } },
        line: { color: lineCol, width: 2 },
        fillcolor: interiorFor(rep, lineCol),
        hovertemplate: `<b>%{text}</b><br>${yLabel}: ${yTok}<extra>${key}</extra>`
      });
    });
  }
  const yl = rows.map(yVal);
  const yaxis = logY && yl.length ? { title: { text: `${yLabel} (log₁₀)` }, ...log10Ticks(Math.min(...yl), Math.max(...yl)) } : { title: { text: yLabel } };
  return {
    data,
    layout: themedLayout({
      ...isViolin ? { violinmode: dodge ? "group" : "overlay" } : { boxmode: dodge ? "group" : "overlay" },
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis,
      showlegend: legendWorthy,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}
function kde(values) {
  const v = values.filter((x) => Number.isFinite(x));
  const n = v.length;
  if (n < 2) return null;
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const variance = v.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  if (sd === 0) return null;
  const h = 1.06 * sd * Math.pow(n, -1 / 5);
  const lo = Math.min(...v) - 3 * h;
  const hi = Math.max(...v) + 3 * h;
  const steps = 128;
  const gx = [];
  const gy = [];
  const norm = 1 / (n * h * Math.sqrt(2 * Math.PI));
  for (let i = 0; i < steps; i++) {
    const x = lo + (hi - lo) * i / (steps - 1);
    let sum = 0;
    for (const xi of v) {
      const u = (x - xi) / h;
      sum += Math.exp(-0.5 * u * u);
    }
    gx.push(x);
    gy.push(norm * sum);
  }
  return { x: gx, y: gy };
}
function buildDensity(fields, rows, spec, xLabel) {
  const { x, color: colorAes, fill } = spec;
  if (typeOf(fields, x) !== "numeric") return empty("Density needs a numeric field on the X aesthetic.");
  const fillCats = fill ? categories(rows, fill) : [];
  const colorCats = colorAes ? categories(rows, colorAes) : [];
  const splitFields = [...new Set([fill, colorAes].filter((f) => !!f))];
  const trace = (name, sub, lineCol, areaCol) => {
    const vals = sub.map((r) => asNum(r[x])).filter((n) => n != null);
    const d = kde(vals);
    if (!d) return null;
    return {
      type: "scatter",
      mode: "lines",
      name,
      showlegend: splitFields.length > 0,
      x: d.x,
      y: d.y,
      line: { color: lineCol, width: 2 },
      fill: "tozeroy",
      fillcolor: areaCol + "25",
      hovertemplate: `${xLabel}: %{x:.3f}<br>density: %{y:.3f}<extra>${name}</extra>`
    };
  };
  let data;
  if (splitFields.length === 0) {
    const t = trace(xLabel, rows, COLORS.primary, COLORS.primary);
    data = t ? [t] : [];
  } else {
    const combos = /* @__PURE__ */ new Map();
    for (const r of rows) {
      const key = splitFields.map((f) => asCat(r[f])).join(" · ");
      (combos.get(key) ?? combos.set(key, []).get(key)).push(r);
    }
    data = [...combos.entries()].map(([key, sub]) => {
      const rep = sub[0];
      const lineCol = colorAes ? color(colorCats.indexOf(asCat(rep[colorAes]))) : COLORS.primary;
      const areaCol = fill ? color(fillCats.indexOf(asCat(rep[fill]))) : lineCol;
      return trace(key, sub, lineCol, areaCol);
    }).filter((t) => t != null);
  }
  if (data.length === 0) return empty("Not enough numeric values to estimate a density.");
  return {
    data,
    layout: themedLayout({
      xaxis: { title: { text: xLabel }, automargin: true },
      yaxis: { title: { text: "Density" } },
      showlegend: splitFields.length > 0,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }),
    warning: null
  };
}
function fmt(v) {
  if (v == null || v === "") return "—";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3);
  return String(v);
}
function ObservedTaxaPlot($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      qcMetrics,
      groupBy = null,
      phyloseqData = null,
      chartStyle = "bar",
      sortByGroup = false
    } = $$props;
    const grouped = derived(() => !!(groupBy && phyloseqData));
    const groupOf = derived(() => (() => {
      const map = /* @__PURE__ */ new Map();
      if (grouped()) {
        for (let i = 0; i < phyloseqData.sampleNames.length; i++) {
          map.set(phyloseqData.sampleNames[i], phyloseqData.sampleData[i]?.[groupBy]?.toString() ?? "Unknown");
        }
      }
      return map;
    })());
    const sorted = derived(() => (() => {
      const base = [...qcMetrics].sort((a, b) => b.nObservedTaxa - a.nObservedTaxa);
      if (chartStyle === "bar" && grouped() && sortByGroup) {
        const order = Array.from(new Set(base.map((m) => groupOf().get(m.sampleName) ?? "Unknown")));
        return base.sort((a, b) => {
          const ga = order.indexOf(groupOf().get(a.sampleName) ?? "Unknown");
          const gb = order.indexOf(groupOf().get(b.sampleName) ?? "Unknown");
          return ga - gb || b.nObservedTaxa - a.nObservedTaxa;
        });
      }
      return base;
    })());
    const boxResult = derived(() => {
      const fields = [];
      if (grouped()) fields.push({ key: groupBy, label: groupBy, type: "categorical" });
      fields.push({ key: "observed", label: "Observed Taxa", type: "numeric" });
      const rows = sorted().map((m) => {
        const row = { __sample: m.sampleName, observed: m.nObservedTaxa };
        if (grouped()) row[groupBy] = groupOf().get(m.sampleName) ?? "Unknown";
        return row;
      });
      const spec = {
        geom: "boxplot",
        x: null,
        y: "observed",
        color: grouped() ? groupBy : null,
        fill: null,
        shape: null,
        size: null,
        group: null,
        legendPos: "right"
      };
      return buildCustomTraces({ fields, rows }, spec);
    });
    const barData = derived(() => (() => {
      if (!grouped()) {
        return [
          {
            type: "bar",
            x: sorted().map((m) => m.sampleName),
            y: sorted().map((m) => m.nObservedTaxa),
            marker: { color: COLORS.tertiary, opacity: 0.75, line: { width: 0 } },
            hovertemplate: "<b>%{x}</b><br>Observed taxa: %{y}<extra></extra>",
            name: "Observed Taxa"
          }
        ];
      }
      const groups = /* @__PURE__ */ new Map();
      for (const m of sorted()) {
        const g = groupOf().get(m.sampleName) ?? "Unknown";
        if (!groups.has(g)) groups.set(g, { x: [], y: [] });
        const entry = groups.get(g);
        entry.x.push(m.sampleName);
        entry.y.push(m.nObservedTaxa);
      }
      return Array.from(groups.entries()).map(([group, d], i) => ({
        type: "bar",
        x: d.x,
        y: d.y,
        name: group,
        marker: {
          color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
          opacity: 0.8,
          line: { width: 0 }
        },
        hovertemplate: `<b>%{x}</b><br>Observed taxa: %{y}<br>${groupBy}: ${group}<extra></extra>`
      }));
    })());
    const barLayout = derived(() => themedLayout({
      xaxis: {
        title: { text: "Sample" },
        tickangle: -45,
        automargin: true,
        tickfont: { color: COLORS.onSurfaceVariant, size: 10 },
        ...grouped() ? {
          categoryorder: "array",
          categoryarray: sorted().map((m) => m.sampleName)
        } : {}
      },
      yaxis: { title: { text: "Observed Taxa" } },
      showlegend: grouped(),
      margin: { l: 70, r: 20, t: 10, b: 90 }
    }));
    if (qcMetrics.length === 0) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-u13b43">No samples to display.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div>`);
      if (chartStyle === "box") {
        $$renderer2.push("<!--[0-->");
        PlotlyChart($$renderer2, {
          data: boxResult().data,
          layout: boxResult().layout,
          height: 280,
          class: "w-full"
        });
      } else {
        $$renderer2.push("<!--[-1-->");
        PlotlyChart($$renderer2, {
          data: barData(),
          layout: barLayout(),
          height: 280,
          class: "w-full"
        });
      }
      $$renderer2.push(`<!--]--> <p class="text-[11px] text-on-surface-variant mt-2 italic svelte-u13b43">Taxa with at least one read per sample, sorted by richness. Sensitive to sequencing depth and to the chosen rank level.</p></div>`);
    }
    $$renderer2.push(`<!--]-->`);
  });
}
function AlphaDiversity($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { results, params, phyloseqData } = $$props;
    const metricMeta = {
      shannon: {
        label: "Shannon H'",
        description: "Shannon entropy — sensitive to rare species. Higher = more diverse and even.",
        unit: "nats"
      },
      simpson: {
        label: "Simpson 1-D",
        description: "Simpson dominance complement — probability two random individuals differ. Range 0–1.",
        unit: "index"
      },
      observed: {
        label: "Observed Richness",
        description: "Raw count of taxa with ≥1 read. Sensitive to sequencing depth.",
        unit: "taxa"
      },
      chao1: {
        label: "Chao1",
        description: "Chao1 richness estimator — accounts for undetected rare taxa using singletons/doubletons.",
        unit: "taxa (est.)"
      }
    };
    const activeMetrics = derived(() => params.metrics.filter((m) => m in metricMeta));
    const table = derived(() => {
      const groupBy = params.groupBy;
      const fields = [];
      if (groupBy) fields.push({ key: groupBy, label: groupBy, type: "categorical" });
      fields.push({ key: "shannon", label: "Shannon H'", type: "numeric" }, { key: "simpson", label: "Simpson 1-D", type: "numeric" }, { key: "observed", label: "Observed", type: "numeric" }, { key: "chao1", label: "Chao1", type: "numeric" });
      const rows = results.map((r, i) => {
        const row = {
          __sample: r.sampleName,
          shannon: r.shannon,
          simpson: r.simpson,
          observed: r.observed,
          chao1: r.chao1
        };
        if (groupBy) row[groupBy] = phyloseqData?.sampleData[i]?.[groupBy]?.toString() ?? null;
        return row;
      });
      return { fields, rows };
    });
    function boxResult(metric) {
      const spec = {
        geom: "boxplot",
        x: null,
        y: metric,
        color: params.groupBy ?? null,
        fill: null,
        shape: null,
        size: null,
        group: null,
        legendPos: "right"
      };
      const res = buildCustomTraces(table(), spec);
      const ya = res.layout.yaxis ??= {};
      ya.title = {
        ...ya.title,
        text: `${metricMeta[metric].label} (${metricMeta[metric].unit})`
      };
      return res;
    }
    const scatter = derived(() => buildCustomTraces(table(), {
      geom: "point",
      x: "shannon",
      y: "simpson",
      color: params.groupBy ?? "observed",
      fill: null,
      shape: null,
      size: null,
      group: null,
      legendPos: "right"
    }));
    $$renderer2.push(`<div class="space-y-8"><!--[-->`);
    const each_array = ensure_array_like(activeMetrics());
    for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
      let metric = each_array[$$index];
      const res = boxResult(metric);
      $$renderer2.push(`<div><div class="flex items-start gap-3 mb-3"><div class="flex-1"><h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant">${escape_html(metricMeta[metric].label)}</h4> <p class="text-[11px] text-on-surface-variant mt-1 italic">${escape_html(metricMeta[metric].description)}</p></div></div> `);
      PlotlyChart($$renderer2, {
        data: res.data,
        layout: res.layout,
        height: 220,
        class: "w-full"
      });
      $$renderer2.push(`<!----></div>`);
    }
    $$renderer2.push(`<!--]--> `);
    if (activeMetrics().includes("shannon") && activeMetrics().includes("simpson")) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div><h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1">Diversity Landscape: Shannon vs. Simpson</h4> <p class="text-[11px] text-on-surface-variant mb-3 italic">Samples with high Shannon but low Simpson have high richness but are dominated by few taxa.
        ${escape_html(params.groupBy ? `Color-coded by ${params.groupBy}.` : "Color intensity encodes observed richness.")}</p> `);
      PlotlyChart($$renderer2, {
        data: scatter().data,
        layout: scatter().layout,
        height: 260,
        class: "w-full"
      });
      $$renderer2.push(`<!----></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function AbundancePlot($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      data,
      groupBy = null,
      taxon = null,
      showViolin = false,
      logScale = false,
      excludeAbsent = false,
      da = null,
      daComputing = false
    } = $$props;
    const fmtP = (p) => p < 1e-3 ? p.toExponential(1) : p.toFixed(3);
    const fmtAbund = (v) => v === 0 ? "0" : v < 1e-3 ? v.toExponential(1) : v.toPrecision(3);
    function median(values) {
      if (values.length === 0) return NaN;
      const s = [...values].sort((a, b) => a - b);
      const m = s.length >> 1;
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    const taxonIdx = derived(() => taxon ? data.taxaNames.indexOf(taxon) : -1);
    const rawValues = derived(() => (() => {
      if (taxonIdx() < 0) return [];
      const { nSamples } = data;
      return Array.from({ length: nSamples }, (_, j) => data.otuMatrix[taxonIdx() * nSamples + j]);
    })());
    const daStats = derived(() => (() => {
      if (!groupBy) return null;
      if (daComputing) return { state: "computing" };
      if (!da) return null;
      if (da.note) return { state: "note", note: da.note };
      const r = taxon ? da.byTaxon.get(taxon) : null;
      if (!r) return null;
      const topGroup = da.groups.reduce((a, b) => r.groupMedians[b] > r.groupMedians[a] ? b : a, da.groups[0]);
      const buckets = new Map(da.groups.map((g) => [g, []]));
      for (let j = 0; j < rawValues().length; j++) {
        const g = data.sampleData[j]?.[groupBy]?.toString() ?? "Unknown";
        buckets.get(g)?.push(rawValues()[j]);
      }
      const rows = da.groups.map((g) => {
        const vals = buckets.get(g) ?? [];
        const present = vals.filter((v) => v > 0).length;
        return {
          group: g,
          n: vals.length,
          prevalence: vals.length ? present / vals.length : 0,
          medianAbundance: median(vals),
          medianClr: r.groupMedians[g] ?? NaN,
          isTop: g === topGroup
        };
      });
      const multiGroup = da.groups.length > 2;
      const pairs = r.pairwise.map((c) => ({
        label: `${c.groupA} vs ${c.groupB}`,
        direction: c.direction,
        effectSize: c.effectSize,
        pValue: c.pValue,
        qValue: c.qValue,
        sig: c.qValue < 0.05
      }));
      return {
        state: "ok",
        multiGroup,
        label: da.test === "wilcoxon" ? "CLR · Wilcoxon rank-sum" : "CLR · Kruskal–Wallis (omnibus)",
        statText: da.test === "wilcoxon" ? `Δ CLR = ${r.pairwise[0].effectSize >= 0 ? "+" : ""}${r.pairwise[0].effectSize.toFixed(2)}` : `H = ${r.omnibusStatistic.toFixed(2)}`,
        pValue: r.omnibusP,
        qValue: r.omnibusQ,
        sig: r.omnibusQ < 0.05,
        rows,
        pairs
      };
    })());
    const pseudocount = derived(() => (() => {
      let min = Infinity;
      for (const v of rawValues()) if (v > 0 && v < min) min = v;
      return Number.isFinite(min) ? min / 2 : 0.5;
    })());
    function plotted(v) {
      if (excludeAbsent && v <= 0) return null;
      if (logScale && v <= 0) return pseudocount();
      return v;
    }
    const table = derived(() => {
      const fields = [];
      if (groupBy) fields.push({ key: groupBy, label: groupBy, type: "categorical" });
      fields.push({ key: "abundance", label: "Abundance", type: "numeric" });
      const rows = [];
      if (taxonIdx() >= 0) {
        for (let j = 0; j < rawValues().length; j++) {
          const y = plotted(rawValues()[j]);
          if (y === null) continue;
          const row = { __sample: data.sampleNames[j], abundance: y };
          if (groupBy) row[groupBy] = data.sampleData[j]?.[groupBy]?.toString() ?? "Unknown";
          rows.push(row);
        }
      }
      return { fields, rows };
    });
    const plotResult = derived(() => {
      const spec = {
        geom: showViolin ? "violin" : "boxplot",
        x: null,
        y: "abundance",
        color: groupBy ?? null,
        fill: null,
        shape: null,
        size: null,
        group: null,
        legendPos: "right"
      };
      const res = buildCustomTraces(table(), spec);
      const ya = res.layout.yaxis ??= {};
      ya.title = { text: logScale ? "Abundance (log10)" : "Abundance" };
      if (logScale) ya.type = "log";
      return res;
    });
    const caption = derived(() => (() => {
      const parts = [];
      if (logScale && !excludeAbsent) parts.push(`Absent samples plotted at a pseudocount of ${pseudocount().toPrecision(3)} (½ the minimum detected abundance).`);
      if (excludeAbsent) parts.push("Samples where the taxon is absent are excluded.");
      return parts.join(" ");
    })());
    if (!taxon) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-6 text-center italic svelte-6j9x9m">Select a taxon to plot its abundance.</p>`);
    } else if (taxonIdx() < 0) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-6 text-center italic svelte-6j9x9m">"${escape_html(taxon)}" is not present at this rank level or after filtering.</p>`);
    } else if (plotResult().data.length === 0) {
      $$renderer2.push("<!--[2-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-6 text-center italic svelte-6j9x9m">No samples to display for this taxon.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div><h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1 svelte-6j9x9m">${escape_html(taxon)}</h4> `);
      if (daStats()) {
        $$renderer2.push("<!--[0-->");
        if (daStats().state === "computing") {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<p class="da-note svelte-6j9x9m">Computing differential abundance…</p>`);
        } else if (daStats().state === "note") {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`<p class="da-note svelte-6j9x9m">${escape_html(daStats().note)}</p>`);
        } else if (daStats().state === "ok") {
          $$renderer2.push("<!--[2-->");
          $$renderer2.push(`<div class="da-card mb-3 svelte-6j9x9m"><div class="da-head svelte-6j9x9m"><span class="da-label svelte-6j9x9m">${escape_html(daStats().label)}</span> <span class="da-stat svelte-6j9x9m">${escape_html(daStats().statText)}</span> <span class="da-p svelte-6j9x9m">p = ${escape_html(fmtP(daStats().pValue))} · q = ${escape_html(fmtP(daStats().qValue))}</span> <span${attr_class(`da-badge ${stringify(daStats().sig ? "sig" : "ns")}`, "svelte-6j9x9m")}>${escape_html(daStats().sig ? "q < 0.05" : "n.s.")}</span></div> <table class="da-table svelte-6j9x9m"><thead class="svelte-6j9x9m"><tr><th class="left svelte-6j9x9m">Group</th><th class="svelte-6j9x9m">n</th><th class="svelte-6j9x9m">Prevalence</th><th class="svelte-6j9x9m">Median abund.</th><th class="svelte-6j9x9m">Median CLR</th></tr></thead><tbody class="svelte-6j9x9m"><!--[-->`);
          const each_array = ensure_array_like(daStats().rows);
          for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
            let row = each_array[$$index];
            $$renderer2.push(`<tr${attr_class(clsx(row.isTop ? "top" : ""), "svelte-6j9x9m")}><td class="left svelte-6j9x9m">${escape_html(row.group)}${escape_html(row.isTop ? " ▲" : "")}</td><td class="svelte-6j9x9m">${escape_html(row.n)}</td><td class="svelte-6j9x9m">${escape_html((row.prevalence * 100).toFixed(0))}%</td><td class="svelte-6j9x9m">${escape_html(fmtAbund(row.medianAbundance))}</td><td class="svelte-6j9x9m">${escape_html(Number.isNaN(row.medianClr) ? "—" : row.medianClr.toFixed(2))}</td></tr>`);
          }
          $$renderer2.push(`<!--]--></tbody></table> `);
          if (daStats().multiGroup) {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<div class="da-subhead svelte-6j9x9m">Pairwise contrasts (CLR · Wilcoxon, BH-FDR per contrast)</div> <table class="da-table svelte-6j9x9m"><thead class="svelte-6j9x9m"><tr><th class="left svelte-6j9x9m">Comparison</th><th class="left svelte-6j9x9m">Higher in</th><th class="svelte-6j9x9m">Δ CLR</th><th class="svelte-6j9x9m">p</th><th class="svelte-6j9x9m">q</th><th class="svelte-6j9x9m"></th></tr></thead><tbody class="svelte-6j9x9m"><!--[-->`);
            const each_array_1 = ensure_array_like(daStats().pairs);
            for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
              let pair = each_array_1[$$index_1];
              $$renderer2.push(`<tr${attr_class(clsx(pair.sig ? "top" : ""), "svelte-6j9x9m")}><td class="left svelte-6j9x9m">${escape_html(pair.label)}</td><td class="left svelte-6j9x9m">${escape_html(pair.direction)}</td><td class="svelte-6j9x9m">${escape_html(pair.effectSize >= 0 ? "+" : "")}${escape_html(pair.effectSize.toFixed(2))}</td><td class="svelte-6j9x9m">${escape_html(fmtP(pair.pValue))}</td><td class="svelte-6j9x9m">${escape_html(fmtP(pair.qValue))}</td><td class="svelte-6j9x9m"><span${attr_class(`da-badge ${stringify(pair.sig ? "sig" : "ns")}`, "svelte-6j9x9m")}>${escape_html(pair.sig ? "q<0.05" : "n.s.")}</span></td></tr>`);
            }
            $$renderer2.push(`<!--]--></tbody></table>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--></div>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]-->`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      PlotlyChart($$renderer2, {
        data: plotResult().data,
        layout: plotResult().layout,
        height: 300,
        class: "w-full"
      });
      $$renderer2.push(`<!----> `);
      if (caption()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="text-[11px] text-on-surface-variant mt-2 italic svelte-6j9x9m">${escape_html(caption())}</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></div>`);
    }
    $$renderer2.push(`<!--]-->`);
  });
}
const NUM = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";
const RANGE_RE = new RegExp(`^(${NUM})\\s*(?:\\.\\.|:)\\s*(${NUM})$`);
const CMP_RE = new RegExp(`^(>=|<=|>|<|=)?\\s*(${NUM})$`);
function matchNumeric(expr, value) {
  const e = expr.trim();
  if (!e) return true;
  if (value == null || Number.isNaN(value)) return false;
  const range = e.match(RANGE_RE);
  if (range) {
    const lo = Number(range[1]);
    const hi = Number(range[2]);
    return value >= Math.min(lo, hi) && value <= Math.max(lo, hi);
  }
  const cmp = e.match(CMP_RE);
  if (cmp) {
    const op = cmp[1] || "=";
    const n = Number(cmp[2]);
    switch (op) {
      case ">":
        return value > n;
      case ">=":
        return value >= n;
      case "<":
        return value < n;
      case "<=":
        return value <= n;
      default:
        return value === n;
    }
  }
  return true;
}
function matchText(expr, value) {
  const e = expr.trim().toLowerCase();
  if (!e) return true;
  if (value == null) return false;
  return String(value).toLowerCase().includes(e);
}
function DifferentialAbundanceModule($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { block, store: store2 } = $$props;
    let sortCol = "q";
    let sortDir = 1;
    let search = "";
    let colFilters = {};
    let contrastChoice = "omnibus";
    const anyColFilter = derived(() => Object.values(colFilters).some((v) => v.trim().length > 0));
    const sortArrow = (col) => sortCol === col ? " ▲" : "";
    const p = derived(() => block.params);
    const run = derived(() => store2.daRun(block.id));
    const running = derived(() => store2.blockIsRunning(block.id));
    const stale = derived(() => store2.daIsStale(block));
    const task = derived(() => store2.tasks.find((t) => t.blockId === block.id) ?? null);
    const canRun = derived(() => !!p().groupBy && (p().ranks?.length ?? 0) > 0 && !running());
    const topN = derived(() => p().topN ?? 20);
    const fmtP = (v) => v < 1e-3 ? v.toExponential(1) : v.toFixed(3);
    const fmtEff = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
    const PAIR_SEP = "|||";
    const pairKey = (a, b) => `${a}${PAIR_SEP}${b}`;
    function topPair(t) {
      return t.pairwise.reduce((best, c) => Math.abs(c.effectSize) > Math.abs(best.effectSize) ? c : best, t.pairwise[0]);
    }
    const contrasts = derived(() => (() => {
      const rd = run()?.ranks.find((r) => r.result.test);
      const first = rd ? rd.result.byTaxon.values().next().value : void 0;
      return first ? first.pairwise.map((c) => ({
        key: pairKey(c.groupA, c.groupB),
        label: `${c.groupA} vs ${c.groupB}`
      })) : [];
    })());
    const multiGroup = derived(() => contrasts().length > 1);
    const activeContrast = derived(() => contrastChoice !== "omnibus" && contrasts().some((c) => c.key === contrastChoice) ? contrastChoice : "omnibus");
    const allRows = derived(() => (() => {
      if (!run()) return [];
      const rows = [];
      for (const rd of run().ranks) {
        if (!rd.result.test) continue;
        for (const t of rd.result.byTaxon.values()) {
          if (activeContrast() === "omnibus") {
            const tp = topPair(t);
            rows.push({
              rank: rd.rankLabel,
              taxon: t.taxon,
              prevalence: t.prevalence,
              pValue: t.omnibusP,
              qValue: t.omnibusQ,
              effectSize: tp.effectSize,
              contrast: `${tp.groupA} vs ${tp.groupB}`,
              direction: tp.direction,
              sig: t.omnibusQ < 0.05
            });
          } else {
            const c = t.pairwise.find((pw) => pairKey(pw.groupA, pw.groupB) === activeContrast());
            if (!c) continue;
            rows.push({
              rank: rd.rankLabel,
              taxon: t.taxon,
              prevalence: t.prevalence,
              pValue: c.pValue,
              qValue: c.qValue,
              effectSize: c.effectSize,
              contrast: `${c.groupA} vs ${c.groupB}`,
              direction: c.direction,
              sig: c.qValue < 0.05
            });
          }
        }
      }
      return rows;
    })());
    const filteredRows = derived(() => (() => {
      const q = search.trim().toLowerCase();
      const f = colFilters;
      return allRows().filter((r) => {
        if (q && !(r.taxon.toLowerCase().includes(q) || r.rank.toLowerCase().includes(q))) return false;
        if (!matchText(f.rank ?? "", r.rank)) return false;
        if (!matchText(f.taxon ?? "", r.taxon)) return false;
        if (!matchNumeric(f.prevalence ?? "", r.prevalence * 100)) return false;
        if (!matchText(f.direction ?? "", `${r.direction} ${r.contrast}`)) return false;
        if (!matchNumeric(f.effect ?? "", r.effectSize)) return false;
        if (!matchNumeric(f.p ?? "", r.pValue)) return false;
        if (!matchNumeric(f.q ?? "", r.qValue)) return false;
        const sig = f.sig ?? "";
        if (sig === "sig" && !r.sig) return false;
        if (sig === "ns" && r.sig) return false;
        return true;
      });
    })());
    const sortedRows = derived(() => (() => {
      const rows = [...filteredRows()];
      const dir = sortDir;
      const cmp = {
        rank: (a, b) => a.rank.localeCompare(b.rank) || a.taxon.localeCompare(b.taxon),
        taxon: (a, b) => a.taxon.localeCompare(b.taxon),
        prevalence: (a, b) => a.prevalence - b.prevalence,
        effect: (a, b) => a.effectSize - b.effectSize,
        p: (a, b) => a.pValue - b.pValue,
        q: (a, b) => a.qValue - b.qValue || a.pValue - b.pValue
      };
      rows.sort((a, b) => cmp[sortCol](a, b) * dir);
      return rows;
    })());
    const visibleRows = derived(() => sortedRows().slice(0, topN()));
    const nSignificant = derived(() => allRows().filter((r) => r.sig).length);
    const testLabel = derived(() => run()?.ranks.find((r) => r.result.test)?.result.test === "kruskal-wallis" ? "CLR · Kruskal–Wallis (BH-FDR)" : "CLR · Wilcoxon rank-sum (BH-FDR)");
    const groups = derived(() => run()?.ranks[0]?.result.groups ?? []);
    const rankNotes = derived(() => run() ? run().ranks.filter((r) => r.result.note) : []);
    $$renderer2.push(`<div class="da-module svelte-1tcym7u"><div class="run-row svelte-1tcym7u"><button class="run-btn svelte-1tcym7u"${attr("disabled", !canRun(), true)}>`);
    if (running()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<span class="material-symbols-outlined animate-spin" style="font-size:16px">progress_activity</span> Running…`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<span class="material-symbols-outlined" style="font-size:16px">play_arrow</span> ${escape_html(run() ? "Re-run statistics" : "Run statistics")}`);
    }
    $$renderer2.push(`<!--]--></button> `);
    if (running() && task()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<span class="run-progress svelte-1tcym7u">Rank ${escape_html(Math.min(task().done + 1, task().total))} of ${escape_html(task().total)}…</span>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (run() && !running()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="dl-btn svelte-1tcym7u"><span class="material-symbols-outlined" style="font-size:15px">download</span> Download full table (CSV)</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> `);
    if (!p().groupBy) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="da-hint svelte-1tcym7u">Pick a <strong class="svelte-1tcym7u">Group / color by</strong> variable in the parameters (tune icon) — taxa are tested pairwise across its groups.</p>`);
    } else if ((p().ranks?.length ?? 0) === 0) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<p class="da-hint svelte-1tcym7u">Select one or more <strong class="svelte-1tcym7u">ranks to test</strong> in the parameters, then run.</p>`);
    } else if (!run() && !running()) {
      $$renderer2.push("<!--[2-->");
      $$renderer2.push(`<p class="da-hint svelte-1tcym7u">Submit the run to compute differential abundance across ${escape_html(p().ranks?.length)} rank${escape_html((p().ranks?.length ?? 0) > 1 ? "s" : "")} for <strong class="svelte-1tcym7u">${escape_html(p().groupBy)}</strong>. Computation runs in the background — the table appears here when it returns.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (running() && !run()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="da-computing svelte-1tcym7u"><span class="material-symbols-outlined animate-spin svelte-1tcym7u">progress_activity</span> Computing differential abundance${escape_html(task() ? ` (rank ${Math.min(task().done + 1, task().total)} / ${task().total})` : "")}…</div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (run()) {
      $$renderer2.push("<!--[0-->");
      if (stale()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="stale-banner svelte-1tcym7u"><span class="material-symbols-outlined" style="font-size:15px">update</span> Parameters changed since this run — re-run to refresh the table.</div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> <div class="summary svelte-1tcym7u"><span class="sum-label svelte-1tcym7u">${escape_html(testLabel())}</span> <span class="sum-meta svelte-1tcym7u">${escape_html(run().groupBy)}: ${escape_html(groups().join(", "))}</span> <span class="sum-meta svelte-1tcym7u">${escape_html(run().ranks.filter((r) => r.result.test).length)} rank${escape_html(run().ranks.filter((r) => r.result.test).length > 1 ? "s" : "")} · ${escape_html(allRows().length)} taxa tested</span> <span class="sum-sig svelte-1tcym7u">${escape_html(nSignificant())} significant (q &lt; 0.05)</span></div> <!--[-->`);
      const each_array = ensure_array_like(rankNotes());
      for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
        let rn = each_array[$$index];
        $$renderer2.push(`<p class="da-hint svelte-1tcym7u">${escape_html(rn.rankLabel)}: ${escape_html(rn.result.note)}</p>`);
      }
      $$renderer2.push(`<!--]--> `);
      if (multiGroup()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="sort-row svelte-1tcym7u"><span class="sort-caption svelte-1tcym7u">Comparison</span> `);
        $$renderer2.select(
          {
            class: "contrast-select",
            value: activeContrast(),
            onchange: (e) => contrastChoice = e.target.value
          },
          ($$renderer3) => {
            $$renderer3.option({ value: "omnibus" }, ($$renderer4) => {
              $$renderer4.push(`Omnibus · all groups (Kruskal–Wallis)`);
            });
            $$renderer3.push(`<!--[-->`);
            const each_array_1 = ensure_array_like(contrasts());
            for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
              let c = each_array_1[$$index_1];
              $$renderer3.option({ value: c.key }, ($$renderer4) => {
                $$renderer4.push(`${escape_html(c.label)}`);
              });
            }
            $$renderer3.push(`<!--]-->`);
          },
          "svelte-1tcym7u"
        );
        $$renderer2.push(`</div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (allRows().length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="sort-row svelte-1tcym7u"><div class="search-box svelte-1tcym7u"><span class="material-symbols-outlined" style="font-size:15px">search</span> <input type="text" placeholder="Filter taxa…"${attr("value", search)} class="svelte-1tcym7u"/> `);
        {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></div> <button${attr_class(`colfilter-toggle ${stringify("")}`, "svelte-1tcym7u")}><span class="material-symbols-outlined" style="font-size:14px">filter_alt</span> Column filters${escape_html(anyColFilter() ? " ·" : "")}</button> `);
        if (anyColFilter()) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<button class="clear-colfilters svelte-1tcym7u">Clear</button>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--> <span class="sort-caption svelte-1tcym7u">Showing ${escape_html(Math.min(topN(), sortedRows().length))} of ${escape_html(sortedRows().length)}${escape_html(anyColFilter() ? ` matched` : "")} · click a column to sort</span></div> <div class="table-wrap svelte-1tcym7u"><table class="da-table svelte-1tcym7u"><thead class="svelte-1tcym7u"><tr><th class="left sortable svelte-1tcym7u">Rank${escape_html(sortArrow("rank"))}</th><th class="left sortable svelte-1tcym7u">Taxon${escape_html(sortArrow("taxon"))}</th><th class="sortable svelte-1tcym7u">Prevalence${escape_html(sortArrow("prevalence"))}</th><th class="left svelte-1tcym7u">Higher in${escape_html(multiGroup() && activeContrast() === "omnibus" ? " (contrast)" : "")}</th><th class="sortable svelte-1tcym7u">Δ CLR${escape_html(sortArrow("effect"))}</th><th class="sortable svelte-1tcym7u">p${escape_html(sortArrow("p"))}</th><th class="sortable svelte-1tcym7u">q${escape_html(sortArrow("q"))}</th><th class="svelte-1tcym7u"></th></tr>`);
        {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></thead><tbody class="svelte-1tcym7u"><!--[-->`);
        const each_array_2 = ensure_array_like(visibleRows());
        for (let $$index_2 = 0, $$length = each_array_2.length; $$index_2 < $$length; $$index_2++) {
          let row = each_array_2[$$index_2];
          $$renderer2.push(`<tr${attr_class(clsx(row.sig ? "sig" : ""), "svelte-1tcym7u")}><td class="left rank-cell svelte-1tcym7u">${escape_html(row.rank)}</td><td class="left taxon-cell svelte-1tcym7u"${attr("title", row.taxon)}>${escape_html(row.taxon)}</td><td class="svelte-1tcym7u">${escape_html((row.prevalence * 100).toFixed(0))}%</td><td class="left svelte-1tcym7u">${escape_html(row.direction)} `);
          if (multiGroup() && activeContrast() === "omnibus") {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<span class="contrast svelte-1tcym7u">· ${escape_html(row.contrast)}</span>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--></td><td class="svelte-1tcym7u">${escape_html(fmtEff(row.effectSize))}</td><td class="svelte-1tcym7u">${escape_html(fmtP(row.pValue))}</td><td class="svelte-1tcym7u">${escape_html(fmtP(row.qValue))}</td><td class="svelte-1tcym7u"><span${attr_class(`badge ${stringify(row.sig ? "on" : "off")}`, "svelte-1tcym7u")}>${escape_html(row.sig ? "q<0.05" : "n.s.")}</span></td></tr>`);
        }
        $$renderer2.push(`<!--]-->`);
        if (visibleRows().length === 0) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<tr class="svelte-1tcym7u"><td class="left empty-row svelte-1tcym7u" colspan="8">${escape_html("No taxa match the current filters.")}</td></tr>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></tbody></table></div> `);
        if (multiGroup() && activeContrast() === "omnibus") {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<p class="foot-note svelte-1tcym7u">Omnibus view: p/q are the Kruskal–Wallis test across all groups; Δ CLR is each taxon's strongest pairwise contrast (shown beside “higher in”). Pick a specific comparison above to rank by that pair's own Δ CLR and BH-FDR. The CSV holds every pairwise contrast.</p>`);
        } else if (multiGroup()) {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`<p class="foot-note svelte-1tcym7u">Showing the <strong class="svelte-1tcym7u">${escape_html(contrasts().find((c) => c.key === activeContrast())?.label)}</strong> contrast. Δ CLR is the difference in median CLR (positive = higher in the “higher in” group); q is the Benjamini–Hochberg FDR across taxa for this contrast.</p>`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`<p class="foot-note svelte-1tcym7u">Δ CLR is the difference in median CLR between groups (positive = higher in the “higher in” group). q is the Benjamini–Hochberg FDR across taxa within each rank.</p>`);
        }
        $$renderer2.push(`<!--]-->`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function CustomPlot($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { data, spec } = $$props;
    const table = derived(() => buildFeatureTable(data));
    const result = derived(() => buildCustomTraces(table(), spec));
    const BASE_H = 360;
    if (result().warning) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-8 text-center italic svelte-8jvjki">${escape_html(result().warning)}</p>`);
    } else if (result().data.length === 0) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-8 text-center italic svelte-8jvjki">Nothing to plot for the current mapping.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div>`);
      PlotlyChart($$renderer2, {
        data: result().data,
        layout: result().layout,
        height: BASE_H,
        class: "w-full"
      });
      $$renderer2.push(`<!----> <p class="text-[11px] text-on-surface-variant mt-1 italic svelte-8jvjki">One point per sample, built from metadata columns and per-sample diversity / QC features.</p></div>`);
    }
    $$renderer2.push(`<!--]-->`);
  });
}
function DataTable($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { data, columns } = $$props;
    const SAMPLE_COL = { key: "__sample", label: "Sample", type: "categorical" };
    const table = derived(() => buildFeatureTable(data));
    const cols = derived(() => (() => {
      const fields = table().fields;
      const chosen = columns && columns.length ? columns.map((k) => fields.find((f) => f.key === k)).filter((f) => !!f) : fields;
      return [
        SAMPLE_COL,
        ...chosen.map((f) => ({ key: f.key, label: f.label, type: f.type }))
      ];
    })());
    let sortKey = "__sample";
    let sortDir = 1;
    let colFilters = {};
    let selected = /* @__PURE__ */ new Set();
    const sortArrow = (key) => sortKey === key ? " ▲" : "";
    const num = (v) => typeof v === "number" ? v : v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : null;
    const filteredRows = derived(() => (() => {
      const active = cols().map((c) => [c, (colFilters[c.key] ?? "").trim()]).filter(([, expr]) => expr.length > 0);
      if (active.length === 0) return table().rows;
      return table().rows.filter((row) => active.every(([c, expr]) => c.type === "numeric" ? matchNumeric(expr, num(row[c.key])) : matchText(expr, row[c.key])));
    })());
    const sortedRows = derived(() => (() => {
      const col = cols().find((c) => c.key === sortKey) ?? SAMPLE_COL;
      const rows = [...filteredRows()];
      rows.sort((a, b) => {
        if (col.type === "numeric") {
          const na = num(a[col.key]);
          const nb = num(b[col.key]);
          if (na == null && nb == null) return 0;
          if (na == null) return 1;
          if (nb == null) return -1;
          return (na - nb) * sortDir;
        }
        return String(a[col.key] ?? "").localeCompare(String(b[col.key] ?? "")) * sortDir;
      });
      return rows;
    })());
    const anyFilter = derived(() => Object.values(colFilters).some((v) => v.trim().length > 0));
    const selectedVisible = derived(() => sortedRows().filter((r) => selected.has(String(r.__sample))).length);
    const allVisibleSelected = derived(() => sortedRows().length > 0 && selectedVisible() === sortedRows().length);
    const fmt2 = (v) => {
      if (v == null || v === "") return "";
      if (typeof v === "number") {
        if (Number.isInteger(v)) return String(v);
        return Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(2) : v.toPrecision(4);
      }
      return String(v);
    };
    $$renderer2.push(`<div class="dt svelte-bxgnli"><div class="dt-toolbar svelte-bxgnli"><button${attr_class(`dt-btn ${stringify("")}`, "svelte-bxgnli")}><span class="material-symbols-outlined" style="font-size:15px">filter_alt</span> Column filters${escape_html(anyFilter() ? " ·" : "")}</button> `);
    if (anyFilter()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="dt-link svelte-bxgnli">Clear filters</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <span class="dt-count svelte-bxgnli">${escape_html(sortedRows().length)} of ${escape_html(table().rows.length)} rows${escape_html(selected.size ? ` · ${selected.size} selected` : "")}</span> `);
    if (selected.size) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="dt-link svelte-bxgnli">Clear selection</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <button class="dt-btn dl svelte-bxgnli"><span class="material-symbols-outlined" style="font-size:15px">download</span> Export ${escape_html(selected.size ? "selected" : "CSV")}</button></div> `);
    if (cols().length <= 1) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="dt-empty svelte-bxgnli">No columns selected — pick columns in the parameters (tune icon).</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div class="dt-wrap svelte-bxgnli"><table class="dt-table svelte-bxgnli"><thead class="svelte-bxgnli"><tr><th class="sel-col svelte-bxgnli"><input type="checkbox" aria-label="Select all rows"${attr("checked", allVisibleSelected(), true)}${attr("indeterminate", selectedVisible() > 0 && !allVisibleSelected(), true)} class="svelte-bxgnli"/></th><!--[-->`);
      const each_array = ensure_array_like(cols());
      for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
        let c = each_array[$$index];
        $$renderer2.push(`<th${attr_class(`sortable ${stringify(c.type === "numeric" ? "num" : "left")}`, "svelte-bxgnli")}>${escape_html(c.label)}${escape_html(sortArrow(c.key))}</th>`);
      }
      $$renderer2.push(`<!--]--></tr>`);
      {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></thead><tbody class="svelte-bxgnli"><!--[-->`);
      const each_array_2 = ensure_array_like(sortedRows());
      for (let $$index_3 = 0, $$length = each_array_2.length; $$index_3 < $$length; $$index_3++) {
        let row = each_array_2[$$index_3];
        const name = String(row.__sample);
        $$renderer2.push(`<tr${attr_class(clsx(selected.has(name) ? "on" : ""), "svelte-bxgnli")}><td class="sel-col svelte-bxgnli"><input type="checkbox"${attr("aria-label", `Select row ${stringify(name)}`)}${attr("checked", selected.has(name), true)} class="svelte-bxgnli"/></td><!--[-->`);
        const each_array_3 = ensure_array_like(cols());
        for (let $$index_2 = 0, $$length2 = each_array_3.length; $$index_2 < $$length2; $$index_2++) {
          let c = each_array_3[$$index_2];
          $$renderer2.push(`<td${attr_class(clsx(c.type === "numeric" ? "num" : "left"), "svelte-bxgnli")}${attr("title", c.key === "__sample" ? name : void 0)}>${escape_html(c.key === "__sample" ? name : fmt2(row[c.key]))}</td>`);
        }
        $$renderer2.push(`<!--]--></tr>`);
      }
      $$renderer2.push(`<!--]-->`);
      if (sortedRows().length === 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<tr class="svelte-bxgnli"><td class="left empty-row svelte-bxgnli"${attr("colspan", cols().length + 1)}>No rows match the current filters.</td></tr>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></tbody></table></div>`);
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function TaxonMultiSelect($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      options,
      selected,
      onChange,
      placeholder = "Select…",
      limit = 200
    } = $$props;
    $$renderer2.push(`<div class="taxon-multiselect relative"><button type="button" class="trigger select-field flex items-center justify-between gap-2 text-left"><span${attr_class(`truncate ${stringify(selected.length ? "text-on-surface" : "text-on-surface-variant/60")}`, "svelte-1s4hn0x")}>${escape_html(selected.length === 0 ? placeholder : selected.length === 1 ? selected[0] : `${selected.length} taxa selected`)}</span> <span class="material-symbols-outlined flex-shrink-0 text-on-surface-variant svelte-1s4hn0x" style="font-size:18px">${escape_html("expand_more")}</span></button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function PlotParamsPanel($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { block, store: store2, focusOptions = [] } = $$props;
    const meta = derived(() => PLOT_META[block.plotType]);
    const p = derived(() => block.params);
    function set(changes) {
      store2.updatePlotParams(block.id, changes);
    }
    const selectedMetric = derived(() => p().metrics?.[0] ?? "shannon");
    const rankChoices = derived(() => [
      { value: "", label: "OTU / ASV" },
      ...store2.taxonomyRanks.map((r) => ({ value: r, label: r }))
    ]);
    const isRawCounts = derived(() => store2.isRawCounts);
    const isAlpha = derived(() => block.plotType === "alpha-diversity");
    const normEntries = derived(() => Object.entries(NORMALIZATION_LABELS).filter(([k]) => isRawCounts() || k !== "rarefaction").filter(([k]) => !isAlpha() || k !== "clr").map(([k, label]) => [
      k,
      k === "none" ? isRawCounts() ? "None (raw counts)" : "None (relative abundance)" : label
    ]));
    const normValue = derived(() => (() => {
      let v = p().normalization ?? "none";
      if (!isRawCounts() && v === "rarefaction") v = "none";
      if (isAlpha() && v === "clr") v = "none";
      return v;
    })());
    const metricEntries = derived(() => Object.entries(ALPHA_METRIC_LABELS).filter(([k]) => isRawCounts() || k !== "chao1"));
    const metricValue = derived(() => !isRawCounts() && selectedMetric() === "chao1" ? "shannon" : selectedMetric());
    const customFields = derived(() => store2.phyloseqData ? featureFields(store2.phyloseqData) : []);
    const geom = derived(() => p().geom ?? "point");
    const aes = derived(() => p().aes ?? {});
    const AES_LABELS = {
      x: "X",
      y: "Y",
      color: "Color",
      fill: "Fill",
      shape: "Shape (pch)",
      size: "Size",
      group: "Group"
    };
    function allowedTypes(a) {
      if (a === "size") return ["numeric"];
      if (a === "shape" || a === "fill" || a === "group") return ["categorical"];
      if (a === "y" && (geom() === "boxplot" || geom() === "violin")) return ["numeric"];
      if (a === "x" && geom() === "density") return ["numeric"];
      return void 0;
    }
    function fieldsFor(a) {
      const allow = allowedTypes(a);
      return allow ? customFields().filter((f) => allow.includes(f.type)) : customFields();
    }
    function setAes(a, value) {
      set({ aes: { ...aes(), [a]: value } });
    }
    const tableCols = derived(() => p().tableColumns ?? []);
    const showingAllCols = derived(() => tableCols().length === 0);
    $$renderer2.push(`<div class="params-panel grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 p-4 mb-4 bg-surface-container-low rounded-lg border border-outline-variant/20 svelte-dmhdz7">`);
    if (!meta().da) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="apply-row sm:col-span-2 flex items-center justify-between pb-3 border-b border-outline-variant/20"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `auto-${stringify(block.id)}`)}><input${attr("id", `auto-${stringify(block.id)}`)} type="checkbox"${attr("checked", store2.isAutoApply(block), true)}/> Auto-apply changes</label> `);
      if (!store2.isAutoApply(block)) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<button${attr("disabled", !store2.blockIsDirty(block), true)}${attr_class(`text-[11px] px-3 py-1 rounded flex items-center gap-1 transition-all ${stringify(store2.blockIsDirty(block) ? "bg-primary/20 text-primary border border-primary/40 hover:bg-primary/30" : "text-on-surface-variant/40 border border-outline-variant/30 cursor-default")}`)}><span class="material-symbols-outlined" style="font-size:14px">refresh</span>Apply</button>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().da) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7"><span class="label svelte-dmhdz7">Ranks to test</span> <div class="rank-grid svelte-dmhdz7"><!--[-->`);
      const each_array = ensure_array_like(rankChoices());
      for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
        let choice = each_array[$$index];
        const checked = (p().ranks ?? []).includes(choice.value);
        $$renderer2.push(`<label${attr_class(`rank-chip ${stringify(checked ? "on" : "")}`, "svelte-dmhdz7")}${attr("for", `rk-${stringify(block.id)}-${stringify(choice.value || "otu")}`)}><input${attr("id", `rk-${stringify(block.id)}-${stringify(choice.value || "otu")}`)} type="checkbox"${attr("checked", checked, true)} class="svelte-dmhdz7"/> ${escape_html(choice.label)}</label>`);
      }
      $$renderer2.push(`<!--]--></div> <p class="hint svelte-dmhdz7">Each selected rank is aggregated and tested independently. Pick a “Group / color by” above and submit the run — the table updates when it returns.</p></div> <div class="field svelte-dmhdz7"><label${attr("for", `rows-${stringify(block.id)}`)} class="svelte-dmhdz7">Rows in summary table</label> <input${attr("id", `rows-${stringify(block.id)}`)} type="number" min="5" max="200" class="select-field"${attr("value", p().topN ?? 20)}/></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().custom) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7"><label${attr("for", `geom-${stringify(block.id)}`)} class="svelte-dmhdz7">Geom</label> `);
      $$renderer2.select(
        {
          id: `geom-${stringify(block.id)}`,
          class: "select-field",
          value: geom(),
          onchange: (e) => set({ geom: e.target.value })
        },
        ($$renderer3) => {
          $$renderer3.push(`<!--[-->`);
          const each_array_1 = ensure_array_like(Object.entries(GEOM_LABELS));
          for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
            let [key, label] = each_array_1[$$index_1];
            $$renderer3.option({ value: key }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(label)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div> `);
      if (customFields().length === 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="hint sm:col-span-2 svelte-dmhdz7">No dataset loaded — aesthetics become available once data is imported.</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<!--[-->`);
        const each_array_2 = ensure_array_like(GEOM_AES[geom()]);
        for (let $$index_3 = 0, $$length = each_array_2.length; $$index_3 < $$length; $$index_3++) {
          let a = each_array_2[$$index_3];
          $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `aes-${stringify(a)}-${stringify(block.id)}`)} class="svelte-dmhdz7">${escape_html(AES_LABELS[a])}</label> `);
          $$renderer2.select(
            {
              id: `aes-${stringify(a)}-${stringify(block.id)}`,
              class: "select-field",
              value: aes()[a] ?? "",
              onchange: (e) => setAes(a, e.target.value || null)
            },
            ($$renderer3) => {
              $$renderer3.option({ value: "" }, ($$renderer4) => {
                $$renderer4.push(`None`);
              });
              $$renderer3.push(`<!--[-->`);
              const each_array_3 = ensure_array_like(fieldsFor(a));
              for (let $$index_2 = 0, $$length2 = each_array_3.length; $$index_2 < $$length2; $$index_2++) {
                let f = each_array_3[$$index_2];
                $$renderer3.option({ value: f.key }, ($$renderer4) => {
                  $$renderer4.push(`${escape_html(f.label)}`);
                });
              }
              $$renderer3.push(`<!--]-->`);
            }
          );
          $$renderer2.push(`</div>`);
        }
        $$renderer2.push(`<!--]--> `);
        if (GEOM_AES[geom()].includes("y")) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `ytrans-${stringify(block.id)}`)} class="svelte-dmhdz7">Y axis scale</label> `);
          $$renderer2.select(
            {
              id: `ytrans-${stringify(block.id)}`,
              class: "select-field",
              value: p().yTrans ?? "linear",
              onchange: (e) => set({ yTrans: e.target.value })
            },
            ($$renderer3) => {
              $$renderer3.option({ value: "linear" }, ($$renderer4) => {
                $$renderer4.push(`Linear`);
              });
              $$renderer3.option({ value: "log" }, ($$renderer4) => {
                $$renderer4.push(`Log₁₀`);
              });
              $$renderer3.option({ value: "reverse" }, ($$renderer4) => {
                $$renderer4.push(`Reversed`);
              });
            }
          );
          $$renderer2.push(`</div>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--> <div class="field svelte-dmhdz7"><label${attr("for", `legend-${stringify(block.id)}`)} class="svelte-dmhdz7">Legend position</label> `);
        $$renderer2.select(
          {
            id: `legend-${stringify(block.id)}`,
            class: "select-field",
            value: p().legendPos ?? "bottom",
            onchange: (e) => set({ legendPos: e.target.value })
          },
          ($$renderer3) => {
            $$renderer3.option({ value: "bottom" }, ($$renderer4) => {
              $$renderer4.push(`Bottom`);
            });
            $$renderer3.option({ value: "right" }, ($$renderer4) => {
              $$renderer4.push(`Right`);
            });
            $$renderer3.option({ value: "top" }, ($$renderer4) => {
              $$renderer4.push(`Top`);
            });
            $$renderer3.option({ value: "hidden" }, ($$renderer4) => {
              $$renderer4.push(`Hidden`);
            });
          }
        );
        $$renderer2.push(`</div>`);
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().dataTable) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7"><div class="flex items-center justify-between"><span class="label svelte-dmhdz7">Columns</span> <div class="flex gap-3"><button type="button" class="col-link svelte-dmhdz7">All</button> <button type="button" class="col-link svelte-dmhdz7">None</button></div></div> `);
      if (customFields().length === 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="hint svelte-dmhdz7">No dataset loaded — columns become available once data is imported.</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<div class="rank-grid svelte-dmhdz7"><!--[-->`);
        const each_array_4 = ensure_array_like(customFields());
        for (let $$index_4 = 0, $$length = each_array_4.length; $$index_4 < $$length; $$index_4++) {
          let f = each_array_4[$$index_4];
          const checked = showingAllCols() || tableCols().includes(f.key);
          $$renderer2.push(`<label${attr_class(`rank-chip ${stringify(checked ? "on" : "")}`, "svelte-dmhdz7")}${attr("for", `col-${stringify(block.id)}-${stringify(f.key)}`)}><input${attr("id", `col-${stringify(block.id)}-${stringify(f.key)}`)} type="checkbox"${attr("checked", checked, true)} class="svelte-dmhdz7"/> ${escape_html(f.label)}</label>`);
        }
        $$renderer2.push(`<!--]--></div> <p class="hint svelte-dmhdz7">The Sample column is always shown. Sort, per-column filtering, row selection and CSV export live on the table itself.</p>`);
      }
      $$renderer2.push(`<!--]--></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().groupBy) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `grp-${stringify(block.id)}`)} class="svelte-dmhdz7">Group / color by</label> `);
      $$renderer2.select(
        {
          id: `grp-${stringify(block.id)}`,
          class: "select-field",
          value: p().groupBy ?? "",
          onchange: (e) => set({ groupBy: e.target.value || null })
        },
        ($$renderer3) => {
          $$renderer3.option({ value: "" }, ($$renderer4) => {
            $$renderer4.push(`None (all samples)`);
          });
          $$renderer3.push(`<!--[-->`);
          const each_array_5 = ensure_array_like(store2.metadataColumns);
          for (let $$index_5 = 0, $$length = each_array_5.length; $$index_5 < $$length; $$index_5++) {
            let col = each_array_5[$$index_5];
            $$renderer3.option({ value: col }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(col)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().rank) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `rank-${stringify(block.id)}`)} class="svelte-dmhdz7">Rank level</label> `);
      $$renderer2.select(
        {
          id: `rank-${stringify(block.id)}`,
          class: "select-field",
          value: p().rankLevel ?? "",
          onchange: (e) => set({ rankLevel: e.target.value || null })
        },
        ($$renderer3) => {
          $$renderer3.option({ value: "" }, ($$renderer4) => {
            $$renderer4.push(`OTU / ASV (no aggregation)`);
          });
          $$renderer3.push(`<!--[-->`);
          const each_array_6 = ensure_array_like(store2.taxonomyRanks);
          for (let $$index_6 = 0, $$length = each_array_6.length; $$index_6 < $$length; $$index_6++) {
            let rank = each_array_6[$$index_6];
            $$renderer3.option({ value: rank }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(rank)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().normalization) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `norm-${stringify(block.id)}`)} class="svelte-dmhdz7">Normalization</label> `);
      $$renderer2.select(
        {
          id: `norm-${stringify(block.id)}`,
          class: "select-field",
          value: normValue(),
          onchange: (e) => set({ normalization: e.target.value })
        },
        ($$renderer3) => {
          $$renderer3.push(`<!--[-->`);
          const each_array_7 = ensure_array_like(normEntries());
          for (let $$index_7 = 0, $$length = each_array_7.length; $$index_7 < $$length; $$index_7++) {
            let [key, label] = each_array_7[$$index_7];
            $$renderer3.option({ value: key }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(label)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div> `);
      if (isAlpha() && ALPHA_NORMALIZATION_EFFECTS[normValue()]) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="hint sm:col-span-2 svelte-dmhdz7">${escape_html(ALPHA_NORMALIZATION_EFFECTS[normValue()])}</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().distance) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `dist-${stringify(block.id)}`)} class="svelte-dmhdz7">Distance metric</label> `);
      $$renderer2.select(
        {
          id: `dist-${stringify(block.id)}`,
          class: "select-field",
          value: p().distanceMetric ?? "braycurtis",
          onchange: (e) => set({ distanceMetric: e.target.value })
        },
        ($$renderer3) => {
          $$renderer3.push(`<!--[-->`);
          const each_array_8 = ensure_array_like(Object.entries(DISTANCE_LABELS));
          for (let $$index_8 = 0, $$length = each_array_8.length; $$index_8 < $$length; $$index_8++) {
            let [key, label] = each_array_8[$$index_8];
            $$renderer3.option({ value: key }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(label)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div> <div class="field svelte-dmhdz7"><label${attr("for", `betaview-${stringify(block.id)}`)} class="svelte-dmhdz7">View</label> `);
      $$renderer2.select(
        {
          id: `betaview-${stringify(block.id)}`,
          class: "select-field",
          value: p().betaView ?? "all",
          onchange: (e) => set({ betaView: e.target.value })
        },
        ($$renderer3) => {
          $$renderer3.push(`<!--[-->`);
          const each_array_9 = ensure_array_like(Object.entries(BETA_VIEW_LABELS));
          for (let $$index_9 = 0, $$length = each_array_9.length; $$index_9 < $$length; $$index_9++) {
            let [key, label] = each_array_9[$$index_9];
            $$renderer3.option({ value: key }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(label)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div> `);
      if ((p().betaView ?? "all") === "all") {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field sm:col-span-2 flex items-end svelte-dmhdz7"><button type="button" class="text-[11px] px-3 py-2 rounded border border-outline-variant/40 text-on-surface-variant hover:text-primary hover:border-primary/40 flex items-center gap-1.5 transition-all svelte-dmhdz7"><span class="material-symbols-outlined" style="font-size:15px">call_split</span> Pull apart into separate blocks</button></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().topN) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `topn-${stringify(block.id)}`)} class="svelte-dmhdz7">Top taxa shown</label> <input${attr("id", `topn-${stringify(block.id)}`)} type="number" min="1" max="30" class="select-field"${attr("value", p().topN ?? 9)}/></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().chartStyle) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `style-${stringify(block.id)}`)} class="svelte-dmhdz7">Display as</label> `);
      $$renderer2.select(
        {
          id: `style-${stringify(block.id)}`,
          class: "select-field",
          value: p().chartStyle ?? "bar",
          onchange: (e) => set({ chartStyle: e.target.value })
        },
        ($$renderer3) => {
          $$renderer3.option({ value: "bar" }, ($$renderer4) => {
            $$renderer4.push(`Bar plot (per sample)`);
          });
          $$renderer3.option({ value: "box" }, ($$renderer4) => {
            $$renderer4.push(`Box plot (per group)`);
          });
        }
      );
      $$renderer2.push(`</div> `);
      if ((p().chartStyle ?? "bar") === "bar" && p().groupBy) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="checkbox-row flex items-center"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `sortgrp-${stringify(block.id)}`)}><input${attr("id", `sortgrp-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().sortByGroup ?? false, true)}/> Sort by group</label></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().abundance) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7"><span class="label svelte-dmhdz7">Taxon</span> `);
      TaxonMultiSelect($$renderer2, {
        options: focusOptions,
        selected: p().taxon ? [p().taxon] : [],
        onChange: (v) => set({ taxon: v.length ? v[v.length - 1] : null }),
        placeholder: "Search for a taxon to plot…"
      });
      $$renderer2.push(`<!----></div> <div class="checkbox-row sm:col-span-2 flex flex-wrap gap-x-6 gap-y-2"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `violin-${stringify(block.id)}`)}><input${attr("id", `violin-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().showViolin ?? false, true)}/> Overlay violin plot</label> <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `log-${stringify(block.id)}`)}><input${attr("id", `log-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().logScale ?? false, true)}/> Log10 y-axis</label> <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `absent-${stringify(block.id)}`)}><input${attr("id", `absent-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().excludeAbsent ?? false, true)}/> Exclude absent taxa</label> <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `da-${stringify(block.id)}`)}><input${attr("id", `da-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().diffAbundance ?? true, true)}/> Differential abundance test</label></div> `);
      if (p().diffAbundance ?? true) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="hint sm:col-span-2 svelte-dmhdz7">${escape_html(p().groupBy ? "" : "Pick a “Group / color by” to enable. ")}CLR transform, then Wilcoxon rank-sum (2 groups) or Kruskal–Wallis (3+), with Benjamini–Hochberg FDR across taxa — a count-free alternative to ALDEx2 / ANCOM-BC, valid for relative-abundance data.</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().metrics) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `metric-${stringify(block.id)}`)} class="svelte-dmhdz7">Metric</label> `);
      $$renderer2.select(
        {
          id: `metric-${stringify(block.id)}`,
          class: "select-field",
          value: metricValue(),
          onchange: (e) => set({ metrics: [e.target.value] })
        },
        ($$renderer3) => {
          $$renderer3.push(`<!--[-->`);
          const each_array_10 = ensure_array_like(metricEntries());
          for (let $$index_10 = 0, $$length = each_array_10.length; $$index_10 < $$length; $$index_10++) {
            let [key, label] = each_array_10[$$index_10];
            $$renderer3.option({ value: key }, ($$renderer4) => {
              $$renderer4.push(`${escape_html(label)}`);
            });
          }
          $$renderer3.push(`<!--]-->`);
        }
      );
      $$renderer2.push(`</div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if ((meta().metrics || meta().normalization) && !isRawCounts()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="hint sm:col-span-2 svelte-dmhdz7">Relative-abundance data detected — rarefaction and Chao1 are unavailable (both require raw counts).
      Shannon and Simpson are computed from proportions.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (meta().focus) {
      $$renderer2.push("<!--[0-->");
      const focusTaxa = p().focusTaxa ?? [];
      $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7"><span class="label svelte-dmhdz7">Focus taxa</span> `);
      TaxonMultiSelect($$renderer2, {
        options: focusOptions,
        selected: focusTaxa,
        onChange: (v) => set({ focusTaxa: v }),
        placeholder: "None — search to highlight taxa"
      });
      $$renderer2.push(`<!----></div> <div class="checkbox-row sm:col-span-2 flex items-center"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `sumother-${stringify(block.id)}`)}><input${attr("id", `sumother-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().summarizeOther ?? false, true)}${attr("disabled", focusTaxa.length === 0, true)}/> Summarize other taxa as one grey bar</label></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <div class="field svelte-dmhdz7"><label${attr("for", `sf-${stringify(block.id)}`)} class="svelte-dmhdz7">Sample filter</label> `);
    $$renderer2.select(
      {
        id: `sf-${stringify(block.id)}`,
        class: "select-field",
        value: p().sampleFilter ?? "",
        onchange: (e) => set({ sampleFilter: e.target.value || null })
      },
      ($$renderer3) => {
        $$renderer3.option({ value: "" }, ($$renderer4) => {
          $$renderer4.push(`None (all samples)`);
        });
        $$renderer3.push(`<!--[-->`);
        const each_array_11 = ensure_array_like(store2.sampleFilters);
        for (let $$index_11 = 0, $$length = each_array_11.length; $$index_11 < $$length; $$index_11++) {
          let f = each_array_11[$$index_11];
          $$renderer3.option({ value: f.id }, ($$renderer4) => {
            $$renderer4.push(`${escape_html(f.name)}`);
          });
        }
        $$renderer3.push(`<!--]-->`);
      }
    );
    $$renderer2.push(`</div> <div class="field svelte-dmhdz7"><label${attr("for", `tf-${stringify(block.id)}`)} class="svelte-dmhdz7">Taxon filter</label> `);
    $$renderer2.select(
      {
        id: `tf-${stringify(block.id)}`,
        class: "select-field",
        value: p().taxonFilter ?? "",
        onchange: (e) => set({ taxonFilter: e.target.value || null })
      },
      ($$renderer3) => {
        $$renderer3.option({ value: "" }, ($$renderer4) => {
          $$renderer4.push(`None (all taxa)`);
        });
        $$renderer3.push(`<!--[-->`);
        const each_array_12 = ensure_array_like(store2.taxonFilters);
        for (let $$index_12 = 0, $$length = each_array_12.length; $$index_12 < $$length; $$index_12++) {
          let f = each_array_12[$$index_12];
          $$renderer3.option({ value: f.id }, ($$renderer4) => {
            $$renderer4.push(`${escape_html(f.name)}`);
          });
        }
        $$renderer3.push(`<!--]-->`);
      }
    );
    $$renderer2.push(`</div></div>`);
  });
}
function PlotBlockView($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { block, store: store2, showParams } = $$props;
    const meta = derived(() => PLOT_META[block.plotType]);
    const onScale = (s) => store2.updatePlotParams(block.id, { plotScale: s });
    const input = derived(() => store2.isAutoApply(block) ? store2.blockInput(block) : store2.appliedInputs[block.id] != null ? JSON.parse(store2.appliedInputs[block.id]) : store2.blockInput(block));
    const params = derived(() => input().params);
    const shouldRender = derived(() => store2.shouldRender(block));
    const awaitingRender = derived(() => store2.blockAwaitingRender(block));
    const usesSyncView = derived(() => block.plotType !== "taxonomic-barplot" && block.plotType !== "differential-abundance");
    const view = derived(() => (() => {
      const data = store2.phyloseqData;
      if (!data || !usesSyncView() || !shouldRender()) return null;
      return deriveView(data, {
        sampleFilter: input().sampleFilter,
        taxonFilter: input().taxonFilter,
        rankLevel: meta().rank ? params().rankLevel ?? null : null
      });
    })());
    const cheapCounts = derived(() => (() => {
      const data = store2.phyloseqData;
      if (!data || usesSyncView() || block.plotType === "taxonomic-barplot") return null;
      const nSamples = input().sampleFilter ? applySampleFilter(data, input().sampleFilter).length : data.nSamples;
      const nTaxa = input().taxonFilter ? applyTaxonFilter(data, input().taxonFilter).length : data.nTaxa;
      return { nSamples, nTaxa };
    })());
    const headerCounts = derived(() => view() ? { nSamples: view().nSamples, nTaxa: view().nTaxa } : cheapCounts());
    const isRawCounts = derived(() => view()?.isRawCounts ?? true);
    const alphaParams = derived(() => (() => {
      let metrics = params().metrics ?? ["shannon"];
      let normalization = params().normalization ?? "none";
      if (!isRawCounts()) {
        metrics = metrics.filter((m) => m !== "chao1");
        if (metrics.length === 0) metrics = ["shannon"];
        if (normalization === "rarefaction") normalization = "none";
      }
      if (normalization === "clr") normalization = "none";
      return { metrics, groupBy: params().groupBy ?? null, normalization };
    })());
    const customSpec = derived(() => ({
      geom: params().geom ?? "point",
      x: params().aes?.x ?? null,
      y: params().aes?.y ?? null,
      color: params().aes?.color ?? null,
      fill: params().aes?.fill ?? null,
      shape: params().aes?.shape ?? null,
      size: params().aes?.size ?? null,
      group: params().aes?.group ?? null,
      yTrans: params().yTrans ?? "linear",
      legendPos: params().legendPos ?? "bottom"
    }));
    const qcMetrics = derived(() => view() && (block.plotType === "sequencing-depth" || block.plotType === "observed-taxa") ? computeSampleQC(view()) : []);
    const alphaResults = derived(() => view() && block.plotType === "alpha-diversity" ? computeAlphaDiversity(view(), alphaParams()) : []);
    let daResult = null;
    let daComputing = false;
    let focusOptions = [];
    const subtitle = derived(() => (() => {
      const parts = [];
      if (meta().rank && params().rankLevel) parts.push(params().rankLevel);
      if (meta().chartStyle && params().chartStyle === "box") parts.push("box plot");
      if (meta().abundance && params().taxon) parts.push(params().taxon);
      if (meta().abundance && params().logScale) parts.push("log10");
      if (meta().groupBy && params().groupBy) parts.push(`grouped by ${params().groupBy}`);
      if (meta().normalization && params().normalization && params().normalization !== "none") parts.push(params().normalization);
      if (meta().distance && params().distanceMetric) parts.push(params().distanceMetric);
      if (block.plotType === "beta-diversity" && params().betaView && params().betaView !== "all") parts.push(BETA_VIEW_LABELS[params().betaView]);
      if (input().sampleFilter) parts.push(`samples: ${input().sampleFilter.name}`);
      if (input().taxonFilter) parts.push(`taxa: ${input().taxonFilter.name}`);
      return parts.join(" · ");
    })());
    $$renderer2.push(`<div><div class="flex items-start justify-between mb-1"><div class="flex items-center gap-2"><span class="material-symbols-outlined text-tertiary text-base svelte-tuigo7" style="font-variation-settings:'FILL' 1">${escape_html(meta().icon)}</span> <h3 class="text-base font-headline font-bold text-on-surface svelte-tuigo7">${escape_html(meta().label)}</h3></div> <div class="flex items-center gap-3">`);
    if (store2.blockIsDirty(block)) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="apply-pill flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded svelte-tuigo7"><span class="material-symbols-outlined" style="font-size:13px">refresh</span> Apply changes</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (headerCounts()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<span class="text-[9px] font-mono text-on-surface-variant/60 mt-1">${escape_html(headerCounts().nSamples)} samples · ${escape_html(headerCounts().nTaxa)} taxa</span>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div></div> `);
    if (subtitle()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-[11px] text-on-surface-variant mb-4 italic svelte-tuigo7">${escape_html(subtitle())}</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div class="mb-3"></div>`);
    }
    $$renderer2.push(`<!--]--> `);
    if (showParams) {
      $$renderer2.push("<!--[0-->");
      PlotParamsPanel($$renderer2, { block, store: store2, focusOptions });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (awaitingRender() && block.plotType !== "differential-abundance") {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="flex flex-col items-center justify-center gap-3 p-10 text-center"><span class="material-symbols-outlined text-tertiary/70" style="font-size:34px">bolt</span> <p class="text-sm text-on-surface-variant max-w-xs svelte-tuigo7">Auto-render is off`);
      if (store2.isLargeDataset) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`for this large dataset (${escape_html(store2.phyloseqData?.nSamples)} samples × ${escape_html(store2.phyloseqData?.nTaxa)} taxa)`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`for this plot type`);
      }
      $$renderer2.push(`<!--]-->.</p> <button class="btn-primary text-xs py-1.5 px-4 flex items-center gap-1.5"><span class="material-symbols-outlined text-sm">play_arrow</span>Render plot</button> <p class="text-[10px] text-on-surface-variant/60">Enable “Auto-apply changes” in the params panel to render live.</p></div>`);
    } else if (block.plotType === "taxonomic-barplot") {
      $$renderer2.push("<!--[1-->");
      if (!store2.phyloseqData) {
        $$renderer2.push("<!--[2-->");
        $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No data loaded.</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No samples match the current filters.</p>`);
      }
      $$renderer2.push(`<!--]-->`);
    } else if (block.plotType === "differential-abundance") {
      $$renderer2.push("<!--[2-->");
      DifferentialAbundanceModule($$renderer2, { block, store: store2 });
    } else if (!view()) {
      $$renderer2.push("<!--[3-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No data loaded.</p>`);
    } else if (view().nSamples === 0) {
      $$renderer2.push("<!--[4-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No samples match the current filters.</p>`);
    } else if (block.plotType === "sequencing-depth") {
      $$renderer2.push("<!--[5-->");
      ResizablePlot($$renderer2, {
        scale: params().plotScale ?? 1,
        targetScale: block.params.plotScale ?? 1,
        onScaleChange: onScale,
        children: ($$renderer3) => {
          SequencingDepthPlot($$renderer3, { qcMetrics: qcMetrics(), isRawCounts: view().isRawCounts });
        }
      });
    } else if (block.plotType === "observed-taxa") {
      $$renderer2.push("<!--[6-->");
      ResizablePlot($$renderer2, {
        scale: params().plotScale ?? 1,
        targetScale: block.params.plotScale ?? 1,
        onScaleChange: onScale,
        children: ($$renderer3) => {
          ObservedTaxaPlot($$renderer3, {
            qcMetrics: qcMetrics(),
            groupBy: params().groupBy,
            phyloseqData: view(),
            chartStyle: params().chartStyle ?? "bar",
            sortByGroup: params().sortByGroup ?? false
          });
        }
      });
    } else if (block.plotType === "abundance-plot") {
      $$renderer2.push("<!--[7-->");
      ResizablePlot($$renderer2, {
        scale: params().plotScale ?? 1,
        targetScale: block.params.plotScale ?? 1,
        onScaleChange: onScale,
        children: ($$renderer3) => {
          AbundancePlot($$renderer3, {
            data: view(),
            groupBy: params().groupBy,
            taxon: params().taxon,
            showViolin: params().showViolin ?? false,
            logScale: params().logScale ?? false,
            excludeAbsent: params().excludeAbsent ?? false,
            da: daResult,
            daComputing
          });
        }
      });
    } else if (block.plotType === "custom") {
      $$renderer2.push("<!--[8-->");
      ResizablePlot($$renderer2, {
        scale: params().plotScale ?? 1,
        targetScale: block.params.plotScale ?? 1,
        onScaleChange: onScale,
        children: ($$renderer3) => {
          CustomPlot($$renderer3, { data: view(), spec: customSpec() });
        }
      });
    } else if (block.plotType === "data-table") {
      $$renderer2.push("<!--[9-->");
      DataTable($$renderer2, {
        data: view(),
        columns: params().tableColumns,
        fileName: store2.fileName
      });
    } else if (block.plotType === "alpha-diversity") {
      $$renderer2.push("<!--[10-->");
      ResizablePlot($$renderer2, {
        scale: params().plotScale ?? 1,
        targetScale: block.params.plotScale ?? 1,
        onScaleChange: onScale,
        children: ($$renderer3) => {
          AlphaDiversity($$renderer3, {
            results: alphaResults(),
            params: alphaParams(),
            phyloseqData: view()
          });
        }
      });
    } else if (block.plotType === "beta-diversity") {
      $$renderer2.push("<!--[11-->");
      {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">Beta diversity needs at least 3 samples after filtering.</p>`);
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function ReportCanvas($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { store: store2 } = $$props;
    let openParams = {};
    function addText(index, style) {
      store2.addTextBlock(index, style);
    }
    function addPlot(plotType, index) {
      store2.addPlotBlock(plotType, index);
    }
    $$renderer2.push(`<div class="report-canvas">`);
    if (store2.blocks.length === 0) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="text-center py-10 text-on-surface-variant/60 text-sm italic">Empty report — use the <span class="text-primary svelte-1k2dc7s">+</span> below to add your first block.</div> `);
      BlockInserter($$renderer2, {
        index: 0,
        onAddText: addText,
        onAddPlot: addPlot,
        alwaysVisible: true
      });
      $$renderer2.push(`<!---->`);
    } else {
      $$renderer2.push("<!--[-1-->");
      BlockInserter($$renderer2, { index: 0, onAddText: addText, onAddPlot: addPlot });
      $$renderer2.push(`<!----> <!--[-->`);
      const each_array = ensure_array_like(store2.blocks);
      for (let i = 0, $$length = each_array.length; i < $$length; i++) {
        let block = each_array[i];
        $$renderer2.push(`<div${attr("id", `block-${stringify(block.id)}`)} class="block-row group/block relative scroll-mt-24"><div class="block-toolbar absolute -top-3 right-0 z-20 flex items-center gap-1 opacity-0 group-hover/block:opacity-100 transition-opacity"><button${attr("disabled", i === 0, true)} class="toolbar-btn" title="Move up" aria-label="Move up"><span class="material-symbols-outlined" style="font-size:16px">arrow_upward</span></button> <button${attr("disabled", i === store2.blocks.length - 1, true)} class="toolbar-btn" title="Move down" aria-label="Move down"><span class="material-symbols-outlined" style="font-size:16px">arrow_downward</span></button> `);
        if (block.kind === "plot") {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<button${attr_class(`toolbar-btn ${stringify(openParams[block.id] ? "!text-primary !border-primary" : "")}`)} title="Parameters" aria-label="Parameters"><span class="material-symbols-outlined" style="font-size:16px">tune</span></button>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--> <button class="toolbar-btn hover:!text-error hover:!border-error" title="Remove block" aria-label="Remove block"><span class="material-symbols-outlined" style="font-size:16px">close</span></button></div> `);
        if (block.kind === "text") {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<div class="group relative py-1 pl-2">`);
          TextBlockView($$renderer2, { block });
          $$renderer2.push(`<!----></div>`);
        } else if (block.kind === "plot") {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`<section class="module-card">`);
          PlotBlockView($$renderer2, { block, store: store2, showParams: !!openParams[block.id] });
          $$renderer2.push(`<!----></section>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></div> `);
        BlockInserter($$renderer2, { index: i + 1, onAddText: addText, onAddPlot: addPlot });
        $$renderer2.push(`<!---->`);
      }
      $$renderer2.push(`<!--]-->`);
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function _page($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let activeBlockId = null;
    const statusColor = derived(() => store.status === "ready" ? "text-on-primary-container" : store.status === "error" ? "text-error" : store.status === "loading_webr" || store.status === "parsing" || store.status === "computing" ? "text-tertiary" : "text-primary");
    const statusDotColor = derived(() => store.status === "error" ? "bg-error" : store.status === "ready" ? "bg-on-primary-container" : store.status === "loading_webr" || store.status === "parsing" || store.status === "computing" ? "bg-tertiary" : "bg-primary");
    const isProcessing = derived(() => store.status === "loading_webr" || store.status === "parsing" || store.status === "computing");
    function blockLabel(b) {
      if (b.kind === "text") return b.content || (b.style === "heading" ? "Heading" : "Text");
      if (b.kind === "plot") {
        if (b.plotType === "beta-diversity" && b.params.betaView && b.params.betaView !== "all") {
          return `${PLOT_META[b.plotType].label} · ${BETA_VIEW_LABELS[b.params.betaView]}`;
        }
        return PLOT_META[b.plotType].label;
      }
      return "Table";
    }
    function blockIcon(b) {
      if (b.kind === "text") return b.style === "heading" ? "title" : "notes";
      if (b.kind === "plot") return PLOT_META[b.plotType].icon;
      return "table_chart";
    }
    $$renderer2.push(`<div class="min-h-screen bg-surface flex flex-col"><header class="fixed top-0 w-full z-50 h-16 bg-surface flex justify-between items-center px-8 border-b border-cyan-900/20 shadow-[0_24px_40px_-4px_rgba(226,226,229,0.04)]"><div class="flex items-center gap-8"><span class="text-xl font-bold tracking-tighter text-primary font-headline">bin<span class="text-tertiary">fire</span></span> <nav class="hidden md:flex items-center space-x-6 font-headline text-sm tracking-tight"><span class="text-primary border-b-2 border-primary pb-1 cursor-default">Report Builder</span> `);
    if (store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<span class="text-on-surface-variant text-[11px] font-mono">${escape_html(store.fileName)}</span> <span class="text-on-surface-variant text-[11px] font-mono">${escape_html(store.phyloseqData?.nSamples)} samples × ${escape_html(store.phyloseqData?.nTaxa)} taxa</span>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></nav></div> <div class="flex items-center gap-3">`);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (store.tasks.length > 0) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-tertiary/10 border border-tertiary/30 text-tertiary text-[11px] font-medium"${attr("title", store.tasks.map((t) => `${t.label} (${t.done}/${t.total})`).join("\n"))}><span class="material-symbols-outlined animate-spin" style="font-size:15px">progress_activity</span> ${escape_html(store.tasks.length)} task${escape_html(store.tasks.length > 1 ? "s" : "")} running</div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button${attr_class(`btn-secondary flex items-center gap-2 text-xs py-1.5 ${stringify("")}`)}><span class="material-symbols-outlined text-sm">filter_alt</span>Filters `);
      if (store.sampleFilters.length + store.taxonFilters.length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="text-[9px] font-mono">${escape_html(store.sampleFilters.length + store.taxonFilters.length)}</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></button> <label class="btn-secondary flex items-center gap-2 text-xs py-1.5 cursor-pointer" title="Load new data — a phyloseq .rds, an OTU .csv/.tsv, or a saved .binfire session — replacing the current one"><span class="material-symbols-outlined text-sm">upload_file</span>Load Data <input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden"/></label> <button class="btn-secondary flex items-center gap-2 text-xs py-1.5" title="Save a .binfire file (dataset + report) to share with collaborators — they open it directly, no re-upload or WebR needed"><span class="material-symbols-outlined text-sm">download</span>Save</button> <button class="btn-ghost text-xs"><span class="material-symbols-outlined text-sm align-middle mr-1">close</span>Reset</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <div class="relative"><button class="btn-primary text-xs py-1.5 px-4"><span class="material-symbols-outlined text-sm align-middle mr-1">share</span>Share Config</button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> <div class="w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center text-on-surface-variant text-xs font-mono">BF</div></div></header> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <aside${attr_class(`fixed left-0 top-16 h-[calc(100vh-4rem-2rem)] w-60 z-40 bg-surface-container-low flex flex-col py-6 overflow-y-auto custom-scrollbar transition-transform duration-300 ${stringify("translate-x-0")}`)}><div class="px-5 mb-6"><div class="flex items-center gap-2.5"><div class="w-7 h-7 bg-primary/10 rounded flex items-center justify-center flex-shrink-0"><span class="material-symbols-outlined text-primary" style="font-size:14px">science</span></div> <div class="min-w-0 flex-grow"><div class="text-on-surface font-semibold text-[11px] leading-none">Metagenomics v1</div> <div class="text-[9px] text-primary/60 font-mono mt-0.5">${escape_html(store.webrReady ? "WASM Runtime: Active" : "WASM Runtime: Loading...")}</div></div> <button class="flex-shrink-0 w-6 h-6 rounded text-on-surface-variant/60 hover:text-primary hover:bg-primary/10 flex items-center justify-center transition-all" title="Hide sidebar" aria-label="Hide sidebar"><span class="material-symbols-outlined text-lg">left_panel_close</span></button></div></div> `);
    if (!store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="px-5 mb-4"><label class="w-full bg-primary/10 border border-primary/20 text-primary py-2 px-4 rounded text-[11px] font-bold uppercase tracking-widest hover:bg-primary/20 transition-all cursor-pointer flex items-center justify-center gap-2"><span class="material-symbols-outlined text-sm">upload_file</span> Upload Data <input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden"/></label></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<nav class="flex-grow text-sm font-medium"><div class="px-5 py-2 text-[9px] uppercase tracking-widest text-on-surface-variant/50 mb-1 flex items-center justify-between"><span>Report Outline</span> <span class="font-mono text-on-surface-variant/40">${escape_html(store.blocks.length)}</span></div> <!--[-->`);
      const each_array = ensure_array_like(store.blocks);
      for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
        let block = each_array[$$index];
        $$renderer2.push(`<button type="button"${attr_class(`outline-item w-full flex items-center gap-3 px-5 py-2 text-left transition-colors ${stringify(activeBlockId === block.id ? "text-primary border-l-2 border-primary bg-primary/5" : "text-on-surface-variant border-l-2 border-transparent hover:text-primary hover:bg-primary/5")}`)}><span class="material-symbols-outlined text-[16px] flex-shrink-0">${escape_html(blockIcon(block))}</span> <span${attr_class(`text-xs truncate ${stringify(block.kind === "text" && block.style === "heading" ? "font-semibold text-on-surface" : "")}`)}>${escape_html(blockLabel(block))}</span></button>`);
      }
      $$renderer2.push(`<!--]--></nav> <div class="px-5 mt-4"><button class="w-full bg-surface-container border border-outline-variant/30 text-on-surface-variant py-2 px-3 rounded text-[11px] hover:text-primary hover:border-primary/40 transition-all flex items-center justify-center gap-2"><span class="material-symbols-outlined text-sm">filter_alt</span> Manage Filters</button></div>`);
    }
    $$renderer2.push(`<!--]--> <div class="mt-auto px-5 space-y-1 pb-4 pt-4"><div class="text-[9px] uppercase tracking-widest text-on-surface-variant/40 mb-2">Best Practices</div> <div class="text-[10px] text-on-surface-variant leading-relaxed bg-surface-container p-3 italic border-l-2 border-tertiary">Build the report block-by-block. Each plot owns its own rank level, grouping, and filters —
      duplicate a plot type to compare views side-by-side.</div></div></aside> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <main${attr_class(`${stringify("ml-60")} ${stringify("mr-0")} pt-20 px-8 pb-14 min-h-screen bg-surface-dim transition-all duration-300`)}><div class="max-w-5xl mx-auto"><header class="flex justify-between items-end mb-8"><div><span class="text-[9px] font-mono text-tertiary uppercase tracking-[0.2em] mb-2 block">Metagenomics · Taxonomic Analysis</span> <h1 class="text-4xl font-headline font-bold text-on-surface leading-none tracking-tight">Report Builder</h1> `);
    if (store.hasData && store.phyloseqData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm mt-2">${escape_html(store.phyloseqData.nSamples)} samples · ${escape_html(store.phyloseqData.nTaxa)} taxa ·
            ${escape_html(store.phyloseqData.isRawCounts ? "raw counts" : "normalized values")}</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div></header> `);
    if (!store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="space-y-8"><label${attr_class(`relative block ${stringify("border border-dashed border-outline-variant hover:border-primary")} bg-surface-container transition-all duration-300 cursor-pointer group ${stringify(isProcessing() ? "wasm-processing pointer-events-none" : "")}`)}><input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden"/> <div class="flex flex-col items-center justify-center py-20 px-12 text-center">`);
      if (store.status === "loading_webr") {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="w-16 h-16 rounded-full border-2 border-tertiary/40 border-t-tertiary flex items-center justify-center mb-6 animate-spin"></div> <div class="text-sm font-headline font-semibold text-tertiary mb-2">Initializing R Runtime</div> <div class="text-xs font-mono text-on-surface-variant mb-1">${escape_html(store.statusMessage)}</div> <div class="text-[11px] text-on-surface-variant/60 max-w-xs">WebAssembly + phyloseq package loading — this only happens once. Subsequent loads use the local cache.</div>`);
      } else if (store.status === "parsing" || store.status === "computing") {
        $$renderer2.push("<!--[1-->");
        $$renderer2.push(`<div class="w-16 h-16 rounded-full border-2 border-tertiary/30 flex items-center justify-center mb-6 animate-pulse"><span class="material-symbols-outlined text-tertiary text-3xl">memory</span></div> <div class="text-sm font-mono text-tertiary mb-2">${escape_html(store.statusMessage)}</div> <div class="text-[11px] text-on-surface-variant">Processing...</div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<div class="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-6 group-hover:bg-primary/20 transition-all duration-300"><span class="material-symbols-outlined text-primary text-3xl">upload_file</span></div> <h2 class="text-lg font-headline font-semibold text-on-surface mb-2">Drop your phyloseq file here</h2> <p class="text-sm text-on-surface-variant mb-1">Accepts <span class="text-primary font-mono">.rds</span> (phyloseq object), <span class="text-primary font-mono">.csv</span>/<span class="text-primary font-mono">.tsv</span> (OTU table), or <span class="text-primary font-mono">.binfire</span> (a saved session — dataset + report)</p> <p class="text-[11px] text-on-surface-variant/60">All processing happens locally in your browser — no data is uploaded to any server</p> <div class="mt-8 flex items-center gap-3"><div class="h-px w-16 bg-outline-variant"></div> <span class="text-[10px] text-on-surface-variant uppercase tracking-widest">or</span> <div class="h-px w-16 bg-outline-variant"></div></div> <button class="btn-primary mt-6 pointer-events-none"><span class="material-symbols-outlined text-sm align-middle mr-1">folder_open</span> Browse Files</button>`);
      }
      $$renderer2.push(`<!--]--></div></label> <div class="bg-surface-container p-4 flex items-start gap-3"><span${attr_class(`material-symbols-outlined text-sm mt-0.5 ${stringify(store.webrReady ? "text-on-primary-container" : "text-tertiary")}`)}>${escape_html(store.webrReady ? "check_circle" : "hourglass_empty")}</span> <div><div class="text-[11px] font-bold text-on-surface uppercase tracking-wider mb-1">${escape_html(store.webrReady ? "WebR Runtime Ready" : "Initializing WebR Runtime")}</div> <div class="text-[10px] text-on-surface-variant leading-relaxed">${escape_html(store.webrReady ? "R is running in your browser via WebAssembly. phyloseq .rds files can be parsed locally — no internet connection required after load." : store.statusMessage)}</div></div></div> <div class="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4"><!--[-->`);
      const each_array_1 = ensure_array_like([
        {
          icon: "add_box",
          color: "text-primary",
          title: "Modular Blocks",
          desc: "Insert text, headings, and plots anywhere. Reorder freely to compose any report layout."
        },
        {
          icon: "tune",
          color: "text-tertiary",
          title: "Per-Block Params",
          desc: "Each plot owns its rank level, grouping, normalization — duplicate a type to compare views."
        },
        {
          icon: "filter_alt",
          color: "text-secondary",
          title: "Saved Filters",
          desc: "Define named sample and taxon filters once, then apply them to any block on demand."
        }
      ]);
      for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
        let card = each_array_1[$$index_1];
        $$renderer2.push(`<div class="module-card"><span${attr_class(`material-symbols-outlined ${stringify(card.color)} mb-3 block`)}>${escape_html(card.icon)}</span> <h3 class="text-sm font-headline font-semibold text-on-surface mb-2">${escape_html(card.title)}</h3> <p class="text-[11px] text-on-surface-variant leading-relaxed">${escape_html(card.desc)}</p></div>`);
      }
      $$renderer2.push(`<!--]--></div> <div class="bg-surface-container p-5"><h3 class="text-[10px] uppercase tracking-widest text-on-surface-variant font-bold mb-3">CSV Format</h3> <div class="font-mono text-[10px] text-on-surface-variant bg-surface-container-lowest p-3 overflow-x-auto"><div class="text-primary/60 mb-1"># OTU table: taxa as rows, samples as columns</div> <div>taxon_id,sample_1,sample_2,sample_3</div> <div>Bacteroides;Phylum,412,318,502</div> <div>Firmicutes;Phylum,228,445,167</div> <div class="text-on-surface-variant/40">...</div></div> <p class="text-[10px] text-on-surface-variant mt-2">Taxonomy can be embedded in taxon IDs using semicolons (Kingdom;Phylum;Class;...).</p></div></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      ReportCanvas($$renderer2, { store });
    }
    $$renderer2.push(`<!--]--></div></main> <footer class="fixed bottom-0 w-full h-8 z-50 bg-surface border-t border-cyan-900/10 flex items-center justify-between px-6 font-mono text-[10px]"><div class="flex items-center gap-6"><div class="flex items-center gap-2"><span class="text-on-surface-variant/50">STATUS:</span> <span${attr_class(`${stringify(statusColor())} flex items-center gap-1.5`)}><span${attr_class(`w-1.5 h-1.5 rounded-full ${stringify(statusDotColor())} ${stringify(isProcessing() ? "animate-pulse" : "")}`)}></span> ${escape_html(store.statusMessage.toUpperCase())}</span></div> `);
    if (store.hasData && store.phyloseqData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="flex items-center gap-2"><span class="text-on-surface-variant/50">FILE:</span> <span class="text-on-surface-variant">${escape_html(store.fileName)}</span></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> <div class="flex items-center gap-6">`);
    if (store.tasks.length > 0) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="flex items-center gap-2"><span class="text-on-surface-variant/50">TASKS:</span> <span class="text-tertiary flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-tertiary animate-pulse"></span> ${escape_html(store.tasks.length)} RUNNING</span></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <div class="flex items-center gap-2"><span class="text-on-surface-variant/50">RUNTIME:</span> <span${attr_class(store.webrReady ? "text-on-primary-container" : "text-on-surface-variant")}>WebR ${escape_html(store.webrReady ? "READY" : "LOADING")}</span></div> <div class="flex items-center gap-2"><span class="text-on-surface-variant/50">BUILD:</span> <span class="text-on-surface-variant">v2.0.0-alpha</span></div></div></footer></div>`);
  });
}
export {
  _page as default
};

import { J as is_array, G as get_prototype_of, y as object_prototype, a0 as ssr_context, a1 as attr_class, a2 as stringify, a3 as attr, e as escape_html, $ as derived, a4 as clsx, a5 as attr_style, a6 as ensure_array_like } from "../../chunks/index.js";
import "clsx";
const empty = [];
function snapshot(value, skip_warning = false, no_tojson = false) {
  return clone(value, /* @__PURE__ */ new Map(), "", empty, null, no_tojson);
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
    this.syncAppliedInputs();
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
  setBlockAutoApply(id, value) {
    const block = this.blocks.find((b) => b.id === id);
    if (block && block.kind === "plot") {
      block.autoApply = value;
      if (!value) this.applyBlock(id);
    }
  }
  /** Ensure every manual block has a baseline snapshot (e.g. after load / new data). */
  syncAppliedInputs() {
    for (const b of this.blocks) {
      if (b.kind === "plot" && !this.isAutoApply(b) && this.appliedInputs[b.id] === void 0) {
        this.appliedInputs = { ...this.appliedInputs, [b.id]: this.blockInputKey(b) };
      }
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
        params: defaultPlotParams("observed-taxa")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 2,
        plotType: "taxonomic-barplot",
        params: defaultPlotParams("taxonomic-barplot")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 3,
        plotType: "alpha-diversity",
        params: defaultPlotParams("alpha-diversity")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 4,
        plotType: "beta-diversity",
        params: defaultPlotParams("beta-diversity")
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
      params: defaultPlotParams(plotType)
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
    this.renumber();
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
      this.syncAppliedInputs();
    } catch {
    }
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
  secondary: "#bbc8d0",
  tertiary: "#d4bbff",
  surfaceContainer: "#1e2022",
  surfaceContainerLow: "#1a1c1e",
  surfaceContainerHigh: "#282a2c",
  surfaceBright: "#38393c",
  onSurface: "#e2e2e5",
  onSurfaceVariant: "#bec8c9",
  outline: "#889393",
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
function PlotlyChart($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      data,
      layout = {},
      config = {},
      class: className = "",
      height = 320
    } = $$props;
    onDestroy(() => {
    });
    $$renderer2.push(`<div${attr_class(clsx(
      // Re-render when data/layout change
      // Access reactive inputs so this effect reruns when they change
      className
    ))}${attr_style("", { height: `${stringify(height)}px` })}></div>`);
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
    const data = derived(() => (() => {
      if (chartStyle === "box") {
        if (!grouped()) {
          return [
            {
              type: "box",
              y: sorted().map((m) => m.nObservedTaxa),
              name: "Observed Taxa",
              boxpoints: "all",
              jitter: 0.3,
              pointpos: 0,
              marker: {
                color: COLORS.primary,
                size: 5,
                opacity: 0.7,
                line: { color: COLORS.primaryContainer, width: 1 }
              },
              line: { color: COLORS.primary, width: 2 },
              fillcolor: COLORS.primary + "20",
              hovertemplate: "<b>%{text}</b><br>Observed taxa: %{y}<extra></extra>",
              text: sorted().map((m) => m.sampleName)
            }
          ];
        }
        const groups2 = /* @__PURE__ */ new Map();
        for (const m of sorted()) {
          const g = groupOf().get(m.sampleName) ?? "Unknown";
          if (!groups2.has(g)) groups2.set(g, { y: [], names: [] });
          const entry = groups2.get(g);
          entry.y.push(m.nObservedTaxa);
          entry.names.push(m.sampleName);
        }
        return Array.from(groups2.entries()).map(([group, d], i) => ({
          type: "box",
          y: d.y,
          name: group,
          boxpoints: "all",
          jitter: 0.3,
          pointpos: 0,
          marker: {
            color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
            size: 5,
            opacity: 0.8,
            line: { color: COLORS.surfaceContainerHigh, width: 1 }
          },
          line: {
            color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
            width: 2
          },
          fillcolor: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length] + "20",
          hovertemplate: `<b>%{text}</b><br>Observed taxa: %{y}<br>${groupBy}: ${group}<extra></extra>`,
          text: d.names
        }));
      }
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
    const layout = derived(() => (() => {
      if (chartStyle === "box") {
        return themedLayout({
          xaxis: {
            tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
            automargin: true
          },
          yaxis: { title: { text: "Observed Taxa" } },
          showlegend: grouped(),
          margin: { l: 70, r: 20, t: 10, b: 40 }
        });
      }
      return themedLayout({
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
      });
    })());
    if (qcMetrics.length === 0) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-u13b43">No samples to display.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div>`);
      PlotlyChart($$renderer2, { data: data(), layout: layout(), height: 280, class: "w-full" });
      $$renderer2.push(`<!----> <p class="text-[11px] text-on-surface-variant mt-2 italic svelte-u13b43">Taxa with at least one read per sample, sorted by richness. Sensitive to sequencing depth and to the chosen rank level.</p></div>`);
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
    function getMetricValues(metric) {
      return results.map((r) => r[metric]);
    }
    function buildBoxTraces(metric) {
      if (!params.groupBy || !phyloseqData) {
        return [
          {
            type: "box",
            y: getMetricValues(metric),
            name: metricMeta[metric].label,
            boxpoints: "all",
            jitter: 0.3,
            pointpos: 0,
            marker: {
              color: COLORS.primary,
              size: 5,
              opacity: 0.7,
              line: { color: COLORS.primaryContainer, width: 1 }
            },
            line: { color: COLORS.primary, width: 2 },
            fillcolor: COLORS.primary + "20",
            hovertemplate: "<b>%{text}</b><br>" + metricMeta[metric].label + ": %{y:.3f}<extra></extra>",
            text: results.map((r) => r.sampleName)
          }
        ];
      }
      const groupCol = params.groupBy;
      const groups = /* @__PURE__ */ new Map();
      for (let i = 0; i < results.length; i++) {
        const meta = phyloseqData.sampleData[i];
        const group = meta?.[groupCol]?.toString() ?? "Unknown";
        if (!groups.has(group)) groups.set(group, { y: [], names: [] });
        const g = groups.get(group);
        g.y.push(results[i][metric]);
        g.names.push(results[i].sampleName);
      }
      return Array.from(groups.entries()).map(([group, data], i) => ({
        type: "box",
        y: data.y,
        name: group,
        boxpoints: "all",
        jitter: 0.3,
        pointpos: 0,
        marker: {
          color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
          size: 5,
          opacity: 0.8,
          line: { color: COLORS.surfaceContainerHigh, width: 1 }
        },
        line: {
          color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
          width: 2
        },
        fillcolor: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length] + "20",
        hovertemplate: `<b>%{text}</b><br>${metricMeta[metric].label}: %{y:.3f}<extra></extra>`,
        text: data.names
      }));
    }
    const activeMetrics = derived(() => params.metrics.filter((m) => m in metricMeta));
    function makeLayout(metric) {
      return themedLayout({
        yaxis: {
          title: {
            text: `${metricMeta[metric].label} (${metricMeta[metric].unit})`
          },
          gridcolor: COLORS.outlineVariant + "40",
          linecolor: COLORS.outlineVariant,
          tickcolor: COLORS.outlineVariant,
          tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
          zerolinecolor: COLORS.outlineVariant,
          zerolinewidth: 1
        },
        xaxis: {
          gridcolor: COLORS.outlineVariant + "40",
          linecolor: COLORS.outlineVariant,
          tickcolor: COLORS.outlineVariant,
          tickfont: { color: COLORS.onSurfaceVariant, size: 11 }
        },
        showlegend: params.groupBy !== null,
        margin: { l: 70, r: 20, t: 10, b: 40 }
      });
    }
    const scatterData = derived(() => (() => {
      if (results.length === 0) return [];
      const groupCol = params.groupBy;
      if (groupCol && phyloseqData) {
        const groups = /* @__PURE__ */ new Map();
        for (let i = 0; i < results.length; i++) {
          const group = phyloseqData.sampleData[i]?.[groupCol]?.toString() ?? "Unknown";
          if (!groups.has(group)) groups.set(group, { shannon: [], simpson: [], names: [] });
          const g = groups.get(group);
          g.shannon.push(results[i].shannon);
          g.simpson.push(results[i].simpson);
          g.names.push(results[i].sampleName);
        }
        return Array.from(groups.entries()).map(([group, d], i) => ({
          type: "scatter",
          mode: "markers",
          name: group,
          x: d.shannon,
          y: d.simpson,
          text: d.names,
          marker: {
            color: CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length],
            size: 9,
            opacity: 0.85,
            line: { color: COLORS.surfaceContainerHigh, width: 1 }
          },
          hovertemplate: `<b>%{text}</b><br>Shannon: %{x:.3f}<br>Simpson: %{y:.3f}<extra></extra>`
        }));
      }
      return [
        {
          type: "scatter",
          mode: "markers",
          x: results.map((r) => r.shannon),
          y: results.map((r) => r.simpson),
          text: results.map((r) => r.sampleName),
          marker: {
            color: results.map((r) => r.observed),
            colorscale: [[0, COLORS.primaryContainer], [1, COLORS.primary]],
            showscale: true,
            colorbar: {
              title: { text: "Observed", side: "right" },
              tickfont: { color: COLORS.onSurfaceVariant, size: 10 },
              outlinewidth: 0,
              bgcolor: COLORS.surfaceContainer
            },
            size: 9,
            opacity: 0.9,
            line: { color: COLORS.surfaceContainerHigh, width: 0.5 }
          },
          hovertemplate: "<b>%{text}</b><br>Shannon: %{x:.3f}<br>Simpson: %{y:.3f}<br>Observed: %{marker.color}<extra></extra>"
        }
      ];
    })());
    const scatterLayout = derived(() => themedLayout({
      xaxis: {
        title: { text: "Shannon H'" },
        gridcolor: COLORS.outlineVariant + "40",
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
        zerolinecolor: COLORS.outlineVariant,
        zerolinewidth: 1
      },
      yaxis: {
        title: { text: "Simpson 1-D" },
        range: [0, 1],
        gridcolor: COLORS.outlineVariant + "40",
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
        zerolinecolor: COLORS.outlineVariant,
        zerolinewidth: 1
      },
      showlegend: params.groupBy !== null,
      margin: { l: 70, r: 20, t: 10, b: 60 }
    }));
    $$renderer2.push(`<div class="space-y-8"><!--[-->`);
    const each_array = ensure_array_like(activeMetrics());
    for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
      let metric = each_array[$$index];
      $$renderer2.push(`<div><div class="flex items-start gap-3 mb-3"><div class="flex-1"><h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant">${escape_html(metricMeta[metric].label)}</h4> <p class="text-[11px] text-on-surface-variant mt-1 italic">${escape_html(metricMeta[metric].description)}</p></div></div> `);
      PlotlyChart($$renderer2, {
        data: buildBoxTraces(metric),
        layout: makeLayout(metric),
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
        data: scatterData(),
        layout: scatterLayout(),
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
    const daSummary = derived(() => (() => {
      if (!groupBy) return null;
      if (daComputing) return {
        text: "Computing differential abundance…",
        sig: false,
        muted: true
      };
      if (!da) return null;
      if (da.note) return { text: da.note, sig: false, muted: true };
      const r = taxon ? da.byTaxon.get(taxon) : null;
      if (!r) return null;
      const sig = r.qValue < 0.05;
      const label = da.test === "wilcoxon" ? "CLR · Wilcoxon rank-sum" : "CLR · Kruskal–Wallis";
      const stat = da.test === "wilcoxon" ? `Δ CLR = ${r.effectSize >= 0 ? "+" : ""}${r.effectSize.toFixed(2)}` : `H = ${r.statistic.toFixed(2)}`;
      const dir = r.direction ? ` · higher in ${r.direction}` : "";
      return {
        text: `${label}: ${stat}${dir} · p = ${fmtP(r.pValue)}, q = ${fmtP(r.qValue)} ${sig ? "(significant, q<0.05)" : "(n.s.)"}`,
        sig,
        muted: false
      };
    })());
    const taxonIdx = derived(() => taxon ? data.taxaNames.indexOf(taxon) : -1);
    const rawValues = derived(() => (() => {
      if (taxonIdx() < 0) return [];
      const { nSamples } = data;
      return Array.from({ length: nSamples }, (_, j) => data.otuMatrix[taxonIdx() * nSamples + j]);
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
    const traces = derived(() => (() => {
      if (taxonIdx() < 0) return [];
      const groups = /* @__PURE__ */ new Map();
      for (let j = 0; j < rawValues().length; j++) {
        const y = plotted(rawValues()[j]);
        if (y === null) continue;
        const g = groupBy ? data.sampleData[j]?.[groupBy]?.toString() ?? "Unknown" : "All samples";
        if (!groups.has(g)) groups.set(g, { y: [], names: [] });
        const entry = groups.get(g);
        entry.y.push(y);
        entry.names.push(data.sampleNames[j]);
      }
      return Array.from(groups.entries()).map(([group, d], i) => {
        const color = groupBy ? CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length] : COLORS.primary;
        const common = {
          y: d.y,
          name: group,
          text: d.names,
          marker: {
            color,
            size: 5,
            opacity: 0.75,
            line: { color: COLORS.surfaceContainerHigh, width: 1 }
          },
          line: { color, width: 2 },
          fillcolor: color + "20",
          hovertemplate: `<b>%{text}</b><br>Abundance: %{y}<br>${groupBy ?? "Group"}: ${group}<extra></extra>`
        };
        if (showViolin) {
          return {
            ...common,
            type: "violin",
            points: "all",
            jitter: 0.3,
            pointpos: 0,
            box: { visible: true },
            meanline: { visible: false },
            spanmode: "hard"
          };
        }
        return {
          ...common,
          type: "box",
          boxpoints: "all",
          jitter: 0.3,
          pointpos: 0
        };
      });
    })());
    const layout = derived(() => themedLayout({
      xaxis: {
        tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
        automargin: true
      },
      yaxis: {
        title: { text: logScale ? "Abundance (log10)" : "Abundance" },
        type: logScale ? "log" : "linear",
        gridcolor: COLORS.outlineVariant + "40",
        linecolor: COLORS.outlineVariant,
        tickcolor: COLORS.outlineVariant,
        tickfont: { color: COLORS.onSurfaceVariant, size: 11 },
        zerolinecolor: COLORS.outlineVariant
      },
      showlegend: !!groupBy,
      margin: { l: 70, r: 20, t: 10, b: 40 }
    }));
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
    } else if (traces().length === 0) {
      $$renderer2.push("<!--[2-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-6 text-center italic svelte-6j9x9m">No samples to display for this taxon.</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div><h4 class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mb-1 svelte-6j9x9m">${escape_html(taxon)}</h4> `);
      if (daSummary()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p${attr_class(`da-summary mb-2 ${stringify(daSummary().muted ? "muted" : daSummary().sig ? "sig" : "ns")}`, "svelte-6j9x9m")}>${escape_html(daSummary().text)}</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      PlotlyChart($$renderer2, {
        data: traces(),
        layout: layout(),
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
function TaxonomicBarplot($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      data,
      groupBy = null,
      topN = 9,
      focusTaxa = [],
      summarizeOther = false
    } = $$props;
    const OTHER_COLOR = COLORS.outlineVariant;
    const sampleOrder = derived(() => (() => {
      const idx = Array.from({ length: data.nSamples }, (_, s) => s);
      if (!groupBy) return idx;
      return idx.sort((a, b) => {
        const ga = data.sampleData[a]?.[groupBy]?.toString() ?? "";
        const gb = data.sampleData[b]?.[groupBy]?.toString() ?? "";
        return ga < gb ? -1 : ga > gb ? 1 : 0;
      });
    })());
    const orderedNames = derived(() => sampleOrder().map((s) => data.sampleNames[s]));
    const groupBlocks = derived(() => (() => {
      if (!groupBy) return [];
      const blocks = [];
      sampleOrder().forEach((s, i) => {
        const g = data.sampleData[s]?.[groupBy]?.toString() ?? "Unknown";
        const last = blocks[blocks.length - 1];
        if (last && last.name === g) last.end = i;
        else blocks.push({ name: g, start: i, end: i });
      });
      return blocks;
    })());
    const groupOverlay = derived(() => (() => {
      if (!groupBy || groupBlocks().length === 0) return { shapes: [], annotations: [] };
      const uniqueNames = [...new Set(groupBlocks().map((b) => b.name))];
      const colorFor = (name) => CATEGORICAL_PALETTE[uniqueNames.indexOf(name) % CATEGORICAL_PALETTE.length];
      const shapes = [];
      const annotations = [];
      groupBlocks().forEach((b, bi) => {
        shapes.push({
          type: "rect",
          xref: "x",
          yref: "paper",
          x0: b.start - 0.5,
          x1: b.end + 0.5,
          y0: 1.012,
          y1: 1.05,
          fillcolor: colorFor(b.name),
          line: { width: 0 },
          layer: "above"
        });
        annotations.push({
          x: (b.start + b.end) / 2,
          xref: "x",
          y: 1.065,
          yref: "paper",
          text: b.name,
          showarrow: false,
          font: { color: COLORS.onSurface, size: 11, family: "Inter" },
          xanchor: "center",
          yanchor: "bottom"
        });
        if (bi > 0) shapes.push({
          type: "line",
          xref: "x",
          yref: "paper",
          x0: b.start - 0.5,
          x1: b.start - 0.5,
          y0: 0,
          y1: 1.05,
          line: { color: COLORS.outline, width: 1, dash: "dot" }
        });
      });
      return { shapes, annotations };
    })());
    const plotData = derived(() => (() => {
      const { nTaxa, nSamples, otuMatrix } = data;
      if (nTaxa === 0 || nSamples === 0) return [];
      const sampleTotals = new Float64Array(nSamples);
      for (let t = 0; t < nTaxa; t++) {
        for (let s = 0; s < nSamples; s++) sampleTotals[s] += otuMatrix[t * nSamples + s];
      }
      const taxaSums = new Float64Array(nTaxa);
      for (let t = 0; t < nTaxa; t++) {
        let sum = 0;
        for (let s = 0; s < nSamples; s++) sum += otuMatrix[t * nSamples + s];
        taxaSums[t] = sum;
      }
      const ranked = Array.from({ length: nTaxa }, (_, t) => t).sort((a, b) => taxaSums[b] - taxaSums[a]);
      const xNames = orderedNames();
      const relOf = (t) => sampleOrder().map((s) => sampleTotals[s] > 0 ? otuMatrix[t * nSamples + s] / sampleTotals[s] : 0);
      const relSum = (taxa) => sampleOrder().map((s) => {
        if (sampleTotals[s] <= 0) return 0;
        let sum = 0;
        for (const t of taxa) sum += otuMatrix[t * nSamples + s];
        return sum / sampleTotals[s];
      });
      const otherTrace = (taxa) => ({
        type: "bar",
        name: "Other",
        x: xNames,
        y: relSum(taxa),
        marker: { color: OTHER_COLOR, opacity: 0.6, line: { width: 0 } },
        hovertemplate: "<b>%{x}</b><br>Other: %{y:.1%}<extra></extra>"
      });
      const barTrace = (t, color, lineWidth = 0) => ({
        type: "bar",
        name: data.taxaNames[t] || `Taxon ${t + 1}`,
        x: xNames,
        y: relOf(t),
        marker: {
          color,
          line: lineWidth ? { color: COLORS.onSurface, width: lineWidth } : { width: 0 }
        },
        hovertemplate: `<b>%{x}</b><br>${data.taxaNames[t]}: %{y:.1%}<extra></extra>`
      });
      const focusSet = new Set(focusTaxa);
      const traces = [];
      if (focusSet.size > 0) {
        const focusIdxs = ranked.filter((t) => focusSet.has(data.taxaNames[t]));
        const nonFocus = ranked.filter((t) => !focusSet.has(data.taxaNames[t]));
        focusIdxs.forEach((t, i) => traces.push(barTrace(t, CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length], 0.4)));
        if (summarizeOther) {
          if (nonFocus.length) traces.push(otherTrace(nonFocus));
        } else {
          const top2 = nonFocus.slice(0, topN);
          const rest2 = nonFocus.slice(topN);
          top2.forEach((t, i) => traces.push(barTrace(t, CATEGORICAL_PALETTE[(i + focusIdxs.length) % CATEGORICAL_PALETTE.length])));
          if (rest2.length) traces.push(otherTrace(rest2));
        }
        return traces;
      }
      const top = ranked.slice(0, topN);
      const rest = ranked.slice(topN);
      top.forEach((t, i) => traces.push(barTrace(t, CATEGORICAL_PALETTE[i % CATEGORICAL_PALETTE.length])));
      if (rest.length) traces.push(otherTrace(rest));
      return traces;
    })());
    const layout = derived(() => themedLayout({
      barmode: "stack",
      xaxis: {
        title: { text: groupBy ? `Sample (grouped by ${groupBy})` : "Sample" },
        tickangle: -45,
        automargin: true,
        categoryorder: "array",
        categoryarray: orderedNames()
      },
      yaxis: {
        title: { text: "Relative Abundance" },
        range: [0, 1],
        tickformat: ".0%"
      },
      showlegend: true,
      legend: {
        orientation: "v",
        font: { color: COLORS.onSurfaceVariant, size: 10 }
      },
      shapes: groupOverlay().shapes,
      annotations: groupOverlay().annotations,
      margin: { l: 70, r: 130, t: groupBy ? 34 : 10, b: 90 }
    }));
    if (plotData().length > 0) {
      $$renderer2.push("<!--[0-->");
      PlotlyChart($$renderer2, {
        data: plotData(),
        layout: layout(),
        height: 340,
        class: "w-full"
      });
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<p class="text-sm p-4 text-center italic" style="color:var(--md-sys-color-on-surface-variant)">No taxa to display with the current filters.</p>`);
    }
    $$renderer2.push(`<!--]-->`);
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
    $$renderer2.push(`<div class="params-panel grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 p-4 mb-4 bg-surface-container-low rounded-lg border border-outline-variant/20 svelte-dmhdz7"><div class="apply-row sm:col-span-2 flex items-center justify-between pb-3 border-b border-outline-variant/20"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `auto-${stringify(block.id)}`)}><input${attr("id", `auto-${stringify(block.id)}`)} type="checkbox"${attr("checked", store2.isAutoApply(block), true)}/> Auto-apply changes</label> `);
    if (!store2.isAutoApply(block)) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button${attr("disabled", !store2.blockIsDirty(block), true)}${attr_class(`text-[11px] px-3 py-1 rounded flex items-center gap-1 transition-all ${stringify(store2.blockIsDirty(block) ? "bg-primary/20 text-primary border border-primary/40 hover:bg-primary/30" : "text-on-surface-variant/40 border border-outline-variant/30 cursor-default")}`)}><span class="material-symbols-outlined" style="font-size:14px">refresh</span>Apply</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> `);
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
          const each_array = ensure_array_like(store2.metadataColumns);
          for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
            let col = each_array[$$index];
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
          const each_array_1 = ensure_array_like(store2.taxonomyRanks);
          for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
            let rank = each_array_1[$$index_1];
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
          const each_array_2 = ensure_array_like(normEntries());
          for (let $$index_2 = 0, $$length = each_array_2.length; $$index_2 < $$length; $$index_2++) {
            let [key, label] = each_array_2[$$index_2];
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
          const each_array_3 = ensure_array_like(Object.entries(DISTANCE_LABELS));
          for (let $$index_3 = 0, $$length = each_array_3.length; $$index_3 < $$length; $$index_3++) {
            let [key, label] = each_array_3[$$index_3];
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
          const each_array_4 = ensure_array_like(metricEntries());
          for (let $$index_4 = 0, $$length = each_array_4.length; $$index_4 < $$length; $$index_4++) {
            let [key, label] = each_array_4[$$index_4];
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
        const each_array_5 = ensure_array_like(store2.sampleFilters);
        for (let $$index_5 = 0, $$length = each_array_5.length; $$index_5 < $$length; $$index_5++) {
          let f = each_array_5[$$index_5];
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
        const each_array_6 = ensure_array_like(store2.taxonFilters);
        for (let $$index_6 = 0, $$length = each_array_6.length; $$index_6 < $$length; $$index_6++) {
          let f = each_array_6[$$index_6];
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
    const input = derived(() => store2.isAutoApply(block) ? store2.blockInput(block) : store2.appliedInputs[block.id] != null ? JSON.parse(store2.appliedInputs[block.id]) : store2.blockInput(block));
    const params = derived(() => input().params);
    const view = derived(() => (() => {
      const data = store2.phyloseqData;
      if (!data) return null;
      return deriveView(data, {
        sampleFilter: input().sampleFilter,
        taxonFilter: input().taxonFilter,
        rankLevel: meta().rank ? params().rankLevel ?? null : null
      });
    })());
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
    const qcMetrics = derived(() => view() && (block.plotType === "sequencing-depth" || block.plotType === "observed-taxa") ? computeSampleQC(view()) : []);
    const alphaResults = derived(() => view() && block.plotType === "alpha-diversity" ? computeAlphaDiversity(view(), alphaParams()) : []);
    let daResult = null;
    let daComputing = false;
    const pickerView = derived(() => (() => {
      const data = store2.phyloseqData;
      if (!data || block.plotType !== "taxonomic-barplot" && block.plotType !== "abundance-plot") return null;
      const live = store2.blockInput(block);
      return deriveView(data, {
        sampleFilter: live.sampleFilter,
        taxonFilter: live.taxonFilter,
        rankLevel: meta().rank ? live.params.rankLevel ?? null : null
      });
    })());
    const focusOptions = derived(() => (() => {
      if (!pickerView()) return [];
      const { nTaxa, nSamples, otuMatrix } = pickerView();
      const sums = Array.from({ length: nTaxa }, (_, t) => {
        let s = 0;
        for (let j = 0; j < nSamples; j++) s += otuMatrix[t * nSamples + j];
        return { name: pickerView().taxaNames[t], sum: s };
      });
      return sums.sort((a, b) => b.sum - a.sum).map((x) => x.name);
    })());
    const subtitle = derived(() => (() => {
      const parts = [];
      if (meta().rank && params().rankLevel) parts.push(params().rankLevel);
      if (meta().chartStyle && params().chartStyle === "box") parts.push("box plot");
      if (meta().abundance && params().taxon) parts.push(params().taxon);
      if (meta().abundance && params().logScale) parts.push("log10");
      if (meta().groupBy && params().groupBy) parts.push(`grouped by ${params().groupBy}`);
      if (meta().normalization && params().normalization && params().normalization !== "none") parts.push(params().normalization);
      if (meta().distance && params().distanceMetric) parts.push(params().distanceMetric);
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
    if (view()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<span class="text-[9px] font-mono text-on-surface-variant/60 mt-1">${escape_html(view().nSamples)} samples · ${escape_html(view().nTaxa)} taxa</span>`);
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
      PlotParamsPanel($$renderer2, { block, store: store2, focusOptions: focusOptions() });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (!view()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No data loaded.</p>`);
    } else if (view().nSamples === 0) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No samples match the current filters.</p>`);
    } else if (block.plotType === "sequencing-depth") {
      $$renderer2.push("<!--[2-->");
      SequencingDepthPlot($$renderer2, { qcMetrics: qcMetrics(), isRawCounts: view().isRawCounts });
    } else if (block.plotType === "observed-taxa") {
      $$renderer2.push("<!--[3-->");
      ObservedTaxaPlot($$renderer2, {
        qcMetrics: qcMetrics(),
        groupBy: params().groupBy,
        phyloseqData: view(),
        chartStyle: params().chartStyle ?? "bar",
        sortByGroup: params().sortByGroup ?? false
      });
    } else if (block.plotType === "taxonomic-barplot") {
      $$renderer2.push("<!--[4-->");
      TaxonomicBarplot($$renderer2, {
        data: view(),
        groupBy: params().groupBy,
        topN: params().topN ?? 9,
        focusTaxa: params().focusTaxa,
        summarizeOther: params().summarizeOther
      });
    } else if (block.plotType === "abundance-plot") {
      $$renderer2.push("<!--[5-->");
      AbundancePlot($$renderer2, {
        data: view(),
        groupBy: params().groupBy,
        taxon: params().taxon,
        showViolin: params().showViolin ?? false,
        logScale: params().logScale ?? false,
        excludeAbsent: params().excludeAbsent ?? false,
        da: daResult,
        daComputing
      });
    } else if (block.plotType === "alpha-diversity") {
      $$renderer2.push("<!--[6-->");
      AlphaDiversity($$renderer2, {
        results: alphaResults(),
        params: alphaParams(),
        phyloseqData: view()
      });
    } else if (block.plotType === "beta-diversity") {
      $$renderer2.push("<!--[7-->");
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
        $$renderer2.push(`<div class="block-row group/block relative"><div class="block-toolbar absolute -top-3 right-0 z-20 flex items-center gap-1 opacity-0 group-hover/block:opacity-100 transition-opacity"><button${attr("disabled", i === 0, true)} class="toolbar-btn" title="Move up" aria-label="Move up"><span class="material-symbols-outlined" style="font-size:16px">arrow_upward</span></button> <button${attr("disabled", i === store2.blocks.length - 1, true)} class="toolbar-btn" title="Move down" aria-label="Move down"><span class="material-symbols-outlined" style="font-size:16px">arrow_downward</span></button> `);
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
    const statusColor = derived(() => store.status === "ready" ? "text-on-primary-container" : store.status === "error" ? "text-error" : store.status === "loading_webr" || store.status === "parsing" || store.status === "computing" ? "text-tertiary" : "text-primary");
    const statusDotColor = derived(() => store.status === "error" ? "bg-error" : store.status === "ready" ? "bg-on-primary-container" : store.status === "loading_webr" || store.status === "parsing" || store.status === "computing" ? "bg-tertiary" : "bg-primary");
    const isProcessing = derived(() => store.status === "loading_webr" || store.status === "parsing" || store.status === "computing");
    function blockLabel(b) {
      if (b.kind === "text") return b.content || (b.style === "heading" ? "Heading" : "Text");
      if (b.kind === "plot") return PLOT_META[b.plotType].label;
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
    if (store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button${attr_class(`btn-secondary flex items-center gap-2 text-xs py-1.5 ${stringify("")}`)}><span class="material-symbols-outlined text-sm">filter_alt</span>Filters `);
      if (store.sampleFilters.length + store.taxonFilters.length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="text-[9px] font-mono">${escape_html(store.sampleFilters.length + store.taxonFilters.length)}</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></button> <button class="btn-ghost text-xs"><span class="material-symbols-outlined text-sm align-middle mr-1">close</span>Reset</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <div class="relative"><button class="btn-primary text-xs py-1.5 px-4"><span class="material-symbols-outlined text-sm align-middle mr-1">share</span>Share Config</button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> <div class="w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center text-on-surface-variant text-xs font-mono">BF</div></div></header> <aside class="fixed left-0 top-16 h-[calc(100vh-4rem-2rem)] w-60 z-40 bg-surface-container-low flex flex-col py-6 overflow-y-auto custom-scrollbar"><div class="px-5 mb-6"><div class="flex items-center gap-2.5"><div class="w-7 h-7 bg-primary/10 rounded flex items-center justify-center"><span class="material-symbols-outlined text-primary" style="font-size:14px">science</span></div> <div><div class="text-on-surface font-semibold text-[11px] leading-none">Metagenomics v1</div> <div class="text-[9px] text-primary/60 font-mono mt-0.5">${escape_html(store.webrReady ? "WASM Runtime: Active" : "WASM Runtime: Loading...")}</div></div></div></div> `);
    if (!store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="px-5 mb-4"><label class="w-full bg-primary/10 border border-primary/20 text-primary py-2 px-4 rounded text-[11px] font-bold uppercase tracking-widest hover:bg-primary/20 transition-all cursor-pointer flex items-center justify-center gap-2"><span class="material-symbols-outlined text-sm">upload_file</span> Upload Data <input type="file" accept=".rds,.RDS,.csv,.tsv" class="hidden"/></label></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<nav class="flex-grow text-sm font-medium"><div class="px-5 py-2 text-[9px] uppercase tracking-widest text-on-surface-variant/50 mb-1 flex items-center justify-between"><span>Report Outline</span> <span class="font-mono text-on-surface-variant/40">${escape_html(store.blocks.length)}</span></div> <!--[-->`);
      const each_array = ensure_array_like(store.blocks);
      for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
        let block = each_array[$$index];
        $$renderer2.push(`<div class="w-full flex items-center gap-3 px-5 py-2 text-on-surface-variant"><span class="material-symbols-outlined text-[16px] flex-shrink-0">${escape_html(blockIcon(block))}</span> <span${attr_class(`text-xs truncate ${stringify(block.kind === "text" && block.style === "heading" ? "font-semibold text-on-surface" : "")}`)}>${escape_html(blockLabel(block))}</span></div>`);
      }
      $$renderer2.push(`<!--]--></nav> <div class="px-5 mt-4"><button class="w-full bg-surface-container border border-outline-variant/30 text-on-surface-variant py-2 px-3 rounded text-[11px] hover:text-primary hover:border-primary/40 transition-all flex items-center justify-center gap-2"><span class="material-symbols-outlined text-sm">filter_alt</span> Manage Filters</button></div>`);
    }
    $$renderer2.push(`<!--]--> <div class="mt-auto px-5 space-y-1 pb-4 pt-4"><div class="text-[9px] uppercase tracking-widest text-on-surface-variant/40 mb-2">Best Practices</div> <div class="text-[10px] text-on-surface-variant leading-relaxed bg-surface-container p-3 italic border-l-2 border-tertiary">Build the report block-by-block. Each plot owns its own rank level, grouping, and filters —
      duplicate a plot type to compare views side-by-side.</div></div></aside> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <main${attr_class(`ml-60 ${stringify("mr-0")} pt-20 px-8 pb-14 min-h-screen bg-surface-dim transition-all duration-300`)}><div class="max-w-5xl mx-auto"><header class="flex justify-between items-end mb-8"><div><span class="text-[9px] font-mono text-tertiary uppercase tracking-[0.2em] mb-2 block">Metagenomics · Taxonomic Analysis</span> <h1 class="text-4xl font-headline font-bold text-on-surface leading-none tracking-tight">Report Builder</h1> `);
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
      $$renderer2.push(`<div class="space-y-8"><label${attr_class(`relative block ${stringify("border border-dashed border-outline-variant hover:border-primary")} bg-surface-container transition-all duration-300 cursor-pointer group ${stringify(isProcessing() ? "wasm-processing pointer-events-none" : "")}`)}><input type="file" accept=".rds,.RDS,.csv,.tsv" class="hidden"/> <div class="flex flex-col items-center justify-center py-20 px-12 text-center">`);
      if (store.status === "loading_webr") {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="w-16 h-16 rounded-full border-2 border-tertiary/40 border-t-tertiary flex items-center justify-center mb-6 animate-spin"></div> <div class="text-sm font-headline font-semibold text-tertiary mb-2">Initializing R Runtime</div> <div class="text-xs font-mono text-on-surface-variant mb-1">${escape_html(store.statusMessage)}</div> <div class="text-[11px] text-on-surface-variant/60 max-w-xs">WebAssembly + phyloseq package loading — this only happens once. Subsequent loads use the local cache.</div>`);
      } else if (store.status === "parsing" || store.status === "computing") {
        $$renderer2.push("<!--[1-->");
        $$renderer2.push(`<div class="w-16 h-16 rounded-full border-2 border-tertiary/30 flex items-center justify-center mb-6 animate-pulse"><span class="material-symbols-outlined text-tertiary text-3xl">memory</span></div> <div class="text-sm font-mono text-tertiary mb-2">${escape_html(store.statusMessage)}</div> <div class="text-[11px] text-on-surface-variant">Processing...</div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<div class="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-6 group-hover:bg-primary/20 transition-all duration-300"><span class="material-symbols-outlined text-primary text-3xl">upload_file</span></div> <h2 class="text-lg font-headline font-semibold text-on-surface mb-2">Drop your phyloseq file here</h2> <p class="text-sm text-on-surface-variant mb-1">Accepts <span class="text-primary font-mono">.rds</span> (phyloseq object) or <span class="text-primary font-mono">.csv</span> (OTU table)</p> <p class="text-[11px] text-on-surface-variant/60">All processing happens locally in your browser — no data is uploaded to any server</p> <div class="mt-8 flex items-center gap-3"><div class="h-px w-16 bg-outline-variant"></div> <span class="text-[10px] text-on-surface-variant uppercase tracking-widest">or</span> <div class="h-px w-16 bg-outline-variant"></div></div> <button class="btn-primary mt-6 pointer-events-none"><span class="material-symbols-outlined text-sm align-middle mr-1">folder_open</span> Browse Files</button>`);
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
    $$renderer2.push(`<!--]--></div> <div class="flex items-center gap-6"><div class="flex items-center gap-2"><span class="text-on-surface-variant/50">RUNTIME:</span> <span${attr_class(store.webrReady ? "text-on-primary-container" : "text-on-surface-variant")}>WebR ${escape_html(store.webrReady ? "READY" : "LOADING")}</span></div> <div class="flex items-center gap-2"><span class="text-on-surface-variant/50">BUILD:</span> <span class="text-on-surface-variant">v2.0.0-alpha</span></div></div></footer></div>`);
  });
}
export {
  _page as default
};

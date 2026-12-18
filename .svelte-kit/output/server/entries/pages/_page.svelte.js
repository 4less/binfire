import { J as is_array, G as get_prototype_of, y as object_prototype, a0 as attr_class, a1 as stringify, a2 as attr, e as escape_html, $ as derived, a3 as attr_style, a4 as ensure_array_like, a5 as bind_props, _ as setContext, a6 as props_id, a7 as clsx } from "../../chunks/index.js";
import "clsx";
import { zipSync, strToU8, unzipSync, strFromU8 } from "fflate";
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
async function tick() {
}
const MISSING = /* @__PURE__ */ new Set(["", "na", "nan", "n/a"]);
function isMissing(v) {
  if (v === void 0 || v === null) return true;
  if (typeof v === "number") return !Number.isFinite(v);
  return MISSING.has(v.trim().toLowerCase());
}
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
function toNumber(v) {
  if (typeof v === "number") return v;
  const s = v.trim();
  return NUMBER.test(s) && Number.isFinite(Number(s)) ? Number(s) : null;
}
const TRUE_WORDS = /* @__PURE__ */ new Set(["true", "t", "1", "yes", "y"]);
const FALSE_WORDS = /* @__PURE__ */ new Set(["false", "f", "0", "no", "n"]);
function toLogical(v) {
  const s = String(v).trim().toLowerCase();
  return TRUE_WORDS.has(s) ? "TRUE" : FALSE_WORDS.has(s) ? "FALSE" : null;
}
function inferColumnType(values) {
  const distinct = /* @__PURE__ */ new Set();
  let numeric = true;
  for (const v of values) {
    if (v === void 0 || isMissing(v)) continue;
    distinct.add(String(v).trim().toLowerCase());
    if (numeric && toNumber(v) === null) numeric = false;
  }
  if (distinct.size === 0) return "text";
  const only = (...words) => [...distinct].every((d) => words.includes(d));
  if (only("true", "false") || distinct.size === 2 && (only("t", "f") || only("0", "1"))) return "logical";
  return numeric ? "numeric" : "text";
}
function applyColumnTypes(sampleData, overrides) {
  const out = sampleData.map((rec) => ({ ...rec }));
  const columns = Object.keys(sampleData[0] ?? {}).filter((k) => k !== "sample_id").map((name) => {
    const inferred = inferColumnType(sampleData.map((rec) => rec[name]));
    const type = overrides[name] ?? inferred;
    let unreadable = 0;
    for (const rec of out) {
      const v = rec[name];
      if (v === void 0) continue;
      if (type === "text") {
        rec[name] = String(v);
        continue;
      }
      if (isMissing(v)) {
        rec[name] = "";
        continue;
      }
      const converted = type === "numeric" ? toNumber(v) : toLogical(v);
      if (converted === null) unreadable++;
      rec[name] = converted ?? "";
    }
    return { name, type, inferred, unreadable };
  });
  return { sampleData: out, columns };
}
function distanceNormalizations(metric, isRawCounts) {
  if (metric === "aitchison") return ["clr"];
  if (!isRawCounts) return ["relative"];
  return metric === "jaccard" ? ["rarefaction"] : ["relative", "rarefaction"];
}
const alphaNormalizations = (isRawCounts) => isRawCounts ? ["none", "rarefaction"] : ["none"];
const validNormalization = (valid, chosen) => chosen && valid.includes(chosen) ? chosen : valid[0];
function evalCondition(raw, cond) {
  const s = raw === void 0 ? "" : String(raw);
  const logical = s === "TRUE" || s === "FALSE";
  const same = (v) => s === String(v) || logical && toLogical(v) === s;
  const num = logical ? Number(s === "TRUE") : Number(raw);
  switch (cond.op) {
    case "eq":
      return same(String(cond.value));
    case "neq":
      return !same(String(cond.value));
    case "in":
      return Array.isArray(cond.value) && cond.value.some(same);
    case "nin":
      return Array.isArray(cond.value) && !cond.value.some(same);
    case "gt":
      return num > Number(cond.value);
    case "gte":
      return num >= Number(cond.value);
    case "lt":
      return num < Number(cond.value);
    case "lte":
      return num <= Number(cond.value);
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
function deriveSampleView(data, spec) {
  const taxonIdx = spec.taxonFilter ? applyTaxonFilter(data, spec.taxonFilter) : null;
  const sCols = spec.sampleFilter ? applySampleFilter(data, spec.sampleFilter) : null;
  const rank = spec.rankLevel ?? null;
  let nTaxa = taxonIdx?.length ?? data.nTaxa;
  if (rank) {
    const names = /* @__PURE__ */ new Set();
    for (const t of taxonIdx ?? data.taxonomy.keys()) names.add(data.taxonomy[t]?.[rank] ?? "Unknown");
    nTaxa = names.size;
  }
  return {
    nTaxa,
    nSamples: sCols?.length ?? data.nSamples,
    sampleNames: sCols ? sCols.map((s) => data.sampleNames[s]) : data.sampleNames,
    sampleData: sCols ? sCols.map((s) => data.sampleData[s]) : data.sampleData,
    isRawCounts: data.isRawCounts
  };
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
const DA_METHODS = {
  "rel-rank": {
    label: "Rank test on relative abundance",
    short: "Rank · rel.",
    prepares: "relative abundances (each sample scaled to 100%)"
  },
  "clr-rank": {
    label: "Rank test on CLR",
    short: "Rank · CLR",
    prepares: "centred log-ratios (zeros replaced by half the smallest non-zero value in the table)"
  },
  "rel-lm": {
    label: "Linear model on log abundance",
    short: "LM · log",
    prepares: "log2 relative abundances (zeros replaced by half the taxon’s smallest non-zero value)"
  },
  "clr-lm": {
    label: "Linear model on CLR",
    short: "LM · CLR",
    prepares: "centred log-ratios (zeros replaced by half the smallest non-zero value in the table)"
  },
  presence: {
    label: "Presence / absence (logistic)",
    short: "Presence",
    prepares: "presence or absence of the taxon"
  }
};
const DA_METHOD_KEYS = Object.keys(DA_METHODS);
const DEFAULT_DA_METHODS = ["rel-rank", "clr-rank", "rel-lm", "clr-lm"];
const blockMethods = (chosen) => chosen ? DA_METHOD_KEYS.filter((m) => chosen.includes(m)) : ["clr-rank"];
const TEST_NAMES = {
  wilcoxon: "Wilcoxon rank-sum test",
  "kruskal-wallis": "Kruskal–Wallis test, with Wilcoxon rank-sum tests for pairs of groups",
  spearman: "Spearman correlation",
  "rank-model": "linear model (F test) on the ranks",
  "linear-model": "linear model (F test)",
  logistic: "logistic regression (likelihood-ratio test)"
};
function describeRun(run) {
  const results = run.ranks.flatMap((r) => r.results).filter((r) => r.test);
  const first = results[0];
  if (!first) return "";
  const perMethod = run.methods.flatMap((m) => {
    const r = results.find((x) => x.method === m);
    return r ? [`${TEST_NAMES[r.test]} ${r.test === "rank-model" ? "of" : "on"} ${DA_METHODS[m].prepares}`] : [];
  });
  const ranks = run.ranks.map((r) => r.rankLabel).join(", ");
  const prevalence = run.minPrevalence > 0 ? ` Only taxa present in at least ${Math.round(run.minPrevalence * 100)}% of the tested samples were included.` : "";
  const adjusted = run.covariates.length ? `, adjusted for ${run.covariates.join(", ")}` : ", without adjustment for other variables";
  return `Taxa were aggregated to ${ranks} and each taxon was tested separately for an association with ${run.groupBy}${adjusted} (${first.nTested} samples).${prevalence} ${perMethod.length > 1 ? "Methods" : "Method"}: ${perMethod.join("; ")}. P-values were corrected for multiple testing with the Benjamini–Hochberg procedure across taxa, separately for each rank${perMethod.length > 1 ? " and method" : ""}${first.groups.length > 2 ? " and pair of groups" : ""}. Taxa with q < 0.05 were considered significant.`;
}
const ANALYSIS_KIND = {
  "beta-diversity": "compare",
  "variable-screen": "compare",
  "differential-abundance": "taxa",
  "abundance-plot": "taxa",
  "alpha-diversity": "alpha"
};
const needsAnalysis = (plotType) => ANALYSIS_KIND[plotType] !== void 0 && plotType !== "abundance-plot";
function newAnalysis(kind) {
  const base = { name: "", sampleFilter: null, taxonFilter: null };
  if (kind === "alpha") return { kind, ...base, ranks: [""], normalization: "rarefaction" };
  return kind === "taxa" ? { kind, ...base, covariates: [], minPrevalence: 10, variable: null, ranks: [], methods: [...DEFAULT_DA_METHODS] } : { kind, ...base, covariates: [], minPrevalence: 10, ranks: [""], distances: ["braycurtis"], normalization: "rarefaction", adjustPcoa: true, screenMethod: "clr-rank", minComplete: 70 };
}
function analysisParams(a, plotType, own = {}) {
  const rank = own.rankLevel;
  const { sampleFilter, taxonFilter } = a;
  const rankLevel = (a.ranks.includes(rank ?? "") ? rank : a.ranks[0]) || null;
  if (a.kind === "alpha") return { sampleFilter, taxonFilter, rankLevel, normalization: a.normalization };
  const { covariates, minPrevalence } = a;
  if (plotType === "abundance-plot" && a.kind === "taxa") {
    return { sampleFilter, taxonFilter, groupBy: a.variable, rankLevel };
  }
  if (a.kind === "taxa") return { sampleFilter, taxonFilter, groupBy: a.variable, ranks: a.ranks, daMethods: a.methods, covariates, minPrevalence };
  const { normalization } = a;
  const distanceMetric = own.distanceMetric && a.distances.includes(own.distanceMetric) ? own.distanceMetric : a.distances[0];
  return {
    sampleFilter,
    taxonFilter,
    rankLevel,
    distanceMetric,
    normalization,
    covariates,
    ...plotType === "variable-screen" ? { daMethods: [a.screenMethod], minPrevalence, minComplete: a.minComplete } : { adjustPcoa: a.adjustPcoa }
  };
}
const DISTANCE_NAMES = { braycurtis: "Bray-Curtis", jaccard: "Jaccard", aitchison: "Aitchison" };
function describeSettings(p, sampleFilter, taxonFilter) {
  const covariates = p.covariates ?? [];
  return [
    sampleFilter?.name ?? "All samples",
    ...taxonFilter ? [`taxa: ${taxonFilter.name}`] : [],
    p.rankLevel || "OTU / ASV",
    (p.distances ?? [p.distanceMetric ?? "braycurtis"]).map((d) => DISTANCE_NAMES[d]).join(", "),
    ...covariates.length > 0 ? [`${p.adjustPcoa === false ? "PERMANOVA " : ""}adjusted for ${covariates.join(", ")}`] : []
  ].join(" · ");
}
function describeAlpha(p, sampleFilter, taxonFilter, isRawCounts) {
  return [
    sampleFilter?.name ?? "All samples",
    ...taxonFilter ? [`taxa: ${taxonFilter.name}`] : [],
    p.rankLevel || "OTU / ASV",
    ...isRawCounts ? [validNormalization(alphaNormalizations(isRawCounts), p.normalization) === "rarefaction" ? "rarefied" : "not rarefied"] : []
  ].join(" · ");
}
function describeTaxaAnalysis(a, sampleFilter, taxonFilter) {
  if (!a.variable) return "No variable chosen yet";
  const covariates = a.covariates.filter((c) => c !== a.variable);
  return [
    a.variable,
    sampleFilter?.name ?? "All samples",
    ...taxonFilter ? [`taxa: ${taxonFilter.name}`] : [],
    a.ranks.map((r) => r || "OTU / ASV").join(", ") || "no rank chosen",
    `${a.methods.length} ${a.methods.length === 1 ? "method" : "methods"}`,
    ...covariates.length > 0 ? [`adjusted for ${covariates.join(", ")}`] : []
  ].join(" · ");
}
const MOVED = ["sampleFilter", "taxonFilter", "normalization", "covariates", "adjustPcoa", "daMethods", "minPrevalence", "minComplete"];
function settingsOf(block) {
  const p = block.params;
  if (block.plotType === "differential-abundance") {
    return {
      sampleFilter: p.sampleFilter ?? null,
      taxonFilter: p.taxonFilter ?? null,
      variable: p.groupBy ?? null,
      ranks: p.ranks ?? [],
      methods: blockMethods(p.daMethods),
      covariates: p.covariates ?? [],
      minPrevalence: p.minPrevalence ?? 0
    };
  }
  if (block.plotType === "abundance-plot") {
    return {
      sampleFilter: p.sampleFilter ?? null,
      taxonFilter: p.taxonFilter ?? null,
      variable: p.groupBy ?? null,
      ranks: [p.rankLevel ?? ""],
      methods: ["clr-rank"],
      covariates: [],
      minPrevalence: 0
    };
  }
  if (block.plotType === "alpha-diversity") {
    return { sampleFilter: p.sampleFilter ?? null, taxonFilter: p.taxonFilter ?? null, ranks: [p.rankLevel ?? ""], normalization: p.normalization };
  }
  const common = {
    sampleFilter: p.sampleFilter ?? null,
    taxonFilter: p.taxonFilter ?? null,
    ranks: [p.rankLevel ?? ""],
    distances: [p.distanceMetric ?? "braycurtis"],
    normalization: p.normalization ?? "rarefaction"
  };
  const covariates = p.covariates ?? [];
  if (block.plotType === "variable-screen") {
    return { ...common, covariates, screenMethod: p.daMethods?.[0] ?? "clr-rank", minPrevalence: p.minPrevalence ?? 0, minComplete: p.minComplete ?? 70 };
  }
  const view = p.betaView ?? "all";
  const table = view === "all" || view === "drivers";
  const pcoa = view !== "drivers" && view !== "simper" && view !== "heatmap";
  const adjustPcoa = !!p.adjustPcoa && covariates.length > 0;
  return {
    ...common,
    ...table || pcoa && adjustPcoa ? { covariates } : {},
    ...pcoa ? { adjustPcoa } : {}
  };
}
function compatible(kind, a, b, isRawCounts) {
  const comparable = (s) => ({
    ...s,
    // Two saved choices can stand for the same normalization, e.g. where only one is valid.
    normalization: kind === "alpha" ? validNormalization(alphaNormalizations(isRawCounts), s.normalization) : s.distances && validNormalization(distanceNormalizations(s.distances[0], isRawCounts), s.normalization)
  });
  const x = comparable(a), y = comparable(b);
  return Object.keys(x).every((k) => k === "ranks" && kind !== "taxa" || x[k] === void 0 || y[k] === void 0 || JSON.stringify(x[k]) === JSON.stringify(y[k]));
}
function migrateBlocks(blocks, analyses, isRawCounts, newId) {
  analyses = analyses.map((saved) => {
    const { rankLevel, distanceMetric, ...a } = { ...saved, kind: saved.kind ?? "compare" };
    return {
      ...a,
      ...a.ranks ? {} : { ranks: [rankLevel ?? ""] },
      ...a.kind === "compare" && !a.distances ? { distances: [distanceMetric ?? "braycurtis"] } : {}
    };
  });
  const known = new Set(analyses.map((a) => a.id));
  const made = [];
  const next = blocks.map((b) => {
    const kind = b.kind === "plot" ? ANALYSIS_KIND[b.plotType] : void 0;
    if (b.kind !== "plot" || !kind || b.params.analysis && known.has(b.params.analysis)) return b;
    if (b.plotType === "abundance-plot" && (b.params.analysis === null || b.params.diffAbundance === false || !b.params.groupBy)) {
      const { diffAbundance: _, ...params2 } = b.params;
      return { ...b, params: { ...params2, analysis: null } };
    }
    const settings = settingsOf(b);
    let match = made.find((m) => m.kind === kind && compatible(kind, m.settings, settings, isRawCounts));
    if (match) match.settings = { ...settings, ...match.settings, ranks: [.../* @__PURE__ */ new Set([...match.settings.ranks ?? [], ...settings.ranks ?? []])] };
    else made.push(match = { id: newId(), kind, settings });
    const params = { ...b.params, analysis: match.id };
    for (const key of MOVED) delete params[key];
    if (kind === "taxa") {
      delete params.groupBy;
      delete params.ranks;
      delete params.diffAbundance;
    }
    return { ...b, params };
  });
  return {
    blocks: next,
    analyses: [...analyses, ...made.map(({ id, kind, settings }) => {
      const a = { ...newAnalysis(kind), ...settings, id };
      if (a.kind === "alpha") a.normalization ??= "none";
      if (a.kind === "compare" && a.covariates.length === 0) a.adjustPcoa = true;
      return a;
    })]
  };
}
const recodeTarget = (r) => r.target?.trim() || r.column;
function applyRecodesToSamples(sampleData, recodes) {
  const active = recodes.filter((r) => r.column);
  if (active.length === 0) return sampleData;
  return sampleData.map((rec) => {
    const out = { ...rec };
    for (const r of active) {
      const value = out[r.column];
      if (value === void 0) continue;
      const mapped = r.map[String(value)];
      out[recodeTarget(r)] = mapped !== void 0 && mapped.trim() !== "" ? mapped.trim() : value;
    }
    return out;
  });
}
function applyRecodes(data, recodes) {
  const sampleData = applyRecodesToSamples(data.sampleData, recodes);
  return sampleData === data.sampleData ? data : { ...data, sampleData };
}
function recodeSourceValues(sampleData, recodes, id) {
  const idx = recodes.findIndex((r) => r.id === id);
  if (idx < 0 || !recodes[idx].column) return [];
  const before = applyRecodesToSamples(sampleData, recodes.slice(0, idx));
  const counts = /* @__PURE__ */ new Map();
  for (const rec of before) {
    const v = rec[recodes[idx].column];
    if (v === void 0) continue;
    const key = String(v);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}
const STATS_VERSION = 5;
const HEATMAP_MAX_SAMPLES = 80;
const RECENT_MAX = 40;
class ResultCache {
  entries = /* @__PURE__ */ new Map();
  recent = /* @__PURE__ */ new Map();
  /** Bumped when the dataset changes, so late results of the old one are discarded. */
  epoch = 0;
  /** Returns the entry (its value may be null), or undefined when nothing matches. */
  find(key) {
    for (const e of this.entries.values()) if (e.key === key) return e;
    return this.recent.get(key);
  }
  set(entry) {
    this.entries.set(`${entry.owner}|${entry.slot}`, entry);
    this.recent.delete(entry.key);
    this.recent.set(entry.key, entry);
    if (this.recent.size > RECENT_MAX) this.recent.delete(this.recent.keys().next().value);
  }
  /** Drop a block's slots that match, e.g. SIMPER pairs of earlier settings. */
  drop(owner, match = () => true) {
    for (const [id, e] of this.entries) if (e.owner === owner && match(e)) this.entries.delete(id);
  }
  /** Drop the entries that match, whoever owns them. */
  dropWhere(match) {
    for (const [id, e] of this.entries) if (match(e)) this.entries.delete(id);
  }
  /** Forget everything, except results matching `keep`: those remain available to the next request. */
  clear(keep = () => false) {
    this.epoch++;
    this.entries.clear();
    for (const [key, e] of this.recent) if (!keep(e)) this.recent.delete(key);
  }
  list() {
    return [...this.entries.values()];
  }
}
function encodeValue(v, arrays) {
  if (typeof v === "number") return Number.isFinite(v) ? v : { $num: String(v) };
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Float64Array) return { $f64: arrays.push(v) - 1 };
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [k, encodeValue(x, arrays)]) };
  if (Array.isArray(v)) return v.map((x) => encodeValue(x, arrays));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encodeValue(x, arrays)]));
}
function decodeValue(v, arrays) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, arrays));
  const o = v;
  if ("$num" in o) return Number(o.$num);
  if ("$f64" in o) {
    const a = arrays[o.$f64];
    if (!a) throw new Error("Saved statistics are incomplete.");
    return a;
  }
  if ("$map" in o) return new Map(o.$map.map(([k, x]) => [k, decodeValue(x, arrays)]));
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decodeValue(x, arrays)]));
}
const DISTANCES_MAX = 3;
const METADATA_FREE = /* @__PURE__ */ new Set(["ordination", "qc", "alpha", "taxa"]);
const STOPPED = "stopped";
const permanovaRequest = (viewSpec, p) => ["permanova", viewSpec, p.distanceMetric, p.normalization, p.covariates ?? []];
function ordinationRequest(viewSpec, p) {
  const covariates = p.covariates ?? [];
  return ["ordination", viewSpec, p.distanceMetric, p.normalization, p.nAxes, ...covariates.length > 0 ? [covariates] : []];
}
function statKey(r) {
  return JSON.stringify(r.type === "screen" ? ["screen", r.viewSpec, r.options] : r.type === "permanova" ? permanovaRequest(r.viewSpec, r.params) : ordinationRequest(r.viewSpec, r.params));
}
class ComputeService {
  workers = {};
  seq = 0;
  pending = /* @__PURE__ */ new Map();
  dataReady = null;
  /** Results the report currently shows; saved with the session on request. */
  cache = new ResultCache();
  /** Cacheable requests still running, so that an identical one waits for the same result. */
  inFlight = /* @__PURE__ */ new Map();
  /** Number of unanswered requests per block. */
  busy = /* @__PURE__ */ new Map();
  /** The dataset as sent to the workers. */
  data = null;
  screens = /* @__PURE__ */ new Map();
  distances = /* @__PURE__ */ new Map();
  /** Called when results were added or dropped. */
  onChange = () => {
  };
  /** Whether the result of a statistic is available. */
  has(r) {
    return this.cache.find(statKey(r)) !== void 0;
  }
  /** Calculate a statistic for an analysis. Its result stays until `keepRuns` drops it. */
  run(r, analysisId, onProgress) {
    const owner = `${analysisId}:${statKey(r)}`;
    if (r.type === "screen") return this.screen(r.viewSpec, r.options, owner, onProgress);
    return r.type === "permanova" ? this.permanova(r.viewSpec, r.params, owner) : this.ordination(r.viewSpec, r.params, owner);
  }
  /** Stop the variable screen an analysis is running, if any. */
  stopRun(r, analysisId) {
    this.stopScreen(`${analysisId}:${statKey(r)}`);
  }
  /** Of the results an analysis calculated, keep only those for `requests`. */
  keepRuns(analysisId, requests) {
    const keys = new Set(requests.map(statKey));
    this.cache.dropWhere((e) => e.owner.startsWith(`${analysisId}:`) && !keys.has(e.key));
  }
  ensureWorker(lane) {
    if (typeof Worker === "undefined") return null;
    let worker = this.workers[lane];
    if (!worker) {
      worker = this.workers[lane] = new Worker(new URL("./compute.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e) => {
        const { id, ...rest } = e.data;
        const resolve = this.pending.get(id);
        if (resolve) {
          this.pending.delete(id);
          resolve(rest);
        }
      };
    }
    return worker;
  }
  call(lane, payload) {
    const worker = this.ensureWorker(lane);
    const id = ++this.seq;
    if (!worker) return Promise.resolve({});
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      worker.postMessage({ ...payload, id });
    });
  }
  // ─── Result cache ───────────────────────────────────────────────────────────
  /**
   * Answer a block's request from the cache, or run it and remember the result.
   * `owner` is the block id; without one the request is never cached.
   */
  async cached(owner, slot, request, run) {
    if (!owner) return run();
    const key = JSON.stringify(request);
    const epoch = this.cache.epoch;
    const hit = this.cache.find(key);
    if (hit) {
      this.cache.set({ owner, slot, key, value: hit.value });
      return hit.value;
    }
    this.busy.set(owner, (this.busy.get(owner) ?? 0) + 1);
    try {
      return await this.share(owner, slot, key, epoch, run);
    } finally {
      this.busy.set(owner, this.busy.get(owner) - 1);
    }
  }
  /** Run a request, or wait for an identical one that is already running. */
  async share(owner, slot, key, epoch, run) {
    const flight = `${epoch}|${key}`;
    let promise = this.inFlight.get(flight);
    if (!promise) {
      promise = run().finally(() => this.inFlight.delete(flight));
      this.inFlight.set(flight, promise);
    }
    const value = await promise;
    if (this.cache.epoch === epoch) {
      this.cache.set({ owner, slot, key, value });
      this.onChange();
    }
    return value;
  }
  /** Ask a worker, once it has the dataset. */
  async ask(lane, payload) {
    if (this.dataReady) await this.dataReady;
    const res = await this.call(lane, payload);
    if (res.error) throw new Error(res.error);
    return res.result;
  }
  fast(payload) {
    return this.ask("fast", payload);
  }
  /** True while statistics that could be saved are still being computed. */
  get isBusy() {
    return this.inFlight.size > 0;
  }
  /** True while a block waits for a result. */
  isBusyFor(owner) {
    return (this.busy.get(owner) ?? 0) > 0;
  }
  /** Results of the given blocks and analyses, ready to save. */
  exportResults(owners) {
    return this.cache.list().filter((e) => owners.has(e.owner) || owners.has(e.owner.slice(0, e.owner.indexOf(":"))));
  }
  /** Restore saved results. Call after `setData`, which clears the cache. */
  importResults(entries) {
    for (const e of entries) {
      if (e.slot !== "beta") {
        this.cache.set(e);
        continue;
      }
      const [, viewSpec, p] = JSON.parse(e.key);
      const value = e.value?.permanova;
      if (value) this.cache.set({ owner: e.owner, slot: "permanova", key: JSON.stringify(permanovaRequest(viewSpec, p)), value });
    }
    this.onChange();
  }
  /** Drop the results of one block, or of all blocks. */
  forgetResults(owner) {
    if (owner === void 0) {
      this.cache.clear();
      this.stopAllScreens();
    } else {
      this.cache.drop(owner);
      this.stopScreen(owner);
    }
    this.onChange();
  }
  /** Send a message that all workers need. */
  broadcast(payload) {
    return Promise.all([this.call("fast", payload), this.call("ordination", payload), this.call("slow", payload)]).then(() => void 0);
  }
  /** Send the dataset to the workers. Call once per upload. */
  setData(data) {
    this.cache.clear();
    this.distances.clear();
    this.stopAllScreens();
    let otuMatrix = data.otuMatrix;
    if (typeof SharedArrayBuffer !== "undefined" && globalThis.crossOriginIsolated) {
      otuMatrix = new Float64Array(new SharedArrayBuffer(data.otuMatrix.byteLength));
      otuMatrix.set(data.otuMatrix);
    }
    this.data = { ...data, otuMatrix };
    this.dataReady = this.broadcast({ type: "setData", data: this.data });
    this.onChange();
  }
  /** Replace only the sample metadata (after a value recode) — avoids re-sending the matrix. */
  setSampleData(sampleData) {
    this.cache.clear((e) => {
      if (!METADATA_FREE.has(e.slot)) return false;
      const request = JSON.parse(e.key);
      return request[1].sampleFilter === null && !(e.slot === "ordination" && request.length > 5);
    });
    for (const key of [...this.distances.keys()]) {
      if (JSON.parse(key)[0].sampleFilter !== null) this.distances.delete(key);
    }
    this.stopAllScreens();
    if (this.data) this.data = { ...this.data, sampleData };
    const ready = this.dataReady ?? Promise.resolve();
    this.dataReady = ready.then(() => this.broadcast({ type: "setSampleData", sampleData }));
    this.onChange();
  }
  /** Run the differential-abundance methods off the main thread; one result per method. */
  diff(viewSpec, options) {
    return this.ask("slow", { type: "diff", viewSpec, options });
  }
  /**
   * Screen all metadata variables. This can take minutes, so each run gets a
   * worker of its own: nothing else waits for it, and it can be stopped.
   * Rejects with {@link STOPPED} when that happens.
   */
  screen(viewSpec, options, owner, onProgress) {
    const request = ["screen", viewSpec, options];
    const key = JSON.stringify(request);
    this.stopScreen(owner, key);
    this.screens.get(key)?.owners.set(owner, onProgress);
    return this.cached(owner, "screen", request, () => new Promise((resolve, reject) => {
      let worker = null;
      let ended = false;
      const end = () => {
        ended = true;
        worker?.terminate();
        if (this.screens.get(key) === job) this.screens.delete(key);
      };
      const fail = (e) => {
        end();
        reject(e instanceof Error ? e : new Error(String(e)));
      };
      const job = { owners: /* @__PURE__ */ new Map([[owner, onProgress]]), stop: () => {
        end();
        reject(new Error(STOPPED));
      } };
      this.screens.set(key, job);
      onProgress("Computing distances");
      this.getDistances(viewSpec, options).then((dist) => {
        if (ended) return;
        if (!dist || dist.n < 5) {
          end();
          resolve(null);
          return;
        }
        worker = new Worker(new URL("./compute.worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (e) => {
          if (e.data.id !== 2) return;
          if (e.data.progress !== void 0) {
            for (const report of job.owners.values()) report(e.data.progress);
            return;
          }
          end();
          if (e.data.error) reject(new Error(e.data.error));
          else resolve(e.data.result ?? null);
        };
        worker.onerror = (e) => fail(e.message || "the worker failed");
        worker.postMessage({ type: "setData", id: 1, data: this.data });
        worker.postMessage({ type: "screen", id: 2, viewSpec, dist, options });
      }).catch(fail);
    }));
  }
  /** A block no longer needs its screen (other than `except`); stops it unless another block waits for it. */
  stopScreen(owner, except) {
    for (const [key, job] of [...this.screens]) {
      if (key !== except && job.owners.delete(owner) && job.owners.size === 0) job.stop();
    }
  }
  stopAllScreens() {
    for (const job of [...this.screens.values()]) job.stop();
  }
  /** SIMPER: taxa contributions to the Bray-Curtis dissimilarity between two groups. */
  simper(viewSpec, betaParams, groupBy, groupA, groupB, owner) {
    const context = JSON.stringify([viewSpec, betaParams.normalization, groupBy]);
    if (owner) this.cache.drop(owner, (e) => e.slot.startsWith("simper") && JSON.parse(e.key)[1] !== context);
    return this.cached(owner, `simper${JSON.stringify([groupA, groupB])}`, ["simper", context, groupA, groupB], async () => {
      if (this.dataReady) await this.dataReady;
      const res = await this.call("slow", {
        type: "simper",
        viewSpec,
        betaParams,
        groupBy,
        groupA,
        groupB
      });
      if (res.error) throw new Error(res.error);
      return res.result ?? null;
    });
  }
  /** Build the taxonomic-barplot series off the main thread. */
  barplot(viewSpec, options, owner) {
    return this.cached(owner, "barplot", ["barplot", viewSpec, options], () => this.fast({ type: "barplot", viewSpec, options }));
  }
  /** Read depth and richness per sample. */
  qc(viewSpec, owner) {
    return this.cached(owner, "qc", ["qc", viewSpec], () => this.fast({ type: "qc", viewSpec }));
  }
  /** Alpha diversity per sample. */
  alpha(viewSpec, params, owner) {
    return this.cached(owner, "alpha", ["alpha", viewSpec, params.metrics, params.normalization], () => this.fast({ type: "alpha", viewSpec, params }));
  }
  /** Computed diversity / QC features per sample, for custom plots and data tables. */
  features(viewSpec, owner) {
    return this.cached(owner, "features", ["features", viewSpec], () => this.fast({ type: "features", viewSpec }));
  }
  /** Abundances of single taxa per sample. */
  taxa(viewSpec, taxa, scale, owner) {
    if (taxa.length === 0) return Promise.resolve([]);
    return this.cached(owner, "taxa", ["taxa", viewSpec, taxa, scale], () => this.fast({ type: "taxa", viewSpec, taxa, scale }));
  }
  /** Taxa names ordered by total abundance (for the taxon / focus pickers). */
  async taxaList(viewSpec) {
    return await this.fast({ type: "taxaList", viewSpec }) ?? [];
  }
  /** Distances between samples, shared by everything that is computed from them. Null for fewer than 3 samples. */
  getDistances(viewSpec, p) {
    const key = JSON.stringify([viewSpec, p.distanceMetric, p.normalization]);
    let promise = this.distances.get(key);
    this.distances.delete(key);
    if (!promise) {
      promise = this.ask("ordination", { type: "distances", viewSpec, distanceMetric: p.distanceMetric, normalization: p.normalization });
      promise.catch(() => this.distances.delete(key));
    }
    this.distances.set(key, promise);
    if (this.distances.size > DISTANCES_MAX) this.distances.delete(this.distances.keys().next().value);
    return promise;
  }
  /** PCoA of the samples, optionally without the effect of some metadata columns. Resolves null if < 3 samples. */
  ordination(viewSpec, p, owner) {
    const covariates = p.covariates ?? [];
    return this.cached(owner, "ordination", ordinationRequest(viewSpec, p), async () => {
      const dist = await this.getDistances(viewSpec, p);
      if (!dist) return null;
      const pcoaResult = await this.ask("ordination", { type: "pcoa", viewSpec, dist, nAxes: p.nAxes, covariates });
      const values = dist.n <= HEATMAP_MAX_SAMPLES ? dist.values.slice() : new Float64Array(0);
      return { distanceMatrix: { ...dist, values }, pcoaResult };
    });
  }
  /** PERMANOVA of every metadata variable. Resolves null if < 3 samples. */
  permanova(viewSpec, p, owner) {
    return this.cached(owner, "permanova", permanovaRequest(viewSpec, p), async () => {
      const dist = await this.getDistances(viewSpec, p);
      return dist && this.ask("slow", { type: "permanova", viewSpec, dist, covariates: p.covariates ?? [] });
    });
  }
}
const compute = new ComputeService();
function screenOptionsOf(input, isRawCounts) {
  const p = input.params;
  const distanceMetric = p.distanceMetric ?? "braycurtis";
  return {
    distanceMetric,
    normalization: validNormalization(distanceNormalizations(distanceMetric, isRawCounts), p.normalization),
    covariates: p.covariates ?? [],
    // Taxa are counted at the rank the samples are compared at.
    ranks: [p.rankLevel ?? ""],
    method: blockMethods(p.daMethods)[0] ?? "clr-rank",
    minPrevalence: (p.minPrevalence ?? 0) / 100,
    minComplete: (p.minComplete ?? 70) / 100
  };
}
function blockStatRequests(input, isRawCounts) {
  const p = input.params;
  const viewSpec = { sampleFilter: input.sampleFilter, taxonFilter: input.taxonFilter, rankLevel: p.rankLevel ?? null };
  if (input.plotType === "variable-screen") return [{ type: "screen", viewSpec, options: screenOptionsOf(input, isRawCounts) }];
  if (input.plotType !== "beta-diversity") return [];
  const distanceMetric = p.distanceMetric ?? "braycurtis";
  const normalization = validNormalization(distanceNormalizations(distanceMetric, isRawCounts), p.normalization);
  const covariates = p.covariates ?? [];
  const view = p.betaView ?? "all";
  const requests = [];
  if (view !== "drivers" && view !== "simper") {
    requests.push({ type: "ordination", viewSpec, params: { distanceMetric, normalization, nAxes: p.nAxes ?? 3, ...p.adjustPcoa ? { covariates } : {} } });
  }
  if (view === "all" || view === "drivers") requests.push({ type: "permanova", viewSpec, params: { distanceMetric, normalization, covariates } });
  return requests;
}
const STAT_NAMES = { ordination: "PCoA", permanova: "PERMANOVA", screen: "Variable screen" };
const PLOT_TYPES = [
  {
    type: "sequencing-depth",
    label: "Sequencing Depth",
    icon: "bar_chart",
    desc: "Total reads per sample, from the counts or a metadata column.",
    rank: false,
    groupBy: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    facet: true
  },
  {
    type: "observed-taxa",
    label: "Observed Taxa",
    icon: "insights",
    desc: "Number of taxa with at least one read per sample.",
    rank: true,
    groupBy: true,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    chartStyle: true,
    facet: true
  },
  {
    type: "taxonomic-barplot",
    label: "Taxonomic Composition",
    icon: "stacked_bar_chart",
    desc: "Stacked relative-abundance bars at a chosen rank.",
    rank: true,
    groupBy: true,
    metrics: false,
    distance: false,
    topN: true,
    focus: true,
    facet: true
  },
  {
    type: "alpha-diversity",
    label: "Alpha Diversity",
    icon: "query_stats",
    desc: "Within-sample diversity metrics, optionally grouped.",
    rank: true,
    groupBy: true,
    metrics: true,
    distance: false,
    topN: false,
    focus: false,
    facet: true
  },
  {
    type: "beta-diversity",
    label: "Beta Diversity",
    icon: "scatter_plot",
    desc: "Differences between samples: PCoA, PERMANOVA and SIMPER.",
    rank: true,
    groupBy: true,
    metrics: false,
    distance: true,
    topN: false,
    focus: false,
    facet: true
  },
  {
    type: "abundance-plot",
    label: "Abundance Plot",
    icon: "candlestick_chart",
    desc: "Abundance of a single taxon across groups, or against a numeric variable.",
    rank: true,
    groupBy: true,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    abundance: true,
    facet: true
  },
  {
    type: "differential-abundance",
    label: "Differential Abundance",
    icon: "science",
    desc: "Test every taxon against a variable at one or more ranks with several methods side by side, optionally adjusted for other variables.",
    rank: false,
    groupBy: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    da: true
  },
  {
    type: "variable-screen",
    label: "Variable Screen",
    icon: "checklist",
    desc: "Which metadata variables relate to composition: variance explained, independent variables, and number of associated taxa.",
    rank: true,
    groupBy: false,
    metrics: false,
    distance: false,
    topN: false,
    focus: false,
    screen: true
  },
  {
    type: "custom",
    label: "Custom Plot",
    icon: "tune",
    desc: "Build a plot from metadata, diversity and taxon abundances, e.g. a scatter plot of a taxon against a numeric variable (ggplot-style).",
    rank: false,
    groupBy: false,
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
  clr: "CLR"
};
const DISTANCE_LABELS = {
  braycurtis: "Bray-Curtis",
  jaccard: "Jaccard (binary)",
  aitchison: "Aitchison (CLR)"
};
const DISTANCE_HINTS = {
  braycurtis: "Bray-Curtis dissimilarity. Compares how much there is of each taxon. Abundant taxa count most.",
  jaccard: "Jaccard distance. Compares only which taxa are present. Rare taxa count as much as common ones.",
  aitchison: "Aitchison distance (Euclidean on CLR). Compares ratios between taxa. Large relative changes count most, also in less abundant taxa."
};
const BETA_VIEW_LABELS = {
  all: "All views",
  ordination: "PCoA (2D)",
  drivers: "Metadata drivers (PERMANOVA)",
  simper: "Taxa contributions (SIMPER)",
  ordination3d: "PCoA (3D)",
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
  rarefaction: "Each sample is randomly subsampled to the smallest library size to equalize sequencing depth. Affects every metric — most strongly Observed richness and Chao1; Shannon and Simpson shift as rare taxa drop out."
};
const STORAGE_KEY = "binfire-theme";
class ThemeState {
  /** Theme chosen for the screen. */
  screen = "dark";
  /** Set only during a PDF export. */
  print = null;
  constructor() {
    if (typeof document !== "undefined" && document.documentElement.dataset.theme === "light") this.screen = "light";
  }
  get current() {
    return this.print?.theme ?? this.screen;
  }
  toggle() {
    this.screen = this.screen === "dark" ? "light" : "dark";
    this.apply();
    try {
      localStorage.setItem(STORAGE_KEY, this.screen);
    } catch {
    }
  }
  setPrint(view) {
    this.print = view;
    this.apply();
  }
  apply() {
    document.documentElement.dataset.theme = this.current;
  }
}
const theme = new ThemeState();
const DEFAULT_PDF_OPTIONS = {
  paper: "a4",
  landscape: false,
  marginX: 12,
  marginY: 12,
  layout: "continuous",
  spacing: "normal",
  theme: "light",
  textScale: 100,
  chartTextScale: 100,
  chartHeight: 100,
  title: null,
  details: true,
  pageNumbers: true
};
const MANIFEST = "manifest.json";
const REPORT = "report.json";
const DATA = "data.json";
const OTU = "otu.bin";
const STATS = "stats.json";
const STATS_BIN = "stats.bin";
function packStats(stats) {
  const arrays = [];
  const values = /* @__PURE__ */ new Map();
  for (const r of stats.results) if (!values.has(r.key)) values.set(r.key, r.value);
  const keys = [...values.keys()];
  const body = encodeValue({
    appliedInputs: stats.appliedInputs,
    daResults: stats.daResults,
    values: keys.map((key) => ({ key, value: values.get(key) })),
    slots: stats.results.map((r) => ({ owner: r.owner, slot: r.slot, value: keys.indexOf(r.key) }))
  }, arrays);
  const all = new Float64Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    all.set(a, at);
    at += a.length;
  }
  const json = { version: STATS_VERSION, arrayLengths: arrays.map((a) => a.length), body };
  return { [STATS]: strToU8(JSON.stringify(json)), [STATS_BIN]: new Uint8Array(all.buffer) };
}
function unpackStats(files) {
  if (!files[STATS] || !files[STATS_BIN]) return null;
  try {
    const json = JSON.parse(strFromU8(files[STATS]));
    if (json.version !== STATS_VERSION && json.version !== 4) return null;
    const all = new Float64Array(files[STATS_BIN].slice().buffer);
    if (all.length !== json.arrayLengths.reduce((n, x) => n + x, 0)) return null;
    let at = 0;
    const arrays = json.arrayLengths.map((n) => all.slice(at, at += n));
    const body = decodeValue(json.body, arrays);
    return {
      appliedInputs: body.appliedInputs,
      daResults: body.daResults,
      results: body.slots.map((s) => ({ owner: s.owner, slot: s.slot, ...body.values[s.value] })).filter((r) => json.version === STATS_VERSION || !r.key.includes("aitchison"))
    };
  } catch {
    return null;
  }
}
function packBundle(data, config, fileName, stats = null) {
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
      [OTU]: otuBytes.slice(),
      ...stats ? packStats(stats) : {}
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
  return { data: { ...meta, otuMatrix }, config, fileName: manifest.fileName, stats: unpackStats(files) };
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
      return { groupBy: null, metrics: ["shannon"] };
    case "beta-diversity":
      return { groupBy: null, ordinationMethod: "pcoa", nAxes: 3 };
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
        analysis: null
      };
    case "differential-abundance":
      return { topN: 20 };
    case "variable-screen":
      return {};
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
  /** The dataset every plot reads: the loaded data with value recodes and column types applied. */
  // Raw: only ever replaced as a whole. Deep reactivity would make every value read slow.
  phyloseqData = null;
  /** The dataset as loaded, before recodes (what a saved .binfire stores). */
  rawData = null;
  fileName = null;
  // ─── Report model ───────────────────────────────────────────────────────────
  blocks = [];
  /** Statistics settings that blocks refer to. */
  analyses = [];
  sampleFilters = [];
  taxonFilters = [];
  /** Metadata value remappings, applied to the dataset in order. */
  recodes = [];
  /** Column types set by the user; columns not listed are inferred from their values. */
  columnTypes = {};
  /** Type in use for every metadata column of the working dataset. */
  columnInfo = [];
  /** Space in and between blocks; saved with the report. */
  spacing = "normal";
  /** Page layout of the PDF export; saved with the report. */
  pdf = { ...DEFAULT_PDF_OPTIONS };
  // ─── Apply mode (per block) ──────────────────────────────────────────────────
  /** Committed input snapshot per plot block (JSON), used when its autoApply is off. */
  appliedInputs = {};
  // ─── Compute queue (off-main-thread, submit-to-run) ───────────────────────────
  /** Currently-running compute jobs, surfaced by the global activity indicator. */
  tasks = [];
  /** Last completed run per differential-abundance analysis. */
  daResults = {};
  /** Monotonic run token per analysis so a superseded run discards its (late) result. */
  daRunToken = {};
  /** Increases whenever statistics were added or dropped, so that what depends on them is looked at again. */
  statsVersion = 0;
  /** What went wrong in the last run of an analysis. */
  runErrors = {};
  /** The statistic each running analysis is calculating. */
  running = {};
  constructor() {
    compute.onChange = () => {
      this.statsVersion++;
    };
  }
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
    this.rawData = collapseToLeafTaxa(data);
    this.phyloseqData = this.workingData(this.rawData);
    this.fileName = fileName;
    this.daResults = Object.fromEntries(Object.entries(this.daResults).map(([id, run]) => [id, { ...run, inputKey: "" }]));
    for (const id of Object.keys(this.daRunToken)) this.daRunToken[id]++;
    compute.setData(this.phyloseqData);
    if (this.blocks.length === 0) this.blocks = this.defaultBlocks();
    this.status = "ready";
    this.statusMessage = `Loaded ${data.nSamples} samples × ${data.nTaxa} taxa`;
  }
  // ─── Apply mode (per block) ──────────────────────────────────────────────────
  /** Resolve a plot block's full computation input (params + filter definitions). */
  blockInput(block) {
    const { analysis: id, ...own } = block.params;
    const analysis = this.getAnalysis(id);
    const params = analysis ? { ...own, ...analysisParams(analysis, block.plotType, own) } : own;
    return {
      plotType: block.plotType,
      params,
      sampleFilter: this.getSampleFilter(params.sampleFilter),
      taxonFilter: this.getTaxonFilter(params.taxonFilter)
    };
  }
  blockInputKey(block) {
    return JSON.stringify(this.blockInput(block));
  }
  isAutoApply(block) {
    return block.autoApply !== false || this.getAnalysis(block.params.analysis)?.kind === "compare";
  }
  // ─── Beta diversity: statistics are run by the analysis, blocks only show them ──
  /** Every statistic the blocks of an analysis can show: each block at every rank and distance. */
  analysisRequests(a) {
    if (a.kind !== "compare" || !this.phyloseqData) return [];
    const found = /* @__PURE__ */ new Map();
    for (const block of this.analysisBlocks(a.id)) {
      for (const rankLevel of a.ranks) {
        for (const distanceMetric of a.distances) {
          const input = JSON.parse(this.blockInputKey({
            ...block,
            params: { ...block.params, rankLevel, distanceMetric }
          }));
          for (const request of blockStatRequests(input, this.isRawCounts)) {
            const adjusted = request.type === "ordination" && request.params.covariates?.length ? " (adjusted)" : "";
            found.set(statKey(request), {
              request,
              label: `${STAT_NAMES[request.type]}${adjusted} · ${rankLevel || "OTU / ASV"} · ${DISTANCE_LABELS[distanceMetric]}`
            });
          }
        }
      }
    }
    return [...found.values()];
  }
  /** The statistics of an analysis that were not calculated yet. */
  analysisMissing(a) {
    void this.statsVersion;
    return this.analysisRequests(a).filter((r) => !compute.has(r.request));
  }
  /** Calculate what is missing, one statistic after the other. Only ever started by the user. */
  async runAnalysis(a) {
    if (a.kind === "taxa") return this.runDifferentialAbundance(a);
    const id = a.id;
    if (this.analysisIsRunning(id)) return;
    const all = this.claimRuns(a);
    const missing = all.filter((r) => !compute.has(r.request));
    if (missing.length === 0) return;
    const token = (this.daRunToken[id] ?? 0) + 1;
    this.daRunToken[id] = token;
    const { [id]: _, ...errors } = this.runErrors;
    this.runErrors = errors;
    const taskId = uid("t");
    const update = (changes) => {
      this.tasks = this.tasks.map((t) => t.id === taskId ? { ...t, ...changes } : t);
    };
    this.tasks = [
      ...this.tasks,
      {
        id: taskId,
        analysisId: id,
        label: missing[0].label,
        done: 0,
        total: missing.length
      }
    ];
    const failed = [];
    try {
      for (const [i, { request, label }] of missing.entries()) {
        if (this.daRunToken[id] !== token) break;
        update({ label, done: i });
        this.running[id] = request;
        try {
          await compute.run(request, id, (progress) => update({ label: `${label}: ${progress}` }));
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          if (message !== STOPPED) failed.push(`${label}: ${message}`);
        }
      }
    } finally {
      this.running[id] = null;
      this.tasks = this.tasks.filter((t) => t.id !== taskId);
      if (failed.length > 0) this.runErrors = { ...this.runErrors, [id]: failed.join("; ") };
    }
  }
  /** Results that are still around from earlier settings belong to the analysis again; others of its results are dropped. */
  claimRuns(a) {
    const all = this.analysisRequests(a);
    compute.keepRuns(a.id, all.map((r) => r.request));
    for (const { request } of all) if (compute.has(request)) void compute.run(request, a.id, () => {
    });
    return all;
  }
  /** Stop a run after the statistic it is calculating; a variable screen stops at once. */
  stopAnalysis(id) {
    this.daRunToken[id] = (this.daRunToken[id] ?? 0) + 1;
    const request = this.running[id];
    if (request) compute.stopRun(request, id);
  }
  // ─── Auto-render heuristics ───────────────────────────────────────────────────
  // Above these sizes, or for inherently expensive plot types, new blocks default
  // to manual render so a big dataset doesn't jank the UI computing every plot at
  // once. The user can flip "Auto-apply changes" on per block.
  static HEAVY_SAMPLE_COUNT = 200;
  static HEAVY_TAXA_COUNT = 8e3;
  /** Plot types whose compute is expensive regardless of dataset size. */
  static HEAVY_PLOT_TYPES = ["beta-diversity", "taxonomic-barplot", "variable-screen"];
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
  /** The differential-abundance analysis a block shows. */
  taxaAnalysis(block) {
    const a = this.getAnalysis(block.params.analysis);
    return a?.kind === "taxa" ? a : null;
  }
  analysisIsRunning(id) {
    return this.tasks.some((t) => t.analysisId === id);
  }
  /** True while the test a block shows is running. */
  blockIsRunning(id) {
    const block = this.blocks.find((b) => b.id === id);
    return block?.kind === "plot" && !!block.params.analysis && this.analysisIsRunning(block.params.analysis);
  }
  /** Whether the choices a differential-abundance run needs are made. */
  canRunDifferentialAbundance(a) {
    return !!a?.variable && a.ranks.length > 0 && blockMethods(a.methods).length > 0;
  }
  /** The completed run of an analysis, or null if it hasn't been run yet. */
  daRun(a) {
    return a ? this.daResults[a.id] ?? null : null;
  }
  /** Signature of everything a run depends on. */
  daComputeKey(a) {
    const sampleFilter = this.getSampleFilter(a.sampleFilter);
    const columns = [
      a.variable,
      ...a.covariates,
      ...sampleFilter?.conditions.map((c) => c.field) ?? []
    ];
    return JSON.stringify({
      groupBy: a.variable,
      ranks: [...a.ranks].sort(),
      methods: blockMethods(a.methods),
      covariates: [...a.covariates].sort(),
      minPrevalence: a.minPrevalence,
      sampleFilter,
      taxonFilter: this.getTaxonFilter(a.taxonFilter),
      // Remapped or retyped values change the groups being compared.
      types: columns.map((c) => this.columnInfo.find((i) => i.name === c)?.type ?? null),
      recodes: this.recodes.filter((r) => r.column && Object.keys(r.map).length > 0).map((r) => [r.column, r.target ?? "", r.map])
    });
  }
  /** True when an analysis has a result, but its settings or the data changed since. */
  daIsStale(a) {
    const run = this.daResults[a.id];
    return run !== void 0 && run.inputKey !== this.daComputeKey(a);
  }
  /**
   * Run a differential-abundance analysis at every selected rank, off the main
   * thread. Registers a task for the activity indicator and stores the result
   * when done. Never runs by itself, only on the user's request.
   */
  async runDifferentialAbundance(a) {
    const groupBy = a.variable;
    if (!this.phyloseqData || !groupBy || !this.canRunDifferentialAbundance(a)) return;
    const tmp = a, id = tmp.id, ranks = tmp.ranks, covariates = tmp.covariates, methods = tmp.methods;
    const options = {
      groupBy,
      methods: blockMethods(methods),
      covariates: covariates.filter((c) => c !== groupBy),
      minPrevalence: a.minPrevalence / 100
    };
    const inputKey = this.daComputeKey(a);
    const token = (this.daRunToken[id] ?? 0) + 1;
    this.daRunToken[id] = token;
    const sampleFilter = this.getSampleFilter(a.sampleFilter);
    const taxonFilter = this.getTaxonFilter(a.taxonFilter);
    const taskId = uid("t");
    this.tasks = [
      ...this.tasks,
      {
        id: taskId,
        analysisId: id,
        label: `Differential abundance · ${groupBy}`,
        done: 0,
        total: ranks.length
      }
    ];
    const collected = [];
    try {
      for (const rank of ranks) {
        const rankLevel = rank === "" ? null : rank;
        const results = await compute.diff({ sampleFilter, taxonFilter, rankLevel }, options);
        if (this.daRunToken[id] !== token) return;
        if (results) collected.push({
          rank: rankLevel,
          rankLabel: rank === "" ? "OTU / ASV" : rank,
          results
        });
        this.tasks = this.tasks.map((t) => t.id === taskId ? { ...t, done: collected.length } : t);
      }
      this.daResults = {
        ...this.daResults,
        [id]: {
          ...options,
          ranks: collected,
          computedAt: Date.now(),
          inputKey
        }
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
        params: {
          ...defaultPlotParams("alpha-diversity"),
          analysis: this.analysisForNewBlock("alpha-diversity")
        },
        autoApply: this.autoRenderDefault("alpha-diversity")
      }),
      make({
        id: uid(),
        kind: "plot",
        order: 4,
        plotType: "beta-diversity",
        params: {
          ...defaultPlotParams("beta-diversity"),
          analysis: this.analysisForNewBlock("beta-diversity")
        },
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
      params: {
        ...defaultPlotParams(plotType),
        ...needsAnalysis(plotType) ? { analysis: this.analysisForNewBlock(plotType, index) } : {}
      },
      autoApply: this.autoRenderDefault(plotType)
    };
    this.insertBlock(block, index);
  }
  insertBlock(block, index) {
    const at = index === void 0 ? this.blocks.length : Math.max(0, Math.min(index, this.blocks.length));
    this.blocks.splice(at, 0, block);
    this.renumber();
  }
  /**
   * Insert a copy right after a block and return its id. The copy shows the same
   * settings and results, and is independent from then on.
   */
  duplicateBlock(id) {
    const idx = this.blocks.findIndex((b) => b.id === id);
    if (idx < 0) return null;
    const copy = { ...snapshot(this.blocks[idx]), id: uid() };
    if (this.appliedInputs[id] !== void 0) this.appliedInputs = { ...this.appliedInputs, [copy.id]: this.appliedInputs[id] };
    this.insertBlock(copy, idx + 1);
    return copy.id;
  }
  removeBlock(id) {
    this.blocks = this.blocks.filter((b) => b.id !== id);
    compute.forgetResults(id);
    this.renumber();
  }
  /**
   * "Pull apart" a combined beta-diversity block into one block per sub-plot.
   * The source block keeps the first view (ordination); the remaining applicable
   * views (metadata drivers, SIMPER, 3D, scree, heatmap) become sibling blocks right after it, so each can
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
    if (this.metadataColumns.length > 0) views.push("drivers");
    if (block.params.groupBy) views.push("simper");
    if (data && nAxes >= 3 && data.nSamples >= 4) views.push("ordination3d");
    views.push("scree");
    if (data && data.nSamples <= HEATMAP_MAX_SAMPLES) views.push("heatmap");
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
  /** Copy one block's appearance (style, legend, toolbar placement) to every plot block. */
  applyStyleToAll(id) {
    const src = this.blocks.find((b) => b.id === id);
    if (!src || src.kind !== "plot") return;
    const look = {
      style: src.params.style,
      legendPos: src.params.legendPos,
      modebarPos: src.params.modebarPos
    };
    for (const b of this.blocks) {
      if (b.kind !== "plot" || b.id === id) continue;
      const legendPos = look.legendPos ?? (b.plotType === "custom" ? b.params.legendPos : void 0);
      b.params = {
        ...b.params,
        style: look.style ? { ...look.style } : void 0,
        legendPos,
        modebarPos: look.modebarPos
      };
    }
  }
  // ─── Value recodes (metadata remapping) ───────────────────────────────────
  /** The loaded data with recodes applied, then every column converted to its type. */
  workingData(raw) {
    const data = applyRecodes(raw, snapshot(this.recodes));
    const { sampleData, columns } = applyColumnTypes(data.sampleData, snapshot(this.columnTypes));
    this.columnInfo = columns;
    return { ...data, sampleData };
  }
  /** Set a column's type; null = infer it from the values. */
  setColumnType(column, type) {
    const { [column]: _, ...rest } = this.columnTypes;
    this.columnTypes = type ? { ...rest, [column]: type } : rest;
    this.refreshMetadata();
  }
  /** Re-derive the working dataset after metadata edits and sync the worker's metadata. */
  refreshMetadata() {
    if (!this.rawData) return;
    const next = this.workingData(this.rawData);
    this.phyloseqData = next;
    compute.setSampleData(next.sampleData);
  }
  addRecode(column = "") {
    this.recodes = [...this.recodes, { id: uid("r"), column, map: {} }];
    this.refreshMetadata();
  }
  updateRecode(id, changes) {
    this.recodes = this.recodes.map((r) => {
      if (r.id !== id) return r;
      const columnChanged = changes.column !== void 0 && changes.column !== r.column;
      return {
        ...r,
        ...changes,
        map: changes.map ?? (columnChanged ? {} : r.map)
      };
    });
    this.refreshMetadata();
  }
  /** Map one original value to a new label (empty = keep the original). */
  setRecodeValue(id, from, to) {
    const r = this.recodes.find((x) => x.id === id);
    if (!r) return;
    const map = { ...r.map };
    if (to.trim() === "") delete map[from];
    else map[from] = to.trim();
    this.updateRecode(id, { map });
  }
  removeRecode(id) {
    this.recodes = this.recodes.filter((r) => r.id !== id);
    this.refreshMetadata();
  }
  /** Distinct values of a recode's source column (after earlier recodes), with sample counts. */
  recodeValues(id) {
    if (!this.rawData) return [];
    return recodeSourceValues(this.rawData.sampleData, snapshot(this.recodes), id);
  }
  /** Columns a recode can read from: the loaded columns plus targets of other recodes. */
  recodeColumns(id) {
    const cols = /* @__PURE__ */ new Set();
    for (const k of Object.keys(this.rawData?.sampleData[0] ?? {})) if (k !== "sample_id") cols.add(k);
    for (const r of this.recodes) {
      if (r.id === id) break;
      if (r.target?.trim()) cols.add(r.target.trim());
    }
    return [...cols];
  }
  // ─── Analyses ─────────────────────────────────────────────────────────────
  getAnalysis(id) {
    return id ? this.analyses.find((a) => a.id === id) ?? null : null;
  }
  analysesOf(kind) {
    return this.analyses.filter((a) => a.kind === kind);
  }
  describeAnalysis(a) {
    const sampleFilter = this.getSampleFilter(a.sampleFilter), taxonFilter = this.getTaxonFilter(a.taxonFilter);
    if (a.kind === "taxa") return describeTaxaAnalysis(a, sampleFilter, taxonFilter);
    const shown = {
      ...a,
      rankLevel: a.ranks.map((r) => r || "OTU / ASV").join(", ")
    };
    return a.kind === "alpha" ? describeAlpha(shown, sampleFilter, taxonFilter, this.isRawCounts) : describeSettings(shown, sampleFilter, taxonFilter);
  }
  /** The user's name for an analysis, or what it does. */
  analysisLabel(a) {
    return a.name.trim() || this.describeAnalysis(a);
  }
  analysisBlocks(id) {
    return this.blocks.filter((b) => b.kind === "plot" && b.params.analysis === id);
  }
  /** A new block joins the analysis used closest above it, so that it fits its surroundings. */
  analysisForNewBlock(plotType, index = this.blocks.length) {
    const kind = ANALYSIS_KIND[plotType];
    const fitting = this.analysesOf(kind).map((a) => a.id);
    const above = this.blocks.slice(0, index).findLast((b) => b.kind === "plot" && fitting.includes(b.params.analysis ?? ""));
    const existing = above?.kind === "plot" && above.params.analysis || fitting[0];
    return existing ?? this.addAnalysis(kind, plotType === "variable-screen" && this.taxonomyRanks.includes("Genus") ? { ranks: ["Genus"] } : {}).id;
  }
  addAnalysis(kind, settings = {}) {
    const analysis = { ...newAnalysis(kind), ...settings, id: uid("a") };
    this.analyses.push(analysis);
    return analysis;
  }
  /** Copy an analysis with its results. With `blockId`, that block uses the copy from now on. Returns the new id. */
  copyAnalysis(id, blockId) {
    const source = this.getAnalysis(id);
    if (!source) return null;
    const copy = this.addAnalysis(source.kind, {
      ...source,
      name: source.name.trim() ? `${source.name.trim()} (copy)` : ""
    });
    if (this.daResults[id]) this.daResults = { ...this.daResults, [copy.id]: this.daResults[id] };
    if (blockId) this.updatePlotParams(blockId, { analysis: copy.id });
    return copy.id;
  }
  updateAnalysis(id, changes) {
    const a = this.getAnalysis(id);
    if (!a) return;
    if (changes.ranks) {
      for (const b of this.analysisBlocks(id)) b.params.rankLevel = this.blockInput(b).params.rankLevel ?? "";
    }
    if (changes.distances) {
      for (const b of this.analysisBlocks(id)) b.params.distanceMetric = this.blockInput(b).params.distanceMetric;
    }
    Object.assign(a, changes);
  }
  /** Only an analysis no block uses can be removed. */
  removeAnalysis(id) {
    if (this.analysisBlocks(id).length > 0) return;
    this.analyses = this.analyses.filter((a) => a.id !== id);
    this.daRunToken[id] = (this.daRunToken[id] ?? 0) + 1;
    const { [id]: _, ...rest } = this.daResults;
    this.daResults = rest;
  }
  /** Move settings of older reports from the blocks into analyses. */
  adoptBlocks(blocks, analyses = [], isRawCounts = this.isRawCounts) {
    const migrated = migrateBlocks(blocks, analyses, isRawCounts, () => uid("a"));
    this.analyses = migrated.analyses;
    this.blocks = migrated.blocks;
  }
  /** Assign saved runs to analyses. Older reports stored one per block; of several, an up-to-date one is kept. */
  adoptRuns(saved) {
    const runs = {};
    for (const [key, run] of Object.entries(saved)) {
      const block = this.blocks.find((b) => b.id === key);
      const a = this.getAnalysis(block?.kind === "plot" ? block.params.analysis : key);
      if (a?.kind === "taxa" && (!runs[a.id] || run.inputKey === this.daComputeKey(a))) runs[a.id] = run;
    }
    this.daResults = runs;
  }
  /** The tests abundance plots ran themselves in older reports, as runs of the analyses that replaced them. */
  adoptPlotTests(results) {
    for (const { owner, slot, key, value } of results) {
      const block = this.blocks.find((b) => b.id === owner);
      const a = slot === "diff" && block?.kind === "plot" ? this.taxaAnalysis(block) : null;
      if (!a || !value || this.daResults[a.id]) continue;
      const [, view, options] = JSON.parse(key);
      const rank = a.ranks[0] ?? "";
      const current = {
        sampleFilter: this.getSampleFilter(a.sampleFilter),
        taxonFilter: this.getTaxonFilter(a.taxonFilter),
        rankLevel: rank || null
      };
      if (options.groupBy !== a.variable || a.ranks.length > 1 || JSON.stringify(view) !== JSON.stringify(current)) continue;
      const ranks = [
        {
          rank: view.rankLevel,
          rankLabel: rank || "OTU / ASV",
          results: value
        }
      ];
      this.daResults = {
        ...this.daResults,
        [a.id]: {
          ...options,
          ranks,
          computedAt: Date.now(),
          inputKey: this.daComputeKey(a)
        }
      };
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
    for (const a of this.analyses) if (a.sampleFilter === id) a.sampleFilter = null;
  }
  removeTaxonFilter(id) {
    this.taxonFilters = this.taxonFilters.filter((x) => x.id !== id);
    for (const b of this.blocks) {
      if (b.kind === "plot" && b.params.taxonFilter === id) b.params.taxonFilter = null;
    }
    for (const a of this.analyses) if (a.taxonFilter === id) a.taxonFilter = null;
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
    compute.forgetResults();
    this.phyloseqData = null;
    this.rawData = null;
    this.fileName = null;
    this.blocks = [];
    this.analyses = [];
    this.recodes = [];
    this.columnTypes = {};
    this.columnInfo = [];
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
    const config = this.currentConfig();
    return btoa(encodeURIComponent(JSON.stringify(config)));
  }
  /** Restore config from URL-safe base64 */
  loadConfig(encoded) {
    try {
      const config = JSON.parse(decodeURIComponent(atob(encoded)));
      if (config.blocks) this.adoptBlocks(config.blocks, config.analyses);
      if (config.sampleFilters) this.sampleFilters = config.sampleFilters;
      if (config.taxonFilters) this.taxonFilters = config.taxonFilters;
      if (config.recodes) this.recodes = config.recodes;
      if (config.columnTypes) this.columnTypes = config.columnTypes;
      if (config.spacing) this.spacing = config.spacing;
      if (config.pdf) this.pdf = { ...DEFAULT_PDF_OPTIONS, ...config.pdf };
      this.refreshMetadata();
    } catch {
    }
  }
  // ─── Shared bundle (data + report in one .binfire file) ───────────────────────
  /** Current report config (blocks + filters), the same shape a share link uses. */
  currentConfig() {
    return {
      blocks: this.blocks,
      analyses: this.analyses,
      sampleFilters: this.sampleFilters,
      taxonFilters: this.taxonFilters,
      recodes: this.recodes,
      columnTypes: this.columnTypes,
      spacing: this.spacing,
      pdf: this.pdf,
      version: 3
    };
  }
  /** The computed results currently shown in the report. */
  currentStats() {
    for (const a of this.analyses) if (!this.analysisIsRunning(a.id)) this.claimRuns(a);
    const ids = /* @__PURE__ */ new Set([
      ...this.blocks.map((b) => b.id),
      ...this.analyses.map((a) => a.id)
    ]);
    const pick = (rec, keep) => Object.fromEntries(Object.entries(rec).filter(([id]) => keep(id)));
    return {
      appliedInputs: pick(snapshot(this.appliedInputs), (id) => ids.has(id)),
      daResults: pick(snapshot(this.daResults), (id) => this.getAnalysis(id) !== null),
      results: compute.exportResults(ids)
    };
  }
  /** What a save with statistics would contain right now, for the save dialog. */
  statsSummary() {
    const s = this.currentStats();
    return {
      available: s.results.length > 0 || Object.keys(s.daResults).length > 0,
      pending: compute.isBusy || this.tasks.length > 0
    };
  }
  /**
   * Pack the loaded dataset + current report into a downloadable .binfire blob,
   * optionally with the computed statistics so opening it recomputes nothing.
   */
  exportBundle(includeStats = false) {
    if (!this.phyloseqData) return null;
    const bytes = packBundle(this.rawData ?? this.phyloseqData, this.currentConfig(), this.fileName, includeStats ? this.currentStats() : null);
    return new Blob([bytes], { type: "application/zip" });
  }
  /** Restore a full session (dataset + report) from a .binfire bundle's bytes. */
  loadBundle(bytes) {
    const { data, config, fileName, stats } = unpackBundle(bytes);
    const saved = config.blocks ?? [];
    this.sampleFilters = config.sampleFilters ?? [];
    this.taxonFilters = config.taxonFilters ?? [];
    this.analyses = config.analyses ?? [];
    const current = saved.filter((b) => b.kind === "plot" && stats?.appliedInputs[b.id] === this.blockInputKey(b)).map((b) => b.id);
    this.adoptBlocks(saved, config.analyses, data.isRawCounts);
    this.recodes = config.recodes ?? [];
    this.columnTypes = config.columnTypes ?? {};
    this.spacing = config.spacing ?? "normal";
    this.pdf = { ...DEFAULT_PDF_OPTIONS, ...config.pdf };
    this.appliedInputs = {};
    this.daResults = {};
    this.setData(data, fileName ?? "shared-bundle");
    if (stats) {
      compute.importResults(stats.results.filter((r) => r.slot !== "diff"));
      this.appliedInputs = stats.appliedInputs;
      for (const id of current) this.applyBlock(id);
      this.adoptRuns(stats.daResults);
      this.adoptPlotTests(stats.results);
      this.statusMessage += " · saved statistics restored";
    }
  }
}
const store = new AppStore();
function BlockInserter($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { index, onAddText, onAddPlot, alwaysVisible = false } = $$props;
    $$renderer2.push(`<div${attr_class(`add-zone group relative flex items-center ${stringify(alwaysVisible ? "is-visible" : "")}`, "svelte-lq4gnx")}><div class="line flex-1 h-px bg-outline-variant transition-opacity duration-200 svelte-lq4gnx"></div> <div class="relative mx-3 flex-shrink-0"><button class="add-btn w-5 h-5 rounded-full border border-outline-variant flex items-center justify-center text-on-surface-variant hover:!opacity-100 hover:border-primary hover:text-primary hover:bg-surface-container-high transition-all duration-200 text-sm font-bold leading-none svelte-lq4gnx" title="Add block here" aria-label="Add block here">+</button> `);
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
function TableView($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      columns,
      rows,
      rowKey,
      sort = void 0,
      pageSize = 25,
      searchable = false,
      searchPlaceholder = "Search…",
      emphasize,
      highlight,
      selectable = false,
      selected = /* @__PURE__ */ new Set(),
      csvName = null,
      noun = "rows",
      maxHeight = "32rem",
      emptyText = "No rows match the current filters.",
      toolbar
    } = $$props;
    let sortKey = sort?.key ?? null;
    let sortDir = sort?.dir ?? 1;
    let search = "";
    let colFilters = {};
    let limit = pageSize;
    const anyFilter = derived(() => Object.values(colFilters).some((v) => v.trim().length > 0));
    const narrowed = derived(() => anyFilter() || search.trim().length > 0);
    const sortArrow = (col) => sortKey === col.key ? sortDir === 1 ? " ▲" : " ▼" : "";
    const num = (v) => typeof v === "number" ? Number.isNaN(v) ? null : v : v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : null;
    const filteredRows = derived(() => (() => {
      const q = search.trim().toLowerCase();
      const textCols = columns.filter((c) => c.type === "text");
      const active = columns.map((c) => [c, (colFilters[c.key] ?? "").trim()]).filter(([, expr]) => expr.length > 0);
      if (!q && active.length === 0) return rows;
      return rows.filter((row) => {
        if (q && !textCols.some((c) => String(c.value(row) ?? "").toLowerCase().includes(q))) return false;
        return active.every(([c, expr]) => {
          const v = c.value(row);
          if (c.options) return String(v ?? "") === expr;
          if (c.type === "number") return matchNumeric(expr, num(v));
          return matchText(expr, c.note ? `${v ?? ""} ${c.note(row)}` : v);
        });
      });
    })());
    const sortedRows = derived(() => (() => {
      const col = columns.find((c) => c.key === sortKey);
      if (!col) return filteredRows();
      const dir = sortDir;
      const keyed = filteredRows().map((row, i) => ({
        row,
        i,
        v: col.type === "number" ? num(col.value(row)) : String(col.value(row) ?? "")
      }));
      keyed.sort((a, b) => {
        if (col.type === "number") {
          const na = a.v, nb = b.v;
          if (na == null && nb == null) return a.i - b.i;
          if (na == null) return 1;
          if (nb == null) return -1;
          return (na - nb) * dir || a.i - b.i;
        }
        return a.v.localeCompare(b.v, void 0, { numeric: true }) * dir || a.i - b.i;
      });
      return keyed.map((k) => k.row);
    })());
    const visibleRows = derived(() => sortedRows().slice(0, limit));
    const barMax = derived(() => (() => {
      const out = {};
      for (const c of columns) {
        if (!c.bar) continue;
        let m = 0;
        for (const r of rows) {
          const v = num(c.value(r));
          if (v != null && v > m) m = v;
        }
        out[c.key] = m;
      }
      return out;
    })());
    const fmtDefault = (v) => {
      if (v == null || v === "") return "";
      if (typeof v === "number") {
        if (Number.isInteger(v)) return String(v);
        return Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(2) : v.toPrecision(4);
      }
      return String(v);
    };
    const show = (c, row) => {
      const v = c.value(row);
      return c.format ? c.format(v, row) : fmtDefault(v);
    };
    const selectedVisible = derived(() => selectable ? sortedRows().filter((r) => selected.has(rowKey(r))).length : 0);
    const allVisibleSelected = derived(() => sortedRows().length > 0 && selectedVisible() === sortedRows().length);
    const nCols = derived(() => columns.length + (selectable ? 1 : 0));
    $$renderer2.push(`<div class="tv svelte-foli0v"><div class="tv-toolbar svelte-foli0v">`);
    if (searchable) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="tv-search svelte-foli0v"><span class="material-symbols-outlined" style="font-size:15px">search</span> <input type="text"${attr("placeholder", searchPlaceholder)}${attr("value", search)} class="svelte-foli0v"/> `);
      {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <button${attr_class(`tv-btn ${stringify("")}`, "svelte-foli0v")}><span class="material-symbols-outlined" style="font-size:15px">filter_alt</span> Column filters${escape_html(anyFilter() ? " ·" : "")}</button> `);
    if (anyFilter()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="tv-link svelte-foli0v">Clear filters</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (toolbar) {
      $$renderer2.push("<!--[0-->");
      toolbar($$renderer2);
      $$renderer2.push(`<!---->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <span class="tv-count svelte-foli0v">`);
    if (narrowed()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`${escape_html(sortedRows().length)} of ${escape_html(rows.length)} ${escape_html(noun)}`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`${escape_html(rows.length)} ${escape_html(noun)}`);
    }
    $$renderer2.push(`<!--]-->${escape_html(selectable && selected.size ? ` · ${selected.size} selected` : "")}</span> `);
    if (selectable && selected.size) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="tv-link svelte-foli0v">Clear selection</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (csvName !== null) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button class="tv-btn dl svelte-foli0v"><span class="material-symbols-outlined" style="font-size:15px">download</span> Export ${escape_html(selectable && selected.size ? "selected" : "CSV")}</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> <div class="tv-wrap svelte-foli0v"${attr_style("", { "max-height": maxHeight })}><table class="tv-table svelte-foli0v"><thead class="svelte-foli0v"><tr>`);
    if (selectable) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<th class="sel-col svelte-foli0v"><input type="checkbox" aria-label="Select all rows"${attr("checked", allVisibleSelected(), true)}${attr("indeterminate", selectedVisible() > 0 && !allVisibleSelected(), true)} class="svelte-foli0v"/></th>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--><!--[-->`);
    const each_array = ensure_array_like(columns);
    for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
      let c = each_array[$$index];
      $$renderer2.push(`<th${attr_class(`${stringify(c.type === "number" && !c.bar ? "num" : "left")} ${stringify(c.sortable === false ? "" : "sortable")} ${stringify(c.bar ? "bar-col" : "")}`, "svelte-foli0v")}${attr("title", c.title)}>${escape_html(c.label)}${escape_html(sortArrow(c))}</th>`);
    }
    $$renderer2.push(`<!--]--></tr>`);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></thead><tbody class="svelte-foli0v"><!--[-->`);
    const each_array_3 = ensure_array_like(visibleRows());
    for (let $$index_4 = 0, $$length = each_array_3.length; $$index_4 < $$length; $$index_4++) {
      let row = each_array_3[$$index_4];
      const key = rowKey(row);
      $$renderer2.push(`<tr${attr_class("svelte-foli0v", void 0, {
        "em": emphasize?.(row),
        "hl": highlight?.(row),
        "on": selectable && selected.has(key)
      })}>`);
      if (selectable) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<td class="sel-col svelte-foli0v"><input type="checkbox"${attr("aria-label", `Select row ${stringify(key)}`)}${attr("checked", selected.has(key), true)} class="svelte-foli0v"/></td>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--><!--[-->`);
      const each_array_4 = ensure_array_like(columns);
      for (let $$index_3 = 0, $$length2 = each_array_4.length; $$index_3 < $$length2; $$index_3++) {
        let c = each_array_4[$$index_3];
        const text = show(c, row);
        $$renderer2.push(`<td${attr_class(`${stringify(c.type === "number" && !c.bar ? "num" : "left")} ${stringify(c.bar ? "bar-col" : "")} ${stringify(c.truncate ? "trunc" : "")}`, "svelte-foli0v")}${attr("title", c.truncate ? text : void 0)}>`);
        if (c.bar) {
          $$renderer2.push("<!--[0-->");
          const v = num(c.value(row)) ?? 0;
          $$renderer2.push(`<span class="bar-wrap svelte-foli0v"><span class="bar svelte-foli0v"${attr_style(`width:${stringify(barMax()[c.key] > 0 ? Math.max(0, v) / barMax()[c.key] * 100 : 0)}%`)}></span></span> <span class="bar-val svelte-foli0v">${escape_html(text)}</span>`);
        } else if (c.onClick) {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`<button type="button" class="cell-btn svelte-foli0v"${attr("title", c.clickTitle?.(row))}>${escape_html(text)}</button>`);
        } else if (c.badge) {
          $$renderer2.push("<!--[2-->");
          $$renderer2.push(`<span${attr_class(`badge ${stringify(c.badge(row).on ? "on" : "off")}`, "svelte-foli0v")}>${escape_html(text)}</span>`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`${escape_html(text)}`);
          if (c.note) {
            $$renderer2.push("<!--[0-->");
            const n = c.note(row);
            if (n) {
              $$renderer2.push("<!--[0-->");
              $$renderer2.push(`<span class="note svelte-foli0v">· ${escape_html(n)}</span>`);
            } else {
              $$renderer2.push("<!--[-1-->");
            }
            $$renderer2.push(`<!--]-->`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]-->`);
        }
        $$renderer2.push(`<!--]--></td>`);
      }
      $$renderer2.push(`<!--]--></tr>`);
    }
    $$renderer2.push(`<!--]-->`);
    if (visibleRows().length === 0) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<tr class="svelte-foli0v"><td class="left empty-row svelte-foli0v"${attr("colspan", nCols())}>${escape_html(rows.length === 0 ? "No rows." : emptyText)}</td></tr>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></tbody></table></div> `);
    if (sortedRows().length > limit) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="tv-more svelte-foli0v"><span>Showing ${escape_html(limit)} of ${escape_html(sortedRows().length)}</span> <button class="tv-link svelte-foli0v">Show ${escape_html(Math.min(pageSize, sortedRows().length - limit))} more</button> <button class="tv-link svelte-foli0v">Show all</button></div>`);
    } else if (limit > pageSize && sortedRows().length > pageSize) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<div class="tv-more svelte-foli0v"><button class="tv-link svelte-foli0v">Show fewer</button></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
    bind_props($$props, { selected });
  });
}
class AnalysisView {
  open = false;
  selected = null;
  show(id) {
    this.selected = id;
    this.open = true;
  }
}
const analysisView = new AnalysisView();
const PLOT_DISPLAY = Symbol("plot-display");
function setPlotDisplayCtx(get) {
  setContext(PLOT_DISPLAY, { get });
}
const GEOM_AES = {
  point: ["x", "y", "color", "shape", "size"],
  line: ["x", "y", "color", "group"],
  boxplot: ["x", "y", "color", "fill"],
  violin: ["x", "y", "color", "fill"],
  density: ["x", "color", "fill"],
  bar: ["x", "fill"],
  col: ["x", "y", "fill"]
};
const GEOM_LABELS = {
  point: "Points (geom_point)",
  line: "Line (geom_line)",
  boxplot: "Box plot (geom_boxplot)",
  violin: "Violin (geom_violin)",
  density: "Density (geom_density)",
  bar: "Bars: number of samples (geom_bar)",
  col: "Bars: values of a variable (geom_col)"
};
const SAMPLE_FIELD = { key: "__sample", label: "Sample name", type: "categorical" };
const SAMPLE_GEOMS = ["point", "line", "col"];
const barsStack = (spec) => spec.geom === "bar" || (spec.barStat ?? "sum") === "sum";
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
const RELATIVE_LABELS = {
  totalReads: "Sum of abundances (not reads)",
  meanReadsPerTaxon: "Mean abundance / taxon"
};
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
  return [...metaFields, ...COMPUTED_FIELDS.filter((f) => !taken.has(f.key)).map((f) => view.isRawCounts ? f : { ...f, label: RELATIVE_LABELS[f.key] ?? f.label })];
}
const TAXON_PREFIX = "taxon:";
const taxonKey = (taxon) => TAXON_PREFIX + taxon;
const taxonOf = (key) => key?.startsWith(TAXON_PREFIX) ? key.slice(TAXON_PREFIX.length) : null;
const TAXON_UNITS = { relative: " (%)", clr: " (CLR)", raw: "" };
function taxonFields(taxa, scale) {
  return taxa.map((t) => ({ key: taxonKey(t), label: t + TAXON_UNITS[scale], type: "numeric" }));
}
const COMBINED_VALUE = "combined:value";
const COMBINED_LABEL = "combined:label";
function combinedNames(c) {
  let prefix = c.columns[0] ?? "";
  for (const col of c.columns) while (!col.startsWith(prefix)) prefix = prefix.slice(0, -1);
  prefix = prefix.replace(/[\W_\d]+$/, "");
  const base = prefix.length >= 2 ? prefix : "COMBINED";
  return { value: c.valueName?.trim() || `${base}_VALUE`, label: c.labelName?.trim() || `${base}_NAME` };
}
function combinedFields(c) {
  if (!c || c.columns.length < 2) return [];
  const names = combinedNames(c);
  return [
    { key: COMBINED_VALUE, label: names.value, type: "numeric" },
    { key: COMBINED_LABEL, label: names.label, type: "categorical" }
  ];
}
function GroupDifferences($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { groupBy, numeric, covariates } = $$props;
    let open = false;
    const result = derived(() => null);
    const columns = derived(() => [
      {
        key: "variable",
        label: "Variable",
        type: "text",
        value: (r) => r.variable,
        note: (r) => covariates.includes(r.variable) ? "adjusted for" : ""
      },
      {
        key: "strength",
        label: "Strength",
        type: "number",
        value: (r) => r.strength,
        format: (v) => v.toFixed(2),
        bar: true,
        filterHint: ">0.3",
        title: "0 = unrelated, 1 = one determines the other. Cramér’s V, rank effect size or Spearman correlation, depending on the test; the first two are corrected for the number of groups."
      },
      {
        key: "p",
        label: "p",
        type: "number",
        value: (r) => r.pValue,
        defaultDir: 1,
        filterHint: "<0.05",
        format: (v) => v < 1e-3 ? v.toExponential(1) : v.toFixed(3),
        title: "Not corrected for testing several variables"
      },
      {
        key: "n",
        label: "Samples",
        type: "number",
        value: (r) => r.n
      },
      {
        key: "summary",
        label: numeric ? "Relation" : "By group",
        type: "text",
        value: (r) => r.summary,
        truncate: true
      },
      {
        key: "test",
        label: "Test",
        type: "text",
        value: (r) => r.test
      },
      {
        key: "separable",
        label: "Can adjust",
        type: "text",
        value: (r) => r.separable ? "yes" : "no",
        badge: (r) => ({ on: r.separable }),
        options: [{ value: "yes", label: "yes" }, { value: "no", label: "no" }],
        title: `“no”: overlaps so much with ${groupBy} that the two cannot be told apart`
      }
    ]);
    $$renderer2.push(`<details class="differences svelte-mjsfnp"${attr("open", open, true)}><summary class="svelte-mjsfnp">${escape_html(numeric ? `Which variables are related to ${groupBy}?` : `Which variables differ between the ${groupBy} groups?`)}</summary> `);
    if (result()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="svelte-mjsfnp">Helps you decide what to adjust for. Adjust for a variable if it is related to ${escape_html(groupBy)} and can plausibly affect the microbiome,
      but not if it is a consequence of ${escape_html(groupBy)}. Judge by strength and by what you know about the study, not by p alone.</p> `);
      if (result().rows.length > 0) {
        $$renderer2.push("<!--[0-->");
        TableView($$renderer2, {
          columns: columns(),
          rows: result().rows,
          rowKey: (r) => r.variable,
          sort: { key: "strength", dir: -1 },
          pageSize: 15,
          searchable: true,
          searchPlaceholder: "Search variables…",
          noun: "variables",
          csvName: `group-differences_${groupBy}`,
          maxHeight: "28rem",
          highlight: (r) => covariates.includes(r.variable),
          emptyText: "No variable matches the current filters."
        });
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<p class="svelte-mjsfnp">No other variable can be compared with ${escape_html(groupBy)} in these samples.</p>`);
      }
      $$renderer2.push(`<!--]--> `);
      if (result().skipped.length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="svelte-mjsfnp">Not tested: ${escape_html(result().skipped.map((s) => `${s.variable} (${s.reason})`).join("; "))}.</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></details>`);
  });
}
function DifferentialAbundanceModule($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { analysis, topN, store: store2 } = $$props;
    let contrastChoice = "omnibus";
    const run = derived(() => store2.daRun(analysis));
    const running = derived(() => store2.analysisIsRunning(analysis.id));
    const stale = derived(() => store2.daIsStale(analysis));
    const task = derived(() => store2.tasks.find((t) => t.analysisId === analysis.id) ?? null);
    const blockSamples = derived(() => {
      const data = store2.phyloseqData;
      if (!data) return [];
      const filter = store2.getSampleFilter(analysis.sampleFilter);
      return filter ? applySampleFilter(data, filter).map((i) => data.sampleData[i]) : data.sampleData;
    });
    const methods = derived(() => blockMethods(analysis.methods));
    const canRun = derived(() => store2.canRunDifferentialAbundance(analysis) && !running());
    const covariates = derived(() => analysis.covariates.filter((c) => c !== analysis.variable));
    const fmtP = (v) => v < 1e-3 ? v.toExponential(1) : v.toFixed(3);
    const fmtEff = (v) => {
      if (
        /** The strongest pairwise contrast for a taxon (largest effect). */
        /** Any completed result; variable, groups and samples are the same for every rank and method. */
        /** Numeric variable: taxa were tested for a trend instead of compared between groups. */
        /** Several methods side by side: the table counts how many agree. */
        /** Type of the selected variable, which decides the test the next run uses. */
        /** Resolve the selection — fall back to 'omnibus' if the chosen pair isn't in this run. */
        /** All groups at once: "higher in" is then each taxon's strongest pair and may differ between methods. */
        /** One per method; null where the method could not test the taxon. */
        /** Methods with q < 0.05 that agree on the direction. */
        /** Every tested taxon at every rank, most convincing first (breaks ties of the table's sort). */
        /** The effect column shows one method: the fold change when available, else the first method's effect. */
        effectLabel() === "log odds ratio" && Math.abs(v) >= 10
      ) return v > 0 ? ">10" : "<−10";
      return `${v >= 0 ? "+" : ""}${v.toFixed(Math.abs(v) >= 100 ? 0 : 2)}`;
    };
    const PAIR_SEP = "|||";
    const pairKey = (a, b) => `${a}${PAIR_SEP}${b}`;
    function topPair(t) {
      return [...t.pairwise].sort((a, b) => Math.abs(b.effectSize) - Math.abs(a.effectSize))[0];
    }
    const sample = derived(() => run()?.ranks.flatMap((r) => r.results).find((r) => r.test) ?? run()?.ranks[0]?.results[0]);
    const groups = derived(() => sample()?.groups ?? []);
    const trend = derived(() => sample()?.numeric ?? false);
    const compare = derived(() => (run()?.methods.length ?? 0) > 1);
    const variableType = derived(() => store2.columnInfo.find((c) => c.name === analysis.variable)?.type);
    const contrasts = derived(() => groups().flatMap((a, i) => groups().slice(i + 1).map((b) => ({ key: pairKey(a, b), label: `${a} vs ${b}` }))));
    const multiGroup = derived(() => contrasts().length > 1);
    const activeContrast = derived(() => contrastChoice !== "omnibus" && contrasts().some((c) => c.key === contrastChoice) ? contrastChoice : "omnibus");
    const omnibus = derived(() => multiGroup() && activeContrast() === "omnibus");
    function cellOf(t) {
      if (!t) return null;
      if (trend()) {
        return {
          pValue: t.omnibusP,
          qValue: t.omnibusQ,
          effect: t.omnibusStatistic,
          contrast: "",
          direction: t.omnibusStatistic >= 0 ? "increases" : "decreases",
          sig: t.omnibusQ < 0.05
        };
      }
      const pair = activeContrast() === "omnibus" ? topPair(t) : t.pairwise.find((c) => pairKey(c.groupA, c.groupB) === activeContrast());
      if (!pair) return null;
      const { pValue, qValue } = omnibus() ? { pValue: t.omnibusP, qValue: t.omnibusQ } : pair;
      return {
        pValue,
        qValue,
        effect: pair.effectSize,
        contrast: `${pair.groupA} vs ${pair.groupB}`,
        direction: pair.direction,
        sig: qValue < 0.05
      };
    }
    function rowOf(rank, taxon, cells, prevalence) {
      const done = cells.filter((c) => c !== null);
      const sig = done.filter((c) => c.sig);
      const counts = /* @__PURE__ */ new Map();
      for (const c of sig) counts.set(c.direction, (counts.get(c.direction) ?? 0) + 1);
      const agreeing = Math.max(0, ...counts.values());
      const lead = sig[0] ?? done[0];
      return {
        rank,
        taxon,
        prevalence,
        cells,
        nTested: done.length,
        nSig: omnibus() ? sig.length : agreeing,
        direction: !omnibus() && counts.size > 1 ? "methods disagree" : lead.direction,
        contrast: lead.contrast
      };
    }
    const allRows = derived(() => (() => {
      if (!run()) return [];
      const rows = [];
      for (const rd of run().ranks) {
        const taxa = new Set(rd.results.flatMap((r) => [...r.byTaxon.keys()]));
        for (const taxon of taxa) {
          const entries = rd.results.map((r) => r.byTaxon.get(taxon));
          const cells = entries.map(cellOf);
          if (cells.some((c) => c)) rows.push(rowOf(rd.rankLabel, taxon, cells, entries.find((e) => e).prevalence));
        }
      }
      const typicalP = (r) => {
        const ps = r.cells.flatMap((c) => c ? [c.pValue] : []).sort((a, b) => a - b);
        return ps[ps.length >> 1];
      };
      return rows.sort((a, b) => typicalP(a) - typicalP(b));
    })());
    const effectIndex = derived(() => Math.max(0, run()?.methods.indexOf("rel-lm") ?? 0));
    const effectLabel = derived(() => run()?.ranks[0]?.results[effectIndex()]?.effectLabel ?? "Effect");
    const EFFECT_NAMES = {
      "Spearman ρ": "Correlation",
      "partial correlation": "Correlation"
    };
    const columns = derived(() => [
      {
        key: "rank",
        label: "Rank",
        type: "text",
        value: (r) => r.rank
      },
      {
        key: "taxon",
        label: "Taxon",
        type: "text",
        value: (r) => r.taxon,
        truncate: true
      },
      {
        key: "prevalence",
        label: "Prevalence",
        type: "number",
        filterHint: ">50",
        title: "Share of tested samples in which the taxon is present (filter in percent)",
        value: (r) => r.prevalence * 100,
        format: (v) => `${v.toFixed(0)}%`
      },
      trend() ? {
        key: "direction",
        label: `As ${run()?.groupBy} rises`,
        type: "text",
        value: (r) => r.direction
      } : {
        key: "direction",
        label: omnibus() ? "Higher in (contrast)" : "Higher in",
        type: "text",
        value: (r) => r.direction,
        ...omnibus() ? { note: (r) => r.contrast } : {}
      },
      ...compare() ? [
        {
          key: "agree",
          label: "Significant in",
          type: "number",
          value: (r) => r.nSig,
          format: (_, r) => `${r.nSig} of ${r.nTested}`,
          filterHint: ">=3",
          title: "Methods with q < 0.05 that agree on the direction, out of those that could test the taxon"
        }
      ] : [],
      {
        key: "effect",
        label: EFFECT_NAMES[effectLabel()] ?? effectLabel(),
        type: "number",
        filterHint: ">0",
        title: `${effectLabel()}${compare() && run() ? ` (${DA_METHODS[run().methods[effectIndex()]].label})` : ""}`,
        value: (r) => r.cells[effectIndex()]?.effect ?? null,
        format: (v) => v == null ? "–" : fmtEff(v)
      },
      ...compare() ? [] : [
        {
          key: "p",
          label: "p",
          type: "number",
          value: (r) => r.cells[0]?.pValue,
          format: (v) => fmtP(v),
          defaultDir: 1,
          filterHint: "<0.05"
        }
      ],
      ...(run()?.methods ?? []).map((m, i) => ({
        key: `q-${m}`,
        label: compare() ? `q ${DA_METHODS[m].short}` : "q",
        type: "number",
        defaultDir: 1,
        filterHint: "<0.05",
        title: `${DA_METHODS[m].label}: q-value (Benjamini–Hochberg)`,
        value: (r) => r.cells[i]?.qValue ?? null,
        format: (v) => v == null ? "–" : fmtP(v),
        ...compare() ? { badge: (r) => ({ on: r.cells[i]?.sig ?? false }) } : {}
      })),
      ...compare() ? [] : [
        {
          key: "sig",
          label: "Significant",
          type: "text",
          value: (r) => r.nSig ? "q<0.05" : "n.s.",
          badge: (r) => ({ on: r.nSig > 0 }),
          sortable: false,
          noExport: true,
          options: [
            { value: "q<0.05", label: "q<0.05" },
            { value: "n.s.", label: "n.s." }
          ]
        }
      ]
    ]);
    const inAll = (r) => r.nTested > 0 && r.nSig === r.nTested;
    const nAll = derived(() => allRows().filter(inAll).length);
    const nAny = derived(() => allRows().filter((r) => r.nSig > 0).length);
    const methodsText = derived(() => run() ? describeRun(run()) : "");
    const excludedGroups = derived(() => sample()?.excluded ?? []);
    const notes = derived(() => run() ? [
      ...new Set(run().ranks.flatMap((rd) => rd.results.filter((r) => r.note).map((r) => r.note)))
    ] : []);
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
    if (!store2.canRunDifferentialAbundance(analysis)) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="da-hint svelte-1tcym7u">Choose ${escape_html(!analysis.variable ? "the variable to test" : analysis.ranks.length === 0 ? "at least one rank" : "at least one method")} first. <button type="button" class="setup svelte-1tcym7u">Set up this analysis</button></p>`);
    } else if (!run() && !running()) {
      $$renderer2.push("<!--[1-->");
      $$renderer2.push(`<p class="da-hint svelte-1tcym7u">Tests each taxon at ${escape_html(analysis.ranks.length)} rank${escape_html(analysis.ranks.length > 1 ? "s" : "")} for <strong class="svelte-1tcym7u">${escape_html(analysis.variable)}</strong> with ${escape_html(methods().length === 1 ? DA_METHODS[methods()[0]].label.toLowerCase() : `${methods().length} methods`)}`);
      if (covariates().length) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`, adjusted for <strong class="svelte-1tcym7u">${escape_html(covariates().join(", "))}</strong>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->. `);
      if (variableType() === "numeric") {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<strong class="svelte-1tcym7u">${escape_html(analysis.variable)}</strong> is numeric, so taxa are tested for a trend. If its numbers are codes for groups, set it to Categorical in Edit Data.`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<strong class="svelte-1tcym7u">${escape_html(analysis.variable)}</strong> is ${escape_html(variableType() === "logical" ? "logical" : "categorical")}, so its groups are compared.`);
      }
      $$renderer2.push(`<!--]--></p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (analysis.variable && blockSamples().length > 0) {
      $$renderer2.push("<!--[0-->");
      GroupDifferences($$renderer2, {
        sampleData: blockSamples(),
        groupBy: analysis.variable,
        numeric: variableType() === "numeric",
        covariates: covariates()
      });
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
        $$renderer2.push(`<div class="stale-banner svelte-1tcym7u"><span class="material-symbols-outlined" style="font-size:15px">update</span> The data or the analysis changed since this run. Re-run to refresh the table.</div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> <div class="summary svelte-1tcym7u"><span class="sum-label svelte-1tcym7u">${escape_html(compare() ? `${run().methods.length} methods` : DA_METHODS[run().methods[0]].label)}${escape_html(run().covariates.length ? ` · adjusted for ${run().covariates.join(", ")}` : " · unadjusted")}</span> <span class="sum-meta svelte-1tcym7u">${escape_html(run().groupBy)}${escape_html(trend() ? "" : `: ${groups().join(", ")}`)} · ${escape_html(sample()?.nTested ?? 0)} samples</span> <span class="sum-meta svelte-1tcym7u">${escape_html(run().ranks.length)} rank${escape_html(run().ranks.length > 1 ? "s" : "")} · ${escape_html(allRows().length)} taxa tested</span> <span class="sum-sig svelte-1tcym7u">${escape_html(compare() ? `${nAll()} significant in all methods · ${nAny()} in at least one` : `${nAny()} significant (q < 0.05)`)}</span></div> `);
      if (excludedGroups().length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="da-hint svelte-1tcym7u">Left out of the test: <!--[-->`);
        const each_array = ensure_array_like(excludedGroups());
        for (let i = 0, $$length = each_array.length; i < $$length; i++) {
          let e = each_array[i];
          $$renderer2.push(`<!---->${escape_html(i > 0 ? "; " : "")}`);
          if (e.reason === "missing") {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<strong class="svelte-1tcym7u">${escape_html(e.n)}</strong> sample${escape_html(e.n === 1 ? "" : "s")} with no value`);
          } else if (e.reason === "no-covariate") {
            $$renderer2.push("<!--[1-->");
            $$renderer2.push(`<strong class="svelte-1tcym7u">${escape_html(e.n)}</strong> sample${escape_html(e.n === 1 ? "" : "s")} without a value for ${escape_html(e.group)}`);
          } else {
            $$renderer2.push("<!--[-1-->");
            $$renderer2.push(`<strong class="svelte-1tcym7u">${escape_html(e.group)}</strong> (only ${escape_html(e.n)} sample)`);
          }
          $$renderer2.push(`<!--]-->`);
        }
        $$renderer2.push(`<!--]-->. `);
        if (excludedGroups().some((e) => e.reason === "too-small")) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`Groups need at least two samples.`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> <!--[-->`);
      const each_array_1 = ensure_array_like(notes());
      for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
        let note = each_array_1[$$index_1];
        $$renderer2.push(`<p class="da-hint svelte-1tcym7u">${escape_html(note)}</p>`);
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
              $$renderer4.push(`All groups at once`);
            });
            $$renderer3.push(`<!--[-->`);
            const each_array_2 = ensure_array_like(contrasts());
            for (let $$index_2 = 0, $$length = each_array_2.length; $$index_2 < $$length; $$index_2++) {
              let c = each_array_2[$$index_2];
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
        $$renderer2.push(`<!---->`);
        {
          TableView($$renderer2, {
            columns: columns(),
            rows: allRows(),
            rowKey: (r) => `${r.rank}\0${r.taxon}`,
            sort: compare() ? { key: "agree", dir: -1 } : { key: `q-${run().methods[0]}`, dir: 1 },
            pageSize: topN,
            searchable: true,
            searchPlaceholder: "Search taxa…",
            noun: "taxa",
            csvName: `differential-abundance_${run().groupBy}_shown`,
            maxHeight: "36rem",
            emphasize: inAll,
            emptyText: "No taxa match the current filters."
          });
        }
        $$renderer2.push(`<!----> <p class="foot-note svelte-1tcym7u">`);
        if (compare()) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`Bold taxa are significant in every method that could test them. The methods share the same data, so agreement shows
          that a result does not depend on the analysis choice; it is not independent confirmation.`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--> `);
        if (trend()) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`Positive effects mean the taxon rises with ${escape_html(run().groupBy)}. Effects that go up and then down are missed.`);
        } else if (omnibus()) {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`q tests all groups at once; “higher in” is the taxon’s strongest pair. Pick a comparison above for one pair.`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`The effect compares the second group with the first in “${escape_html(activeContrast() === "omnibus" ? contrasts()[0]?.label : contrasts().find((c) => c.key === activeContrast())?.label)}”.`);
        }
        $$renderer2.push(`<!--]--></p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (methodsText()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<details class="methods svelte-1tcym7u"><summary class="svelte-1tcym7u">How this was computed</summary> <p class="svelte-1tcym7u">${escape_html(methodsText())}</p> <button class="dl-btn svelte-1tcym7u"><span class="material-symbols-outlined" style="font-size:15px">content_copy</span>${escape_html("Copy for a methods section")}</button></details>`);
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
function TaxonMultiSelect($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let {
      options,
      selected,
      onChange,
      placeholder = "Select…",
      noun = "taxa",
      labels = {},
      limit = 200
    } = $$props;
    const labelOf = (o) => labels[o] ?? o;
    $$renderer2.push(`<div class="taxon-multiselect relative"><button type="button" class="trigger select-field flex items-center justify-between gap-2 text-left"><span${attr_class(`truncate ${stringify(selected.length ? "text-on-surface" : "text-on-surface-variant/60")}`, "svelte-1s4hn0x")}>${escape_html(selected.length === 0 ? placeholder : selected.length === 1 ? labelOf(selected[0]) : `${selected.length} ${noun} selected`)}</span> <span class="material-symbols-outlined flex-shrink-0 text-on-surface-variant svelte-1s4hn0x" style="font-size:18px">${escape_html("expand_more")}</span></button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function SearchSelect($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    props_id($$renderer2);
    let {
      options,
      value,
      onChange,
      placeholder = "Select…",
      clearable = false,
      noun = "variables",
      id,
      ariaLabel,
      triggerClass = ""
    } = $$props;
    let open = false;
    const entries = derived(() => options.map((o) => typeof o === "string" ? { value: o, label: o } : o));
    const current = derived(() => value ? entries().find((o) => o.value === value)?.label ?? value : null);
    $$renderer2.push(`<div class="search-select svelte-1776w8e"><button type="button"${attr("id", id)}${attr("aria-label", ariaLabel)} aria-haspopup="listbox"${attr("aria-expanded", open)}${attr("title", current() ?? void 0)}${attr_class(`select-field trigger ${stringify(triggerClass)}`, "svelte-1776w8e")}><span${attr_class("text svelte-1776w8e", void 0, { "empty": current() === null })}>${escape_html(current() ?? placeholder)}</span> <span class="material-symbols-outlined svelte-1776w8e" style="font-size:16px">${escape_html("expand_more")}</span></button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function HelpTip($$renderer, $$props) {
  const id = props_id($$renderer);
  let { text, about = "this setting" } = $$props;
  $$renderer.push(`<button type="button" class="help svelte-17mhp96"${attr("aria-label", `Help: ${stringify(about)}`)}${attr("aria-describedby", void 0)}>?</button> <div${attr("id", id)} popover="manual" role="tooltip" class="tip svelte-17mhp96">${escape_html(text)}</div>`);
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
      if (a === "y" && (geom() === "boxplot" || geom() === "violin" || geom() === "col")) return ["numeric"];
      if (a === "x" && geom() === "density") return ["numeric"];
      return void 0;
    }
    function fieldsFor(a) {
      if (a === "x" && SAMPLE_GEOMS.includes(geom())) return [
        SAMPLE_FIELD,
        ...// Taxa become mappable variables once picked.
        plotFields()
      ];
      const allow = allowedTypes(a);
      return allow ? plotFields().filter((f) => allow.includes(f.type)) : plotFields();
    }
    function setGeom(next) {
      set({
        geom: next,
        ...aes().x === SAMPLE_FIELD.key && !SAMPLE_GEOMS.includes(next) ? { aes: { ...aes(), x: null } } : {}
      });
    }
    const taxonScale = derived(() => p().taxonScale ?? "relative");
    const plotFields = derived(() => [
      ...combinedFields(p().combine),
      ...customFields(),
      ...taxonFields(p().taxa ?? [], taxonScale())
    ]);
    const facetOptions = derived(() => plotFields().filter((f) => f.type === "categorical"));
    const isNumeric = (key) => plotFields().find((f) => f.key === key)?.type === "numeric";
    function setTaxa(taxa, changes = {}) {
      const next = Object.fromEntries(Object.entries(aes()).map(([a, key]) => {
        const taxon = taxonOf(key);
        return [a, taxon !== null && !taxa.includes(taxon) ? null : key];
      }));
      const added = taxa.find((t) => !(p().taxa ?? []).includes(t));
      if (added && !next.y && GEOM_AES[geom()].includes("y")) next.y = taxonKey(added);
      set({ taxa, aes: next, ...changes });
    }
    const combinable = derived(() => customFields().filter((f) => f.type === "numeric"));
    const combineNames = derived(() => p().combine ? combinedNames({ columns: p().combine.columns }) : null);
    function setCombined(columns) {
      const had = combinedFields(p().combine).length > 0;
      const combine = columns.length ? { ...p().combine, columns } : void 0;
      const has = combinedFields(combine).length > 0;
      const next = { ...aes() };
      let facetBy = p().facetBy;
      if (has && !had) {
        const axis = geom() === "density" ? "x" : "y";
        if (!next[axis] || columns.includes(next[axis])) next[axis] = COMBINED_VALUE;
        const group = GEOM_AES[geom()].includes("color") ? "color" : "fill";
        if (!next[group]) next[group] = COMBINED_LABEL;
      } else if (had && !has) {
        for (const a of Object.keys(next)) if (next[a] === COMBINED_VALUE || next[a] === COMBINED_LABEL) next[a] = null;
        facetBy = facetBy?.filter((k) => k !== COMBINED_LABEL);
      }
      set({ combine, aes: next, facetBy });
    }
    const kind = derived(() => ANALYSIS_KIND[block.plotType]);
    const analysis = derived(() => kind() ? store2.getAnalysis(p().analysis) : null);
    const HOLDS = {
      compare: "rank, distance and adjustment",
      taxa: "tested variable, ranks, methods and adjustment",
      alpha: "rank and normalization"
    };
    function pickAnalysis(select) {
      const id = select.value;
      if (id === "new") {
        const { sampleFilter = null, taxonFilter = null } = p();
        const a = store2.addAnalysis("taxa", {
          sampleFilter,
          taxonFilter,
          variable: p().groupBy ?? null,
          ranks: [p().rankLevel ?? ""]
        });
        set({ analysis: a.id });
      } else if (id) {
        set({ analysis: id });
      } else {
        const { sampleFilter, taxonFilter, groupBy, rankLevel: rankLevel2 } = store2.blockInput(block).params;
        set({
          analysis: null,
          sampleFilter,
          taxonFilter,
          groupBy,
          rankLevel: rankLevel2
        });
      }
    }
    const sharedBy = derived(() => analysis() ? store2.analysisBlocks(analysis().id).length : 0);
    const betaView = derived(() => p().betaView ?? "all");
    const usesGroup = derived(() => !meta().distance || betaView() === "all" || betaView() === "ordination" || betaView() === "ordination3d" || betaView() === "simper");
    let tab = "data";
    const hasLookTabs = derived(() => !meta().da && !meta().dataTable && !meta().screen && !(meta().distance && (betaView() === "drivers" || betaView() === "simper")));
    const tabs = derived(() => [
      { key: "data", label: "Data", icon: "database" },
      ...hasLookTabs() ? [
        {
          key: "text",
          label: "Axes & text",
          icon: "format_size",
          count: Object.keys(p().style ?? {}).filter((k) => k !== "palette").length
        },
        {
          key: "legend",
          label: "Legend & colours",
          icon: "palette",
          count: (p().style?.palette ? 1 : 0) + (p().modebarPos ? 1 : 0) + (!meta().custom && p().legendPos ? 1 : 0)
        }
      ] : [],
      // An analysis brings its own filters.
      ...analysis() ? [] : [
        {
          key: "filters",
          label: "Filters",
          icon: "filter_alt",
          count: (p().sampleFilter ? 1 : 0) + (p().taxonFilter ? 1 : 0)
        }
      ]
    ]);
    function setAes(a, value) {
      set({ aes: { ...aes(), [a]: value } });
    }
    const tableCols = derived(() => p().tableColumns ?? []);
    const showingAllCols = derived(() => tableCols().length === 0);
    function rankLevel($$renderer3) {
      $$renderer3.push(`<div class="field svelte-dmhdz7"><label${attr("for", `rank-${stringify(block.id)}`)} class="svelte-dmhdz7">Rank level</label> `);
      $$renderer3.select(
        {
          id: `rank-${stringify(block.id)}`,
          class: "select-field",
          value: p().rankLevel ?? "",
          onchange: (e) => set({ rankLevel: e.target.value || null })
        },
        ($$renderer4) => {
          $$renderer4.option({ value: "" }, ($$renderer5) => {
            $$renderer5.push(`OTU / ASV (no aggregation)`);
          });
          $$renderer4.push(`<!--[-->`);
          const each_array = ensure_array_like(store2.taxonomyRanks);
          for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
            let rank = each_array[$$index];
            $$renderer4.option({ value: rank }, ($$renderer5) => {
              $$renderer5.push(`${escape_html(rank)}`);
            });
          }
          $$renderer4.push(`<!--]-->`);
        }
      );
      $$renderer3.push(`</div>`);
    }
    function facetPicker($$renderer3) {
      $$renderer3.push(`<div class="field sm:col-span-2 svelte-dmhdz7" data-testid="facet-by"><div class="name svelte-dmhdz7"><span class="label svelte-dmhdz7">Split into panels by</span>`);
      HelpTip($$renderer3, {
        about: "Split into panels by",
        text: `One panel per value, or per combination of values with several variables. Categorical columns only; a column of number codes can be set to Categorical in Edit Data.${meta().distance ? " Splits the 2D PCoA; the other views stay whole." : ""}`
      });
      $$renderer3.push(`<!----></div> `);
      TaxonMultiSelect($$renderer3, {
        noun: "variables",
        options: facetOptions().map((f) => f.key),
        labels: Object.fromEntries(facetOptions().map((f) => [f.key, f.label])),
        selected: (p().facetBy ?? []).filter((k) => facetOptions().some((f) => f.key === k)),
        onChange: (v) => set({ facetBy: v }),
        placeholder: "Nothing (one plot)"
      });
      $$renderer3.push(`<!----> `);
      if ((p().facetBy ?? []).some((k) => facetOptions().some((f) => f.key === k)) && !meta().distance && block.plotType !== "taxonomic-barplot") {
        $$renderer3.push("<!--[0-->");
        $$renderer3.push(`<label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant mt-2 svelte-dmhdz7"${attr("for", `freey-${stringify(block.id)}`)}><input${attr("id", `freey-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().facetFreeY ?? false, true)}/> Own Y axis scale for each panel</label>`);
      } else {
        $$renderer3.push("<!--[-1-->");
      }
      $$renderer3.push(`<!--]--></div>`);
    }
    $$renderer2.push(`<div class="params-panel grid grid-cols-1 sm:grid-cols-2 gap-x-6 bg-surface-container-low rounded-lg border border-outline-variant/20 svelte-dmhdz7">`);
    if (!meta().da && analysis()?.kind !== "compare") {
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
    $$renderer2.push(`<!--]--> <div class="tabs sm:col-span-2 svelte-dmhdz7" role="tablist"><!--[-->`);
    const each_array_1 = ensure_array_like(tabs());
    for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
      let t = each_array_1[$$index_1];
      $$renderer2.push(`<button type="button" role="tab"${attr("aria-selected", tab === t.key)}${attr_class("tab svelte-dmhdz7", void 0, { "on": tab === t.key })}><span class="material-symbols-outlined" style="font-size:15px">${escape_html(t.icon)}</span>${escape_html(t.label)} `);
      if (t.count) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="tab-count svelte-dmhdz7">${escape_html(t.count)}</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></button>`);
    }
    $$renderer2.push(`<!--]--></div> `);
    {
      $$renderer2.push("<!--[0-->");
      if (kind()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7" data-testid="analysis-picker"><div class="name svelte-dmhdz7"><label${attr("for", `analysis-${stringify(block.id)}`)} class="svelte-dmhdz7">${escape_html(meta().abundance ? "Test" : "Analysis")}</label> `);
        HelpTip($$renderer2, {
          about: "Analysis",
          text: meta().abundance ? "Shows the result of a differential abundance analysis for this taxon. The analysis then also decides the samples and the grouping variable." : `Holds everything that changes the numbers: samples, ${HOLDS[kind()]}. The settings below only change what is shown.`
        });
        $$renderer2.push(`<!----></div> `);
        $$renderer2.select(
          {
            id: `analysis-${stringify(block.id)}`,
            class: "select-field",
            value: analysis()?.id ?? "",
            onchange: (e) => pickAnalysis(e.currentTarget)
          },
          ($$renderer3) => {
            if (meta().abundance) {
              $$renderer3.push("<!--[0-->");
              $$renderer3.option({ value: "" }, ($$renderer4) => {
                $$renderer4.push(`No test`);
              });
            } else {
              $$renderer3.push("<!--[-1-->");
            }
            $$renderer3.push(`<!--]--><!--[-->`);
            const each_array_2 = ensure_array_like(store2.analysesOf(kind()));
            for (let i = 0, $$length = each_array_2.length; i < $$length; i++) {
              let a = each_array_2[i];
              $$renderer3.option({ value: a.id }, ($$renderer4) => {
                $$renderer4.push(`${escape_html(i + 1)}. ${escape_html(store2.analysisLabel(a))}`);
              });
            }
            $$renderer3.push(`<!--]-->`);
            if (meta().abundance && !analysis()) {
              $$renderer3.push("<!--[0-->");
              $$renderer3.option({ value: "new" }, ($$renderer4) => {
                $$renderer4.push(`+ New test${escape_html(p().groupBy ? ` for ${p().groupBy}` : "")}`);
              });
            } else {
              $$renderer3.push("<!--[-1-->");
            }
            $$renderer3.push(`<!--]-->`);
          }
        );
        $$renderer2.push(` `);
        if (analysis()) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<div class="flex flex-wrap items-center gap-x-4 gap-y-1"><button type="button" class="col-link svelte-dmhdz7">${escape_html(sharedBy() > 1 ? `Change for all ${sharedBy()} blocks` : "Change settings")}</button> `);
          if (sharedBy() > 1) {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<button type="button" class="col-link svelte-dmhdz7">Make a copy for this block</button>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--></div>`);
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
        $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `rows-${stringify(block.id)}`)} class="svelte-dmhdz7">Rows in summary table</label> <input${attr("id", `rows-${stringify(block.id)}`)} type="number" min="5" max="200" class="select-field"${attr("value", p().topN ?? 20)}/></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (block.plotType === "sequencing-depth") {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7" data-testid="reads-column"><div class="name svelte-dmhdz7"><label${attr("for", `reads-${stringify(block.id)}`)} class="svelte-dmhdz7">Total reads from</label>`);
        HelpTip($$renderer2, {
          about: "Total reads from",
          text: `A numeric metadata column with the number of reads per sample, e.g. from the sequencing run or before filtering.${isRawCounts() ? "" : " This dataset holds relative abundances, so binfire cannot calculate reads from it."}`
        });
        $$renderer2.push(`<!----></div> `);
        SearchSelect($$renderer2, {
          id: `reads-${stringify(block.id)}`,
          value: p().readsColumn,
          onChange: (v) => set({ readsColumn: v || null }),
          options: store2.metadataColumns.filter((c) => customFields().some((f) => f.key === c && f.type === "numeric")),
          clearable: true,
          placeholder: isRawCounts() ? "Abundance table (sum per sample)" : "Pick a metadata column"
        });
        $$renderer2.push(`<!----></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (meta().facet && facetOptions().length > 0 && (!meta().distance || betaView() === "all" || betaView() === "ordination")) {
        $$renderer2.push("<!--[0-->");
        facetPicker($$renderer2);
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
            onchange: (e) => setGeom(e.currentTarget.value)
          },
          ($$renderer3) => {
            $$renderer3.push(`<!--[-->`);
            const each_array_3 = ensure_array_like(Object.entries(GEOM_LABELS));
            for (let $$index_3 = 0, $$length = each_array_3.length; $$index_3 < $$length; $$index_3++) {
              let [key, label] = each_array_3[$$index_3];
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
          $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `taxrank-${stringify(block.id)}`)} class="svelte-dmhdz7">Taxa: rank level</label> `);
          $$renderer2.select(
            {
              id: `taxrank-${stringify(block.id)}`,
              class: "select-field",
              value: p().rankLevel ?? "",
              onchange: (e) => setTaxa([], { rankLevel: e.target.value || null })
            },
            ($$renderer3) => {
              $$renderer3.option({ value: "" }, ($$renderer4) => {
                $$renderer4.push(`OTU / ASV (no aggregation)`);
              });
              $$renderer3.push(`<!--[-->`);
              const each_array_4 = ensure_array_like(store2.taxonomyRanks);
              for (let $$index_4 = 0, $$length = each_array_4.length; $$index_4 < $$length; $$index_4++) {
                let rank = each_array_4[$$index_4];
                $$renderer3.option({ value: rank }, ($$renderer4) => {
                  $$renderer4.push(`${escape_html(rank)}`);
                });
              }
              $$renderer3.push(`<!--]-->`);
            }
          );
          $$renderer2.push(`</div> <div class="field svelte-dmhdz7"><label${attr("for", `taxscale-${stringify(block.id)}`)} class="svelte-dmhdz7">Taxa: abundance as</label> `);
          $$renderer2.select(
            {
              id: `taxscale-${stringify(block.id)}`,
              class: "select-field",
              value: taxonScale(),
              onchange: (e) => set({ taxonScale: e.target.value })
            },
            ($$renderer3) => {
              $$renderer3.option({ value: "relative" }, ($$renderer4) => {
                $$renderer4.push(`Relative abundance (%)`);
              });
              $$renderer3.option({ value: "clr" }, ($$renderer4) => {
                $$renderer4.push(`CLR (as in Differential Abundance)`);
              });
              $$renderer3.option({ value: "raw" }, ($$renderer4) => {
                $$renderer4.push(`${escape_html(isRawCounts() ? "Read counts" : "Values as loaded")}`);
              });
            }
          );
          $$renderer2.push(`</div> <div class="field sm:col-span-2 svelte-dmhdz7"><div class="name svelte-dmhdz7"><span class="label svelte-dmhdz7">Taxa to plot</span>`);
          HelpTip($$renderer2, {
            about: "Taxa to plot",
            text: "Picked taxa appear in the lists below, e.g. a taxon on Y against a numeric metadata column on X."
          });
          $$renderer2.push(`<!----></div> `);
          TaxonMultiSelect($$renderer2, {
            options: focusOptions,
            selected: p().taxa ?? [],
            onChange: (v) => setTaxa(v),
            placeholder: "Search for taxa to use as variables…"
          });
          $$renderer2.push(`<!----></div> `);
          if (p().taxa?.length) {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<div class="checkbox-row sm:col-span-2 flex items-center"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `absent-${stringify(block.id)}`)}><input${attr("id", `absent-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().excludeAbsent ?? false, true)}/> Exclude samples where the plotted taxon is absent</label></div>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--> <div class="field sm:col-span-2 svelte-dmhdz7" data-testid="combine"><div class="name svelte-dmhdz7"><span class="label svelte-dmhdz7">Combine columns into one variable</span>`);
          HelpTip($$renderer2, {
            about: "Combine columns",
            text: "Stacks numeric columns in the same unit, e.g. CAL600 and CAL1800, for this plot only. Their values and their names become two variables in the lists below."
          });
          $$renderer2.push(`<!----></div> `);
          TaxonMultiSelect($$renderer2, {
            noun: "columns",
            options: combinable().map((f) => f.key),
            labels: Object.fromEntries(combinable().map((f) => [f.key, f.label])),
            selected: p().combine?.columns ?? [],
            onChange: setCombined,
            placeholder: "Nothing combined"
          });
          $$renderer2.push(`<!----> `);
          if (p().combine?.columns.length === 1) {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<p class="hint svelte-dmhdz7">Pick at least one more column.</p>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--></div> `);
          if (p().combine && p().combine.columns.length > 1) {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `cvalue-${stringify(block.id)}`)} class="svelte-dmhdz7">Name of the values</label> <input${attr("id", `cvalue-${stringify(block.id)}`)} type="text" class="select-field"${attr("placeholder", combineNames()?.value)}${attr("value", p().combine.valueName ?? "")}/></div> <div class="field svelte-dmhdz7"><label${attr("for", `cname-${stringify(block.id)}`)} class="svelte-dmhdz7">Name of the column names</label> <input${attr("id", `cname-${stringify(block.id)}`)} type="text" class="select-field"${attr("placeholder", combineNames()?.label)}${attr("value", p().combine.labelName ?? "")}/></div>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--> <!--[-->`);
          const each_array_5 = ensure_array_like(GEOM_AES[geom()]);
          for (let $$index_5 = 0, $$length = each_array_5.length; $$index_5 < $$length; $$index_5++) {
            let a = each_array_5[$$index_5];
            $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `aes-${stringify(a)}-${stringify(block.id)}`)} class="svelte-dmhdz7">${escape_html(AES_LABELS[a])}</label> `);
            SearchSelect($$renderer2, {
              id: `aes-${stringify(a)}-${stringify(block.id)}`,
              value: aes()[a],
              onChange: (v) => setAes(a, v || null),
              options: fieldsFor(a).map((f) => ({ value: f.key, label: f.label })),
              clearable: true,
              placeholder: "None"
            });
            $$renderer2.push(`<!----></div>`);
          }
          $$renderer2.push(`<!--]--> `);
          if (geom() === "col") {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `barstat-${stringify(block.id)}`)} class="svelte-dmhdz7">Bar height</label> `);
            $$renderer2.select(
              {
                id: `barstat-${stringify(block.id)}`,
                class: "select-field",
                value: p().barStat ?? "sum",
                onchange: (e) => set({ barStat: e.currentTarget.value })
              },
              ($$renderer3) => {
                $$renderer3.option({ value: "sum" }, ($$renderer4) => {
                  $$renderer4.push(`Sum (as geom_col)`);
                });
                $$renderer3.option({ value: "mean" }, ($$renderer4) => {
                  $$renderer4.push(`Mean`);
                });
                $$renderer3.option({ value: "median" }, ($$renderer4) => {
                  $$renderer4.push(`Median`);
                });
              }
            );
            $$renderer2.push(`</div>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--> `);
          if (geom() === "bar" || geom() === "col") {
            $$renderer2.push("<!--[0-->");
            if (aes().fill && barsStack({ geom: geom(), barStat: p().barStat })) {
              $$renderer2.push("<!--[0-->");
              $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `barpos-${stringify(block.id)}`)} class="svelte-dmhdz7">Fill groups</label> `);
              $$renderer2.select(
                {
                  id: `barpos-${stringify(block.id)}`,
                  class: "select-field",
                  value: p().barPosition ?? "stack",
                  onchange: (e) => set({ barPosition: e.currentTarget.value })
                },
                ($$renderer3) => {
                  $$renderer3.option({ value: "stack" }, ($$renderer4) => {
                    $$renderer4.push(`Stacked`);
                  });
                  $$renderer3.option({ value: "dodge" }, ($$renderer4) => {
                    $$renderer4.push(`Side by side`);
                  });
                  $$renderer3.option({ value: "fill" }, ($$renderer4) => {
                    $$renderer4.push(`Stacked to 100%`);
                  });
                }
              );
              $$renderer2.push(`</div>`);
            } else {
              $$renderer2.push("<!--[-1-->");
            }
            $$renderer2.push(`<!--]--> `);
            if (!isNumeric(aes().x)) {
              $$renderer2.push("<!--[0-->");
              $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `barorder-${stringify(block.id)}`)} class="svelte-dmhdz7">Order of bars</label> `);
              $$renderer2.select(
                {
                  id: `barorder-${stringify(block.id)}`,
                  class: "select-field",
                  value: p().barOrder ?? "name",
                  onchange: (e) => set({ barOrder: e.currentTarget.value })
                },
                ($$renderer3) => {
                  $$renderer3.option({ value: "name" }, ($$renderer4) => {
                    $$renderer4.push(`By name`);
                  });
                  $$renderer3.option({ value: "height" }, ($$renderer4) => {
                    $$renderer4.push(`Highest first`);
                  });
                }
              );
              $$renderer2.push(`</div>`);
            } else {
              $$renderer2.push("<!--[-1-->");
            }
            $$renderer2.push(`<!--]-->`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]--> `);
          facetPicker($$renderer2);
          $$renderer2.push(`<!----> `);
          if (GEOM_AES[geom()].includes("y") || geom() === "bar") {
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
                $$renderer4.push(`Hidden (no legend)`);
              });
            }
          );
          $$renderer2.push(`</div> `);
          if (geom() === "point") {
            $$renderer2.push("<!--[0-->");
            $$renderer2.push(`<div class="checkbox-row sm:col-span-2 flex items-center"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `trend-${stringify(block.id)}`)}><input${attr("id", `trend-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().trendLine ?? false, true)}${attr("disabled", !isNumeric(aes().x) || !isNumeric(aes().y), true)}/> Trend line and Spearman correlation${escape_html(isNumeric(aes().x) && isNumeric(aes().y) ? "" : " (needs numeric X and Y)")}</label></div>`);
          } else {
            $$renderer2.push("<!--[-1-->");
          }
          $$renderer2.push(`<!--]-->`);
        }
        $$renderer2.push(`<!--]-->`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (meta().dataTable) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field sm:col-span-2 svelte-dmhdz7"><div class="flex items-center justify-between"><div class="name svelte-dmhdz7"><span class="label svelte-dmhdz7">Columns</span>`);
        HelpTip($$renderer2, {
          about: "Columns",
          text: "The Sample column is always shown. Sorting, filters, row selection and CSV export are on the table itself."
        });
        $$renderer2.push(`<!----></div> <div class="flex gap-3"><button type="button" class="col-link svelte-dmhdz7">All</button> <button type="button" class="col-link svelte-dmhdz7">None</button></div></div> `);
        if (customFields().length === 0) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<p class="hint svelte-dmhdz7">No dataset loaded — columns become available once data is imported.</p>`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`<div class="rank-grid svelte-dmhdz7"><!--[-->`);
          const each_array_6 = ensure_array_like(customFields());
          for (let $$index_6 = 0, $$length = each_array_6.length; $$index_6 < $$length; $$index_6++) {
            let f = each_array_6[$$index_6];
            const checked = showingAllCols() || tableCols().includes(f.key);
            $$renderer2.push(`<label${attr_class(`rank-chip ${stringify(checked ? "on" : "")}`, "svelte-dmhdz7")}${attr("for", `col-${stringify(block.id)}-${stringify(f.key)}`)}><input${attr("id", `col-${stringify(block.id)}-${stringify(f.key)}`)} type="checkbox"${attr("checked", checked, true)} class="svelte-dmhdz7"/> ${escape_html(f.label)}</label>`);
          }
          $$renderer2.push(`<!--]--></div>`);
        }
        $$renderer2.push(`<!--]--></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (meta().groupBy && usesGroup() && !(meta().abundance && analysis())) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field svelte-dmhdz7"><label${attr("for", `grp-${stringify(block.id)}`)} class="svelte-dmhdz7">Group / color by</label> `);
        SearchSelect($$renderer2, {
          id: `grp-${stringify(block.id)}`,
          value: p().groupBy,
          onChange: (v) => set({ groupBy: v || null }),
          options: store2.metadataColumns,
          clearable: true,
          placeholder: "None (all samples)"
        });
        $$renderer2.push(`<!----></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (meta().rank && !analysis()) {
        $$renderer2.push("<!--[0-->");
        rankLevel($$renderer2);
      } else if (meta().rank && analysis() && analysis().ranks.length > 1) {
        $$renderer2.push("<!--[1-->");
        $$renderer2.push(`<div class="field svelte-dmhdz7"><div class="name svelte-dmhdz7"><label${attr("for", `rank-${stringify(block.id)}`)} class="svelte-dmhdz7">Rank level</label>`);
        HelpTip($$renderer2, {
          about: "Rank level",
          text: "The ranks of the analysis. Add more under Ranks in its settings."
        });
        $$renderer2.push(`<!----></div> `);
        $$renderer2.select(
          {
            id: `rank-${stringify(block.id)}`,
            class: "select-field",
            value: store2.blockInput(block).params.rankLevel ?? "",
            onchange: (e) => set({ rankLevel: e.currentTarget.value })
          },
          ($$renderer3) => {
            $$renderer3.push(`<!--[-->`);
            const each_array_7 = ensure_array_like(analysis().ranks);
            for (let $$index_7 = 0, $$length = each_array_7.length; $$index_7 < $$length; $$index_7++) {
              let rank = each_array_7[$$index_7];
              $$renderer3.option({ value: rank }, ($$renderer4) => {
                $$renderer4.push(`${escape_html(rank || "OTU / ASV")}`);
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
      if (analysis()?.kind === "compare" && analysis().distances.length > 1) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field svelte-dmhdz7"><div class="name svelte-dmhdz7"><label${attr("for", `dist-${stringify(block.id)}`)} class="svelte-dmhdz7">Distance</label>`);
        HelpTip($$renderer2, {
          about: "Distance",
          text: "The distances of the analysis. Add more under Distances in its settings."
        });
        $$renderer2.push(`<!----></div> `);
        $$renderer2.select(
          {
            id: `dist-${stringify(block.id)}`,
            class: "select-field",
            value: store2.blockInput(block).params.distanceMetric,
            onchange: (e) => set({ distanceMetric: e.currentTarget.value })
          },
          ($$renderer3) => {
            $$renderer3.push(`<!--[-->`);
            const each_array_8 = ensure_array_like(analysis().distances);
            for (let $$index_8 = 0, $$length = each_array_8.length; $$index_8 < $$length; $$index_8++) {
              let d = each_array_8[$$index_8];
              $$renderer3.option({ value: d }, ($$renderer4) => {
                $$renderer4.push(`${escape_html(DISTANCE_LABELS[d])}`);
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
      if (meta().distance) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field svelte-dmhdz7"><div class="name svelte-dmhdz7"><label${attr("for", `betaview-${stringify(block.id)}`)} class="svelte-dmhdz7">View</label>`);
        if (betaView() === "drivers") {
          $$renderer2.push("<!--[0-->");
          HelpTip($$renderer2, {
            about: "View",
            text: "The PERMANOVA table tests every metadata variable, so there is no grouping variable to pick."
          });
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></div> `);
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
        if (betaView() === "all" || betaView() === "ordination") {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<div class="checkbox-row sm:col-span-2 flex items-center"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `ellipse-${stringify(block.id)}`)}><input${attr("id", `ellipse-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().ellipses ?? false, true)}${attr("disabled", !p().groupBy, true)}/> Draw 95% ellipses around groups${escape_html(p().groupBy ? "" : " (pick a “Group / color by” first)")}</label></div>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--> `);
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
        $$renderer2.push(`<!----></div> <div class="checkbox-row sm:col-span-2 flex flex-wrap gap-x-6 gap-y-2"><label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `violin-${stringify(block.id)}`)}><input${attr("id", `violin-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().showViolin ?? false, true)}/> Overlay violin plot</label> <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `log-${stringify(block.id)}`)}><input${attr("id", `log-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().logScale ?? false, true)}/> Log10 y-axis</label> <label class="flex items-center gap-2 cursor-pointer text-xs text-on-surface-variant svelte-dmhdz7"${attr("for", `absent-${stringify(block.id)}`)}><input${attr("id", `absent-${stringify(block.id)}`)} type="checkbox"${attr("checked", p().excludeAbsent ?? false, true)}/> Exclude absent taxa</label></div>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (meta().metrics) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<div class="field svelte-dmhdz7"><div class="name svelte-dmhdz7"><label${attr("for", `metric-${stringify(block.id)}`)} class="svelte-dmhdz7">Metric</label>`);
        if (!isRawCounts()) {
          $$renderer2.push("<!--[0-->");
          HelpTip($$renderer2, {
            about: "Metric",
            text: "Chao1 needs read counts and is not available for relative abundances. Shannon and Simpson are calculated from proportions."
          });
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--></div> `);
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
      $$renderer2.push(`<!--]-->`);
    }
    $$renderer2.push(`<!--]--> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function PlotBlockView($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { block, store: store2, showParams } = $$props;
    const meta = derived(() => PLOT_META[block.plotType]);
    const inputKey = derived(() => store2.isAutoApply(block) ? store2.blockInputKey(block) : store2.appliedInputs[block.id] ?? store2.blockInputKey(block));
    const input = derived(() => JSON.parse(inputKey()));
    const params = derived(() => input().params);
    setPlotDisplayCtx(() => ({
      legendPos: params().legendPos,
      modebarPos: params().modebarPos,
      style: params().style
    }));
    const awaitingRender = derived(() => store2.blockAwaitingRender(block));
    const viewKey = derived(() => JSON.stringify({
      sampleFilter: input().sampleFilter,
      taxonFilter: input().taxonFilter,
      rankLevel: meta().rank ? params().rankLevel ?? null : null
    }));
    const viewSpec = derived(() => JSON.parse(viewKey()));
    const view = derived(() => store2.phyloseqData ? deriveSampleView(store2.phyloseqData, viewSpec()) : null);
    const facetKey = derived(() => JSON.stringify(params().facetBy ?? []));
    const facetBy = derived(() => JSON.parse(facetKey()));
    const isRawCounts = derived(() => store2.isRawCounts);
    const statRequests = derived(() => store2.getAnalysis(block.params.analysis)?.kind === "compare" ? blockStatRequests(input(), isRawCounts()) : null);
    const notRun = derived(() => {
      void store2.statsVersion;
      return !!statRequests() && !statRequests().every((r) => compute.has(r));
    });
    let permanovaBusy = false;
    let barplotResult = null;
    let barplotComputing = false;
    let focusOptions = [];
    const analysis = derived(() => ANALYSIS_KIND[block.plotType] ? store2.getAnalysis(block.params.analysis) : null);
    const analysisText = derived(() => analysis()?.kind === "taxa" ? store2.describeAnalysis(analysis()) : analysis()?.kind === "alpha" ? describeAlpha(params(), input().sampleFilter, input().taxonFilter, isRawCounts()) : describeSettings(params(), input().sampleFilter, input().taxonFilter));
    const subtitle = derived(() => (() => {
      const parts = [];
      if (analysis()) {
        if (meta().abundance) parts.push(params().rankLevel || "OTU / ASV", ...params().taxon ? [params().taxon] : [], ...params().logScale ? ["log10"] : []);
        if (meta().groupBy && params().groupBy) parts.push(`grouped by ${params().groupBy}`);
        if (facetBy().length) parts.push(`split by ${facetBy().join(" and ")}`);
        if (params().betaView && params().betaView !== "all") parts.push(BETA_VIEW_LABELS[params().betaView]);
        return parts.join(" · ");
      }
      if (meta().rank && params().rankLevel) parts.push(params().rankLevel);
      if (block.plotType === "sequencing-depth" && params().readsColumn) parts.push(`reads from ${params().readsColumn}`);
      if (meta().chartStyle && params().chartStyle === "box") parts.push("box plot");
      if (meta().abundance && params().taxon) parts.push(params().taxon);
      if (meta().abundance && params().logScale) parts.push("log10");
      if (meta().groupBy && params().groupBy) parts.push(`grouped by ${params().groupBy}`);
      if ((meta().facet || meta().custom) && facetBy().length) parts.push(`split by ${facetBy().map((k) => k === COMBINED_LABEL && params().combine ? combinedNames(params().combine).label : k).join(" and ")}`);
      if (input().sampleFilter) parts.push(`samples: ${input().sampleFilter.name}`);
      if (input().taxonFilter) parts.push(`taxa: ${input().taxonFilter.name}`);
      return parts.join(" · ");
    })());
    const notReady = derived(() => block.plotType === "differential-abundance" ? !store2.daRun(store2.taxaAnalysis(block)) : awaitingRender() || (block.plotType === "taxonomic-barplot" ? barplotComputing : permanovaBusy));
    function stopButton($$renderer3) {
      $$renderer3.push(`<button class="text-[11px] px-2 py-0.5 rounded border border-outline-variant/40 hover:text-primary">Stop</button>`);
    }
    $$renderer2.push(`<div${attr("data-not-ready", notReady() || void 0)}><div class="flex items-start justify-between mb-1"><div class="flex items-center gap-2"><span class="material-symbols-outlined text-tertiary text-base svelte-tuigo7" style="font-variation-settings:'FILL' 1">${escape_html(meta().icon)}</span> <h3 class="text-base font-headline font-bold text-on-surface svelte-tuigo7">${escape_html(meta().label)}</h3></div> <div class="flex items-center gap-3">`);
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
    if (analysis()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button type="button" class="analysis-line text-[11px] svelte-tuigo7" data-testid="analysis-line" title="Open the settings of this analysis"><strong>Analysis:</strong> `);
      if (analysis().name.trim()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`${escape_html(analysis().name.trim())} (${escape_html(analysisText())})`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`${escape_html(analysisText())}`);
      }
      $$renderer2.push(`<!--]--></button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (subtitle()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="block-subtitle text-[11px] text-on-surface-variant italic svelte-tuigo7">${escape_html(subtitle())}</p>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<div class="block-subtitle"></div>`);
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
      $$renderer2.push(`<div class="flex flex-col items-center justify-center gap-3 p-10 text-center"><span class="material-symbols-outlined text-tertiary/70" style="font-size:34px">bolt</span> <p class="text-sm text-on-surface-variant max-w-xs svelte-tuigo7">`);
      if (meta().screen) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`Tests every metadata variable. With many variables and samples this takes minutes; it runs in the background.`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`Auto-render is off `);
        if (store2.isLargeDataset) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`for this large dataset (${escape_html(store2.phyloseqData?.nSamples)} samples × ${escape_html(store2.phyloseqData?.nTaxa)} taxa)`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`for this plot type`);
        }
        $$renderer2.push(`<!--]-->.`);
      }
      $$renderer2.push(`<!--]--></p> <button class="btn-primary text-xs py-1.5 px-4 flex items-center gap-1.5"><span class="material-symbols-outlined text-sm">play_arrow</span>${escape_html(meta().screen ? "Run screen" : "Render plot")}</button> <p class="text-[10px] text-on-surface-variant/60">Enable “Auto-apply changes” in the params panel to render live.</p></div>`);
    } else if (block.plotType === "taxonomic-barplot") {
      $$renderer2.push("<!--[1-->");
      if (view() && barplotResult) ;
      else if (!store2.phyloseqData) {
        $$renderer2.push("<!--[2-->");
        $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No data loaded.</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No samples match the current filters.</p>`);
      }
      $$renderer2.push(`<!--]-->`);
    } else if (block.plotType === "differential-abundance") {
      $$renderer2.push("<!--[2-->");
      if (analysis()?.kind === "taxa") {
        $$renderer2.push("<!--[0-->");
        DifferentialAbundanceModule($$renderer2, { analysis: analysis(), topN: block.params.topN ?? 20, store: store2 });
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else if (!view()) {
      $$renderer2.push("<!--[3-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No data loaded.</p>`);
    } else if (view().nSamples === 0) {
      $$renderer2.push("<!--[4-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm p-4 text-center italic svelte-tuigo7">No samples match the current filters.</p>`);
    } else if (notRun() && analysis()) {
      $$renderer2.push("<!--[5-->");
      $$renderer2.push(`<div class="flex flex-col items-center gap-2 p-10 text-center text-sm text-on-surface-variant svelte-tuigo7" data-testid="not-run">`);
      if (store2.analysisIsRunning(analysis().id)) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="flex items-center gap-2"><span class="material-symbols-outlined animate-spin text-tertiary svelte-tuigo7">progress_activity</span>This analysis is running.</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`This analysis has not been run yet.`);
      }
      $$renderer2.push(`<!--]--> <button type="button" class="open-analysis svelte-tuigo7">Open in Analyses</button></div>`);
    } else {
      $$renderer2.push("<!--[8-->");
      $$renderer2.push(`<div class="slow-only flex items-center justify-center gap-2 p-10 text-on-surface-variant text-sm svelte-tuigo7"><span class="material-symbols-outlined animate-spin text-tertiary svelte-tuigo7">progress_activity</span> ${escape_html(block.plotType === "beta-diversity" ? `Computing PCoA (${view().nSamples} samples)…` : "Computing…")} `);
      if (meta().screen) {
        $$renderer2.push("<!--[0-->");
        stopButton($$renderer2);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></div>`);
    }
    $$renderer2.push(`<!--]--></div>`);
  });
}
function ReportCanvas($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { store: store2 } = $$props;
    let openParams = {};
    function isWide(b) {
      if (b.kind !== "plot" || (b.params.facetBy?.length ?? 0) > 0) return true;
      if (b.plotType === "beta-diversity") return ["all", "drivers", "simper"].includes(b.params.betaView ?? "all");
      return [
        "taxonomic-barplot",
        "differential-abundance",
        "variable-screen",
        "data-table"
      ].includes(b.plotType);
    }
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
        $$renderer2.push(`<div${attr("id", `block-${stringify(block.id)}`)}${attr("data-kind", block.kind)}${attr("data-wide", isWide(block) || void 0)} class="block-row group/block relative scroll-mt-24"><div class="block-toolbar absolute -top-3 right-0 z-20 flex items-center gap-1 opacity-0 group-hover/block:opacity-100 transition-opacity"><button${attr("disabled", i === 0, true)} class="toolbar-btn" title="Move up" aria-label="Move up"><span class="material-symbols-outlined" style="font-size:16px">arrow_upward</span></button> <button${attr("disabled", i === store2.blocks.length - 1, true)} class="toolbar-btn" title="Move down" aria-label="Move down"><span class="material-symbols-outlined" style="font-size:16px">arrow_downward</span></button> `);
        if (block.kind === "plot") {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<button${attr_class(`toolbar-btn ${stringify(openParams[block.id] ? "!text-primary !border-primary" : "")}`)} title="Parameters" aria-label="Parameters"><span class="material-symbols-outlined" style="font-size:16px">tune</span></button>`);
        } else {
          $$renderer2.push("<!--[-1-->");
        }
        $$renderer2.push(`<!--]--> <button class="toolbar-btn" title="Duplicate block" aria-label="Duplicate block"><span class="material-symbols-outlined" style="font-size:15px">content_copy</span></button> <button class="toolbar-btn hover:!text-error hover:!border-error" title="Remove block" aria-label="Remove block"><span class="material-symbols-outlined" style="font-size:16px">close</span></button></div> `);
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
function SettingRow($$renderer, $$props) {
  let { label, for: control, help, children } = $$props;
  $$renderer.push(`<div class="row svelte-1js2zqm"${attr("data-setting", label)}><div class="name svelte-1js2zqm">`);
  if (control) {
    $$renderer.push("<!--[0-->");
    $$renderer.push(`<label${attr("for", control)}>${escape_html(label)}</label>`);
  } else {
    $$renderer.push("<!--[-1-->");
    $$renderer.push(`<span>${escape_html(label)}</span>`);
  }
  $$renderer.push(`<!--]--> `);
  if (help) {
    $$renderer.push("<!--[0-->");
    HelpTip($$renderer, { text: help, about: label });
  } else {
    $$renderer.push("<!--[-1-->");
  }
  $$renderer.push(`<!--]--></div> <div class="control svelte-1js2zqm">`);
  children($$renderer);
  $$renderer.push(`<!----></div></div>`);
}
function AnalysisEditor($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { analysis: a, store: store2 } = $$props;
    const set = (changes) => store2.updateAnalysis(a.id, changes);
    function setRanks(picked) {
      const ranks = ["", ...store2.taxonomyRanks].filter((r) => picked.includes(r));
      if (ranks.length > 0 || a.kind === "taxa") set({ ranks });
    }
    const normChoices = derived(() => a.kind === "compare" ? distanceNormalizations(a.distances.includes("braycurtis") ? "braycurtis" : a.distances[0], store2.isRawCounts) : a.kind === "alpha" ? alphaNormalizations(store2.isRawCounts) : []);
    const normValue = derived(() => a.kind === "taxa" ? "none" : validNormalization(normChoices(), a.normalization));
    const tested = derived(() => a.kind === "taxa" ? a.variable : null);
    const screened = derived(() => store2.analysisBlocks(a.id).some((b) => b.plotType === "variable-screen"));
    const PREVALENCE_HELP = "Skips taxa found in fewer samples. 10% is common; rare taxa add tests but little information.";
    const distanceHelp = derived(() => a.kind !== "compare" ? "" : a.distances.length > 1 ? `${a.distances.map((d) => DISTANCE_HINTS[d]).join(" ")} Each distance is calculated separately. A block shows one of them; pick it under “Distance” in the parameters of the block.` : `${DISTANCE_HINTS[a.distances[0]]} ${normChoices().length > 1 ? "" : a.distances[0] === "aitchison" ? "Includes its own normalization (CLR)." : store2.isRawCounts ? "Samples are rarefied, so that sequencing depth does not decide what is present." : "Uses relative abundances."}`);
    const DISTANCE_KEYS = Object.keys(DISTANCE_LABELS);
    function setDistances(picked) {
      const distances = DISTANCE_KEYS.filter((d) => picked.includes(d));
      if (distances.length > 0) set({ distances });
    }
    function prevalence($$renderer3, value) {
      SettingRow($$renderer3, {
        label: "Minimum prevalence (%)",
        for: `an-prev-${stringify(a.id)}`,
        help: PREVALENCE_HELP,
        children: ($$renderer4) => {
          $$renderer4.push(`<input${attr("id", `an-prev-${stringify(a.id)}`)} type="number" min="0" max="100" class="select-field"${attr("value", value)}/>`);
        }
      });
    }
    $$renderer2.push(`<div class="settings svelte-x1dfqv">`);
    if (a.kind === "taxa") {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Variable to test",
        for: `an-var-${stringify(a.id)}`,
        help: "Numeric variables are tested for a trend (Spearman correlation or regression), all others by comparing groups (Wilcoxon rank-sum for 2 groups, Kruskal-Wallis for more).",
        children: ($$renderer3) => {
          SearchSelect($$renderer3, {
            id: `an-var-${stringify(a.id)}`,
            value: a.variable,
            onChange: (v) => set({ variable: v || null }),
            options: store2.metadataColumns,
            clearable: true,
            placeholder: "Pick a variable"
          });
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    SettingRow($$renderer2, {
      label: "Samples",
      for: `an-sf-${stringify(a.id)}`,
      help: "To use only some samples, create a sample filter first. It then appears in this list.",
      children: ($$renderer3) => {
        $$renderer3.select(
          {
            id: `an-sf-${stringify(a.id)}`,
            class: "select-field",
            value: a.sampleFilter ?? "",
            onchange: (e) => set({ sampleFilter: e.currentTarget.value || null })
          },
          ($$renderer4) => {
            $$renderer4.option({ value: "" }, ($$renderer5) => {
              $$renderer5.push(`All samples`);
            });
            $$renderer4.push(`<!--[-->`);
            const each_array = ensure_array_like(store2.sampleFilters);
            for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
              let f = each_array[$$index];
              $$renderer4.option({ value: f.id }, ($$renderer5) => {
                $$renderer5.push(`${escape_html(f.name)}`);
              });
            }
            $$renderer4.push(`<!--]-->`);
          }
        );
        $$renderer3.push(` <button type="button" class="link svelte-x1dfqv">Edit filters</button>`);
      }
    });
    $$renderer2.push(`<!----> `);
    if (store2.taxonFilters.length > 0) {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Taxa",
        for: `an-tf-${stringify(a.id)}`,
        children: ($$renderer3) => {
          $$renderer3.select(
            {
              id: `an-tf-${stringify(a.id)}`,
              class: "select-field",
              value: a.taxonFilter ?? "",
              onchange: (e) => set({ taxonFilter: e.currentTarget.value || null })
            },
            ($$renderer4) => {
              $$renderer4.option({ value: "" }, ($$renderer5) => {
                $$renderer5.push(`All taxa`);
              });
              $$renderer4.push(`<!--[-->`);
              const each_array_1 = ensure_array_like(store2.taxonFilters);
              for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
                let f = each_array_1[$$index_1];
                $$renderer4.option({ value: f.id }, ($$renderer5) => {
                  $$renderer5.push(`${escape_html(f.name)}`);
                });
              }
              $$renderer4.push(`<!--]-->`);
            }
          );
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    SettingRow($$renderer2, {
      label: "Ranks",
      help: a.kind === "taxa" ? "Each rank is tested separately." : "Each rank is calculated separately. A block shows one of them; with several, pick it under “Rank level” in the parameters of the block.",
      children: ($$renderer3) => {
        TaxonMultiSelect($$renderer3, {
          noun: "ranks",
          options: ["", ...store2.taxonomyRanks],
          labels: { "": "OTU / ASV" },
          selected: a.ranks,
          onChange: setRanks,
          placeholder: "Pick at least one rank"
        });
      }
    });
    $$renderer2.push(`<!----> `);
    if (a.kind === "taxa") {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Methods",
        help: "With several methods, the table counts how many find each taxon significant (consensus). CLR = centred log-ratio transformation. q-values are Benjamini-Hochberg FDR.",
        children: ($$renderer3) => {
          TaxonMultiSelect($$renderer3, {
            noun: "methods",
            options: DA_METHOD_KEYS,
            labels: Object.fromEntries(DA_METHOD_KEYS.map((m) => [m, DA_METHODS[m].label])),
            selected: a.methods,
            onChange: (v) => set({ methods: v }),
            placeholder: "Pick at least one method"
          });
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (a.kind === "compare") {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Distances",
        help: distanceHelp(),
        children: ($$renderer3) => {
          TaxonMultiSelect($$renderer3, {
            noun: "distances",
            options: DISTANCE_KEYS,
            labels: DISTANCE_LABELS,
            selected: a.distances,
            onChange: setDistances,
            placeholder: "Pick at least one distance"
          });
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (normChoices().length > 1) {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Normalization",
        for: `an-norm-${stringify(a.id)}`,
        help: a.kind === "alpha" ? ALPHA_NORMALIZATION_EFFECTS[normValue()] : a.kind === "compare" && a.distances.length > 1 ? "For Bray-Curtis. Jaccard always uses rarefied samples, Aitchison its own normalization (CLR)." : void 0,
        children: ($$renderer3) => {
          $$renderer3.select(
            {
              id: `an-norm-${stringify(a.id)}`,
              class: "select-field",
              value: normValue(),
              onchange: (e) => set({ normalization: e.currentTarget.value })
            },
            ($$renderer4) => {
              $$renderer4.push(`<!--[-->`);
              const each_array_2 = ensure_array_like(normChoices());
              for (let $$index_2 = 0, $$length = each_array_2.length; $$index_2 < $$length; $$index_2++) {
                let key = each_array_2[$$index_2];
                $$renderer4.option({ value: key }, ($$renderer5) => {
                  $$renderer5.push(`${escape_html(NORMALIZATION_LABELS[key])}`);
                });
              }
              $$renderer4.push(`<!--]-->`);
            }
          );
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (a.kind !== "alpha") {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Adjust for",
        help: "Covariates. Accounts for other variables, e.g. age, BMI or batch. Numeric ones count as a steady trend. Samples without a value for them are left out.",
        children: ($$renderer3) => {
          TaxonMultiSelect($$renderer3, {
            noun: "variables",
            options: store2.metadataColumns.filter((c) => c !== tested()),
            selected: a.covariates.filter((c) => c !== tested()),
            onChange: (v) => set({ covariates: v }),
            placeholder: "Nothing"
          });
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (a.kind === "compare" && a.covariates.length > 0) {
      $$renderer2.push("<!--[0-->");
      SettingRow($$renderer2, {
        label: "Adjust the PCoA too",
        for: `an-pcoa-${stringify(a.id)}`,
        help: "Partial dbRDA. Also removes the effect of these variables from the PCoA. Signals that overlap with them get weaker too. SIMPER and the distance heatmap are never adjusted.",
        children: ($$renderer3) => {
          $$renderer3.push(`<input${attr("id", `an-pcoa-${stringify(a.id)}`)} type="checkbox"${attr("checked", a.adjustPcoa, true)}/>`);
        }
      });
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (a.kind === "taxa") {
      $$renderer2.push("<!--[0-->");
      prevalence($$renderer2, a.minPrevalence);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (a.kind === "compare" && screened()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<h3 class="svelte-x1dfqv">Variable Screen only</h3> `);
      SettingRow($$renderer2, {
        label: "Test for single taxa",
        for: `an-method-${stringify(a.id)}`,
        help: "Used to count how many taxa are associated with each variable.",
        children: ($$renderer3) => {
          $$renderer3.select(
            {
              id: `an-method-${stringify(a.id)}`,
              class: "select-field",
              value: a.screenMethod,
              onchange: (e) => set({ screenMethod: e.currentTarget.value })
            },
            ($$renderer4) => {
              $$renderer4.push(`<!--[-->`);
              const each_array_3 = ensure_array_like(DA_METHOD_KEYS);
              for (let $$index_3 = 0, $$length = each_array_3.length; $$index_3 < $$length; $$index_3++) {
                let m = each_array_3[$$index_3];
                $$renderer4.option({ value: m }, ($$renderer5) => {
                  $$renderer5.push(`${escape_html(DA_METHODS[m].label)}`);
                });
              }
              $$renderer4.push(`<!--]-->`);
            }
          );
        }
      });
      $$renderer2.push(`<!----> `);
      prevalence($$renderer2, a.minPrevalence);
      $$renderer2.push(`<!----> `);
      SettingRow($$renderer2, {
        label: "Samples to keep (%)",
        for: `an-complete-${stringify(a.id)}`,
        help: "For the independent variables (forward selection with dbRDA), which only use samples without gaps. Variables that would cost too many samples are left out and listed.",
        children: ($$renderer3) => {
          $$renderer3.push(`<input${attr("id", `an-complete-${stringify(a.id)}`)} type="number" min="10" max="100" class="select-field"${attr("value", a.minComplete)}/>`);
        }
      });
      $$renderer2.push(`<!---->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    SettingRow($$renderer2, {
      label: "Name",
      for: `an-name-${stringify(a.id)}`,
      help: "Optional. Without one, the analysis is described by its settings.",
      children: ($$renderer3) => {
        $$renderer3.push(`<input${attr("id", `an-name-${stringify(a.id)}`)} class="select-field"${attr("value", a.name)} placeholder="Optional"/>`);
      }
    });
    $$renderer2.push(`<!----></div>`);
  });
}
function AnalysisPage($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let { store: store2 } = $$props;
    const KINDS = [
      {
        kind: "compare",
        title: "Beta diversity",
        blocks: "Beta Diversity or Variable Screen",
        terms: "Multivariate association analysis: which metadata variables explain differences in community composition. PCoA, PERMANOVA, PERMDISP, SIMPER and dbRDA."
      },
      {
        kind: "taxa",
        title: "Differential abundance",
        blocks: "Differential Abundance or Abundance Plot",
        terms: "Each taxon is tested against one variable: Wilcoxon, Kruskal-Wallis, Spearman or regression, with FDR correction."
      },
      {
        kind: "alpha",
        title: "Alpha diversity",
        blocks: "Alpha Diversity",
        terms: "Diversity within each sample: Shannon, Gini-Simpson, observed richness and Chao1."
      }
    ];
    const selected = derived(() => store2.getAnalysis(analysisView.selected) ?? store2.analyses[0] ?? null);
    const blocks = derived(() => selected() ? store2.analysisBlocks(selected().id) : []);
    const outdated = derived(() => blocks().filter((b) => store2.blockIsDirty(b)));
    const missing = derived(() => selected() ? store2.analysisMissing(selected()) : []);
    const task = derived(() => store2.tasks.find((t) => t.analysisId === selected()?.id) ?? null);
    const blockName = (b) => b.plotType === "beta-diversity" && b.params.betaView && b.params.betaView !== "all" ? BETA_VIEW_LABELS[b.params.betaView] : PLOT_META[b.plotType].label;
    $$renderer2.push(`<div class="page svelte-196617x" data-testid="analyses"><nav class="list custom-scrollbar svelte-196617x" aria-label="Analyses"><!--[-->`);
    const each_array = ensure_array_like(KINDS);
    for (let $$index_1 = 0, $$length = each_array.length; $$index_1 < $$length; $$index_1++) {
      let { kind, title, blocks: blocks2, terms } = each_array[$$index_1];
      $$renderer2.push(`<section><div class="flex items-center justify-between"><h2 class="svelte-196617x">${escape_html(title)} `);
      HelpTip($$renderer2, { about: title, text: `${terms} Used by ${blocks2} blocks.` });
      $$renderer2.push(`<!----></h2> <button type="button" class="link svelte-196617x"${attr("aria-label", `New analysis: ${stringify(title)}`)}>+ New</button></div> `);
      const each_array_1 = ensure_array_like(store2.analysesOf(kind));
      if (each_array_1.length !== 0) {
        $$renderer2.push("<!--[-->");
        for (let i = 0, $$length2 = each_array_1.length; i < $$length2; i++) {
          let a = each_array_1[i];
          const n = store2.analysisBlocks(a.id).length;
          $$renderer2.push(`<button type="button"${attr_class("item svelte-196617x", void 0, { "on": a.id === selected()?.id })}${attr("aria-current", a.id === selected()?.id || void 0)}><strong class="svelte-196617x">${escape_html(i + 1)}. ${escape_html(store2.analysisLabel(a))}</strong> <span class="small svelte-196617x">${escape_html(n === 0 ? "Not in the report" : `Shown in ${n} ${n === 1 ? "block" : "blocks"}`)}${escape_html(store2.analysisIsRunning(a.id) ? " · running" : "")}</span></button>`);
        }
      } else {
        $$renderer2.push("<!--[!-->");
        $$renderer2.push(`<p class="small italic mt-2 svelte-196617x">None yet.</p>`);
      }
      $$renderer2.push(`<!--]--></section>`);
    }
    $$renderer2.push(`<!--]--></nav> <div class="detail custom-scrollbar svelte-196617x"><div class="inner svelte-196617x"><button type="button" class="link back svelte-196617x"><span class="material-symbols-outlined" style="font-size:16px">arrow_back</span>Back to report</button> `);
    if (selected()) {
      $$renderer2.push("<!--[0-->");
      const a = selected();
      $$renderer2.push(`<header class="head svelte-196617x"><div class="min-w-0 svelte-196617x"><h1 class="svelte-196617x">${escape_html(store2.analysisLabel(a))}</h1> `);
      if (a.name.trim()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="text-sm">${escape_html(store2.describeAnalysis(a))}</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></div> <div class="actions svelte-196617x">`);
      if (outdated().length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<button type="button" class="btn-primary text-xs py-1.5 px-4">Update ${escape_html(outdated().length)} ${escape_html(outdated().length === 1 ? "block" : "blocks")}</button>`);
      } else if (a.kind === "alpha" && blocks().length > 0) {
        $$renderer2.push("<!--[1-->");
        $$renderer2.push(`<span class="small svelte-196617x" data-testid="run-status">Blocks are up to date</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (a.kind === "compare" && blocks().length > 0) {
        $$renderer2.push("<!--[0-->");
        if (task()) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<button type="button" class="link svelte-196617x">Stop</button>`);
        } else if (missing().length > 0) {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`<button type="button" class="btn-primary text-xs py-1.5 px-4">Run statistics</button>`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`<span class="small svelte-196617x" data-testid="run-status">Results are up to date</span>`);
        }
        $$renderer2.push(`<!--]-->`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (a.kind === "taxa" && store2.canRunDifferentialAbundance(a)) {
        $$renderer2.push("<!--[0-->");
        if (store2.analysisIsRunning(a.id)) {
          $$renderer2.push("<!--[0-->");
          $$renderer2.push(`<span class="small svelte-196617x" data-testid="run-status">Running…</span>`);
        } else if (!store2.daRun(a) || store2.daIsStale(a)) {
          $$renderer2.push("<!--[1-->");
          $$renderer2.push(`<button type="button" class="btn-primary text-xs py-1.5 px-4">${escape_html(store2.daRun(a) ? "Re-run statistics" : "Run statistics")}</button>`);
        } else {
          $$renderer2.push("<!--[-1-->");
          $$renderer2.push(`<span class="small svelte-196617x" data-testid="run-status">Results are up to date</span>`);
        }
        $$renderer2.push(`<!--]-->`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> <button type="button" class="link svelte-196617x">Copy</button> <button type="button" class="link svelte-196617x"${attr("disabled", blocks().length > 0, true)}${attr("title", blocks().length > 0 ? "Still shown in the report" : "Delete this analysis")}>Delete</button></div></header> `);
      if (a.kind === "compare" && task()) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="progress svelte-196617x" data-testid="run-progress"><span class="material-symbols-outlined animate-spin" style="font-size:16px">progress_activity</span> Step ${escape_html(task().done + 1)} of ${escape_html(task().total)} · ${escape_html(task().label)}</p>`);
      } else if (a.kind === "compare" && missing().length > 0 && blocks().length > 0) {
        $$renderer2.push("<!--[1-->");
        $$renderer2.push(`<p class="used svelte-196617x" data-testid="run-todo">Not calculated yet: ${escape_html(missing().length)} of ${escape_html(store2.analysisRequests(a).length)} statistics (every block at every rank and distance).</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> `);
      if (store2.runErrors[a.id]) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<p class="used svelte-196617x">Could not be calculated: ${escape_html(store2.runErrors[a.id])}</p>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--> <p class="used svelte-196617x">`);
      if (blocks().length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`Changes apply to: <!--[-->`);
        const each_array_2 = ensure_array_like(blocks());
        for (let i = 0, $$length = each_array_2.length; i < $$length; i++) {
          let b = each_array_2[i];
          $$renderer2.push(`<!---->${escape_html(i > 0 ? ", " : "")}<button type="button" class="link svelte-196617x">${escape_html(blockName(b))}</button>`);
        }
        $$renderer2.push(`<!--]-->`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`Not in the report yet. Pick it under “Analysis” in the parameters of a ${escape_html(KINDS.find((k) => k.kind === a.kind)?.blocks)} block.`);
      }
      $$renderer2.push(`<!--]--></p> <!---->`);
      {
        AnalysisEditor($$renderer2, { analysis: a, store: store2 });
      }
      $$renderer2.push(`<!---->`);
    } else {
      $$renderer2.push("<!--[-1-->");
      $$renderer2.push(`<p class="text-sm mt-6">No analyses yet. Create one on the left, or add a Beta Diversity or Differential Abundance block to the report.</p>`);
    }
    $$renderer2.push(`<!--]--></div></div></div>`);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class PdfJob {
  status = "idle";
  done = 0;
  total = 0;
  current = "";
  failed = 0;
  token = 0;
  /** Resolves true when the report is ready, false when it was cancelled. */
  async run(store2, blocks) {
    const token = ++this.token;
    const data = store2.phyloseqData;
    const ids = blocks.map((b) => b.id);
    this.status = "computing";
    this.total = ids.length;
    this.done = this.failed = 0;
    const stopped = () => this.token !== token;
    for (const id of ids) {
      if (store2.phyloseqData !== data) this.cancel();
      if (stopped()) return false;
      const block = store2.blocks.find((b) => b.id === id);
      if (block?.kind === "plot") {
        this.current = PLOT_META[block.plotType].label;
        try {
          if (block.plotType !== "differential-abundance" && store2.blockAwaitingRender(block)) store2.applyBlock(id);
          const compare = store2.getAnalysis(block.params.analysis);
          if (compare?.kind === "compare") await store2.runAnalysis(compare);
          const a = store2.taxaAnalysis(block);
          if (a && !store2.blockIsRunning(id) && !store2.daRun(a)) await store2.runDifferentialAbundance(a);
          await this.settled(store2, id, stopped);
        } catch {
          if (!stopped()) this.failed++;
        }
      }
      if (stopped()) return false;
      this.done++;
    }
    this.status = "ready";
    return true;
  }
  /** Waits until a block has no request left; one result can lead to the next (ordination → SIMPER). */
  async settled(store2, id, stopped) {
    await tick();
    for (let idle = 0; idle < 3 && !stopped(); ) {
      await sleep(120);
      idle = store2.blockIsRunning(id) || compute.isBusyFor(id) ? 0 : idle + 1;
    }
  }
  /** Stop after the calculation that is running, or dismiss the finished job. */
  cancel() {
    this.token++;
    this.status = "idle";
  }
}
const pdfJob = new PdfJob();
function PdfProgress($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    if (pdfJob.status !== "idle") {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div class="pdf-progress no-print svelte-1yj3o1v" role="status">`);
      if (pdfJob.status === "computing") {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="material-symbols-outlined animate-spin svelte-1yj3o1v">progress_activity</span> <div class="text svelte-1yj3o1v"><strong>Preparing PDF: block ${escape_html(Math.min(pdfJob.done + 1, pdfJob.total))} of ${escape_html(pdfJob.total)}</strong> <span class="svelte-1yj3o1v">${escape_html(pdfJob.current)} · you can keep working</span> <progress${attr("value", pdfJob.done)}${attr("max", pdfJob.total)} class="svelte-1yj3o1v"></progress></div> <button type="button" class="btn-ghost text-xs">Cancel</button>`);
      } else {
        $$renderer2.push("<!--[-1-->");
        $$renderer2.push(`<span class="material-symbols-outlined svelte-1yj3o1v">task_alt</span> <div class="text svelte-1yj3o1v"><strong>PDF is ready to save</strong> <span class="svelte-1yj3o1v">${escape_html(pdfJob.failed ? `${pdfJob.failed} block${pdfJob.failed === 1 ? "" : "s"} could not be computed and will be left out` : "All blocks are computed")}</span></div> <button type="button" class="btn-primary text-xs py-1.5 px-3">Save PDF</button> <button type="button" class="btn-ghost text-xs">Close</button>`);
      }
      $$renderer2.push(`<!--]--></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]-->`);
  });
}
function _page($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    const showAnalyses = derived(() => analysisView.open && store.hasData);
    let activeBlockId = null;
    let exportDate = "";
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
    $$renderer2.push(`<div class="app-shell min-h-screen bg-surface flex flex-col"${attr("data-spacing", theme.print ? store.pdf.spacing : store.spacing)}><header class="no-print fixed top-0 w-full z-50 h-16 bg-surface flex justify-between items-center px-8 border-b border-outline-variant/30"><div class="flex items-center gap-8"><span class="text-xl font-bold tracking-tighter text-primary font-headline">bin<span class="text-tertiary">fire</span></span> <nav class="hidden md:flex items-center space-x-6 font-headline text-sm tracking-tight"><button type="button"${attr_class("nav-tab svelte-1uha8ag", void 0, { "on": !showAnalyses() })}${attr("aria-current", !showAnalyses() ? "page" : void 0)}>Report</button> `);
    if (store.hasData) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<button type="button"${attr_class("nav-tab svelte-1uha8ag", void 0, { "on": showAnalyses() })}${attr("aria-current", showAnalyses() ? "page" : void 0)} title="Statistics settings that plots share">Analyses <span class="text-[10px] font-mono">${escape_html(store.analyses.length)}</span></button> <span class="hidden xl:inline whitespace-nowrap text-on-surface-variant text-[11px] font-mono">${escape_html(store.fileName)}</span> <span class="hidden xl:inline whitespace-nowrap text-on-surface-variant text-[11px] font-mono">${escape_html(store.phyloseqData?.nSamples)} samples × ${escape_html(store.phyloseqData?.nTaxa)} taxa</span>`);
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
      $$renderer2.push(`<button${attr_class(`btn-secondary flex items-center gap-2 text-xs py-1.5 ${stringify("")}`)} title="Edit the dataset — set column types and rename metadata values for all plots"><span class="material-symbols-outlined text-sm">edit_note</span>Edit Data `);
      if (store.recodes.length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="text-[9px] font-mono">${escape_html(store.recodes.length)}</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></button> <button${attr_class(`btn-secondary flex items-center gap-2 text-xs py-1.5 ${stringify("")}`)}><span class="material-symbols-outlined text-sm">filter_alt</span>Filters `);
      if (store.sampleFilters.length + store.taxonFilters.length > 0) {
        $$renderer2.push("<!--[0-->");
        $$renderer2.push(`<span class="text-[9px] font-mono">${escape_html(store.sampleFilters.length + store.taxonFilters.length)}</span>`);
      } else {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]--></button> <label class="btn-secondary flex items-center gap-2 text-xs py-1.5 cursor-pointer" title="Load new data — a phyloseq .rds, an OTU .csv/.tsv, or a saved .binfire session — replacing the current one"><span class="material-symbols-outlined text-sm">upload_file</span>Load Data <input type="file" accept=".rds,.RDS,.csv,.tsv,.binfire,.zip" class="hidden"/></label> <button class="btn-secondary flex items-center gap-2 text-xs py-1.5" title="Save a .binfire file (dataset + report) to share with collaborators — they open it directly, no re-upload or WebR needed"><span class="material-symbols-outlined text-sm">download</span>Save</button> <button${attr("disabled", pdfJob.status === "computing", true)} class="btn-secondary flex items-center gap-2 text-xs py-1.5" title="Export the report as a PDF — choose paper, margins, layout and text sizes"><span class="material-symbols-outlined text-sm">picture_as_pdf</span>Export PDF</button> <button class="btn-ghost text-xs"><span class="material-symbols-outlined text-sm align-middle mr-1">close</span>Reset</button>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <div class="relative"><button class="btn-primary text-xs py-1.5 px-4"><span class="material-symbols-outlined text-sm align-middle mr-1">share</span>Share Config</button> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--></div> <button class="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-primary/10 transition-colors"${attr("title", theme.screen === "dark" ? "Light mode" : "Dark mode")}${attr("aria-label", theme.screen === "dark" ? "Switch to light mode" : "Switch to dark mode")}><span class="material-symbols-outlined" style="font-size:20px">${escape_html(theme.screen === "dark" ? "light_mode" : "dark_mode")}</span></button> <div class="w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center text-on-surface-variant text-xs font-mono">BF</div></div></header> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <aside${attr_class(`no-print fixed left-0 top-16 h-[calc(100vh-4rem-2rem)] w-60 z-40 bg-surface-container-low flex flex-col py-6 overflow-y-auto custom-scrollbar transition-transform duration-300 ${stringify("translate-x-0")}`)}><div class="px-5 mb-6"><div class="flex items-center gap-2.5"><div class="w-7 h-7 bg-primary/10 rounded flex items-center justify-center flex-shrink-0"><span class="material-symbols-outlined text-primary" style="font-size:14px">science</span></div> <div class="min-w-0 flex-grow"><div class="text-on-surface font-semibold text-[11px] leading-none">Metagenomics v1</div> <div class="text-[9px] text-primary/60 font-mono mt-0.5">${escape_html(store.webrReady ? "WASM Runtime: Active" : "WASM Runtime: Loading...")}</div></div> <button class="flex-shrink-0 w-6 h-6 rounded text-on-surface-variant/60 hover:text-primary hover:bg-primary/10 flex items-center justify-center transition-all" title="Hide sidebar" aria-label="Hide sidebar"><span class="material-symbols-outlined text-lg">left_panel_close</span></button></div></div> `);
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
      $$renderer2.push(`<!--]--></nav> <div class="px-5 mt-4"><button class="w-full bg-surface-container border border-outline-variant/30 text-on-surface-variant py-2 px-3 rounded text-[11px] hover:text-primary hover:border-primary/40 transition-all flex items-center justify-center gap-2"><span class="material-symbols-outlined text-sm">filter_alt</span> Manage Filters</button> <div class="flex items-center justify-between gap-2 mt-3 text-[11px] text-on-surface-variant" role="group" aria-label="Report spacing"><span title="Space in and between blocks; saved with the report">Spacing</span> <div class="flex rounded border border-outline-variant/30 overflow-hidden"><!--[-->`);
      const each_array_1 = ensure_array_like(["tight", "normal", "roomy"]);
      for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
        let s = each_array_1[$$index_1];
        $$renderer2.push(`<button type="button"${attr("aria-pressed", store.spacing === s)}${attr_class(`px-2 py-1 capitalize transition-colors ${stringify(store.spacing === s ? "bg-primary/15 text-primary font-semibold" : "hover:text-primary")}`)}>${escape_html(s)}</button>`);
      }
      $$renderer2.push(`<!--]--></div></div></div>`);
    }
    $$renderer2.push(`<!--]--> <div class="mt-auto px-5 space-y-1 pb-4 pt-4"><div class="text-[9px] uppercase tracking-widest text-on-surface-variant/40 mb-2">Best Practices</div> <div class="text-[10px] text-on-surface-variant leading-relaxed bg-surface-container p-3 italic border-l-2 border-tertiary">Set up an analysis once under Analyses, and let several plots show it. They then always use the
      same samples, rank and adjustment.</div></div></aside> `);
    if (store.hasData) {
      $$renderer2.push("<!--[0-->");
      {
        $$renderer2.push("<!--[-1-->");
      }
      $$renderer2.push(`<!--]-->`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    PdfProgress($$renderer2);
    $$renderer2.push(`<!----> `);
    {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> `);
    if (showAnalyses()) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<div${attr_class(`no-print fixed left-0 ${stringify("right-0")} top-16 bottom-8 z-[45] bg-surface-dim`)}>`);
      AnalysisPage($$renderer2, { store });
      $$renderer2.push(`<!----></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
    }
    $$renderer2.push(`<!--]--> <main${attr("inert", showAnalyses(), true)}${attr_class(`report-main ${stringify("ml-60")} ${stringify(!store.hasData || true ? "mr-0" : "mr-96")} pt-20 px-8 ${stringify(store.hasData ? "pb-[max(50vh,32rem)]" : "pb-14")} min-h-screen bg-surface-dim transition-all duration-300`)}><div class="max-w-5xl mx-auto"><header${attr_class(`flex justify-between items-end ${stringify(store.hasData ? "mb-4" : "mb-8")}`)}><div${attr_class(clsx(theme.print && !theme.print.title && !theme.print.details ? "hidden" : ""))}><span class="no-print text-[9px] font-mono text-tertiary uppercase tracking-[0.2em] mb-2 block">Metagenomics · Taxonomic Analysis</span> <h1 class="text-4xl font-headline font-bold text-on-surface leading-none tracking-tight">${escape_html(theme.print ? theme.print.title : "Report Builder")}</h1> `);
    if (store.hasData && store.phyloseqData && (theme.print?.details ?? true)) {
      $$renderer2.push("<!--[0-->");
      $$renderer2.push(`<p class="text-on-surface-variant text-sm mt-2">${escape_html(store.phyloseqData.nSamples)} samples · ${escape_html(store.phyloseqData.nTaxa)} taxa ·
            ${escape_html(store.phyloseqData.isRawCounts ? "raw counts" : "normalized values")}${escape_html(theme.print ? ` · ${exportDate}` : "")}</p>`);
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
      const each_array_2 = ensure_array_like([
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
          desc: "Each plot has its own look and grouping. Plots with statistics share them as an analysis."
        },
        {
          icon: "filter_alt",
          color: "text-secondary",
          title: "Saved Filters",
          desc: "Define named sample and taxon filters once, then apply them to any block on demand."
        }
      ]);
      for (let $$index_2 = 0, $$length = each_array_2.length; $$index_2 < $$length; $$index_2++) {
        let card = each_array_2[$$index_2];
        $$renderer2.push(`<div class="module-card"><span${attr_class(`material-symbols-outlined ${stringify(card.color)} mb-3 block`, "svelte-1uha8ag")}>${escape_html(card.icon)}</span> <h3 class="text-sm font-headline font-semibold text-on-surface mb-2">${escape_html(card.title)}</h3> <p class="text-[11px] text-on-surface-variant leading-relaxed">${escape_html(card.desc)}</p></div>`);
      }
      $$renderer2.push(`<!--]--></div> <div class="bg-surface-container p-5"><h3 class="text-[10px] uppercase tracking-widest text-on-surface-variant font-bold mb-3">CSV Format</h3> <div class="font-mono text-[10px] text-on-surface-variant bg-surface-container-lowest p-3 overflow-x-auto"><div class="text-primary/60 mb-1"># OTU table: taxa as rows, samples as columns</div> <div>taxon_id,sample_1,sample_2,sample_3</div> <div>Bacteroides;Phylum,412,318,502</div> <div>Firmicutes;Phylum,228,445,167</div> <div class="text-on-surface-variant/40">...</div></div> <p class="text-[10px] text-on-surface-variant mt-2">Taxonomy can be embedded in taxon IDs using semicolons (Kingdom;Phylum;Class;...).</p></div></div>`);
    } else {
      $$renderer2.push("<!--[-1-->");
      ReportCanvas($$renderer2, { store });
    }
    $$renderer2.push(`<!--]--></div></main> <footer class="no-print fixed bottom-0 w-full h-8 z-50 bg-surface border-t border-outline-variant/30 flex items-center justify-between px-6 font-mono text-[10px]"><div class="flex items-center gap-6"><div class="flex items-center gap-2"><span class="text-on-surface-variant/50">STATUS:</span> <span${attr_class(`${stringify(statusColor())} flex items-center gap-1.5`, "svelte-1uha8ag")}><span${attr_class(`w-1.5 h-1.5 rounded-full ${stringify(statusDotColor())} ${stringify(isProcessing() ? "animate-pulse" : "")}`, "svelte-1uha8ag")}></span> ${escape_html(store.statusMessage.toUpperCase())}</span></div> `);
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

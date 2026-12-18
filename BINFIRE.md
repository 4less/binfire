# Binfire Report Builder — Concept

## 1. Current state

The "report" today ([src/routes/+page.svelte](src/routes/+page.svelte)) is a fixed page with
three hardcoded sections — **Quality Check**, **Alpha Diversity**, **Beta Diversity** —
driven by [store.modules](src/lib/store.svelte.ts) (`ModuleConfig`). Customization is global
and shallow:

- `store.alphaParams` / `store.betaParams` are **singletons** — there can only ever be one
  alpha-diversity view and one beta-diversity view, and changing a parameter changes it
  everywhere.
- Modules can be reordered/toggled, but not duplicated, removed, or freely placed.
- Taxonomic rank is not configurable anywhere except a hardcoded `'Phylum'` in
  `aggregateByRank` (used only by the QC phylum bar).
- There is no concept of filtering samples or taxa.

There's also WIP scaffolding (untracked) pointing in the right direction:
[src/lib/types.ts](src/lib/types.ts) added `ReportModuleConfig { id, type, content?, params?, order }`,
and [src/lib/components/](src/lib/components/) has per-type renderers
(`TextModule`, `HeadlineModule`, `SequencingDepthModule`, `TaxonomicBarplotModule`,
`AlphaDiversityModule`, ...) plus an `AddModuleButton` with a hover-reveal "+" pattern, driven
through a dispatcher [ReportModule.svelte](src/lib/components/ReportModule.svelte).
[src/routes/report/+page.svelte](src/routes/report/+page.svelte) is empty — not wired up.

Even this WIP falls short of the goal: each module reads from the **single shared**
`store.alphaResults` / `store.distanceMatrix` / `store.qcMetrics`, computed once globally.
Two "Alpha Diversity" blocks would render identical data. There's still no per-block
normalization, rank level, or filtering.

## 2. Vision

A **freeform, ordered list of blocks**. Any block can be inserted at any position (generalize
the `AddModuleButton` divider — one lives in every gap between blocks, including the very top
and bottom). Each block is self-contained: it owns its own parameters and computes its own
result, independent of every other block.

Three block kinds:

| Kind | Status | Description |
|---|---|---|
| **Text** | Focus now | Free-form markdown/plain text, headline or body. |
| **Plot** | Focus now | One of several predefined plot modules, each with its own params. |
| **Table** | Later | Tabular view (e.g. top taxa, sample metadata, summary stats). Data-modeled now, UI deferred. |

## 3. Plot blocks

A Plot block = `{ plotType, params }`. `plotType` selects one of the existing predefined
modules:

- Sequencing Depth / QC (`src/lib/plots/SampleQC.svelte`)
- Taxonomic Composition Barplot (`src/lib/components/modules/TaxonomicBarplotModule.svelte`)
- Alpha Diversity (`src/lib/plots/AlphaDiversity.svelte`)
- Beta Diversity / PCoA (`src/lib/plots/BetaDiversity.svelte`)

Every Plot block gets its own copy of the relevant params — no more global
`alphaParams`/`betaParams`. Concretely, each Plot block carries (where applicable to its
`plotType`):

- **`groupBy`** — metadata column used for coloring/grouping (was `colorBy`/`groupBy`).
- **`rankLevel`** — taxonomic rank to aggregate the OTU table to before computing the metric:
  `Kingdom | Phylum | Class | Order | Family | Genus | Species | (none = ASV/OTU level)`.
  Currently `aggregateByRank` exists but is wired to a hardcoded `'Phylum'` for the QC phylum
  chart only — this becomes a first-class, per-block setting for alpha/beta/taxonomic-barplot.
- Existing type-specific params: `normalization`, `metrics` (alpha), `distanceMetric` /
  `ordinationMethod` / `nAxes` (beta).
- **`sampleFilter`** — id of a saved Sample Filter, or `null` (= all samples).
- **`taxonFilter`** — id of a saved Taxon Filter, or `null` (= all taxa).

## 4. Filters

Two filter kinds, each **named and saved** so they can be reused across blocks (and travel
with the report config, same as today's `serializeConfig`/`loadConfig` share link).

### Sample filters
Operate on `phyloseqData.sampleData` (metadata). A filter is a set of conditions
(`column op value`, e.g. `bodysite == "gut"`, `age >= 18`) combined with AND/OR, evaluating to
an include/exclude per sample. Result: a subset of `sampleNames`/indices.

### Taxon filters
Operate on `phyloseqData.taxonomy`. A filter is a set of conditions on taxonomy ranks (e.g.
`Genus in ["Bacteroides", "Prevotella"]`, or `Phylum != "Proteobacteria"`), evaluating to an
include/exclude per taxon (OTU row). Result: a subset of `taxaNames`/indices.

Both filter kinds are managed in a small **Filters library** (new store state:
`sampleFilters: SampleFilter[]`, `taxonFilters: TaxonFilter[]`) — create/rename/edit/delete
once, then pick from a dropdown ("Sample filter: <none> | Adults only | ...") inside any Plot
block's parameter panel. `null`/`'none'` always means "no filter applied".

## 5. Data model sketch

```ts
// types.ts — replaces ModuleConfig / ReportModuleConfig / AlphaParams / BetaParams as globals

export type RankLevel = 'Kingdom' | 'Phylum' | 'Class' | 'Order' | 'Family' | 'Genus' | 'Species' | null;

export interface FilterCondition {
  field: string;          // metadata column (sample filter) or taxonomy rank (taxon filter)
  op: 'eq' | 'neq' | 'in' | 'nin' | 'gt' | 'gte' | 'lt' | 'lte';
  value: string | number | string[];
}

export interface SampleFilter {
  id: string;
  name: string;
  conditions: FilterCondition[];
  combine: 'and' | 'or';
}

export interface TaxonFilter {
  id: string;
  name: string;
  conditions: FilterCondition[];
  combine: 'and' | 'or';
}

export type BlockKind = 'text' | 'plot' | 'table';

export interface TextBlock {
  id: string;
  kind: 'text';
  order: number;
  style: 'heading' | 'body';
  content: string;
}

export interface PlotBlock {
  id: string;
  kind: 'plot';
  order: number;
  plotType: 'sequencing-depth' | 'taxonomic-barplot' | 'alpha-diversity' | 'beta-diversity';
  params: {
    groupBy?: string | null;
    rankLevel?: RankLevel;
    normalization?: NormalizationMethod;
    metrics?: ('shannon' | 'simpson' | 'observed' | 'chao1')[]; // alpha only
    distanceMetric?: 'braycurtis' | 'jaccard' | 'aitchison';     // beta only
    ordinationMethod?: 'pcoa' | 'nmds' | 'tsne';                  // beta only
    nAxes?: number;                                               // beta only
    sampleFilter?: string | null;
    taxonFilter?: string | null;
  };
}

export interface TableBlock { // later
  id: string;
  kind: 'table';
  order: number;
  tableType: 'top-taxa' | 'sample-metadata' | 'summary-stats';
  params: { rankLevel?: RankLevel; sampleFilter?: string | null; taxonFilter?: string | null; topN?: number };
}

export type ReportBlock = TextBlock | PlotBlock | TableBlock;

export interface ReportConfig {
  blocks: ReportBlock[];
  sampleFilters: SampleFilter[];
  taxonFilters: TaxonFilter[];
  version: number;
}
```

## 6. Computation changes

Today, `computeAlphaDiversity`/`computeDistanceMatrix`/`computePCoA` run **once** at load time
on the full `phyloseqData`, cached in the store. With per-block filters and rank levels, each
block needs its own derived dataset:

1. **`applySampleFilter(data, filter)`** → returns indices/subset of samples.
2. **`applyTaxonFilter(data, filter)`** → returns indices/subset of taxa.
3. **`aggregateToRank(data, rankLevel)`** → collapses taxa to the chosen rank (generalizes
   `aggregateByRank`, already exists for display but not for computation input).
4. Existing `computeAlphaDiversity` / `computeDistanceMatrix` / `computePCoA` then run on this
   filtered + aggregated view.

These become **per-block reactive (`$derived`) computations** inside each Plot block
component (or a shared helper called from each), rather than global cached store state. Given
the dataset sizes here (122 samples × 5350 taxa), recomputing per block on param change should
stay fast in plain TS.

## 7. UI/UX

- [src/routes/report/+page.svelte](src/routes/report/+page.svelte) becomes the real report
  builder (the current fixed-module `+page.svelte` is retired/migrated).
- Block list renders via the dispatcher (today's `ReportModule.svelte`), with the
  `AddModuleButton` divider between **every** pair of blocks (and before the first / after the
  last) — true insert-anywhere.
- Each Plot block has a "tune" affordance (gear icon, matches today's "Parameters" button)
  opening a panel scoped to *that block's* `params` — reusing the existing right-sidebar
  layout, but keyed by block id instead of a global singleton.
- A **Filters** panel/tab lets users create/edit/delete named Sample and Taxon filters. Inside
  a Plot block's parameter panel, two dropdowns ("Sample filter", "Taxon filter") list
  `<none>` + the saved filters.
- Rank-level selector appears only for `plotType`s where it's meaningful (alpha, beta,
  taxonomic-barplot) — not sequencing-depth/QC.

## 8. Phasing

1. **Block list + insert-anywhere**: wire up `src/routes/report/+page.svelte` with Text + Plot
   blocks, each with independently-stored `params`, reusing existing plot components — no
   filters/rank yet. Retire the fixed qc/alpha/beta sections.
2. **Per-block rank level**: extend alpha/beta/taxonomic-barplot computations to aggregate to a
   chosen `rankLevel` before computing.
3. **Filters**: Sample/Taxon filter library + per-block selectors + filtered computation
   pipeline.
4. **Table block**: top-taxa / sample-metadata / summary-stats tables, reusing the same
   filter/rank params.

## 9. Open questions

- **Filter scope**: saved per-report (in the share-link `ReportConfig`, like today's params) or
  in a separate persisted library (e.g. `localStorage`) reusable across reports? Leaning
  per-report for now, matching the existing `serializeConfig`/`loadConfig` pattern.
- **Taxon filter vs. rank level interaction**: if `rankLevel = Genus` but a taxon filter
  condition targets `Species`, how is that resolved? Proposal: taxon filters always evaluate
  against the full per-OTU `taxonomy` row (pre-aggregation), then aggregation happens on the
  surviving OTUs.
- **Text vs. Headline**: merge into one `TextBlock` with a `style: 'heading' | 'body'` toggle
  (as sketched above), or keep as two distinct block kinds like the current WIP? Merging seems
  simpler for insert-anywhere + reordering.
- **Table block contents**: which tables are most useful first — top-N taxa per group,
  sample/metadata table, or a numeric summary-stats table (mirrors the QC stat cards)?

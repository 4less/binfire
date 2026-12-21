<script lang="ts">
  import { variablePicker } from './variablePicker.svelte.js';
  import type { Analysis, CompareAnalysis, DAMethod, NormalizationMethod } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import type { AnalysisChanges } from '$lib/analyses.js';
  import { alphaNormalizations, distanceNormalizations, validNormalization } from '$lib/computations.js';
  import { NORMALIZATION_LABELS, DISTANCE_LABELS, DISTANCE_HINTS, ALPHA_NORMALIZATION_EFFECTS } from './blockMeta.js';
  import { DA_METHODS, DA_METHOD_KEYS } from './daMethods.js';
  import TaxonMultiSelect from './TaxonMultiSelect.svelte';
  import SearchSelect from './SearchSelect.svelte';
  import SettingRow from './SettingRow.svelte';
  import { BETA_STATISTICS } from './blockStats.js';

  interface Props {
    analysis: Analysis;
    store: AppStore;
    onOpenFilters: () => void;
  }

  let { analysis: a, store, onOpenFilters }: Props = $props();

  const set = (changes: AnalysisChanges) => store.updateAnalysis(a.id, changes);
  /** In the order of the taxonomy. Plots always need a rank; a test can wait for one. */
  function setRanks(picked: string[]) {
    const ranks = ['', ...store.taxonomyRanks].filter(r => picked.includes(r));
    if (ranks.length > 0 || a.kind === 'taxa') set({ ranks });
  }

  /** Only normalizations that are valid for the calculation and the dataset. */
  const normChoices = $derived(
    a.kind === 'compare' ? distanceNormalizations(a.distances.includes('braycurtis') ? 'braycurtis' : a.distances[0], store.isRawCounts) : a.kind === 'alpha' ? alphaNormalizations(store.isRawCounts) : []
  );
  const normValue = $derived(a.kind === 'taxa' || a.kind === 'metadata' ? 'none' : validNormalization(normChoices, a.normalization));
  /** The tested variable cannot be adjusted for. */
  const tested = $derived(a.kind === 'taxa' ? a.variable : null);
  const screened = $derived(a.kind === 'compare' && [...store.betaStatistics(a).chosen, ...store.betaStatistics(a).shown].includes('screen'));
  const clamp = (text: string, min: number, max: number, fallback: number) => Math.min(max, Math.max(min, text.trim() === '' ? fallback : Number(text) || 0));

  /** What this beta diversity analysis calculates: chosen here, or shown by a block in the report. */
  const stats = $derived(a.kind === 'compare' ? store.betaStatistics(a) : { chosen: [], shown: [] });
  function toggleStatistic(key: (typeof BETA_STATISTICS)[number]['key'], on: boolean) {
    set({ statistics: BETA_STATISTICS.map(s => s.key).filter(k => (k === key ? on : stats.chosen.includes(k))) });
  }

  const PREVALENCE_HELP = 'Skips taxa found in fewer samples. 10% is common; rare taxa add tests but little information.';
  const distanceHelp = $derived(a.kind !== 'compare' ? '' : a.distances.length > 1
    ? `${a.distances.map(d => DISTANCE_HINTS[d]).join(' ')} Each distance is calculated separately. A block shows one of them; pick it under “Distance” in the parameters of the block.`
    : `${DISTANCE_HINTS[a.distances[0]]} ${
      normChoices.length > 1 ? '' : a.distances[0] === 'aitchison' ? 'Includes its own normalization (CLR).'
        : store.isRawCounts ? 'Samples are rarefied, so that sequencing depth does not decide what is present.' : 'Uses relative abundances.'}`);
  const DISTANCE_KEYS = Object.keys(DISTANCE_LABELS) as CompareAnalysis['distances'];
  function setDistances(picked: string[]) {
    const distances = DISTANCE_KEYS.filter(d => picked.includes(d));
    if (distances.length > 0) set({ distances });
  }
</script>

{#snippet prevalence(value: number)}
  <SettingRow label="Minimum prevalence (%)" for="an-prev-{a.id}" help={PREVALENCE_HELP}>
    <input id="an-prev-{a.id}" type="number" min="0" max="100" class="select-field" {value}
      onchange={(e) => set({ minPrevalence: clamp(e.currentTarget.value, 0, 100, 10) })} />
  </SettingRow>
{/snippet}

<div class="settings">
  {#if a.kind === 'taxa'}
    <SettingRow label="Variable to test" for="an-var-{a.id}" help="Numeric variables are tested for a trend (Spearman correlation or regression), all others by comparing groups (Wilcoxon rank-sum for 2 groups, Kruskal-Wallis for more).">
      <SearchSelect id="an-var-{a.id}" value={a.variable} onChange={(v) => set({ variable: v || null })}
        options={store.metadataColumns} clearable placeholder="Pick a variable" />
    </SettingRow>
  {/if}

  {#if a.kind === 'compare'}
    <SettingRow label="Calculate" help={`What “Run statistics” calculates, at every rank and distance below. ${BETA_STATISTICS.map(s => `${s.label}: ${s.help}`).join(' ')} Whatever a block in the report shows is always calculated; such a box is ticked and locked.`}>
      <div class="stats" data-testid="statistics">
        {#each BETA_STATISTICS as s}
          {@const shown = stats.shown.includes(s.key)}
          <label title={shown ? 'Shown by a block in the report, so it is always calculated.' : s.help}>
            <input type="checkbox" checked={shown || stats.chosen.includes(s.key)} disabled={shown} data-stat={s.key}
              onchange={(e) => toggleStatistic(s.key, e.currentTarget.checked)} />
            {s.label}{#if shown}<span class="note">(in report)</span>{/if}
          </label>
        {/each}
      </div>
    </SettingRow>
  {/if}
  <SettingRow label="Samples" for="an-sf-{a.id}" help="To use only some samples, create a sample filter first. It then appears in this list.">
    <select id="an-sf-{a.id}" class="select-field" value={a.sampleFilter ?? ''} onchange={(e) => set({ sampleFilter: e.currentTarget.value || null })}>
      <option value="">All samples</option>
      {#each store.sampleFilters as f}<option value={f.id}>{f.name}</option>{/each}
    </select>
    <button type="button" class="link" onclick={onOpenFilters}>Edit filters</button>
  </SettingRow>

  {#if a.kind === 'compare' || a.kind === 'metadata'}
    <SettingRow label="Variables" for="an-vf-{a.id}" help={a.kind === 'metadata'
      ? 'The metadata variables that are compared with each other. To leave some out, or to use only some, choose a variable filter. Once this analysis has been run, “Select variables” opens a window that lists every variable with its values, groups related ones and suggests one per group. The selection is saved as a filter and is not applied to this analysis by itself.'
      : 'The metadata variables that are tested: in the PERMANOVA table, the Variable Screen and the fit onto the PCoA (envfit). To leave some out, or to use only some, choose a variable filter. Filters are made under Filters, or with “Select variables” in a Metadata associations analysis that has been run. Variables under Adjust for are always tested. Fewer variables also mean a milder correction for multiple testing.'}>
      <select id="an-vf-{a.id}" class="select-field" value={a.variableFilter ?? ''} onchange={(e) => set({ variableFilter: e.currentTarget.value || null })}>
        <option value="">All variables</option>
        {#each store.variableFilters as f}<option value={f.id}>{f.name} ({store.filteredVariables(f.id)?.length ?? 0})</option>{/each}
      </select>
      {#if a.kind === 'metadata'}
        <button type="button" class="link" data-testid="open-picker" disabled={!store.associationsRun(a.id)}
          title={store.associationsRun(a.id) ? 'Select variables with their values and groups in view' : 'Run this analysis first: the groups of related variables come from its result'}
          onclick={() => variablePicker.show({ analysisId: a.id })}>Select variables</button>
        {#if !store.associationsRun(a.id)}<span class="note">after a run</span>{/if}
      {:else}
        <button type="button" class="link" onclick={onOpenFilters}>Edit filters</button>
      {/if}
    </SettingRow>
  {/if}

  {#if store.taxonFilters.length > 0 && a.kind !== 'metadata'}
    <SettingRow label="Taxa" for="an-tf-{a.id}">
      <select id="an-tf-{a.id}" class="select-field" value={a.taxonFilter ?? ''} onchange={(e) => set({ taxonFilter: e.currentTarget.value || null })}>
        <option value="">All taxa</option>
        {#each store.taxonFilters as f}<option value={f.id}>{f.name}</option>{/each}
      </select>
    </SettingRow>
  {/if}

  {#if a.kind !== 'metadata'}
  <SettingRow label="Ranks" help={a.kind === 'taxa' ? 'Each rank is tested separately.' : 'Each rank is calculated separately. A block shows one of them; with several, pick it under “Rank level” in the parameters of the block.'}>
    <TaxonMultiSelect noun="ranks" options={['', ...store.taxonomyRanks]} labels={{ '': 'OTU / ASV' }} selected={a.ranks}
      onChange={setRanks} placeholder="Pick at least one rank" />
  </SettingRow>
  {/if}
  {#if a.kind === 'taxa'}
    <SettingRow label="Methods" help="With several methods, the table counts how many find each taxon significant (consensus). CLR = centred log-ratio transformation. q-values are Benjamini-Hochberg FDR.">
      <TaxonMultiSelect noun="methods" options={DA_METHOD_KEYS} labels={Object.fromEntries(DA_METHOD_KEYS.map(m => [m, DA_METHODS[m].label]))}
        selected={a.methods} onChange={(v) => set({ methods: v as DAMethod[] })} placeholder="Pick at least one method" />
    </SettingRow>
  {/if}

  {#if a.kind === 'compare'}
    <SettingRow label="Distances" help={distanceHelp}>
      <TaxonMultiSelect noun="distances" options={DISTANCE_KEYS} labels={DISTANCE_LABELS} selected={a.distances} onChange={setDistances} placeholder="Pick at least one distance" />
    </SettingRow>
  {/if}

  {#if normChoices.length > 1}
    <SettingRow label="Normalization" for="an-norm-{a.id}" help={a.kind === 'alpha' ? ALPHA_NORMALIZATION_EFFECTS[normValue] : a.kind === 'compare' && a.distances.length > 1 ? 'For Bray-Curtis. Jaccard always uses rarefied samples, Aitchison its own normalization (CLR).' : undefined}>
      <select id="an-norm-{a.id}" class="select-field" value={normValue} onchange={(e) => set({ normalization: e.currentTarget.value as NormalizationMethod })}>
        {#each normChoices as key}<option value={key}>{NORMALIZATION_LABELS[key]}</option>{/each}
      </select>
    </SettingRow>
  {/if}

  {#if a.kind !== 'alpha' && a.kind !== 'metadata'}
    <SettingRow label="Adjust for" help="Covariates. Accounts for other variables, e.g. age, BMI or batch. Numeric ones count as a steady trend. Samples without a value for them are left out.">
      <TaxonMultiSelect noun="variables" options={store.metadataColumns.filter(c => c !== tested)} selected={a.covariates.filter(c => c !== tested)}
        onChange={(v) => set({ covariates: v })} placeholder="Nothing" />
    </SettingRow>
  {/if}
  {#if a.kind === 'compare' && a.covariates.length > 0}
    <SettingRow label="Adjust the PCoA too" for="an-pcoa-{a.id}" help="Partial dbRDA. Also removes the effect of these variables from the PCoA. Signals that overlap with them get weaker too. SIMPER and the distance heatmap are never adjusted.">
      <input id="an-pcoa-{a.id}" type="checkbox" checked={a.adjustPcoa} onchange={(e) => set({ adjustPcoa: e.currentTarget.checked })} />
    </SettingRow>
  {/if}
  {#if a.kind === 'compare'}
    <SettingRow label="Constrain by" help="Constrained ordination (dbRDA, as dbrda in vegan). The plot then shows only the variation these variables explain, with a permutation test of all of them together and of each after the others. Variables under Adjust for are removed first (partial dbRDA). Shown by a Beta Diversity block with the view “Constrained ordination (dbRDA)”.">
      <TaxonMultiSelect noun="variables" options={store.metadataColumns.filter(c => !a.covariates.includes(c))} selected={(a.constrainBy ?? []).filter(c => !a.covariates.includes(c))}
        onChange={(v) => set({ constrainBy: v })} placeholder="Nothing (no dbRDA)" />
    </SettingRow>
  {/if}
  {#if a.kind === 'taxa'}{@render prevalence(a.minPrevalence)}{/if}

  {#if a.kind === 'compare' && screened}
    <h3>Variable Screen only</h3>
    <SettingRow label="Test for single taxa" for="an-method-{a.id}" help="Used to count how many taxa are associated with each variable.">
      <select id="an-method-{a.id}" class="select-field" value={a.screenMethod} onchange={(e) => set({ screenMethod: e.currentTarget.value as DAMethod })}>
        {#each DA_METHOD_KEYS as m}<option value={m}>{DA_METHODS[m].label}</option>{/each}
      </select>
    </SettingRow>
    {@render prevalence(a.minPrevalence)}
    <SettingRow label="Samples to keep (%)" for="an-complete-{a.id}" help="For the independent variables (forward selection with dbRDA), which only use samples without gaps. Variables that would cost too many samples are left out and listed.">
      <input id="an-complete-{a.id}" type="number" min="10" max="100" class="select-field" value={a.minComplete}
        onchange={(e) => set({ minComplete: clamp(e.currentTarget.value, 10, 100, 70) })} />
    </SettingRow>
  {/if}

  <SettingRow label="Name" for="an-name-{a.id}" help="Optional. Without one, the analysis is described by its settings.">
    <input id="an-name-{a.id}" class="select-field" value={a.name} placeholder="Optional" onchange={(e) => set({ name: e.currentTarget.value })} />
  </SettingRow>
</div>

<style>
  .settings { display: flex; flex-direction: column; gap: 0.5rem; padding: 1rem; border-radius: 0.5rem; background: var(--md-sys-color-surface-container); border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 40%, transparent); }
  h3 { margin-top: 0.5rem; font-size: 0.75rem; font-weight: 700; color: var(--md-sys-color-on-surface-variant); }
  .stats { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; font-size: 0.8125rem; }
  .stats label { display: inline-flex; align-items: center; gap: 0.35rem; }
  .link { flex-shrink: 0; font-size: 0.75rem; color: var(--md-sys-color-primary); }
  .link:disabled { opacity: 0.4; cursor: not-allowed; }
  .note { flex-shrink: 0; font-size: 0.6875rem; color: var(--md-sys-color-on-surface-variant); }
  .link:hover { text-decoration: underline; }
</style>

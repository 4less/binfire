<script lang="ts">
  import type { Analysis, CompareAnalysis, DAMethod, NormalizationMethod } from '$lib/types.js';
  import type { AppStore } from '$lib/store.svelte.js';
  import { distanceNormalizations, validNormalization } from '$lib/computations.js';
  import { NORMALIZATION_LABELS, DISTANCE_LABELS, DISTANCE_HINTS } from './blockMeta.js';
  import { DA_METHODS, DA_METHOD_KEYS } from './daMethods.js';
  import TaxonMultiSelect from './TaxonMultiSelect.svelte';
  import SearchSelect from './SearchSelect.svelte';
  import type { AnalysisChanges } from '$lib/analyses.js';

  interface Props {
    analysis: Analysis;
    store: AppStore;
    onOpenFilters: () => void;
  }

  let { analysis: a, store, onOpenFilters }: Props = $props();

  const set = (changes: AnalysisChanges) => store.updateAnalysis(a.id, changes);

  /** Only normalizations that are valid for the distance and the dataset. */
  const normChoices = $derived(a.kind === 'compare' ? distanceNormalizations(a.distanceMetric, store.isRawCounts) : []);
  /** The tested variable cannot be adjusted for. */
  const tested = $derived(a.kind === 'taxa' ? a.variable : null);
  const clamp = (text: string, min: number, max: number, fallback: number) => Math.min(max, Math.max(min, text.trim() === '' ? fallback : Number(text) || 0));
</script>

<div class="sections">
<section>
  <h3>What is {a.kind === 'taxa' ? 'tested' : 'compared'}</h3>
  <div class="grid">
    {#if a.kind === 'taxa'}
    <div class="field">
      <label for="an-var-{a.id}">Variable to test</label>
      <SearchSelect id="an-var-{a.id}" value={a.variable} onChange={(v) => set({ variable: v || null })}
        options={store.metadataColumns} clearable placeholder="Pick a variable" />
      <p class="hint">Numeric variables are tested for a trend, all others by comparing groups.</p>
    </div>
    {/if}
    <div class="field">
      <label for="an-sf-{a.id}">Samples</label>
      <select id="an-sf-{a.id}" class="select-field" value={a.sampleFilter ?? ''} onchange={(e) => set({ sampleFilter: e.currentTarget.value || null })}>
        <option value="">All samples</option>
        {#each store.sampleFilters as f}<option value={f.id}>{f.name}</option>{/each}
      </select>
      <p class="hint">To use only some samples, <button type="button" class="link" onclick={onOpenFilters}>create or edit a sample filter</button>.</p>
    </div>
    {#if store.taxonFilters.length > 0}
    <div class="field">
      <label for="an-tf-{a.id}">Taxa</label>
      <select id="an-tf-{a.id}" class="select-field" value={a.taxonFilter ?? ''} onchange={(e) => set({ taxonFilter: e.currentTarget.value || null })}>
        <option value="">All taxa</option>
        {#each store.taxonFilters as f}<option value={f.id}>{f.name}</option>{/each}
      </select>
    </div>
    {/if}
    {#if a.kind === 'compare'}
    <div class="field">
      <label for="an-rank-{a.id}">Rank level</label>
      <select id="an-rank-{a.id}" class="select-field" value={a.rankLevel ?? ''} onchange={(e) => set({ rankLevel: e.currentTarget.value || null })}>
        <option value="">OTU / ASV (no aggregation)</option>
        {#each store.taxonomyRanks as rank}<option value={rank}>{rank}</option>{/each}
      </select>
    </div>
    {:else}
    <div class="field">
      <span class="label">Ranks to test</span>
      <div class="chips">
        {#each ['', ...store.taxonomyRanks] as rank}
          <label class="check" for="an-rk-{a.id}-{rank || 'otu'}">
            <input id="an-rk-{a.id}-{rank || 'otu'}" type="checkbox" checked={a.ranks.includes(rank)}
              onchange={() => set({ ranks: a.ranks.includes(rank) ? a.ranks.filter(r => r !== rank) : [...a.ranks, rank] })} />
            {rank || 'OTU / ASV'}
          </label>
        {/each}
      </div>
      <p class="hint">Each rank is tested separately.</p>
    </div>
    {/if}
  </div>
</section>

<section>
  <h3>How it is calculated</h3>
  <div class="grid">
    {#if a.kind === 'compare'}
    <div class="field">
      <label for="an-dist-{a.id}">Distance metric</label>
      <select id="an-dist-{a.id}" class="select-field" value={a.distanceMetric} onchange={(e) => set({ distanceMetric: e.currentTarget.value as CompareAnalysis['distanceMetric'] })}>
        {#each Object.entries(DISTANCE_LABELS) as [key, label]}<option value={key}>{label}</option>{/each}
      </select>
      <p class="hint">{DISTANCE_HINTS[a.distanceMetric]}
        {normChoices.length > 1 ? '' : a.distanceMetric === 'aitchison' ? 'Includes its own normalization (CLR).' : store.isRawCounts ? 'Samples are rarefied, so that sequencing depth does not decide what is present.' : 'Uses relative abundances.'}</p>
    </div>
    {#if normChoices.length > 1}
    <div class="field">
      <label for="an-norm-{a.id}">Normalization</label>
      <select id="an-norm-{a.id}" class="select-field" value={validNormalization(normChoices, a.normalization)}
        onchange={(e) => set({ normalization: e.currentTarget.value as NormalizationMethod })}>
        {#each normChoices as key}<option value={key}>{NORMALIZATION_LABELS[key]}</option>{/each}
      </select>
    </div>
    {/if}
    {:else}
    <div class="field">
      <span class="label">Methods</span>
      <TaxonMultiSelect noun="methods" options={DA_METHOD_KEYS} labels={Object.fromEntries(DA_METHOD_KEYS.map(m => [m, DA_METHODS[m].label]))}
        selected={a.methods} onChange={(v) => set({ methods: v as DAMethod[] })} placeholder="Pick at least one method" />
      <p class="hint">With several methods, the table counts how many find each taxon significant.</p>
    </div>
    <div class="field">
      <label for="an-prev-{a.id}">Minimum prevalence (% of samples)</label>
      <input id="an-prev-{a.id}" type="number" min="0" max="100" class="select-field" value={a.minPrevalence}
        onchange={(e) => set({ minPrevalence: clamp(e.currentTarget.value, 0, 100, 10) })} />
      <p class="hint">Skips taxa found in fewer samples. 10% is common; rare taxa add tests but little information.</p>
    </div>
    {/if}
  </div>
</section>

<section>
  <h3>Adjustment</h3>
  <div class="grid">
    <div class="field" data-testid="analysis-adjust">
      <span class="label">Adjust for</span>
      <TaxonMultiSelect noun="variables" options={store.metadataColumns.filter(c => c !== tested)} selected={a.covariates.filter(c => c !== tested)} onChange={(v) => set({ covariates: v })} placeholder="Nothing (unadjusted)" />
      <p class="hint">Accounts for other variables, e.g. age, BMI or batch. Numeric ones count as a steady trend. Samples without a value for them are left out.</p>
    </div>
    {#if a.kind === 'compare' && a.covariates.length > 0}
    <div class="field pt">
        <label class="check" for="an-pcoa-{a.id}">
          <input id="an-pcoa-{a.id}" type="checkbox" checked={a.adjustPcoa} onchange={(e) => set({ adjustPcoa: e.currentTarget.checked })} />
          Also remove their effect from the PCoA
        </label>
        <p class="hint">Signals that overlap with these variables get weaker too. SIMPER and the distance heatmap are never adjusted.</p>
    </div>
    {/if}
  </div>
</section>

{#if a.kind === 'compare'}
<section>
  <h3>Variable Screen</h3>
  <p class="hint">These settings only affect Variable Screen blocks.</p>
  <div class="grid">
    <div class="field">
      <label for="an-method-{a.id}">Test for single taxa</label>
      <select id="an-method-{a.id}" class="select-field" value={a.screenMethod} onchange={(e) => set({ screenMethod: e.currentTarget.value as DAMethod })}>
        {#each DA_METHOD_KEYS as m}<option value={m}>{DA_METHODS[m].label}</option>{/each}
      </select>
    </div>
    <div class="field">
      <label for="an-prev-{a.id}">Minimum prevalence (% of samples)</label>
      <input id="an-prev-{a.id}" type="number" min="0" max="100" class="select-field" value={a.minPrevalence}
        onchange={(e) => set({ minPrevalence: clamp(e.currentTarget.value, 0, 100, 10) })} />
      <p class="hint">Skips taxa found in fewer samples. 10% is common; rare taxa add tests but little information.</p>
    </div>
    <div class="field">
      <label for="an-complete-{a.id}">Independent variables: samples to keep (%)</label>
      <input id="an-complete-{a.id}" type="number" min="10" max="100" class="select-field" value={a.minComplete}
        onchange={(e) => set({ minComplete: clamp(e.currentTarget.value, 10, 100, 70) })} />
      <p class="hint">This step only uses samples without gaps. Variables that would cost too many samples are left out and listed.</p>
    </div>
  </div>
</section>
{/if}

<section>
  <h3>Label</h3>
  <div class="grid">
    <div class="field">
      <label for="an-name-{a.id}">Name (optional)</label>
      <input id="an-name-{a.id}" class="select-field" value={a.name} placeholder={store.describeAnalysis(a)} onchange={(e) => set({ name: e.currentTarget.value })} />
    </div>
  </div>
</section>
</div>

<style>
  .sections { display: flex; flex-direction: column; gap: 1rem; }
  section { padding: 1.25rem; border-radius: 0.75rem; background: var(--md-sys-color-surface-container); border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 40%, transparent); }
  h3 { font-size: 0.9375rem; font-weight: 700; margin-bottom: 0.25rem; color: var(--md-sys-color-on-surface); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 1.25rem 2rem; margin-top: 0.75rem; }
  .field { display: flex; flex-direction: column; gap: 0.4rem; min-width: 0; }
  .field.pt { padding-top: 1.4rem; }
  .field label:not(.check), .label { font-size: 0.8125rem; font-weight: 600; color: var(--md-sys-color-on-surface); }
  .check { display: flex; align-items: center; gap: 0.5rem; font-size: 0.8125rem; cursor: pointer; color: var(--md-sys-color-on-surface); }
  .chips { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; padding: 0.35rem 0; }
  .hint { font-size: 0.75rem; line-height: 1.5; color: var(--md-sys-color-on-surface-variant); }
  .link { color: var(--md-sys-color-primary); text-decoration: underline; }
</style>

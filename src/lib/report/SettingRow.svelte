<script lang="ts">
  /** One setting on one line: its name, a “?” with help, and the control. */
  import type { Snippet } from 'svelte';
  import HelpTip from './HelpTip.svelte';

  interface Props {
    label: string;
    /** Id of the control; leave out when it has none of its own. */
    for?: string;
    help?: string;
    children: Snippet;
  }

  let { label, for: control, help, children }: Props = $props();
</script>

<div class="row" data-setting={label}>
  <div class="name">
    {#if control}<label for={control}>{label}</label>{:else}<span>{label}</span>{/if}
    {#if help}<HelpTip text={help} about={label} />{/if}
  </div>
  <div class="control">{@render children()}</div>
</div>

<style>
  .row { display: grid; grid-template-columns: 11rem minmax(0, 1fr); align-items: center; gap: 0.75rem; }
  .name { display: flex; align-items: center; gap: 0.4rem; font-size: 0.8125rem; color: var(--md-sys-color-on-surface); }
  .control { min-width: 0; display: flex; align-items: center; gap: 0.75rem; }
  .control :global(> :first-child:not([type='checkbox'])) { flex: 1; min-width: 0; }
  .control :global(.select-field) { padding: 0.4rem 0.6rem; }
</style>

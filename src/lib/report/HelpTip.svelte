<script lang="ts">
  /** A “?” next to a setting that explains it on hover, focus or click. */
  interface Props {
    text: string;
    /** What the help is about, for screen readers. */
    about?: string;
  }

  let { text, about = 'this setting' }: Props = $props();

  const id = $props.id();
  let button: HTMLButtonElement;
  let tip: HTMLDivElement;
  let open = $state(false);

  function show() {
    if (open) return;
    // In the top layer, so that no scroll area cuts it off.
    tip.showPopover();
    open = true;
    const b = button.getBoundingClientRect(), t = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(b.left - 8, innerWidth - t.width - 8))}px`;
    tip.style.top = `${b.bottom + 6 + t.height > innerHeight ? b.top - t.height - 6 : b.bottom + 6}px`;
  }
  function hide() {
    if (!open) return;
    tip.hidePopover();
    open = false;
  }
</script>

<svelte:window onscrollcapture={hide} onkeydown={(e) => { if (e.key === 'Escape') hide(); }} />

<button bind:this={button} type="button" class="help" aria-label="Help: {about}" aria-describedby={open ? id : undefined}
  onmouseenter={show} onmouseleave={hide} onfocus={show} onblur={hide} onclick={show}>?</button>
<div bind:this={tip} {id} popover="manual" role="tooltip" class="tip">{text}</div>

<style>
  .help {
    display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
    width: 0.95rem; height: 0.95rem; border-radius: 999px; font-size: 0.625rem; font-weight: 700; line-height: 1; cursor: help;
    color: var(--md-sys-color-on-surface-variant); border: 1px solid var(--md-sys-color-outline-variant);
  }
  .help:hover, .help:focus-visible { color: var(--md-sys-color-primary); border-color: var(--md-sys-color-primary); }
  .tip {
    position: fixed; inset: auto; margin: 0; max-width: 20rem; padding: 0.5rem 0.7rem; border-radius: 0.4rem;
    font-size: 0.75rem; font-weight: 400; line-height: 1.45; text-transform: none; letter-spacing: normal; pointer-events: none;
    color: var(--md-sys-color-on-surface); background: var(--md-sys-color-surface-container-high);
    border: 1px solid var(--md-sys-color-outline-variant); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  }
</style>

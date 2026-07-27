<script lang="ts" module>
  import { getContext } from 'svelte';

  /** Context key for the current plot height scale (a reactive getter). */
  export const PLOT_SCALE = Symbol('plot-height-scale');

  export interface ScaleCtx { get(): number; }

  /**
   * Resolve the ambient scale context set by an enclosing {@link ResizablePlot}.
   * Must be called during component init (like any `getContext`); read the
   * returned `.get()` inside a `$derived` so the scale change is tracked.
   * Returns undefined when the chart isn't wrapped (renders at intrinsic height).
   */
  export function getPlotScaleCtx(): ScaleCtx | undefined {
    return getContext(PLOT_SCALE) as ScaleCtx | undefined;
  }
</script>

<script lang="ts">
  import { setContext, type Snippet } from 'svelte';

  interface Props {
    /**
     * Applied scale (1 = intrinsic) — drives the actual plot via context. This
     * only changes on "update" (immediately in auto-apply mode; on Apply in
     * manual mode), so the plot never re-lays-out mid-drag.
     */
    scale?: number;
    /**
     * Target/pending scale — drives the *container* height for live feedback.
     * May lead `scale` while a manual-apply block waits for Apply. Defaults to
     * `scale` (auto-apply, where the two always match).
     */
    targetScale?: number;
    /** Commit a new scale after a drag-resize. */
    onScaleChange?: (scale: number) => void;
    children: Snippet;
  }

  let { scale = 1, targetScale, onScaleChange, children }: Props = $props();

  const MIN_S = 0.5;
  const MAX_S = 3;

  // Broadcast ONLY the applied scale to child charts. It never changes during a
  // drag, so dragging — or just holding — the handle can't resize/recompute the
  // plot. The plot follows once the new scale is committed/applied.
  setContext(PLOT_SCALE, { get: () => scale });

  let wrap: HTMLDivElement;
  let content: HTMLDivElement;
  let dragging = $state(false);
  // Live scale while dragging (null when idle).
  let dragScale = $state<number | null>(null);
  // Natural height of the plot content as currently rendered (at `scale`).
  let contentH = $state(0);

  // Scale the *container* should reflect: live drag → pending prop → applied.
  const effTarget = $derived(dragScale ?? targetScale ?? scale);
  // Pin the container height only when it differs from what the plot renders at
  // (during a drag, or while a manual-apply resize is pending). Otherwise let it
  // size to the content so it tracks the plot after an update.
  const pinnedHeight = $derived(
    contentH > 0 && Math.abs(effTarget - scale) > 0.001
      ? Math.round(contentH * (effTarget / scale))
      : null
  );

  let startY = 0;
  let startH = 0;
  let startScale = 1;

  function onPointerDown(e: PointerEvent) {
    dragging = true;
    startY = e.clientY;
    startH = Math.max(1, wrap.getBoundingClientRect().height);
    startScale = effTarget;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    // Natural 1:1 feel: grow the pending scale in proportion to the pixel drag.
    const newH = Math.max(1, startH + (e.clientY - startY));
    dragScale = Math.max(MIN_S, Math.min(MAX_S, Number((startScale * newH / startH).toFixed(3))));
  }
  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    if (dragScale != null) {
      const next = dragScale;
      dragScale = null;
      if (next !== scale) onScaleChange?.(next);
    }
  }
</script>

<div bind:this={wrap} class="plot-wrap" class:dragging class:pinned={pinnedHeight != null}
     style:height={pinnedHeight != null ? `${pinnedHeight}px` : undefined}>
  <div bind:this={content} bind:clientHeight={contentH}>
    {@render children()}
  </div>
</div>

<!-- Drag the bottom edge to resize -->
<div
  class="resize-handle"
  class:active={dragging}
  role="separator"
  aria-orientation="horizontal"
  aria-label="Drag to resize plot"
  title="Drag to resize"
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
>
  <span class="material-symbols-outlined">drag_handle</span>
</div>

<style>
  /* When the container leads the plot (dragging / pending Apply), clip the
     overflow so a shrink reads as a smaller frame rather than spilling. */
  .plot-wrap.pinned { overflow: hidden; }
  /* While dragging, don't let the chart eat pointer moves. */
  .plot-wrap.dragging :global(*) { pointer-events: none; }

  .resize-handle {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 14px;
    margin-top: 2px;
    cursor: ns-resize;
    color: color-mix(in srgb, var(--md-sys-color-outline) 55%, transparent);
    border-radius: 6px;
    user-select: none;
    touch-action: none;
    transition: color 0.12s, background-color 0.12s;
  }
  .resize-handle:hover,
  .resize-handle.active {
    color: var(--md-sys-color-primary);
    background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);
  }
  .resize-handle .material-symbols-outlined { font-size: 18px; line-height: 1; }
</style>

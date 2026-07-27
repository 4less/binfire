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
    /** Committed height scale (1 = intrinsic). Persisted by the parent block. */
    scale?: number;
    /** Commit a new scale after a drag-resize. */
    onScaleChange?: (scale: number) => void;
    children: Snippet;
  }

  let { scale = 1, onScaleChange, children }: Props = $props();

  const MIN_S = 0.5;
  const MAX_S = 3;

  let wrap: HTMLDivElement;
  let dragging = $state(false);
  // Live scale while dragging; falls back to the committed prop.
  let dragScale = $state<number | null>(null);
  const effScale = $derived(dragScale ?? scale);

  // Broadcast the effective scale to every PlotlyChart rendered inside.
  setContext(PLOT_SCALE, { get: () => effScale });

  let startY = 0;
  let startH = 0;
  let startScale = 1;

  function onPointerDown(e: PointerEvent) {
    dragging = true;
    startY = e.clientY;
    startH = Math.max(1, wrap.getBoundingClientRect().height);
    startScale = effScale;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    // Natural 1:1 drag feel: grow the scale in proportion to pixel drag.
    const newH = Math.max(1, startH + (e.clientY - startY));
    dragScale = Math.max(MIN_S, Math.min(MAX_S, Number((startScale * newH / startH).toFixed(3))));
  }
  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    if (dragScale != null) {
      if (dragScale !== scale) onScaleChange?.(dragScale);
      // Let the committed prop drive again (it now equals dragScale).
      dragScale = null;
    }
  }
</script>

<div bind:this={wrap} class="plot-wrap" class:dragging>
  {@render children()}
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

/**
 * Computes blocks without results ahead of a PDF export, while the user keeps
 * working. The calculations run in the compute workers; this only starts them
 * one after the other and follows their progress.
 */
import { blockPlaces } from './sections.js';
import { tick } from 'svelte';
import type { AppStore } from '$lib/store.svelte.js';
import type { PlotBlock } from '$lib/types.js';
import { compute } from '$lib/compute.js';
import { PLOT_META } from './blockMeta.js';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export interface PdfBlocks {
  /** Can be computed, but were not yet. */
  unloaded: PlotBlock[];
  /** Cannot be computed before the user makes a choice in their parameters. */
  notSetUp: PlotBlock[];
  /** Being computed right now. */
  busy: PlotBlock[];
}

/** A block whose analysis can run, but did not yet. */
function testMissing(store: AppStore, b: PlotBlock): boolean {
  const analysis = store.getAnalysis(b.params.analysis);
  if (analysis?.kind === 'compare') return store.analysisMissing(analysis).length > 0;
  const a = b.plotType === 'abundance-plot' ? store.taxaAnalysis(b) : null;
  return !!a && !store.daRun(a) && store.canRunDifferentialAbundance(a);
}

export function pdfBlocks(store: AppStore): PdfBlocks {
  const out: PdfBlocks = { unloaded: [], notSetUp: [], busy: [] };
  const places = blockPlaces(store.blocks);
  for (const b of store.blocks) {
    // Blocks of a collapsed section are not on the page and are left out of the PDF.
    if (b.kind !== 'plot' || places.get(b.id)?.hidden) continue;
    if (store.blockIsRunning(b.id) || compute.isBusyFor(b.id)) out.busy.push(b);
    else if (b.plotType === 'differential-abundance') {
      const a = store.taxaAnalysis(b);
      if (!store.daRun(a)) (store.canRunDifferentialAbundance(a) ? out.unloaded : out.notSetUp).push(b);
    } else if (store.blockAwaitingRender(b) || testMissing(store, b)) out.unloaded.push(b);
  }
  return out;
}

class PdfJob {
  status = $state<'idle' | 'computing' | 'ready'>('idle');
  done = $state(0);
  total = $state(0);
  current = $state('');
  failed = $state(0);
  private token = 0;

  /** Resolves true when the report is ready, false when it was cancelled. */
  async run(store: AppStore, blocks: PlotBlock[]): Promise<boolean> {
    const token = ++this.token;
    const data = store.phyloseqData;
    const ids = blocks.map(b => b.id);
    this.status = 'computing';
    this.total = ids.length;
    this.done = this.failed = 0;
    const stopped = () => this.token !== token;

    for (const id of ids) {
      if (store.phyloseqData !== data) this.cancel();
      if (stopped()) return false;
      // The report may have changed in the meantime.
      const block = store.blocks.find(b => b.id === id);
      if (block?.kind === 'plot') {
        this.current = block.title ? `${block.title} (${PLOT_META[block.plotType].label})` : PLOT_META[block.plotType].label;
        try {
          if (block.plotType !== 'differential-abundance' && store.blockAwaitingRender(block)) store.applyBlock(id);
          const compare = store.getAnalysis(block.params.analysis);
          if (compare?.kind === 'compare') await store.runAnalysis(compare);
          const a = store.taxaAnalysis(block);
          if (a && !store.blockIsRunning(id) && !store.daRun(a)) await store.runDifferentialAbundance(a);
          await this.settled(store, id, stopped);
        } catch {
          if (!stopped()) this.failed++;
        }
      }
      if (stopped()) return false;
      this.done++;
    }
    this.status = 'ready';
    return true;
  }

  /** Waits until a block has no request left; one result can lead to the next (ordination → SIMPER). */
  private async settled(store: AppStore, id: string, stopped: () => boolean) {
    await tick();
    for (let idle = 0; idle < 3 && !stopped(); ) {
      await sleep(120);
      idle = store.blockIsRunning(id) || compute.isBusyFor(id) ? 0 : idle + 1;
    }
  }

  /** Stop after the calculation that is running, or dismiss the finished job. */
  cancel() {
    this.token++;
    this.status = 'idle';
  }
}

export const pdfJob = new PdfJob();

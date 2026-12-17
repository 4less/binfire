/**
 * Draws charts one at a time, after the page has reacted.
 *
 * Plotly can only draw on the main thread. Drawing straight from a click would
 * hold back the click's own feedback until every chart is done, so charts queue
 * here instead: the browser paints first, then handles input between two charts.
 */
interface Job {
  el: HTMLElement;
  run: () => Promise<unknown>;
  promise: Promise<void>;
  resolve: () => void;
}

const queue = new Map<HTMLElement, Job>();
let draining = false;

/** After the next paint. Hidden tabs get no frames, hence the time limit. */
const painted = () => new Promise<void>(resolve => {
  const limit = setTimeout(resolve, 100);
  requestAnimationFrame(() => { clearTimeout(limit); setTimeout(resolve, 0); });
});

/** What the user is looking at comes first. */
function next(): Job | undefined {
  for (const job of queue.values()) {
    const r = job.el.getBoundingClientRect();
    if (r.bottom > 0 && r.top < window.innerHeight) return job;
  }
  return queue.values().next().value;
}

async function drain() {
  draining = true;
  for (;;) {
    await painted();
    const job = next();
    if (!job) break;
    queue.delete(job.el);
    try { await job.run(); } catch (e) { console.error('Chart could not be drawn:', e); }
    job.resolve();
  }
  draining = false;
}

/** Queue the drawing of `el`. Asking again before it was drawn still draws it only once. */
export function enqueueRender(el: HTMLElement, run: () => Promise<unknown>): Promise<void> {
  const waiting = queue.get(el);
  if (waiting) {
    waiting.run = run;
    return waiting.promise;
  }
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  queue.set(el, { el, run, promise, resolve });
  if (!draining) void drain();
  return promise;
}

/**
 * The statistics library on the page itself, for the few small tests that are calculated where
 * they are shown (a correlation next to a trend line, the group difference check). Everything
 * heavy runs in the workers, which load their own copy.
 */
import statsUrl from './binfire_stats.wasm?url';
import { statsReady } from './wasm.js';

/** `ready` turns true once the library can be called; read it where a result depends on it. */
export const mainStats = $state({ ready: false });

/** Start loading; safe to call more than once. */
export function loadMainStats(): void {
  if (typeof window === 'undefined' || mainStats.ready) return;
  statsReady(statsUrl).then(() => { mainStats.ready = true; }, () => {});
}

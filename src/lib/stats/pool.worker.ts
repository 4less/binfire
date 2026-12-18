/** One member of the statistics pool: its own copy of the library, running one piece at a time. */
import { Executor, type PoolRequest } from './pool.js';
import { statsReady } from './wasm.js';
import statsUrl from './binfire_stats.wasm?url';

void statsReady(statsUrl).catch(() => {});
const executor = new Executor();
const post = (message: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);

self.onmessage = async (e: MessageEvent<PoolRequest>) => {
  const msg = e.data;
  try {
    await statsReady(statsUrl);
    if (msg.type === 'hold') { executor.hold(msg.key, msg.values); post({ id: msg.id }); }
    else if (msg.type === 'release') { executor.release(msg.key); post({ id: msg.id }); }
    else {
      const result = executor.run(msg.task);
      post({ id: msg.id, result }, [result.buffer]);
    }
  } catch (err) {
    post({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
};

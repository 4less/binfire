/**
 * The statistics library (rust/binfire-stats), compiled to WebAssembly.
 *
 * Every method takes plain numbers and leaves its result in one buffer of
 * numbers. `withStats` hands out a `Call` that copies inputs into the module's
 * memory, runs a method and frees the inputs afterwards.
 *
 * Rebuild the module with `just wasm` after changing the Rust code.
 */

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  out_ptr(): number;
  error_ptr(): number;
  error_len(): number;
}

let wasm: (Exports & Record<string, (...args: number[]) => number>) | null = null;

/** Load the module once, from its bytes or from where it is served. */
export async function loadStats(source: BufferSource | string | URL): Promise<void> {
  if (wasm) return;
  const bytes = typeof source === 'string' || source instanceof URL ? await (await fetch(source)).arrayBuffer() : source;
  const { instance } = await WebAssembly.instantiate(bytes, {});
  wasm = instance.exports as never;
}

let loading: Promise<void> | null = null;

/**
 * Wait for the module, loading it when needed. A failed download (the connection dropped, the file
 * was being replaced) is tried again, also on later calls: one failure must not stop every
 * calculation until the page is reloaded.
 */
export function statsReady(source: string | URL): Promise<void> {
  if (wasm) return Promise.resolve();
  loading ??= (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await loadStats(source);
      } catch (err) {
        if (attempt >= 2) throw new Error(`The statistics library could not be loaded (${err instanceof Error ? err.message : String(err)}). Reload the page.`);
        await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  })().catch(err => { loading = null; throw err; });
  return loading;
}

export class Call {
  private held: [number, number][] = [];

  /** Copy numbers into the module; returns where they are. */
  put(values: ArrayLike<number>): number {
    const w = wasm!;
    const ptr = w.alloc(values.length);
    new Float64Array(w.memory.buffer, ptr, values.length).set(values);
    this.held.push([ptr, values.length]);
    return ptr;
  }

  /** Run a method and return a copy of its result. Throws the library's message when it cannot give one. */
  run(method: string, ...args: number[]): Float64Array {
    const w = wasm!;
    const length = w[method](...args);
    if (length < 0) throw new Error(new TextDecoder().decode(new Uint8Array(w.memory.buffer, w.error_ptr(), w.error_len()).slice()));
    return new Float64Array(w.memory.buffer, w.out_ptr(), length).slice();
  }

  free(): void {
    for (const [ptr, len] of this.held) wasm!.dealloc(ptr, len);
    this.held = [];
  }
}

/** Whether the module is loaded here, so that `withStats` can be called. */
export const statsLoaded = (): boolean => wasm !== null;

export function withStats<T>(work: (call: Call) => T): T {
  if (!wasm) throw new Error('The statistics library is not loaded yet.');
  const call = new Call();
  try {
    return work(call);
  } finally {
    call.free();
  }
}

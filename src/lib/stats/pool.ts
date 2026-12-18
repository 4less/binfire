/**
 * Several copies of the statistics library, one per worker, so that independent
 * pieces of a calculation (one test per variable, one method per taxon table)
 * run on several CPU cores at once.
 *
 * A piece of work is one method of the library with its arguments. Large inputs
 * that many pieces share (a distance matrix, an abundance table) are handed to
 * every worker once with `hold` and then referred to by name.
 *
 * Where workers cannot be started (tests outside a browser), the pieces run one
 * after another in this thread, with the same results.
 */
import { Call, withStats } from './wasm.js';

/** A number, a named shared input, or numbers to copy in for this piece only. */
export type Arg = number | { held: string } | { put: ArrayLike<number> };
export interface Task { method: string; args: Arg[] }

export type PoolRequest =
  | { id: number; type: 'hold'; key: string; values: Float64Array }
  | { id: number; type: 'release'; key: string }
  | { id: number; type: 'run'; task: Task };

/** Shared inputs inside one copy of the library, and the pieces run against them. */
export class Executor {
  private held = new Map<string, { call: Call; ptr: number }>();

  hold(key: string, values: ArrayLike<number>): void {
    this.release(key);
    const call = new Call();
    this.held.set(key, { call, ptr: call.put(values) });
  }

  release(key: string): void {
    this.held.get(key)?.call.free();
    this.held.delete(key);
  }

  run(task: Task): Float64Array {
    return withStats(call => call.run(task.method, ...task.args.map(a =>
      typeof a === 'number' ? a : 'held' in a ? this.held.get(a.held)!.ptr : call.put(a.put))));
  }
}

interface Member {
  worker: Worker;
  busy: boolean;
  waiting: Map<number, { resolve: (v: Float64Array) => void; reject: (e: Error) => void }>;
}

const MAX_WORKERS = 8;

export class Pool {
  private members: Member[] = [];
  private queue: { task: Task; resolve: (v: Float64Array) => void; reject: (e: Error) => void }[] = [];
  private local = new Executor();
  private nextId = 1;

  constructor(start: (() => Worker) | null, size = poolSize()) {
    if (!start) return;
    try {
      for (let i = 0; i < size; i++) {
        const member: Member = { worker: start(), busy: false, waiting: new Map() };
        member.worker.onmessage = (e: MessageEvent<{ id: number; result?: Float64Array; error?: string }>) => {
          const w = member.waiting.get(e.data.id);
          member.waiting.delete(e.data.id);
          if (e.data.error !== undefined) w?.reject(new Error(e.data.error));
          else w?.resolve(e.data.result ?? new Float64Array(0));
        };
        // A worker that cannot start or crashes must not leave its pieces waiting forever.
        member.worker.onerror = e => {
          for (const w of member.waiting.values()) w.reject(new Error(`A statistics worker failed: ${e.message || 'it could not be started'}`));
          member.waiting.clear();
        };
        this.members.push(member);
      }
    } catch {
      // No workers here: everything runs in this thread.
      for (const m of this.members) m.worker.terminate();
      this.members = [];
    }
  }

  /** Stop the workers. Pieces still running are lost, so only between runs. */
  close(): void {
    for (const m of this.members) m.worker.terminate();
    this.members = [];
  }

  /** Number of pieces that run at the same time. */
  get size(): number {
    return Math.max(1, this.members.length);
  }

  private send(member: Member, request: PoolRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never): Promise<Float64Array> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      member.waiting.set(id, { resolve, reject });
      member.worker.postMessage({ ...request, id });
    });
  }

  /** Give every worker an input that many pieces use. */
  async hold(key: string, values: Float64Array): Promise<void> {
    if (this.members.length === 0) { this.local.hold(key, values); return; }
    await Promise.all(this.members.map(m => this.send(m, { type: 'hold', key, values })));
  }

  release(key: string): void {
    if (this.members.length === 0) { this.local.release(key); return; }
    for (const m of this.members) void this.send(m, { type: 'release', key });
  }

  /** Run one piece on the next free worker. */
  run(task: Task): Promise<Float64Array> {
    if (this.members.length === 0) {
      try { return Promise.resolve(this.local.run(task)); } catch (e) { return Promise.reject(e); }
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.next();
    });
  }

  private next(): void {
    for (const member of this.members) {
      if (member.busy) continue;
      const job = this.queue.shift();
      if (!job) return;
      member.busy = true;
      this.send(member, { type: 'run', task: job.task })
        .then(job.resolve, job.reject)
        .finally(() => { member.busy = false; this.next(); });
    }
  }
}

/** Leaves cores for the page and for the workers that prepare the plots; at most what the user allows. */
export function poolSize(): number {
  if (limit > 0) return limit;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 1;
  return Math.max(1, Math.min(MAX_WORKERS, cores - 2));
}

let shared: Pool | null = null;
/** Most workers the user allows; 0 = decide from the number of cores. */
let limit = 0;

/** Set the most workers to use (0 = automatic). A pool of another size is replaced the next time it is idle-started. */
export function setPoolLimit(workers: number): void {
  const next = Math.max(0, Math.floor(workers) || 0);
  if (next === limit) return;
  limit = next;
  shared?.close();
  shared = null;
}
let starter: (() => Worker) | null = null;

/** How workers are started; without it the pool works in the calling thread. */
export function setPoolWorkers(start: () => Worker): void {
  starter = start;
}

/** The pool of this thread, started on first use. */
export function pool(): Pool {
  return (shared ??= new Pool(starter));
}

let counter = 0;
/** Hold inputs for the duration of `work`, under names nothing else uses. */
export async function withHeld<T>(inputs: Record<string, Float64Array>, work: (names: Record<string, { held: string }>) => Promise<T>): Promise<T> {
  const p = pool();
  const names: Record<string, { held: string }> = {};
  const keys: string[] = [];
  try {
    for (const [name, values] of Object.entries(inputs)) {
      const key = `${name}#${counter++}`;
      keys.push(key);
      await p.hold(key, values);
      names[name] = { held: key };
    }
    return await work(names);
  } finally {
    for (const key of keys) p.release(key);
  }
}

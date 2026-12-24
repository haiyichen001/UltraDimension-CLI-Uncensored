import { availableParallelism, freemem, totalmem } from "node:os";

// Leave room for the OS, the main session and work already in flight. Never
// strand the last queued item waiting for a capacity change that cannot fire.
const reserve = Math.min(6 * 1024 ** 3, (process.constrainedMemory?.() || totalmem()) / 5);
// Hosts without process.availableMemory() fall back to os.freemem(); both are
// sampled per call so the queue sees the memory the parent actually holds.
export function freeBytes() {
  return typeof process.availableMemory === "function" ? process.availableMemory() : freemem();
}
// Use the loaded parent as a conservative estimate for one more Pi runtime.
// Re-sample RSS, available memory and CPU affinity whenever the queue changes.
export function capacity() {
  const runtimeBytes = process.memoryUsage.rss();
  const slots = Math.floor((freeBytes() - reserve) / runtimeBytes);
  // A missing or non-numeric memory source must not turn into NaN, which
  // compares false against #active and would let the whole queue through.
  if (!Number.isFinite(slots)) return 1;
  return Math.max(1, Math.min(availableParallelism(), slots));
}

export class LaunchQueue {
  #active = 0;
  #waiting = new Set();
  #capacity;
  constructor(measure = capacity) {
    this.#capacity = measure;
  }
  acquire(signal) {
    signal?.throwIfAborted();
    const {promise, resolve, reject} = Promise.withResolvers();
    const cancel = () => {
      this.#waiting.delete(start);
      reject(signal.reason);
    };
    const start = () => {
      signal?.removeEventListener("abort", cancel);
      this.#active++;
      resolve();
    };
    signal?.addEventListener("abort", cancel, {once:true});
    this.#waiting.add(start);
    this.#drain();
    return promise;
  }
  release() {
    this.#active--;
    this.#drain();
  }
  #drain() {
    const slots = this.#capacity();
    for (const start of this.#waiting) {
      if (this.#active >= slots) break;
      this.#waiting.delete(start);
      start();
    }
  }
}

const sessions = new WeakMap();
export function sessionFor({state, config}) {
  if (!sessions.has(state)) {
    const queue = new LaunchQueue(() => Math.min(capacity(), config.globalConcurrencyLimit ?? Infinity));
    sessions.set(state, {queue, calls:new Set()});
  }
  return sessions.get(state);
}

// A workflow is a coordinator. Reserving a slot for it as well as for each
// child deadlocks the queue on a one-core host.
export async function dispatch(deps, id, params, signal, execute, duplicate) {
  const {queue, calls} = sessionFor(deps);
  if (calls.has(id)) return duplicate();
  calls.add(id);
  deps.state.subagentInProgress = true;
  try {
    if (params.workflowScript !== undefined) return await execute();
    await queue.acquire(signal);
    try {
      signal?.throwIfAborted();
      return await execute();
    } finally {
      queue.release();
    }
  } finally {
    calls.delete(id);
    deps.state.subagentInProgress = calls.size > 0;
  }
}

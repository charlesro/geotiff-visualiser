import { CancelCheck, CancelledError } from './cancel';

/**
 * One job on a fresh module worker. The worker answers with
 *   { type: 'progress', done, total }  any number of times, then
 *   { type: 'done', result }  or  { type: 'error', message }.
 * Stop terminates it at once: the job is pure computation, nothing to tidy up.
 */
export function runWorker<TOut>(
  url: string,
  input: unknown,
  transfer: Transferable[] = [],
  onProgress?: (done: number, total: number) => void,
  isCancelled?: CancelCheck
): Promise<TOut> {
  return new Promise<TOut>((resolve, reject) => {
    // Stopped before it started: the input's buffers are not handed over.
    if (isCancelled?.()) {
      reject(new CancelledError());
      return;
    }
    const worker = new Worker(url, { type: 'module' });
    let settled = false;
    const finish = (then: () => void) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      worker.terminate();
      then();
    };
    const poll = setInterval(() => {
      if (isCancelled?.()) finish(() => reject(new CancelledError()));
    }, 100);
    worker.onmessage = (e: MessageEvent<any>) => {
      const m = e.data;
      if (m?.type === 'progress') onProgress?.(m.done, m.total);
      // A Stop between two polls still wins over the answer.
      else if (m?.type === 'done') finish(() => (isCancelled?.() ? reject(new CancelledError()) : resolve(m.result as TOut)));
      else if (m?.type === 'error') finish(() => reject(new Error(m.message)));
    };
    worker.onmessageerror = () => finish(() => reject(new Error('The worker answer could not be read.')));
    worker.onerror = e => {
      e.preventDefault?.();
      finish(() => reject(new Error(e.message || 'The worker failed.')));
    };
    try {
      worker.postMessage(input, transfer);
    } catch (e) {
      finish(() => reject(e));
    }
  });
}

/** The buffers of a result's typed arrays, to hand over rather than copy. */
export function buffersOf(obj: Record<string, unknown>): Transferable[] {
  const out = new Set<ArrayBufferLike>();
  for (const v of Object.values(obj)) if (ArrayBuffer.isView(v) && v.buffer.byteLength) out.add(v.buffer);
  return [...out] as Transferable[];
}

import { runPurityJob, PurityJob } from '../lib/purity-job';
import { buffersOf } from '../lib/run-worker';

/** Sorts the pixels of the extracted fields off the main thread (purity-job.ts). */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<PurityJob>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = e => {
  try {
    const result = runPurityJob(e.data, (done, total) => scope.postMessage({ type: 'progress', done, total }));
    scope.postMessage({ type: 'done', result }, buffersOf(result as unknown as Record<string, unknown>));
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

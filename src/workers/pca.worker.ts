import { computePca, PcaInput } from '../lib/pca';
import { buffersOf } from '../lib/run-worker';

/** Runs the PCA (or the chosen embedding) off the main thread. */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<PcaInput>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = e => {
  try {
    const result = computePca(e.data);
    scope.postMessage({ type: 'done', result }, buffersOf(result as unknown as Record<string, unknown>));
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

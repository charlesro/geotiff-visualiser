import { useCallback, useMemo, useRef, useState } from 'react';
import type { Bbox } from '../lib/geo';

/**
 * What the step hooks share: the order of the steps (clearing one clears every
 * step after it), one cancellation handle for the running operation, and the
 * map's fit requests.
 */

/** The workflow's steps, upstream first. */
export const STAGE = { polygons: 1, series: 2, pixels: 3, scenarios: 4, pca: 5 } as const;

export interface Cascade {
  /** Each hook hands in its latest clear on every render, under its own key. */
  register: (key: string, stage: number, clear: () => void) => void;
  /** Stop what would feed the cleared steps, then clear this stage and every stage after it, upstream first. */
  clearFrom: (stage: number) => void;
}

export function useCascade(ops: Operations): Cascade {
  const clears = useRef(new Map<string, { stage: number; clear: () => void }>());
  return useMemo<Cascade>(
    () => ({
      register: (key, stage, clear) => {
        clears.current.set(key, { stage, clear });
      },
      clearFrom: stage => {
        ops.cancelFrom(stage);
        [...clears.current.values()]
          .filter(c => c.stage >= stage)
          .sort((a, b) => a.stage - b.stage)
          .forEach(c => c.clear());
      },
    }),
    [ops]
  );
}

export interface Operation {
  /** The step whose results it will commit. */
  stage: number;
  cancelled: boolean;
  abort: AbortController;
}

/**
 * One operation at a time (a load, a fetch, a sort, an insert). Starting one
 * stops the one before, so nothing runs on out of reach of Stop; Stop flips
 * the flag (polled by the long loops and the workers) and aborts in-flight
 * queries. An operation checks `cancelled` before it commits anything.
 */
export function useOperation() {
  const ref = useRef<Operation | null>(null);
  const stop = (op: Operation | null) => {
    if (op && !op.cancelled) {
      op.cancelled = true;
      op.abort.abort();
    }
  };
  const begin = useCallback((stage: number): Operation => {
    stop(ref.current);
    const op = { stage, cancelled: false, abort: new AbortController() };
    ref.current = op;
    return op;
  }, []);
  const cancel = useCallback(() => stop(ref.current), []);
  /** Stop the running operation if it would commit into this step or a later one. */
  const cancelFrom = useCallback((stage: number) => {
    if (ref.current && ref.current.stage >= stage) stop(ref.current);
  }, []);
  return useMemo(() => ({ begin, cancel, cancelFrom }), [begin, cancel, cancelFrom]);
}
export type Operations = ReturnType<typeof useOperation>;

/**
 * A hook's busy flag over the shared operation: only the hook's latest
 * operation clears it, so an older one stopping does not hide a newer one.
 */
export function useBusy(ops: Operations) {
  const [busy, setBusy] = useState(false);
  const latest = useRef<Operation | null>(null);
  const start = useCallback(
    (stage: number) => {
      const op = ops.begin(stage);
      latest.current = op;
      setBusy(true);
      return op;
    },
    [ops]
  );
  /** True when `op` was this hook's latest: the caller tidies its own progress too. */
  const end = useCallback((op: Operation) => {
    if (latest.current !== op) return false;
    setBusy(false);
    return true;
  }, []);
  return { busy, start, end };
}

export interface FitRequest {
  bounds: Bbox;
  token: number;
  padRight?: number;
  maxZoom?: number;
}
export type RequestFit = (bounds: Bbox | null, opts?: { padRight?: number; maxZoom?: number }) => void;

export function useFitRequest() {
  const [fitRequest, setFitRequest] = useState<FitRequest | null>(null);
  const requestFit = useCallback<RequestFit>((bounds, opts) => {
    if (bounds) setFitRequest({ bounds, token: Date.now(), ...opts });
  }, []);
  return { fitRequest, requestFit };
}

/** A drawer width the user drags, kept across visits. */
export function useStoredWidth(key: string, fallback: number, min = 440) {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key));
    return saved >= min ? saved : fallback;
  });
  const onWidth = useCallback(
    (w: number) => {
      setWidth(w);
      localStorage.setItem(key, String(w));
    },
    [key]
  );
  return [width, onWidth] as const;
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

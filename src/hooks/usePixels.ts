import { useCallback, useState } from 'react';
import type { RasterLayer } from '../types';
import { extractPixels, ExtractOptions, ExtractProgress } from '../lib/extract';
import type { PixelExtraction } from '../lib/pixels';
import { CancelCheck, isCancelledError } from '../lib/cancel';
import { Cascade, Operations, STAGE, errorMessage, useBusy } from './workflow';

/**
 * Step 3: the pixels of the fields, sorted pure or mixed by the Pixel Grid
 * Designer's purity model (in a worker), with their series read from the scenes.
 */
export function usePixels(
  ops: Operations,
  cascade: Cascade,
  scenes: RasterLayer[],
  polygons: any | null,
  selectedFeatures: any[],
  coveredFeatures: any[],
  selectionKey: string
) {
  const [extraction, setExtraction] = useState<PixelExtraction | null>(null);
  const { busy, start, end } = useBusy(ops);
  const [progress, setProgress] = useState<ExtractProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Selection the pixels were sorted for; null when they cover every imaged field. */
  const [extractedSelectionKey, setExtractedSelectionKey] = useState<string | null>(null);

  const clear = useCallback(() => {
    setExtraction(null);
    setError(null);
    setExtractedSelectionKey(null);
  }, []);
  cascade.register('pixels', STAGE.pixels, clear);

  const extract = useCallback(
    (layers: RasterLayer[], opts: ExtractOptions, isCancelled?: CancelCheck) =>
      extractPixels(
        opts.allCovered ? coveredFeatures : selectedFeatures,
        layers,
        polygons?.features || [],
        opts,
        setProgress,
        isCancelled
      ),
    [coveredFeatures, selectedFeatures, polygons]
  );

  const run = useCallback(
    async (opts: ExtractOptions) => {
      const op = start(STAGE.pixels);
      setError(null);
      try {
        const next = await extract(scenes, opts, () => op.cancelled);
        if (op.cancelled) return;
        setExtraction(next);
        // Covering every imaged field follows the imagery, not the selection.
        setExtractedSelectionKey(opts.allCovered ? null : selectionKey);
        cascade.clearFrom(STAGE.scenarios);
      } catch (e) {
        // A failed or stopped run leaves the previous pixels as they were.
        if (!op.cancelled && !isCancelledError(e)) setError(errorMessage(e));
      } finally {
        if (end(op)) setProgress(null);
      }
    },
    [start, end, cascade, extract, scenes, selectionKey]
  );

  /**
   * The same sorting over a longer series (scenes inserted), not committed:
   * `commit` sets it with the selection it was sorted for.
   */
  const reextract = useCallback(
    async (layers: RasterLayer[], isCancelled: CancelCheck): Promise<{ next: PixelExtraction; commit: () => void } | null> => {
      if (!extraction) return null;
      const { metric, threshold, holdCe90, allCovered } = extraction;
      const key = allCovered ? null : selectionKey;
      try {
        const next = await extract(layers, { metric, threshold, holdCe90, allCovered }, isCancelled);
        return {
          next,
          commit: () => {
            setExtraction(next);
            setExtractedSelectionKey(key);
          },
        };
      } finally {
        setProgress(null);
      }
    },
    [extraction, extract, selectionKey]
  );

  const stale = extraction !== null && extractedSelectionKey !== null && selectionKey !== extractedSelectionKey;

  const restore = useCallback((saved: { extraction: PixelExtraction; key: string | null }) => {
    setExtraction(prev => prev ?? saved.extraction);
    setExtractedSelectionKey(prev => (prev !== null ? prev : saved.key ?? null));
  }, []);

  return {
    extraction,
    extractedSelectionKey,
    busy,
    progress,
    error,
    stale,
    run,
    reextract,
    clear,
    restore,
  };
}
export type PixelsState = ReturnType<typeof usePixels>;

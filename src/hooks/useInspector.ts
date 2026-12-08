import { useCallback, useEffect, useState } from 'react';
import type { RasterLayer } from '../types';
import { extractPixels } from '../lib/extract';
import { featureKey, FieldInspection, InspectPixel, inspectField, PixelExtraction } from '../lib/pixels';
import { PURITY_DEFAULT } from '../lib/purity';
import { Cascade, STAGE, errorMessage } from './workflow';

/**
 * The field inspector: one field's pixels, pure and mixed, and the mean curve
 * of each class. A field already sorted in step 3 is read from that table
 * (instant, same metric and model); any other field is sorted on its own with
 * the same model, in the worker.
 */
export function useInspector(cascade: Cascade, scenes: RasterLayer[], extraction: PixelExtraction | null, polygons: any | null) {
  const [feature, setFeature] = useState<any | null>(null);
  const [inspection, setInspection] = useState<FieldInspection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The pixel marked on the map and in the charts (inspector or PCA). */
  const [highlight, setHighlight] = useState<InspectPixel | null>(null);

  const inspect = useCallback((f: any) => {
    setHighlight(null);
    setFeature(f);
  }, []);

  useEffect(() => {
    if (!feature) {
      setInspection(null);
      return;
    }
    if (scenes.length === 0) {
      setInspection(null);
      setError('Fetch a Sentinel-2 time series in step 2 first: the chart reads those scenes.');
      return;
    }
    const key = featureKey(feature);
    const at = extraction ? extraction.fields.findIndex(f => f.key === key) : -1;
    if (extraction && at >= 0) {
      setError(null);
      setBusy(false);
      setInspection(inspectField(extraction, at));
      return;
    }
    let stale = false;
    setBusy(true);
    setError(null);
    extractPixels(
      [feature],
      scenes,
      polygons?.features || [],
      {
        metric: extraction?.metric ?? 'NDVI',
        threshold: extraction?.threshold ?? PURITY_DEFAULT,
        holdCe90: extraction?.holdCe90 ?? null,
        allCovered: false,
      },
      () => {},
      () => stale
    )
      .then(x => {
        if (!stale) setInspection(inspectField(x, 0));
      })
      .catch(e => {
        if (stale) return;
        setInspection(null);
        setError(errorMessage(e));
      })
      .finally(() => {
        if (!stale) setBusy(false);
      });
    return () => {
      stale = true;
    };
  }, [feature, scenes, extraction, polygons]);

  const close = useCallback(() => {
    setFeature(null);
    setInspection(null);
    setError(null);
    setBusy(false);
    setHighlight(null);
  }, []);
  // It reads the scenes: a new series (or none) closes it.
  cascade.register('inspector', STAGE.series, close);

  /** Map marker click → toggle that pixel's highlight. */
  const togglePixel = useCallback((p: InspectPixel) => {
    setHighlight(prev => (prev?.id === p.id ? null : p));
  }, []);

  return { inspection, busy, error, highlight, setHighlight, inspect, close, togglePixel };
}

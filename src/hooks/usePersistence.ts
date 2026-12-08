import { useCallback, useEffect, useRef, useState } from 'react';
import type { RasterLayer } from '../types';
import { PixelExtraction, StoredPart, fromStoredParts, storedParts } from '../lib/pixels';
import { cacheDelete, cacheGet, cacheGetParts, cacheSet, cacheSetParts, reviveScenes, serializeScenes } from '../lib/persist';
import type { PolygonsState } from './usePolygons';
import type { SeriesState } from './useSeries';
import type { PixelsState } from './usePixels';

/** Cache key of the sorted pixels; bumped when their shape changes. */
const PIXELS_KEY = 'pixels.v2';
/** Keys of earlier versions, removed on startup (pixels.v1 was one value, over the size limit on big selections). */
const RETIRED_KEYS = ['zones', 'pixels.v1'];

/**
 * Polygons, selection, the series and the sorted pixels survive a reload
 * (IndexedDB). The restore is all or nothing: if the user loaded something
 * (or pressed Reset) before the cache was read, the cache is not applied on
 * top of it. Saves start once the restore is done, and then save whatever
 * the user did meanwhile; the big ones are debounced and skip what was just
 * restored.
 */
export function usePersistence(polygons: PolygonsState, series: SeriesState, pixels: PixelsState) {
  const [hydrated, setHydrated] = useState(false);
  const abandoned = useRef(false);
  const savedPolygons = useRef<any | null>(null);
  const savedScenes = useRef<RasterLayer[] | null>(null);
  const savedPixels = useRef<PixelExtraction | null>(null);
  // What the user has right now, read when the cache answers.
  const current = useRef({ polygons: polygons.polygons, scenes: series.scenes, extraction: pixels.extraction });
  current.current = { polygons: polygons.polygons, scenes: series.scenes, extraction: pixels.extraction };
  const abandonRestore = useCallback(() => {
    abandoned.current = true;
  }, []);

  const { restore: restorePolygons } = polygons;
  const { restore: restoreSeries } = series;
  const { restore: restorePixels } = pixels;
  useEffect(() => {
    (async () => {
      try {
        for (const k of RETIRED_KEYS) void cacheDelete(k);
        const [poly, selection, bordering, saved, px, preview] = await Promise.all([
          cacheGet<{ collection: any; sourceLabel: string }>('polygons'),
          cacheGet<number[]>('selection'),
          cacheGet<any[]>('bordering'),
          cacheGetParts<any>('series'),
          cacheGetParts<{ extraction: Record<string, any>; key: string | null }>(PIXELS_KEY),
          cacheGet<string>('preview'),
        ]);
        const c = current.current;
        if (abandoned.current || c.polygons || c.scenes.length > 0 || c.extraction) return;
        savedPolygons.current = poly?.collection ?? null;
        restorePolygons({ collection: poly?.collection, sourceLabel: poly?.sourceLabel, selection, bordering });
        // One scene per part (a series stored whole, before parts, still reads).
        const raw = saved ? (saved.parts.length ? saved.parts : saved.head.scenes ?? []) : [];
        const scenes = raw.length ? reviveScenes(raw) : [];
        savedScenes.current = scenes.length ? scenes : null;
        restoreSeries({ ...(saved?.head ?? {}), scenes, preview });
        const extraction = px?.head.extraction ? fromStoredParts(px.head.extraction, px.parts as StoredPart[]) : null;
        if (extraction) {
          savedPixels.current = extraction;
          restorePixels({ extraction, key: px!.head.key });
        }
      } catch (e) {
        console.warn('Cache restore failed:', e);
      } finally {
        setHydrated(true);
      }
    })();
  }, [restorePolygons, restoreSeries, restorePixels]);

  const { polygons: collection, sourceLabel, stashedBordering, selectedIds } = polygons;
  useEffect(() => {
    if (!hydrated) return;
    if (!collection) cacheDelete('polygons');
    else if (collection !== savedPolygons.current) {
      savedPolygons.current = collection;
      cacheSet('polygons', { collection, sourceLabel });
    }
  }, [hydrated, collection, sourceLabel]);

  useEffect(() => {
    if (!hydrated) return;
    if (stashedBordering.length) cacheSet('bordering', stashedBordering);
    else cacheDelete('bordering');
  }, [hydrated, stashedBordering]);

  useEffect(() => {
    if (hydrated) cacheSet('selection', Array.from(selectedIds));
  }, [hydrated, selectedIds]);

  const { scenes, failedDates, partialDates, heterogeneous, fetchedSelectionKey, previewSceneId } = series;
  useEffect(() => {
    if (!hydrated) return;
    if (scenes.length === 0) {
      cacheDelete('series');
      return;
    }
    if (scenes === savedScenes.current) return;
    const t = setTimeout(() => {
      savedScenes.current = scenes;
      cacheSetParts('series', { failedDates, partialDates, heterogeneous, fetchedSelectionKey }, serializeScenes(scenes));
    }, 1500);
    return () => clearTimeout(t);
  }, [hydrated, scenes, failedDates, partialDates, heterogeneous, fetchedSelectionKey]);

  useEffect(() => {
    if (hydrated) cacheSet('preview', previewSceneId);
  }, [hydrated, previewSceneId]);

  const { extraction, extractedSelectionKey } = pixels;
  useEffect(() => {
    if (!hydrated) return;
    if (!extraction) {
      cacheDelete(PIXELS_KEY);
      return;
    }
    if (extraction === savedPixels.current) return;
    const t = setTimeout(() => {
      savedPixels.current = extraction;
      const { head, parts } = storedParts(extraction);
      cacheSetParts(PIXELS_KEY, { extraction: head, key: extractedSelectionKey }, parts);
    }, 800);
    return () => clearTimeout(t);
  }, [hydrated, extraction, extractedSelectionKey]);

  return { abandonRestore };
}

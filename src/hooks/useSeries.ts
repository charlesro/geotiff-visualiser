import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RasterLayer } from '../types';
import { Bbox, bufferBboxMeters, getBboxIntersectionArea, getGeoJsonBounds } from '../lib/geo';
import {
  downloadSceneCandidates,
  fetchSentinelSeries,
  readSceneClarity,
  searchSceneCandidates,
  SceneCandidate,
  SceneClarity,
  SeriesFetchParams,
  SeriesProgress,
} from '../lib/fetch-series';
import { clusterFeatureBboxes } from '../lib/cluster';
import { isCancelledError } from '../lib/cancel';
import type { GeoTIFFData } from '../lib/geotiff-utils';
import type { ScenePreview } from '../components/MapPanel';
import { Cascade, Operation, Operations, RequestFit, STAGE, errorMessage, useBusy } from './workflow';

/** The Planetary Computer key, if the user saved one; anonymous access otherwise. */
const mpcToken = () => localStorage.getItem('mpc_token') || undefined;

const byDate = (a: RasterLayer, b: RasterLayer) =>
  new Date(a.datetime || 0).getTime() - new Date(b.datetime || 0).getTime();

/** [[lat,lng],[lat,lng]] → [minLng, minLat, maxLng, maxLat]. */
const toBbox = (b: any): Bbox | null => (b ? [b[0][1], b[0][0], b[1][1], b[1][0]] : null);

/**
 * Called by `insert` once the new scenes are downloaded, to redo the later
 * steps over the longer series. It returns what to commit: nothing is set
 * until every replay has succeeded.
 */
export type InsertReplay = (
  merged: RasterLayer[],
  op: Operation,
  say: (message: string) => void
) => Promise<() => void>;

/** Step 2: the Sentinel-2 series over the selection, and the scene preview. */
export function useSeries(
  ops: Operations,
  cascade: Cascade,
  requestFit: RequestFit,
  polygons: any | null,
  selectedFeatures: any[],
  selectionKey: string
) {
  const [scenes, setScenes] = useState<RasterLayer[]>([]);
  const [failedDates, setFailedDates] = useState<string[]>([]);
  const [partialDates, setPartialDates] = useState(0);
  /** No single date imaged every field: the series is heterogeneous. */
  const [heterogeneous, setHeterogeneous] = useState(false);
  /** Selection the series was fetched for: the 10 m windows cover only it. */
  const [fetchedSelectionKey, setFetchedSelectionKey] = useState<string | null>(null);
  const { busy, start, end } = useBusy(ops);
  const [progress, setProgress] = useState<SeriesProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewSceneId, setPreviewSceneId] = useState<string | null>(null);

  const clear = useCallback(() => {
    setScenes([]);
    setFailedDates([]);
    setPartialDates(0);
    setHeterogeneous(false);
    setFetchedSelectionKey(null);
    setError(null);
    setPreviewSceneId(null);
  }, []);
  cascade.register('series', STAGE.series, clear);

  /**
   * The footprint every download and every catalogue read works from: one padded
   * bbox around the selection, plus one per polygon cluster so the analysis
   * grids are read at native 10 m only where there are fields.
   */
  const geometry = useCallback(() => {
    const bounds = getGeoJsonBounds({ type: 'FeatureCollection', features: selectedFeatures });
    if (!bounds) return null;
    return { bbox: bufferBboxMeters(bounds, 120), clusters: clusterFeatureBboxes(selectedFeatures) };
  }, [selectedFeatures]);

  const fetch = useCallback(
    async (params: SeriesFetchParams) => {
      const geom = geometry();
      if (!geom) {
        setError('Select at least one polygon first.');
        return;
      }
      const op = start(STAGE.series);
      setError(null);
      setProgress(null);
      try {
        const result = await fetchSentinelSeries(geom.bbox, params, setProgress, () => op.cancelled, geom.clusters);
        if (op.cancelled) return;
        setScenes(result.layers);
        setFailedDates(result.failedDates);
        setPartialDates(result.partialDates);
        setHeterogeneous(result.heterogeneous);
        setFetchedSelectionKey(selectionKey);
        setPreviewSceneId(result.layers[result.layers.length - 1]?.id ?? null);
        // Everything after this step was read from the previous series.
        cascade.clearFrom(STAGE.pixels);
        requestFit(geom.bbox);
      } catch (e) {
        // A failed or stopped fetch leaves the previous series as it was.
        if (!op.cancelled && !isCancelledError(e)) setError(errorMessage(e));
      } finally {
        if (end(op)) setProgress(null);
      }
    },
    [start, end, cascade, geometry, selectionKey, requestFit]
  );

  const deleteScene = useCallback(
    (id: string) => {
      // Not while scenes download: the insert would put the scene back.
      if (busy) return;
      // The preview moves on to the next date, so Delete can prune scene after scene.
      const ordered = [...scenes].sort(byDate);
      const idx = ordered.findIndex(s => s.id === id);
      const fallback = ordered[idx + 1] ?? ordered[idx - 1] ?? null;
      setScenes(prev => prev.filter(s => s.id !== id));
      setPreviewSceneId(prev => (prev === id ? fallback?.id ?? null : prev));
      cascade.clearFrom(STAGE.pixels);
    },
    [scenes, cascade, busy]
  );

  /** Chart date click → preview that scene. */
  const previewDate = useCallback(
    (date: string) => {
      const scene = scenes.find(s => s.datetime?.startsWith(date));
      if (scene) setPreviewSceneId(scene.id);
    },
    [scenes]
  );

  // Arrow keys step through the scenes; Delete removes the previewed one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (scenes.length === 0) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const at = Math.max(0, scenes.findIndex(s => s.id === previewSceneId));
      if (e.key === 'ArrowLeft' && at > 0) {
        e.preventDefault();
        setPreviewSceneId(scenes[at - 1].id);
      } else if (e.key === 'ArrowRight' && at < scenes.length - 1) {
        e.preventDefault();
        setPreviewSceneId(scenes[at + 1].id);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && previewSceneId) {
        e.preventDefault();
        deleteScene(previewSceneId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scenes, previewSceneId, deleteScene]);

  // Footprints of the imagery at usable resolution: the 10 m analysis windows
  // when present, else the preview mosaic.
  const imageryBboxes = useMemo<Bbox[]>(() => {
    const scene = scenes[0];
    if (!scene) return [];
    if (scene.analysisGrids?.length) {
      return scene.analysisGrids.map(g => toBbox(g.bounds)).filter((b): b is Bbox => b !== null);
    }
    const mosaic = toBbox(scene.data?.bounds);
    return mosaic ? [mosaic] : scene.remoteBbox ? [scene.remoteBbox] : [];
  }, [scenes]);

  /** Every loaded field under that imagery, selected or not. */
  const coveredFeatures = useMemo(() => {
    if (!polygons || imageryBboxes.length === 0) return [];
    return polygons.features.filter((f: any) => {
      const fb = getGeoJsonBounds(f);
      return fb && imageryBboxes.some(ib => getBboxIntersectionArea(fb, ib) > 0);
    });
  }, [polygons, imageryBboxes]);

  /** Polygons were (de)selected after the series was fetched. */
  const selectionChanged = scenes.length > 0 && fetchedSelectionKey !== null && selectionKey !== fetchedSelectionKey;

  const previewScene = useMemo(() => scenes.find(s => s.id === previewSceneId) ?? null, [scenes, previewSceneId]);
  const preview = useMemo<ScenePreview | null>(
    () => (previewScene?.dataUrl ? { url: previewScene.dataUrl, bounds: previewScene.data.bounds, opacity: 0.85 } : null),
    [previewScene]
  );
  /** Native-10 m grids of the previewed scene; the map draws only those in view. */
  const clusterGrids = useMemo<GeoTIFFData[]>(() => previewScene?.analysisGrids ?? [], [previewScene]);

  /**
   * What the catalogue holds inside a gap of the series, with cloud cover and
   * field coverage, minus the dates the series already has. The cloud limit is
   * a search filter only: a scene cloudy over the tile can be clear over the fields.
   */
  const findCandidates = useCallback(
    async (range: { start: string; end: string }, maxCloud: number): Promise<SceneCandidate[]> => {
      const geom = geometry();
      if (!geom) throw new Error('Select at least one polygon first.');
      if (range.end < range.start) return [];
      const have = new Set(scenes.map(l => l.datetime?.slice(0, 10)));
      const found = await searchSceneCandidates(
        geom.bbox,
        { startDate: range.start, endDate: range.end, maxCloudCover: maxCloud, token: mpcToken() },
        geom.clusters
      );
      return found.filter(c => !have.has(c.date));
    },
    [geometry, scenes]
  );

  /** How much of the fields the scene saw, from its Scene Classification band (20 m, field windows only). */
  const checkClarity = useCallback(
    async (candidate: SceneCandidate): Promise<SceneClarity | null> => {
      const geom = geometry();
      return geom ? readSceneClarity(candidate.item, geom.bbox, geom.clusters, mpcToken()) : null;
    },
    [geometry]
  );

  /**
   * Download chosen acquisitions into the series and redo the later steps over
   * it (`replay`). Nothing is committed until the whole replay has succeeded:
   * a half-applied insert would leave the series holding a date the pixels and
   * the clustering have never seen.
   */
  const insert = useCallback(
    async (chosen: SceneCandidate[], replay: InsertReplay): Promise<boolean> => {
      const geom = geometry();
      if (!geom || chosen.length === 0) return false;
      const op = start(STAGE.series);
      setError(null);
      setProgress(null);
      let failure: unknown;
      try {
        const seriesId = scenes[0]?.seriesId ?? crypto.randomUUID();
        const { layers, failedDates: failed } = await downloadSceneCandidates(
          chosen,
          geom.bbox,
          seriesId,
          setProgress,
          mpcToken(),
          () => op.cancelled,
          geom.clusters
        );
        if (op.cancelled) return false;
        if (layers.length === 0) {
          setError(`Could not download ${failed.join(', ') || 'the chosen scene(s)'}.`);
          return false;
        }
        const merged = [...scenes, ...layers].sort(byDate);
        const commit = await replay(merged, op, message =>
          setProgress({ stage: 'downloading', current: 1, total: 1, message })
        );
        if (op.cancelled) return false;
        setScenes(merged);
        // Earlier failures stay listed, minus any date this insert recovered.
        const added = new Set(layers.map(l => l.datetime?.slice(0, 10)));
        setFailedDates(prev => Array.from(new Set([...prev.filter(d => !added.has(d)), ...failed])).sort());
        commit();
        return true;
      } catch (e) {
        failure = e;
        return false;
      } finally {
        // Said only when no newer operation of this step took over.
        if (end(op)) {
          setProgress(null);
          if (failure !== undefined || op.cancelled) {
            setError(op.cancelled || isCancelledError(failure) ? 'Stopped: the scene was not added and nothing was re-extracted.' : errorMessage(failure));
          }
        }
      }
    },
    [start, end, geometry, scenes]
  );

  /** Put back what the cache held, unless the user got there first. */
  const restore = useCallback(
    (saved: {
      scenes: RasterLayer[];
      failedDates?: string[];
      partialDates?: number;
      heterogeneous?: boolean;
      fetchedSelectionKey?: string | null;
      preview?: string | null;
    }) => {
      if (saved.scenes.length) {
        setScenes(prev => (prev.length > 0 ? prev : saved.scenes));
        setFailedDates(prev => (prev.length > 0 ? prev : saved.failedDates || []));
        setPartialDates(prev => prev || saved.partialDates || 0);
        setHeterogeneous(prev => prev || saved.heterogeneous || false);
        setFetchedSelectionKey(prev => prev ?? saved.fetchedSelectionKey ?? null);
      }
      if (saved.preview) setPreviewSceneId(prev => prev ?? saved.preview!);
    },
    []
  );

  return {
    scenes,
    failedDates,
    partialDates,
    heterogeneous,
    fetchedSelectionKey,
    busy,
    progress,
    error,
    previewSceneId,
    setPreviewSceneId,
    preview,
    clusterGrids,
    coveredFeatures,
    selectionChanged,
    fetch,
    deleteScene,
    previewDate,
    findCandidates,
    checkClarity,
    insert,
    clear,
    restore,
  };
}
export type SeriesState = ReturnType<typeof useSeries>;

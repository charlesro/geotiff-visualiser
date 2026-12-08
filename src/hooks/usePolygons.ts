import { useCallback, useMemo, useState } from 'react';
import { getGeoJsonBounds } from '../lib/geo';
import { loadPolygonsFromDatabase, loadPolygonsFromFile, mergePolygonCollections } from '../lib/polygon-source';
import { isCancelledError } from '../lib/cancel';
import { Cascade, Operations, RequestFit, STAGE, errorMessage, useBusy } from './workflow';

/** Step 1: the polygons, from the database or a file, and the selection. */
export function usePolygons(ops: Operations, cascade: Cascade, requestFit: RequestFit) {
  const [polygons, setPolygons] = useState<any | null>(null);
  const [sourceLabel, setSourceLabel] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const { busy, start, end } = useBusy(ops);
  const [error, setError] = useState<string | null>(null);
  // Bordering fields of other species, hidden from the analysis but kept so the
  // toggle can bring them back. Empty = nothing hidden.
  const [stashedBordering, setStashedBordering] = useState<any[]>([]);

  const selectedFeatures = useMemo(
    () => (polygons?.features || []).filter((f: any) => selectedIds.has(f.properties.__pid)),
    [polygons, selectedIds]
  );
  /** Stable identity of the selection, for "is this step still current?". */
  const selectionKey = useMemo(() => Array.from(selectedIds).sort((a, b) => a - b).join('.'), [selectedIds]);

  const clear = useCallback(() => {
    setPolygons(null);
    setSourceLabel('');
    setSelectedIds(new Set());
    setError(null);
    setStashedBordering([]);
    cascade.clearFrom(STAGE.series);
  }, [cascade]);

  const onLoaded = useCallback(
    (result: { collection: any; skipped: number }, label: string) => {
      setPolygons(result.collection);
      setSourceLabel(label);
      setSelectedIds(new Set());
      // Fields hidden from the previous polygons must not come back into these.
      setStashedBordering([]);
      setError(result.skipped > 0 ? `${result.skipped} feature(s) without polygon geometry were skipped.` : null);
      cascade.clearFrom(STAGE.series);
      requestFit(getGeoJsonBounds(result.collection));
    },
    [cascade, requestFit]
  );

  const loadFromDb = useCallback(
    async (url: string, sql: string, filterRows?: (rows: any[]) => any[]) => {
      const op = start(STAGE.polygons);
      setError(null);
      try {
        const result = await loadPolygonsFromDatabase(url, sql, op.abort.signal, filterRows);
        if (!op.cancelled) onLoaded(result, 'database');
      } catch (e) {
        if (!op.cancelled && !isCancelledError(e)) setError(errorMessage(e));
      } finally {
        end(op);
      }
    },
    [start, end, onLoaded]
  );

  /** Grow the result by one ring of neighbouring fields; the selection is kept. */
  const mergeFromDb = useCallback(
    async (url: string, sql: string) => {
      const op = start(STAGE.polygons);
      setError(null);
      try {
        const addition = await loadPolygonsFromDatabase(url, sql, op.abort.signal);
        if (op.cancelled) return;
        const { collection, addedCount } = mergePolygonCollections(polygons, addition);
        setPolygons(collection);
        setError(addedCount === 0 ? 'No new bordering fields found.' : null);
        requestFit(getGeoJsonBounds(collection));
      } catch (e) {
        if (!op.cancelled && !isCancelledError(e)) setError(errorMessage(e));
      } finally {
        end(op);
      }
    },
    [start, end, polygons, requestFit]
  );

  const loadFromFile = useCallback(
    async (file: File) => {
      const op = start(STAGE.polygons);
      setError(null);
      try {
        const result = await loadPolygonsFromFile(file);
        if (!op.cancelled) onLoaded(result, file.name);
      } catch (e) {
        if (!op.cancelled) setError(errorMessage(e));
      } finally {
        end(op);
      }
    },
    [start, end, onLoaded]
  );

  /**
   * Hide or restore the bordering fields of other species. Hiding stashes them
   * (out of the polygons and the selection) so the analysis ignores them; the
   * second press merges them back and re-selects what was selected.
   */
  const toggleBordering = useCallback(
    (selectedSpecies: string[]) => {
      if (stashedBordering.length > 0) {
        const { collection } = mergePolygonCollections(polygons, {
          collection: { type: 'FeatureCollection', features: stashedBordering },
          attributes: [],
          skipped: 0,
        });
        setPolygons(collection);
        const reselect = new Set(
          stashedBordering.filter(f => f.properties?.__wasSelected).map(f => String(f.properties?.NewID))
        );
        if (reselect.size > 0) {
          setSelectedIds(prev => {
            const next = new Set(prev);
            for (const f of collection.features) {
              if (reselect.has(String(f.properties?.NewID))) next.add(f.properties.__pid);
            }
            return next;
          });
        }
        setStashedBordering([]);
        return;
      }
      const chosen = new Set(selectedSpecies.filter(Boolean));
      const feats = polygons?.features || [];
      const hide = feats.filter((f: any) => f.properties?.crp_lbl != null && !chosen.has(f.properties.crp_lbl));
      if (hide.length === 0) return;
      const hidePids = new Set(hide.map((f: any) => f.properties?.__pid));
      setStashedBordering(
        hide.map((f: any) => ({ ...f, properties: { ...f.properties, __wasSelected: selectedIds.has(f.properties?.__pid) } }))
      );
      setSelectedIds(prev => new Set([...prev].filter(pid => !hidePids.has(pid))));
      setPolygons({ type: 'FeatureCollection', features: feats.filter((f: any) => !hidePids.has(f.properties?.__pid)) });
    },
    [polygons, selectedIds, stashedBordering]
  );

  // A selection change does not wipe the sorted pixels (an expensive snapshot):
  // step 3 flags them as stale instead.
  const toggle = useCallback((pid: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  }, []);

  /** Box draw: adds to the selection, never removes. */
  const selectByBox = useCallback((pids: number[]) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const pid of pids) next.add(pid);
      return next;
    });
  }, []);

  const selectAll = useCallback(
    () => setSelectedIds(new Set((polygons?.features || []).map((f: any) => f.properties.__pid))),
    [polygons]
  );
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  /** Put back what the cache held, unless the user got there first. */
  const restore = useCallback(
    (saved: { collection?: any; sourceLabel?: string; selection?: number[] | null; bordering?: any[] | null }) => {
      if (saved.collection) {
        setPolygons((prev: any) => prev ?? saved.collection);
        setSourceLabel(prev => prev || saved.sourceLabel || '');
      }
      if (saved.selection?.length) setSelectedIds(prev => (prev.size > 0 ? prev : new Set(saved.selection)));
      if (saved.bordering?.length) setStashedBordering(prev => (prev.length > 0 ? prev : saved.bordering!));
    },
    []
  );

  return {
    polygons,
    sourceLabel,
    selectedIds,
    selectedFeatures,
    selectionKey,
    busy,
    error,
    stashedBordering,
    loadFromDb,
    mergeFromDb,
    loadFromFile,
    toggleBordering,
    toggle,
    selectByBox,
    selectAll,
    clearSelection,
    clear,
    restore,
  };
}
export type PolygonsState = ReturnType<typeof usePolygons>;

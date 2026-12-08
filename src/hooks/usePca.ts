import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import { Bbox, bufferBboxMeters, getBboxIntersectionArea, getGeoJsonBounds } from '../lib/geo';
import { ExtractedField, PixelExtraction, PixelZone, featureKey } from '../lib/pixels';
import { pcaInput, pcaResult, pcaScoresToCsv, PcaOutput, PcaRunResult } from '../lib/pca';
import type { DrMethod } from '../lib/projections';
import { buffersOf, runWorker } from '../lib/run-worker';
import { fieldGapMeters, NEIGHBOUR_GAP_M } from '../lib/field-geometry';
import { parsePcaScope } from '../components/steps/PcaStep';
import pcaWorkerUrl from '../workers/pca.worker?worker&url';
import { Cascade, STAGE, errorMessage } from './workflow';
import type { ScenariosState } from './useScenarios';

/** Fit the axes on the pure pixels; show them against the pixels mixed with another species. */
const DEFAULT_FIT: PixelZone[] = ['pure'];
const DEFAULT_PROJECT: PixelZone[] = ['pure', 'mixed_other'];

export interface FieldGroups {
  groups: { id: string; items: ExtractedField[]; px: number }[];
  solo: ExtractedField[];
}

/**
 * The sorted fields grouped for the PCA's field list: connected components of
 * the neighbour graph (two fields are neighbours when their boundaries come
 * within a track's width), so a contiguous block never splits. By pixel count.
 */
function groupFields(fields: ExtractedField[], polygons: any | null): FieldGroups {
  const geomByKey = new Map<string, any>();
  for (const f of polygons?.features || []) {
    const k = featureKey(f);
    if (!geomByKey.has(k)) geomByKey.set(k, f);
  }
  const located = fields
    .map(p => {
      const f = geomByKey.get(p.key);
      const bbox = f ? getGeoJsonBounds(f) : null;
      return f && bbox ? { p, f, bbox } : null;
    })
    .filter((x): x is { p: ExtractedField; f: any; bbox: Bbox } => x !== null);

  const padded = located.map(x => bufferBboxMeters(x.bbox, NEIGHBOUR_GAP_M));
  const parent = located.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let i = 0; i < located.length; i++) {
    for (let j = i + 1; j < located.length; j++) {
      if (find(i) === find(j)) continue;
      if (getBboxIntersectionArea(padded[i], padded[j]) <= 0) continue;
      if (fieldGapMeters(located[i].f, located[j].f) <= NEIGHBOUR_GAP_M) parent[find(i)] = find(j);
    }
  }
  const comps = new Map<number, ExtractedField[]>();
  located.forEach((x, i) => {
    const root = find(i);
    (comps.get(root) ?? comps.set(root, []).get(root)!).push(x.p);
  });
  const groups = [...comps.values()]
    .filter(items => items.length >= 2)
    .map(items => {
      const sorted = items.sort((a, b) => b.total - a.total);
      return { id: sorted.map(p => p.pid).join('.'), items: sorted, px: sorted.reduce((s, p) => s + p.total, 0) };
    })
    .sort((a, b) => b.px - a.px);
  const grouped = new Set(groups.flatMap(g => g.items.map(i => i.key)));
  const solo = fields.filter(p => !grouped.has(p.key)).sort((a, b) => b.total - a.total);
  return { groups, solo };
}

/** Step 5: the PCA (or another embedding) of the pixel series, in a worker. */
export function usePca(
  cascade: Cascade,
  extraction: PixelExtraction | null,
  polygons: any | null,
  scenarios: ScenariosState,
  onShown: () => void
) {
  /** Fields (pids) the PCA runs on; null = all. Starts empty so the user picks deliberately. */
  const [fields, setFields] = useState<Set<number> | null>(new Set());
  const [fitZones, setFitZones] = useState<PixelZone[]>(DEFAULT_FIT);
  const [projectZones, setProjectZones] = useState<PixelZone[]>(DEFAULT_PROJECT);
  const [method, setMethod] = useState<DrMethod>('pca');
  const [result, setResult] = useState<PcaRunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runId = useRef(0);
  const clearResult = useCallback(() => {
    runId.current++; // a run in flight must not publish into the cleared step
    setResult(null);
    setError(null);
    setBusy(false);
  }, []);
  const clear = useCallback(() => {
    setFields(new Set());
    setFitZones(DEFAULT_FIT);
    setProjectZones(DEFAULT_PROJECT);
    clearResult();
  }, [clearResult]);
  cascade.register('pca', STAGE.pca, clear);

  const fieldGroups = useMemo(() => groupFields(extraction?.fields ?? [], polygons), [extraction, polygons]);

  const { clustering, pcaScope, seasonOnly, season } = scenarios;
  const run = useCallback(async () => {
    const x = extraction;
    if (!x) return;
    const id = ++runId.current;
    setBusy(true);
    setError(null);
    try {
      // The fields in play: the chosen scenario's, then the ticked ones.
      const scoped = parsePcaScope(pcaScope);
      let scopeKeys: Set<string> | null = null;
      if (scoped && clustering) {
        const group = clustering.groups.find(g => g.species === scoped.species);
        scopeKeys = new Set((group?.fields || []).filter(f => f.cluster === scoped.cluster).map(f => f.key));
      }
      const inPlay = x.fields.map(f => (!scopeKeys || scopeKeys.has(f.key)) && (fields === null || fields.has(f.pid)));
      const rows: number[] = [];
      for (let i = 0; i < x.n; i++) if (inPlay[x.field[i]]) rows.push(i);

      // The scoped scenario's own window when there is one, else the crops' shared overlap.
      let window = seasonOnly ? season?.window ?? null : null;
      if (seasonOnly && scoped && season?.perCluster) {
        const pc = season.perCluster.find(p => p.species === scoped.species && p.cluster === scoped.cluster);
        if (pc) window = pc.window;
      }
      const input = pcaInput(x, rows, {
        fitZones,
        projectZones,
        method,
        dateStart: window?.start,
        dateEnd: window?.end,
      });
      const transfer = buffersOf(input as unknown as Record<string, unknown>);
      // A newer run or a clear stops this one's worker rather than waiting for it.
      const out = await runWorker<PcaOutput>(pcaWorkerUrl, input, transfer, undefined, () => id !== runId.current);
      if (id !== runId.current) return; // a newer run took over
      setResult(pcaResult(x, rows, out, input));
      onShown();
    } catch (e) {
      if (id !== runId.current) return;
      setResult(null);
      setError(errorMessage(e));
    } finally {
      if (id === runId.current) setBusy(false);
    }
  }, [extraction, clustering, pcaScope, fields, fitZones, projectZones, method, seasonOnly, season, onShown]);

  // Changing the shown classes or the method in the results panel re-runs live.
  const live = useRef({ run, active: false });
  live.current = { run, active: result !== null };
  useEffect(() => {
    if (live.current.active) void live.current.run();
  }, [projectZones, method]);

  const exportCsv = useCallback(() => {
    if (!result) return;
    const blob = new Blob([pcaScoresToCsv(result)], { type: 'text/csv;charset=utf-8' });
    saveAs(blob, `pca_scores_${result.metric}_${new Date().toISOString().slice(0, 10)}.csv`);
  }, [result]);

  return {
    fields,
    setFields,
    fieldGroups,
    fitZones,
    setFitZones,
    projectZones,
    setProjectZones,
    method,
    setMethod,
    result,
    busy,
    error,
    run,
    exportCsv,
    clearResult,
  };
}
export type PcaState = ReturnType<typeof usePca>;

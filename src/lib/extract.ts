import type { RasterLayer } from '../types';
import { getGeoJsonBounds, projectToCrs, Bbox } from './geo';
import { polygonLabel } from './polygon-source';
import { CancelCheck, throwIfCancelled } from './cancel';
import { S2_PIXEL_M, S2_SIGMA_M } from './purity';
import { PurityJob, PurityJobResult, runPurityJob } from './purity-job';
import { ExtractedField, PixelExtraction, featureKey, sampleValues, sealColumns } from './pixels';
import { runWorker } from './run-worker';
import purityWorkerUrl from '../workers/purity.worker?worker&url';

/**
 * Step 3: the pixels of the fields, sorted into pure and mixed.
 *
 * Purity is the Pixel Grid Designer's model on the real polygons (purity.ts):
 * a pixel is pure when at least `threshold` of its signal comes from its own
 * field, and, when asked, only if it stays so wherever the image can land
 * within the CE90. The sorting runs in a worker; the values are then read from
 * the fetched scenes by lattice position, which is a few milliseconds.
 */

export interface ExtractOptions {
  metric: string;
  threshold: number;
  holdCe90: number | null;
  /** Every field under the imagery, rather than the selection. */
  allCovered: boolean;
}

export interface ExtractProgress {
  done: number;
  total: number;
  label: string;
}

type Classify = (job: PurityJob, onProgress: (done: number, total: number) => void, isCancelled?: CancelCheck) => Promise<PurityJobResult>;

/** In a worker where there is one (the app), inline elsewhere (the tests). */
export const classifyInWorker: Classify = (job, onProgress, isCancelled) =>
  typeof Worker === 'undefined'
    ? Promise.resolve(runPurityJob(job, onProgress))
    : runWorker<PurityJobResult>(purityWorkerUrl, job, [], onProgress, isCancelled);

const speciesOf = (f: any): string | null => {
  const s = f?.properties?.crp_lbl ?? f?.properties?.species;
  return s == null ? null : String(s);
};

/** One copy of each field: the neighbour-pairs query loads a field once per pair. */
function unique(features: any[]): any[] {
  const seen = new Set<string>();
  return features.filter(f => {
    const k = featureKey(f);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The lattice the analysis grids sit on: their CRS, at the 10 m pitch. */
function latticeOf(layers: RasterLayer[]): { crs: string } {
  for (const l of layers) {
    const g = l.analysisGrids?.[0] ?? l.data;
    const crs = g?.metadata?.crs;
    if (crs) return { crs };
  }
  throw new Error('The fetched scenes carry no coordinate system.');
}

const padDeg = (b: Bbox, m: number): Bbox => {
  const dLat = m / 111_320;
  const dLng = m / (111_320 * Math.max(0.2, Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180)));
  return [b[0] - dLng, b[1] - dLat, b[2] + dLng, b[3] + dLat];
};
const overlaps = (a: Bbox, b: Bbox) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export async function extractPixels(
  features: any[],
  layers: RasterLayer[],
  /** Every loaded polygon: the fields that can blur into the extracted ones. */
  context: any[],
  opts: ExtractOptions,
  onProgress: (p: ExtractProgress) => void,
  isCancelled?: CancelCheck,
  classify: Classify = classifyInWorker
): Promise<PixelExtraction> {
  if (features.length === 0) throw new Error('No polygons selected.');
  if (layers.length === 0) throw new Error('No imagery fetched.');
  const targets = unique(features);
  const targetKeys = new Set(targets.map(featureKey));
  const { crs } = latticeOf(layers);
  const res = S2_PIXEL_M;

  // The context fields within reach of a target (its pixels reach 10 m past
  // the field, and the blur another 36 m): only those can blur into them.
  const reachBoxes = targets.map(f => getGeoJsonBounds(f)).filter((b): b is Bbox => b !== null).map(b => padDeg(b, 60));
  const around = unique(context).filter(f => {
    if (targetKeys.has(featureKey(f))) return false;
    const b = getGeoJsonBounds(f);
    return b !== null && reachBoxes.some(r => overlaps(r, b));
  });

  const job: PurityJob = {
    crs,
    res,
    sigma: S2_SIGMA_M,
    threshold: opts.threshold,
    holdCe90: opts.holdCe90,
    fields: [
      ...targets.map(f => ({ geometry: f.geometry, species: speciesOf(f), extract: true })),
      ...around.map(f => ({ geometry: f.geometry, species: speciesOf(f), extract: false })),
    ],
  };
  onProgress({ done: 0, total: 1, label: `Sorting the pixels of ${targets.length.toLocaleString()} fields` });
  const r = await classify(
    job,
    (done, total) => onProgress({ done, total, label: `Sorting the pixels of ${targets.length.toLocaleString()} fields` }),
    isCancelled
  );
  throwIfCancelled(isCancelled);

  onProgress({ done: 0, total: 1, label: 'Reading the values from the scenes' });
  await new Promise(res => setTimeout(res, 0)); // let the label paint
  throwIfCancelled(isCancelled);
  const { dates, values: all } = sampleValues({ ...r, crs, res }, layers, opts.metric, projectToCrs);
  throwIfCancelled(isCancelled);
  const D = dates.length;

  // Keep the pixels seen at least once (a pixel outside every grid has no series).
  const keep: number[] = [];
  for (let i = 0; i < r.n; i++) {
    for (let d = 0; d < D; d++) {
      if (all[i * D + d] === all[i * D + d]) {
        keep.push(i);
        break;
      }
    }
  }
  if (keep.length === 0) {
    throw new Error('No pixel of these fields has a value in the fetched scenes. Make sure the imagery covers them.');
  }

  // Fields in table order, only those with pixels.
  const fieldIdx = new Map<number, number>();
  const fields: ExtractedField[] = [];
  const n = keep.length;
  const pick = <T extends Int32Array | Uint8Array | Float32Array | Float64Array>(a: T): T => {
    const out = new (a.constructor as any)(n) as T;
    for (let k = 0; k < n; k++) out[k] = a[keep[k]];
    return out;
  };
  const field = new Int32Array(n);
  const counts = [0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    const jf = r.field[keep[k]];
    let fi = fieldIdx.get(jf);
    if (fi === undefined) {
      const f = targets[jf];
      fi = fields.length;
      fieldIdx.set(jf, fi);
      fields.push({
        key: featureKey(f),
        pid: f.properties?.__pid ?? jf,
        label: polygonLabel(f),
        species: speciesOf(f) ?? 'unknown',
        props: f.properties ?? {},
        counts: [0, 0, 0, 0],
        total: 0,
      });
    }
    field[k] = fi;
    const z = r.zone[keep[k]];
    fields[fi].counts[z]++;
    fields[fi].total++;
    counts[z]++;
  }
  const values = new Float32Array(n * D);
  for (let k = 0; k < n; k++) values.set(all.subarray(keep[k] * D, keep[k] * D + D), k * D);

  onProgress({ done: 1, total: 1, label: 'Done' });
  return sealColumns({
    metric: opts.metric,
    dates,
    crs,
    res,
    sigma: S2_SIGMA_M,
    threshold: opts.threshold,
    holdCe90: opts.holdCe90,
    n,
    ix: pick(r.ix),
    iy: pick(r.iy),
    field,
    zone: pick(r.zone),
    own: pick(r.own),
    held: pick(r.held),
    other: pick(r.other),
    same: pick(r.same),
    open: pick(r.open),
    lng: pick(r.lng),
    lat: pick(r.lat),
    values,
    fields,
    counts,
    allCovered: opts.allCovered,
    createdAt: Date.now(),
  });
}

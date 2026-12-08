import { classifyPixels, prepareField, PurityField, PurityResult } from './purity';
import { projectToCrs, unprojectToWgs84 } from './geo';

/**
 * One purity run as plain data: what the worker is handed and what it hands
 * back. Kept apart from the extraction so the worker loads only the maths.
 */
export interface PurityJob {
  crs: string;
  res: number;
  sigma: number;
  threshold: number;
  holdCe90: number | null;
  /** Fields to extract (extract: true) and the fields around them that blur into them. */
  fields: { geometry: any; species: string | null; extract: boolean }[];
}

export type PurityJobResult = PurityResult & { lng: Float64Array; lat: Float64Array };

/** Project, classify, and place every pixel in longitude and latitude. `field` indexes job.fields. */
export function runPurityJob(job: PurityJob, onProgress?: (done: number, total: number) => void): PurityJobResult {
  const project = (lng: number, lat: number) => projectToCrs(job.crs, lng, lat);
  const keep: number[] = [];
  const fields: PurityField[] = [];
  job.fields.forEach((f, k) => {
    const p = prepareField(f.geometry, project);
    if (!p) return;
    keep.push(k);
    fields.push({ ...p, species: f.species, extract: f.extract });
  });
  const r = classifyPixels(fields, { res: job.res, sigma: job.sigma, threshold: job.threshold, holdCe90: job.holdCe90 }, onProgress);
  const lng = new Float64Array(r.n);
  const lat = new Float64Array(r.n);
  for (let i = 0; i < r.n; i++) {
    const [lo, la] = unprojectToWgs84(job.crs, (r.ix[i] + 0.5) * job.res, (r.iy[i] + 0.5) * job.res);
    lng[i] = lo;
    lat[i] = la;
  }
  const field = new Int32Array(r.n);
  for (let i = 0; i < r.n; i++) field[i] = keep[r.field[i]];
  return { ...r, field, lng, lat };
}

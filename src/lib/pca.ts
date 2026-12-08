import { embed, DrMethod } from './projections';
import { PixelExtraction, PixelZone, ZONES, ZONE_CODE, pixelId } from './pixels';

/**
 * PCA on pixel time series.
 *
 * Each pixel is one observation; its features are the metric values at every
 * retained date. Fitting and projection are decoupled: the axes are computed
 * from the pixels of the `fitZones` classes only, and the pixels of the
 * `projectZones` classes are placed in that space (with the fit's centering).
 * E.g. fit on the pure pixels and project the mixed ones to see how far the
 * mixing pulls them from the pure within-field signal.
 *
 * The work is in `computePca`, plain arrays in and out, so it runs in a worker
 * (pca.worker.ts); `runPixelPca` builds the input from the pixel table and
 * turns the answer back into rows.
 */

export const ALL_PIXEL_ZONES: PixelZone[] = [...ZONES];

export interface PcaFitOptions {
  /** Classes whose pixels define the principal axes. Default: all. */
  fitZones?: PixelZone[];
  /** Classes projected (displayed) in the fitted space. Default: all. */
  projectZones?: PixelZone[];
  method?: DrMethod;
  /** Keep only acquisition dates >= this (YYYY-MM-DD): the growing-season start. */
  dateStart?: string;
  /** Keep only acquisition dates <= this (YYYY-MM-DD): the growing-season end. */
  dateEnd?: string;
}

/** What the worker is handed: the chosen pixels only. */
export interface PcaInput {
  dates: string[];
  /** m x dates.length, NaN where unobserved. */
  values: Float32Array;
  zone: Uint8Array;
  lng: Float64Array;
  lat: Float64Array;
  fitCodes: number[];
  projectCodes: number[];
  method: DrMethod;
  dateStart?: string;
  dateEnd?: string;
}

export interface PcaOutput {
  /** Input rows that got coordinates, and their scores (row-major, `components` per row). */
  index: Int32Array;
  scores: Float64Array;
  components: number;
  explained: number[];
  cumulative: number[];
  loadings: number[][];
  dates: string[];
  interpolatedFraction: number;
  fitCount: number;
  droppedPixels: number;
  subsampled: boolean;
}

export interface PcaPixelScore {
  /** Row of the pixel table. */
  index: number;
  pixelId: string;
  zone: PixelZone;
  polygonId: string | number | undefined;
  lng: number;
  lat: number;
  scores: number[];
  /** Share of the pixel's signal from its own field. */
  own: number;
  /** The field's attributes (shared, not a copy). */
  properties: Record<string, any>;
}

export interface PcaRunResult {
  rows: PcaPixelScore[];
  /** % of variance explained per component (0-100). */
  explained: number[];
  cumulative: number[];
  /** Acquisition dates used as the feature axis, sorted. */
  dates: string[];
  /** Fraction of matrix cells filled by interpolation (a pixel not imaged that date). */
  interpolatedFraction: number;
  /** loadings[component][dateIndex] */
  loadings: number[][];
  metric: string;
  components: number;
  droppedPixels: number;
  fitZones: PixelZone[];
  projectZones: PixelZone[];
  fitCount: number;
  method: DrMethod;
  /** True when the method embedded only a subsample (the nonlinear ones). */
  subsampled: boolean;
  /** The purity model of the extraction, for the CSV. */
  threshold: number;
  holdCe90: number | null;
}

/** Copy the chosen rows of the table into a worker input. */
export function pcaInput(x: PixelExtraction, rows: ArrayLike<number>, options: PcaFitOptions = {}): PcaInput {
  const D = x.dates.length;
  const m = rows.length;
  const values = new Float32Array(m * D);
  const zone = new Uint8Array(m);
  const lng = new Float64Array(m);
  const lat = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const i = rows[k];
    values.set(x.values.subarray(i * D, i * D + D), k * D);
    zone[k] = x.zone[i];
    lng[k] = x.lng[i];
    lat[k] = x.lat[i];
  }
  const fit = options.fitZones?.length ? options.fitZones : ALL_PIXEL_ZONES;
  const project = options.projectZones?.length ? options.projectZones : ALL_PIXEL_ZONES;
  return {
    dates: x.dates,
    values,
    zone,
    lng,
    lat,
    fitCodes: fit.map(z => ZONE_CODE[z]),
    projectCodes: project.map(z => ZONE_CODE[z]),
    method: options.method ?? 'pca',
    dateStart: options.dateStart,
    dateEnd: options.dateEnd,
  };
}

export function computePca(input: PcaInput): PcaOutput {
  const fitSet = new Set(input.fitCodes);
  const projectSet = new Set(input.projectCodes);
  const m = input.zone.length;
  const D0 = input.dates.length;
  const fitRows: number[] = [];
  const projRows: number[] = [];
  for (let k = 0; k < m; k++) {
    if (fitSet.has(input.zone[k])) fitRows.push(k);
    if (projectSet.has(input.zone[k])) projRows.push(k);
  }
  if (fitRows.length < 10) {
    throw new Error(`Only ${fitRows.length} pixels in the fit classes, too few to fit the axes. Add classes or fields.`);
  }
  if (projRows.length === 0) {
    throw new Error('No pixels in the projected classes. Tick at least one class to place in the space.');
  }

  // Feature axis: the dates a meaningful share of the pixels actually observed.
  // Fields imaged on different overpasses need not share dates.
  const obs = new Int32Array(D0);
  for (let k = 0; k < m; k++) {
    const z = input.zone[k];
    if (!fitSet.has(z) && !projectSet.has(z)) continue;
    for (let d = 0; d < D0; d++) {
      const v = input.values[k * D0 + d];
      if (v === v) obs[d]++;
    }
  }
  const minObs = Math.max(5, m * 0.02);
  let cols = input.dates.map((_, d) => d).filter(d => obs[d] >= minObs);
  // Growing-season window (ISO dates compare chronologically).
  if (input.dateStart) cols = cols.filter(d => input.dates[d] >= input.dateStart!);
  if (input.dateEnd) cols = cols.filter(d => input.dates[d] <= input.dateEnd!);
  const dates = cols.map(d => input.dates[d]);
  if (dates.length < 3) {
    const windowed = input.dateStart || input.dateEnd;
    throw new Error(
      `Only ${dates.length} acquisition date(s) ${windowed ? 'in the growing-season window' : 'across the selection'}, at least 3 are needed. ${
        windowed ? 'Fetch more dates across the year (the window keeps only the in-season ones).' : 'Fetch more scenes or widen the period.'
      }`
    );
  }
  const D = dates.length;
  const axisT = dates.map(d => Date.parse(d));
  const axisSpan = axisT[D - 1] - axisT[0] || 1;

  // Resample one pixel onto the axis: a gap (another overpass, a cloud) is filled
  // by interpolating the pixel's own curve, ends held flat. Pixels with too few
  // observations, or not spanning half the period, are dropped, not fabricated.
  const MIN_OBS = 3;
  const MIN_SPAN = 0.5;
  let interpolatedCells = 0;
  let totalCells = 0;
  const raw = new Float64Array(D);
  const resampleRow = (k: number): number[] | null => {
    let first = -1, last = -1, count = 0;
    for (let c = 0; c < D; c++) {
      const v = input.values[k * D0 + cols[c]];
      raw[c] = v;
      if (v === v) {
        if (first < 0) first = c;
        last = c;
        count++;
      }
    }
    if (count < MIN_OBS) return null;
    if (axisT[last] - axisT[first] < MIN_SPAN * axisSpan) return null;
    const row = new Array<number>(D);
    for (let c = 0; c < D; c++) {
      totalCells++;
      if (raw[c] === raw[c]) { row[c] = raw[c]; continue; }
      interpolatedCells++;
      if (c < first) { row[c] = raw[first]; continue; }
      if (c > last) { row[c] = raw[last]; continue; }
      let a = c - 1; while (raw[a] !== raw[a]) a--;
      let b = c + 1; while (raw[b] !== raw[b]) b++;
      const f = (axisT[c] - axisT[a]) / (axisT[b] - axisT[a] || 1);
      row[c] = raw[a] + f * (raw[b] - raw[a]);
    }
    return row;
  };

  // A pixel both fitted and projected (the pure ones, by default) is resampled
  // once and its row shared.
  const done: (number[] | null | undefined)[] = new Array(m);
  const rowOf = (k: number): number[] | null => {
    let row = done[k];
    if (row === undefined) done[k] = row = resampleRow(k);
    return row;
  };
  const fit: number[][] = [];
  const fitPos: [number, number][] = [];
  for (const k of fitRows) {
    const row = rowOf(k);
    if (row) {
      fit.push(row);
      fitPos.push([input.lng[k], input.lat[k]]);
    }
  }
  if (fit.length < 10) {
    throw new Error(`Only ${fit.length} fit pixels span enough of the period to build a time series. Fetch more scenes or widen the period.`);
  }
  const proj: number[][] = [];
  const kept: number[] = [];
  for (const k of projRows) {
    const row = rowOf(k);
    if (row) {
      proj.push(row);
      kept.push(k);
    }
  }
  if (kept.length === 0) throw new Error('No projected-class pixel spans enough of the period to place in the space.');

  const components = Math.min(3, D);
  const r = embed(input.method, { fit, proj, fitPos, components });
  const index = new Int32Array(r.index.length);
  const scores = new Float64Array(r.index.length * components);
  r.index.forEach((pi, j) => {
    index[j] = kept[pi];
    for (let c = 0; c < components; c++) scores[j * components + c] = r.scores[j][c] ?? 0;
  });
  const cumulative = r.explained.reduce<number[]>((acc, v) => {
    acc.push((acc[acc.length - 1] || 0) + v);
    return acc;
  }, []);
  return {
    index,
    scores,
    components,
    explained: r.explained,
    cumulative,
    loadings: r.loadings,
    dates,
    interpolatedFraction: totalCells > 0 ? interpolatedCells / totalCells : 0,
    fitCount: fit.length,
    droppedPixels: projRows.length - kept.length,
    subsampled: r.index.length < kept.length,
  };
}

/** Rows of the PCA result, back on the pixel table. `rows` are the table rows pcaInput was given. */
export function pcaResult(x: PixelExtraction, rows: ArrayLike<number>, out: PcaOutput, input: PcaInput): PcaRunResult {
  const C = out.components;
  const result: PcaPixelScore[] = new Array(out.index.length);
  for (let j = 0; j < out.index.length; j++) {
    const i = rows[out.index[j]];
    const fld = x.fields[x.field[i]];
    result[j] = {
      index: i,
      pixelId: pixelId(x, i),
      zone: ZONES[x.zone[i]],
      polygonId: fld?.props?.polygon_id ?? fld?.pid,
      lng: x.lng[i],
      lat: x.lat[i],
      scores: Array.from(out.scores.subarray(j * C, j * C + C)),
      own: x.own[i],
      properties: fld?.props ?? {},
    };
  }
  const run = {
    explained: out.explained,
    cumulative: out.cumulative,
    dates: out.dates,
    interpolatedFraction: out.interpolatedFraction,
    loadings: out.loadings,
    metric: x.metric,
    components: C,
    droppedPixels: out.droppedPixels,
    fitZones: input.fitCodes.map(c => ZONES[c]),
    projectZones: input.projectCodes.map(c => ZONES[c]),
    fitCount: out.fitCount,
    method: input.method,
    subsampled: out.subsampled,
    threshold: x.threshold,
    holdCe90: x.holdCe90,
  } as Omit<PcaRunResult, 'rows'> as PcaRunResult;
  // Not enumerable, like the pixel table's columns (pixels.ts sealColumns):
  // React's development build would otherwise list every row on each render.
  Object.defineProperty(run, 'rows', { value: result, enumerable: false, writable: true, configurable: true });
  return run;
}

/** Serialize PCA scores to CSV for downstream analysis (R, Python...). */
export function pcaScoresToCsv(result: PcaRunResult): string {
  const header = [
    'pixel_id',
    'polygon_id',
    'field',
    'species',
    'zone',
    'lng',
    'lat',
    'own_share',
    ...result.explained.map((_, i) => `PC${i + 1}`),
  ];
  const q = (s: unknown) => {
    const t = s == null ? '' : String(s);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = [header.join(',')];
  for (const row of result.rows) {
    lines.push(
      [
        row.pixelId,
        q(row.polygonId),
        q(row.properties.NewID ?? ''),
        q(row.properties.crp_lbl ?? row.properties.species ?? ''),
        row.zone,
        row.lng.toFixed(6),
        row.lat.toFixed(6),
        row.own.toFixed(4),
        ...row.scores.map(s => s.toFixed(6)),
      ].join(',')
    );
  }
  return lines.join('\n');
}

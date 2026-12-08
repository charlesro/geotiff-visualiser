/**
 * The extracted pixels, as one compact table.
 *
 * Every pixel of the extracted fields is one row: where it is on the 10 m
 * lattice, which field it belongs to, how pure it is, and its metric value on
 * every date. Columns are typed arrays rather than one GeoJSON point per pixel:
 * a selection of a few hundred fields has around 100,000 pixels, and as point
 * features (each carrying its field's attributes and one property per date)
 * they took most of the memory and most of the time of every later step.
 *
 * The table is plain data (typed arrays and small objects). Its per-pixel
 * columns are non-enumerable (see sealColumns), so the cache stores
 * `storableExtraction(x)`; everything else reads it as a plain object.
 */

import { ZONE_MIXED_OPEN, ZONE_MIXED_OTHER, ZONE_MIXED_SAME, ZONE_PURE } from './purity';

export type PixelZone = 'pure' | 'mixed_other' | 'mixed_same' | 'mixed_open';

/** Zone keys by code: ZONES[code]. */
export const ZONES: PixelZone[] = ['pure', 'mixed_other', 'mixed_same', 'mixed_open'];
export const ZONE_CODE: Record<PixelZone, number> = {
  pure: ZONE_PURE,
  mixed_other: ZONE_MIXED_OTHER,
  mixed_same: ZONE_MIXED_SAME,
  mixed_open: ZONE_MIXED_OPEN,
};

export const METRICS = [
  { value: 'NDVI', label: 'NDVI, (B08 - B04) / (B08 + B04)' },
  { value: 'EVI', label: 'EVI, enhanced vegetation index' },
  { value: 'B08', label: 'B08, near-infrared reflectance' },
  { value: 'B04', label: 'B04, red reflectance' },
];

export interface ExtractedField {
  key: string;
  pid: number;
  label: string;
  species: string;
  /** The polygon's own attributes (shared by its pixels, never copied per pixel). */
  props: Record<string, any>;
  /** Pixels per zone, indexed by zone code. */
  counts: number[];
  total: number;
}

export interface PixelExtraction {
  metric: string;
  /** Sorted acquisition dates: the columns of `values`. */
  dates: string[];
  /** Lattice CRS and pitch: pixel i is centred at ((ix + 0.5) res, (iy + 0.5) res) in `crs`. */
  crs: string;
  res: number;
  /** The purity model the zones were sorted with. */
  sigma: number;
  threshold: number;
  holdCe90: number | null;

  n: number;
  ix: Int32Array;
  iy: Int32Array;
  /** Index into `fields`. */
  field: Int32Array;
  zone: Uint8Array;
  own: Float32Array;
  held: Float32Array;
  other: Float32Array;
  same: Float32Array;
  open: Float32Array;
  lng: Float64Array;
  lat: Float64Array;
  /** n x dates.length, row-major; NaN where the pixel was not seen that date. */
  values: Float32Array;

  fields: ExtractedField[];
  /** Pixels per zone code over the whole table. */
  counts: number[];
  /** True when every field under the imagery was extracted, not only the selection. */
  allCovered: boolean;
  createdAt: number;
}

/** The per-pixel columns: everything that grows with the number of pixels. */
const PIXEL_COLUMNS = ['ix', 'iy', 'field', 'zone', 'own', 'held', 'other', 'same', 'open', 'lng', 'lat', 'values'] as const;

/**
 * Turn the per-pixel columns into non-enumerable properties; reading them is
 * unchanged. React's development build describes every changed prop on its
 * performance track by walking it with for...in, which lists every element
 * of a typed array: on 80 000 pixels x 12 dates that was about a million
 * entries for each component given the table, 2.5 s of a 3.3 s sort.
 * Structured cloning keeps enumerable properties only, so the cache stores
 * the columns apart (storedParts) and seals what it restores.
 */
export function sealColumns(x: PixelExtraction): PixelExtraction {
  for (const k of PIXEL_COLUMNS) {
    Object.defineProperty(x, k, { value: x[k], enumerable: false, writable: true, configurable: true });
  }
  return x;
}

type Column = Int32Array | Uint8Array | Float32Array | Float64Array;
const COLUMN_TYPES: Record<string, new (n: number) => Column> = { Int32Array, Uint8Array, Float32Array, Float64Array };
/** A cache part stays well under IndexedDB's 127 MiB per value. */
const PART_BYTES = 32 * 1024 * 1024;
export interface StoredPart {
  col: string;
  from: number;
  data: Column;
}

/**
 * The table as the cache stores it: a head (everything but the columns) and
 * the columns cut into parts (persist.ts cacheSetParts). Structured cloning
 * keeps enumerable properties only, which the columns are not, and a
 * typed-array view would carry its whole buffer, so each part is a copy.
 */
export function storedParts(x: PixelExtraction): { head: Record<string, any>; parts: StoredPart[] } {
  const head: Record<string, any> = { ...x };
  const columns: Record<string, { type: string; length: number }> = {};
  const parts: StoredPart[] = [];
  for (const k of PIXEL_COLUMNS) {
    delete head[k];
    const a = x[k] as Column;
    columns[k] = { type: a.constructor.name, length: a.length };
    const step = Math.max(1, Math.floor(PART_BYTES / a.BYTES_PER_ELEMENT));
    for (let from = 0; from < a.length; from += step) parts.push({ col: k, from, data: a.slice(from, from + step) as Column });
  }
  head.columns = columns;
  return { head, parts };
}

/** The table back from its head and parts, columns sealed; null if they do not fit together. */
export function fromStoredParts(head: Record<string, any>, parts: StoredPart[]): PixelExtraction | null {
  const columns = head.columns as Record<string, { type: string; length: number }> | undefined;
  if (!columns) return null;
  const x: Record<string, any> = { ...head };
  delete x.columns;
  delete x.parts;
  for (const k of PIXEL_COLUMNS) {
    const c = columns[k];
    const C = c && COLUMN_TYPES[c.type];
    if (!C) return null;
    x[k] = new C(c.length);
  }
  let filled = 0;
  for (const p of parts) {
    const col = x[p.col] as Column | undefined;
    if (!col || p.from + p.data.length > col.length) return null;
    col.set(p.data as any, p.from);
    filled += p.data.length;
  }
  if (filled !== PIXEL_COLUMNS.reduce((s, k) => s + columns[k].length, 0)) return null;
  return sealColumns(x as PixelExtraction);
}

/** A polygon's identity: the neighbour-pairs query loads a field once per pair. */
export const featureKey = (f: any): string => String(f?.properties?.NewID ?? `pid:${f?.properties?.__pid}`);
/** The same identity from a properties object. */
export const fieldKeyOf = (props: any): string => String(props?.NewID ?? `pid:${props?.__pid}`);

export const pixelId = (x: Pick<PixelExtraction, 'ix' | 'iy'>, i: number): string => `${x.ix[i]}_${x.iy[i]}`;
export const zoneOf = (x: Pick<PixelExtraction, 'zone'>, i: number): PixelZone => ZONES[x.zone[i]];

/** Lattice cell -> pixel row, for clicks on the map. */
export function cellIndex(x: PixelExtraction): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 0; i < x.n; i++) m.set(x.ix[i] * 2_000_000 + x.iy[i], i);
  return m;
}

// ---------------------------------------------------------------------------
// Reading the metric from the fetched scenes
// ---------------------------------------------------------------------------

const valid = (v: number | undefined): v is number => v !== undefined && v !== 0 && v === v && v !== Infinity && v !== -Infinity;

/**
 * The metric at one cell of a grid, or NaN. 0 is the Sentinel-2 nodata fill: a
 * cell the date's swath did not image has no observation, never an NDVI of 0.
 */
export function metricReader(bands: Record<string, Float32Array> | undefined, metric: string): ((o: number) => number) | null {
  if (!bands) return null;
  const nir = bands['B08'] ?? bands['8'];
  const red = bands['B04'] ?? bands['4'];
  const blue = bands['B02'] ?? bands['2'];
  if (metric === 'NDVI') {
    if (!nir || !red) return null;
    return o => {
      const n = nir[o], r = red[o];
      return valid(n) && valid(r) ? (n - r) / (n + r || 1) : NaN;
    };
  }
  if (metric === 'EVI') {
    if (!nir || !red || !blue) return null;
    return o => {
      const n = nir[o], r = red[o], b = blue[o];
      return valid(n) && valid(r) && valid(b) ? 2.5 * ((n - r) / (n + 6 * r - 7.5 * b + 10000 || 1)) : NaN;
    };
  }
  const band = bands[metric] ?? bands[metric.replace('B0', '')] ?? bands[metric.replace('B', '')];
  if (!band) return null;
  return o => (valid(band[o]) ? band[o] : NaN);
}

/** What a grid needs to be read by lattice index. */
interface GridGeom {
  crs: string;
  x0: number;
  y1: number;
  rx: number;
  ry: number;
  w: number;
  h: number;
  /** Raster cells per native cell (the grids are read at native size, so 1). */
  sx: number;
  sy: number;
}

function gridGeom(g: any): GridGeom | null {
  const m = g?.metadata;
  const bb = m?.originalBbox;
  if (!m || !bb || !m.originalWidth || !m.originalHeight) return null;
  const rx = (bb[2] - bb[0]) / m.originalWidth;
  const ry = (bb[3] - bb[1]) / m.originalHeight;
  const nw = m.windowWidth || m.originalWidth;
  const nh = m.windowHeight || m.originalHeight;
  return {
    crs: m.crs || 'EPSG:4326',
    x0: bb[0] + (m.windowOffsetX || 0) * rx,
    y1: bb[3] - (m.windowOffsetY || 0) * ry,
    rx,
    ry,
    w: m.width,
    h: m.height,
    sx: m.width / nw,
    sy: m.height / nh,
  };
}

const geomKey = (g: GridGeom) => `${g.crs}|${g.x0}|${g.y1}|${g.rx}|${g.ry}|${g.w}|${g.h}|${g.sx}|${g.sy}`;

/** Pixels are found by 128-cell blocks (1.28 km at 10 m), so a grid only visits the pixels near it. */
const BLOCK_CELLS = 128;

/**
 * Fill `values` (n x dates) from the scenes. Every pixel is looked up by its
 * lattice position in the 10 m analysis grids (or the scene mosaic when there
 * are none); the first grid holding a valid value wins. Grids are the same
 * windows on every date, so which pixels each one holds, and where, is worked
 * out once per grid and kept as a short list. A grid in another CRS (a date
 * whose tiles sit in the next UTM zone) is read through the pixel's longitude
 * and latitude, projected once per CRS.
 */
export function sampleValues(
  x: Pick<PixelExtraction, 'n' | 'ix' | 'iy' | 'lng' | 'lat' | 'crs' | 'res'>,
  layers: { datetime?: string; data?: any; analysisGrids?: any[] }[],
  metric: string,
  project: (crs: string, lng: number, lat: number) => [number, number]
): { dates: string[]; values: Float32Array } {
  const byDate = new Map<string, typeof layers>();
  for (const l of layers) {
    const d = l.datetime ? l.datetime.slice(0, 10) : '';
    if (!d) continue;
    const list = byDate.get(d);
    if (list) list.push(l);
    else byDate.set(d, [l]);
  }
  const dates = Array.from(byDate.keys()).sort();
  const D = dates.length;
  const n = x.n;
  const values = new Float32Array(n * D).fill(NaN);

  // Every pixel centre in a CRS, with the pixels bucketed by block of that CRS.
  interface Frame { px: Float64Array; py: Float64Array; blocks: Map<number, number[]> }
  const frames = new Map<string, Frame>();
  const blockM = BLOCK_CELLS * x.res;
  const bkey = (bx: number, by: number) => bx * 1_000_003 + by;
  const frameOf = (crs: string): Frame => {
    let f = frames.get(crs);
    if (f) return f;
    const px = new Float64Array(n), py = new Float64Array(n);
    const native = crs === x.crs;
    const blocks = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      if (native) {
        px[i] = (x.ix[i] + 0.5) * x.res;
        py[i] = (x.iy[i] + 0.5) * x.res;
      } else {
        const p = project(crs, x.lng[i], x.lat[i]);
        px[i] = p[0];
        py[i] = p[1];
      }
      const k = bkey(Math.floor(px[i] / blockM), Math.floor(py[i] / blockM));
      const list = blocks.get(k);
      if (list) list.push(i);
      else blocks.set(k, [i]);
    }
    f = { px, py, blocks };
    frames.set(crs, f);
    return f;
  };

  // Per grid geometry: the pixels inside it and their offsets in it.
  interface Lookup { idx: Int32Array; off: Int32Array }
  const lookups = new Map<string, Lookup>();
  const lookupOf = (g: GridGeom): Lookup => {
    const key = geomKey(g);
    let l = lookups.get(key);
    if (l) return l;
    const { px, py, blocks } = frameOf(g.crs);
    const xEnd = g.x0 + (g.w / g.sx) * g.rx;
    const yStart = g.y1 - (g.h / g.sy) * g.ry;
    const idx: number[] = [], off: number[] = [];
    for (let bx = Math.floor(g.x0 / blockM); bx <= Math.floor(xEnd / blockM); bx++) {
      for (let by = Math.floor(yStart / blockM); by <= Math.floor(g.y1 / blockM); by++) {
        const list = blocks.get(bkey(bx, by));
        if (!list) continue;
        for (const i of list) {
          const col = Math.floor(((px[i] - g.x0) / g.rx) * g.sx);
          const row = Math.floor(((g.y1 - py[i]) / g.ry) * g.sy);
          if (col >= 0 && col < g.w && row >= 0 && row < g.h) {
            idx.push(i);
            off.push(row * g.w + col);
          }
        }
      }
    }
    l = { idx: Int32Array.from(idx), off: Int32Array.from(off) };
    lookups.set(key, l);
    return l;
  };

  dates.forEach((date, di) => {
    for (const layer of byDate.get(date)!) {
      const grids = layer.analysisGrids?.length ? layer.analysisGrids : layer.data ? [layer.data] : [];
      for (const grid of grids) {
        const read = metricReader(grid?.bandData, metric);
        const geom = gridGeom(grid);
        if (!read || !geom) continue;
        const { idx, off } = lookupOf(geom);
        for (let k = 0; k < idx.length; k++) {
          const cell = idx[k] * D + di;
          if (values[cell] === values[cell]) continue; // already has a value
          const v = read(off[k]);
          if (v === v) values[cell] = v;
        }
      }
    }
  });
  return { dates, values };
}

// ---------------------------------------------------------------------------
// Views used by the later steps
// ---------------------------------------------------------------------------

/** Each field's mean curve over all dates (NaN where unobserved), from its pure pixels, or its mixed ones when it has none. */
export interface FieldCurve {
  key: string;
  pid: number | undefined;
  label: string;
  species: string;
  curve: number[];
  pixelCount: number;
}

export function fieldCurves(x: PixelExtraction): { fields: FieldCurve[]; dates: string[]; metric: string } {
  const D = x.dates.length;
  const F = x.fields.length;
  const pureSum = new Float64Array(F * D), pureN = new Int32Array(F * D);
  const mixSum = new Float64Array(F * D), mixN = new Int32Array(F * D);
  for (let i = 0; i < x.n; i++) {
    const f = x.field[i];
    const pure = x.zone[i] === ZONE_PURE;
    const sum = pure ? pureSum : mixSum;
    const cnt = pure ? pureN : mixN;
    for (let d = 0; d < D; d++) {
      const v = x.values[i * D + d];
      if (v === v) {
        sum[f * D + d] += v;
        cnt[f * D + d]++;
      }
    }
  }
  const fields = x.fields.map((fld, f) => {
    const usePure = fld.counts[ZONE_PURE] > 0;
    const sum = usePure ? pureSum : mixSum;
    const cnt = usePure ? pureN : mixN;
    const curve = Array.from({ length: D }, (_, d) => (cnt[f * D + d] > 0 ? sum[f * D + d] / cnt[f * D + d] : NaN));
    return {
      key: fld.key,
      pid: fld.pid,
      label: fld.label,
      species: fld.species,
      curve,
      pixelCount: usePure ? fld.counts[ZONE_PURE] : fld.total - fld.counts[ZONE_PURE],
    };
  });
  return { fields: fields.filter(f => f.pixelCount > 0), dates: x.dates, metric: x.metric };
}

/** One pixel of the inspected field, for the NDVI chart. */
export interface InspectPixel {
  id: string;
  zone: PixelZone;
  lng: number;
  lat: number;
  own: number;
  values: Record<string, number>;
}

export interface FieldInspection {
  label: string;
  metric: string;
  dates: string[];
  /** Mean of each zone per date. */
  series: ({ date: string } & Partial<Record<PixelZone, number>>)[];
  pixels: InspectPixel[];
  counts: number[];
  threshold: number;
  holdCe90: number | null;
}

/** The chart of one field: its zone means per date and every pixel's curve. */
export function inspectField(x: PixelExtraction, fieldIndex: number): FieldInspection {
  const D = x.dates.length;
  const sums = new Float64Array(4 * D), cnts = new Int32Array(4 * D);
  const pixels: InspectPixel[] = [];
  for (let i = 0; i < x.n; i++) {
    if (x.field[i] !== fieldIndex) continue;
    const z = x.zone[i];
    const values: Record<string, number> = {};
    for (let d = 0; d < D; d++) {
      const v = x.values[i * D + d];
      if (v === v) {
        values[x.dates[d]] = v;
        sums[z * D + d] += v;
        cnts[z * D + d]++;
      }
    }
    pixels.push({ id: pixelId(x, i), zone: ZONES[z], lng: x.lng[i], lat: x.lat[i], own: x.own[i], values });
  }
  const series = x.dates.map((date, d) => {
    const p: { date: string } & Partial<Record<PixelZone, number>> = { date };
    ZONES.forEach((zk, z) => {
      if (cnts[z * D + d] > 0) p[zk] = sums[z * D + d] / cnts[z * D + d];
    });
    return p;
  });
  const fld = x.fields[fieldIndex];
  return {
    label: fld?.label ?? 'Field',
    metric: x.metric,
    dates: x.dates,
    series,
    pixels,
    counts: fld?.counts ?? [0, 0, 0, 0],
    threshold: x.threshold,
    holdCe90: x.holdCe90,
  };
}

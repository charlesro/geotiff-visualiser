/**
 * Pixel purity on real field polygons: how much of a Sentinel-2 pixel's signal
 * comes from each field.
 *
 * The model is the Pixel Grid Designer's: a pixel sees the ground through an
 * isotropic Gaussian of sigma = FWHM / 2.3548 centred on the pixel centre, with
 * nothing added for the pixel's own square (the measured FWHM already contains
 * the detector). A pixel is pure when at least `threshold` of that signal comes
 * from one field, and it holds when it stays pure for the same field wherever
 * the image can land within the CE90.
 *
 * The share of a polygon is the integral of the Gaussian over it. By Green's
 * theorem that area integral is a line integral along the rings,
 *
 *   share = sum over edges of  integral of Phi((x - cx) / s) phi((y - cy) / s) / s dy
 *
 * so horizontal edges cost nothing, edges far to the left give 0, edges far to
 * the right give a difference of two Phi values, and only the stretch of an edge
 * near the pixel needs quadrature (5-point Gauss-Legendre on pieces no longer
 * than one sigma). Exact for any polygon, holes and multipolygons included.
 *
 * No DOM, no imports: this file runs in the purity worker and in the tests.
 */

/** Sentinel-2 10 m: the designer's figures (sensors.ts, 's2-10'). */
export const S2_PIXEL_M = 10;
/** Measured FWHM of the 10 m bands, metres. */
export const S2_FWHM_M = 14;
/** FWHM = 2.3548 sigma. */
export const FWHM_PER_SIGMA = 2.3548;
export const S2_SIGMA_M = S2_FWHM_M / FWHM_PER_SIGMA;
/** Geolocation as delivered, CE90 in metres (the designer's 's2-10' geo). */
export const S2_CE90_M = 10.96;
/** Share of the signal a pixel needs from its own field to count as pure. */
export const PURITY_DEFAULT = 0.9;
/**
 * Directions the image is pushed in for "holds within the CE90". A real field
 * has no single orientation, so the 8 directions of a designed trial (set on
 * the trial's own angle) become 16: no border is then pushed less than
 * cos(11.25 deg) = 0.98 of the CE90.
 */
export const HOLD_DIRECTIONS = 16;
/**
 * A field that gives a mixed pixel less than this share of its signal does not
 * name it. At 1 %, a field counts up to 2.33 sigma (13.8 m) from the pixel
 * centre: about the old buffer rule's reach (the pixel's distance to its border
 * plus a 12 m gap).
 */
export const MIX_MIN = 0.01;

/**
 * Standard normal CDF (Abramowitz and Stegun 26.2.17, absolute error under
 * 7.5e-8): the designer's normCdf (plot-size.ts), same constants.
 */
export function normCdf(z: number): number {
  if (z >= 8.3) return 1;
  if (z <= -8.3) return 0;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const upper = (Math.exp(-0.5 * z * z) / 2.5066282746310002) * poly;
  return z >= 0 ? 1 - upper : upper;
}

const INV_SQRT_2PI = 0.3989422804014327;

/** Beyond this many sigmas the Gaussian is taken as 0 (its density is under 1e-8 there). */
const CUT = 6;

// 5-point Gauss-Legendre on [0, 1].
const GL_X = [0.04691007703066802, 0.23076534494715845, 0.5, 0.7692346550528415, 0.9530899229693319];
const GL_W = [0.11846344252809454, 0.23931433524968324, 0.28444444444444444, 0.23931433524968324, 0.11846344252809454];

/** One closed ring in metres, with the sign that makes its integral count as area (+ outer, - hole). */
export interface Ring {
  x: Float64Array;
  y: Float64Array;
  sign: number;
}

/** A field ready for share computations, in the lattice CRS (metres). */
export interface PreparedField {
  rings: Ring[];
  /** [minX, minY, maxX, maxY] of the outer rings. */
  bbox: [number, number, number, number];
}

const signedArea = (x: ArrayLike<number>, y: ArrayLike<number>): number => {
  // Relative to the first vertex: at UTM northings the raw products would
  // cost a sliver its last digits.
  let a = 0;
  const n = x.length, y0 = y[0];
  for (let i = 0, j = n - 1; i < n; j = i++) a += (x[j] - x[i]) * (y[j] - y0 + (y[i] - y0));
  return a / 2;
};

/**
 * Project a GeoJSON (Multi)Polygon into the lattice CRS and orient its rings.
 * Rings may come in either orientation: outer rings are made to count +1 and
 * holes -1 whatever the file did. Returns null for a geometry with no area.
 */
export function prepareField(geometry: any, project: (lng: number, lat: number) => [number, number]): PreparedField | null {
  if (!geometry) return null;
  const polys: number[][][][] =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  const rings: Ring[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of polys) {
    let outerKept = false;
    poly.forEach((coords, ri) => {
      // A hole whose outer ring had no area has nothing to cut out of.
      if (ri > 0 && !outerKept) return;
      let n = coords.length;
      if (n >= 2 && coords[0][0] === coords[n - 1][0] && coords[0][1] === coords[n - 1][1]) n--; // drop the closing vertex
      if (n < 3) return;
      const x = new Float64Array(n);
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const p = project(coords[i][0], coords[i][1]);
        x[i] = p[0];
        y[i] = p[1];
      }
      const a = signedArea(x, y);
      if (a === 0 || !Number.isFinite(a)) return;
      const outer = ri === 0;
      rings.push({ x, y, sign: outer ? (a > 0 ? 1 : -1) : a > 0 ? -1 : 1 });
      if (outer) {
        outerKept = true;
        for (let i = 0; i < n; i++) {
          if (x[i] < minX) minX = x[i];
          if (x[i] > maxX) maxX = x[i];
          if (y[i] < minY) minY = y[i];
          if (y[i] > maxY) maxY = y[i];
        }
      }
    });
  }
  if (rings.length === 0 || !(maxX > minX) || !(maxY > minY)) return null;
  return { rings, bbox: [minX, minY, maxX, maxY] };
}

/**
 * Line integral of Phi(u) phi(v) dv along one edge, in sigma units relative to
 * the pixel centre: (u0, v0) -> (u1, v1).
 */
function edgeIntegral(u0: number, v0: number, u1: number, v1: number): number {
  const dv = v1 - v0;
  if (dv === 0) return 0;
  const du = u1 - u0;
  // Part of the edge where |v| < CUT (elsewhere phi is 0).
  let ta = (-CUT - v0) / dv;
  let tb = (CUT - v0) / dv;
  if (ta > tb) { const t = ta; ta = tb; tb = t; }
  if (ta < 0) ta = 0;
  if (tb > 1) tb = 1;
  if (ta >= tb) return 0;
  // Split that part where u crosses -CUT and +CUT.
  let tl: number, tr: number; // u <= -CUT before tl (or after), u >= CUT ...
  let sum = 0;
  if (du === 0) {
    if (u0 <= -CUT) return 0;
    if (u0 >= CUT) return normCdf(v0 + tb * dv) - normCdf(v0 + ta * dv);
    tl = ta;
    tr = tb;
  } else {
    // u(t) = u0 + t du; the stretch with |u| < CUT is [min(tm, tp), max(tm, tp)].
    const tm = (-CUT - u0) / du;
    const tp = (CUT - u0) / du;
    const lo = Math.max(ta, Math.min(tm, tp));
    const hi = Math.min(tb, Math.max(tm, tp));
    // Where u >= CUT, Phi = 1 and the integral is a plain difference of Phi(v).
    const rightLo = du > 0 ? Math.max(ta, tp) : ta;
    const rightHi = du > 0 ? tb : Math.min(tb, tp);
    if (rightHi > rightLo) sum += normCdf(v0 + rightHi * dv) - normCdf(v0 + rightLo * dv);
    if (hi <= lo) return sum;
    tl = lo;
    tr = hi;
  }
  // Gauss-Legendre on pieces no longer than one sigma.
  const len = (tr - tl) * Math.sqrt(du * du + dv * dv);
  const pieces = Math.max(1, Math.ceil(len));
  const h = (tr - tl) / pieces;
  let acc = 0;
  for (let p = 0; p < pieces; p++) {
    const t0 = tl + p * h;
    for (let k = 0; k < 5; k++) {
      const t = t0 + GL_X[k] * h;
      const v = v0 + t * dv;
      acc += GL_W[k] * normCdf(u0 + t * du) * Math.exp(-0.5 * v * v);
    }
  }
  return sum + acc * h * dv * INV_SQRT_2PI;
}

/** Share of a pixel's signal (Gaussian of `sigma` m at cx, cy) that comes from the field. */
export function fieldShare(f: PreparedField, cx: number, cy: number, sigma: number): number {
  const reach = CUT * sigma;
  const b = f.bbox;
  if (cx < b[0] - reach || cy < b[1] - reach || cy > b[3] + reach) return 0;
  // A pixel more than CUT sigmas right of the field sees none of it; left of it, edges still count.
  if (cx > b[2] + reach) return 0;
  const inv = 1 / sigma;
  let total = 0;
  for (const r of f.rings) {
    const { x, y } = r;
    const n = x.length;
    let s = 0;
    let pu = (x[n - 1] - cx) * inv;
    let pv = (y[n - 1] - cy) * inv;
    for (let i = 0; i < n; i++) {
      const u = (x[i] - cx) * inv;
      const v = (y[i] - cy) * inv;
      // Skip edges wholly above or below the window, and those wholly left of it.
      if (!((pv > CUT && v > CUT) || (pv < -CUT && v < -CUT) || (pu < -CUT && u < -CUT))) {
        s += edgeIntegral(pu, pv, u, v);
      }
      pu = u;
      pv = v;
    }
    total += r.sign * s;
  }
  // Rounding can leave a hair outside [0, 1].
  return total < 0 ? 0 : total > 1 ? 1 : total;
}

/** The CE90 landings: `n` shifts of `ce90` metres, evenly spread round the circle. */
export function holdShifts(ce90: number, n = HOLD_DIRECTIONS): [number, number][] {
  if (!(ce90 > 0) || n < 1) return [];
  return Array.from({ length: n }, (_, i) => {
    const t = (2 * Math.PI * i) / n;
    return [ce90 * Math.cos(t), ce90 * Math.sin(t)] as [number, number];
  });
}

// ---------------------------------------------------------------------------
// Classifying every pixel of a set of fields
// ---------------------------------------------------------------------------

/**
 * The zone of a mixed pixel from the shares that contaminate it: another crop
 * when fields of another crop give at least MIX_MIN, else the same crop when
 * fields of its own crop do, else no field when the land outside does. When
 * none reaches MIX_MIN on its own (a strict threshold, several small
 * neighbours) the largest of the three names it.
 */
function mixedZone(other: number, same: number, open: number): number {
  if (other >= MIX_MIN) return ZONE_MIXED_OTHER;
  if (same >= MIX_MIN) return ZONE_MIXED_SAME;
  if (open >= MIX_MIN) return ZONE_MIXED_OPEN;
  return other >= same && other >= open ? ZONE_MIXED_OTHER : same >= open ? ZONE_MIXED_SAME : ZONE_MIXED_OPEN;
}

/** Zone codes, as stored in the pixel table. */
export const ZONE_PURE = 0;
export const ZONE_MIXED_OTHER = 1;
export const ZONE_MIXED_SAME = 2;
export const ZONE_MIXED_OPEN = 3;

export interface PurityField extends PreparedField {
  /** Crop label; null when the field has none (counted as another crop). */
  species: string | null;
  /** True for the fields whose pixels are wanted; the others only blur into them. */
  extract: boolean;
}

export interface PurityParams {
  /** Lattice pitch (m); pixel centres sit at ((i + 0.5) res, (j + 0.5) res). */
  res: number;
  sigma: number;
  threshold: number;
  /** When set, a pixel is pure only if it stays pure for its field at every CE90 landing. */
  holdCe90: number | null;
}

export interface PurityResult {
  n: number;
  /** Lattice indices of the pixel centre. */
  ix: Int32Array;
  iy: Int32Array;
  /** Index (into the fields passed) of the field the pixel belongs to. */
  field: Int32Array;
  zone: Uint8Array;
  /** Share from its own field, at the nominal position. */
  own: Float32Array;
  /** Lowest own share over the centre and the CE90 landings, for a pixel pure at its centre (NaN otherwise, or when not asked). */
  held: Float32Array;
  /** Shares from fields of another crop, of the same crop, and from no field, at the nominal position. */
  other: Float32Array;
  same: Float32Array;
  open: Float32Array;
}

/**
 * Every lattice pixel that belongs to one of the `extract` fields, with its
 * shares and its zone.
 *
 * A pixel belongs to whatever contributes the most to its signal: the field
 * with the largest share, unless land outside every field contributes more, in
 * which case it belongs to no field. So a pixel straddling the gap between two
 * fields goes to the one it sees most of, and is never counted twice.
 *
 * A pure pixel is one whose own share reaches the threshold (and, with
 * `holdCe90`, keeps reaching it at every landing). Every other pixel is mixed,
 * and named as the buffer classes were: after another crop when fields of
 * another crop give it at least MIX_MIN of its signal, else after the same crop
 * when fields of its own crop do, else after the land outside every field
 * (mixedZone). A pixel pure at its centre that fails at a landing is named
 * from the shares at its worst landing, where the contamination shows.
 */
export function classifyPixels(
  fields: PurityField[],
  params: PurityParams,
  onProgress?: (done: number, total: number) => void
): PurityResult {
  const { res, sigma, threshold } = params;
  const reach = CUT * sigma;

  // Bucket index of the fields by their reach-expanded bbox.
  const B = 250;
  const buckets = new Map<number, number[]>();
  const bkey = (bx: number, by: number) => bx * 1_000_003 + by;
  fields.forEach((f, i) => {
    const [x0, y0, x1, y1] = f.bbox;
    for (let bx = Math.floor((x0 - reach) / B); bx <= Math.floor((x1 + reach) / B); bx++) {
      for (let by = Math.floor((y0 - reach) / B); by <= Math.floor((y1 + reach) / B); by++) {
        const k = bkey(bx, by);
        const list = buckets.get(k);
        if (list) list.push(i);
        else buckets.set(k, [i]);
      }
    }
  });

  // Candidate pixels: every lattice centre within one pixel of an extracted field's bbox.
  const seen = new Set<number>();
  const cand: number[] = [];
  const KEY = 2_000_000; // iy < 2e6 for any UTM northing
  for (const f of fields) {
    if (!f.extract) continue;
    const [x0, y0, x1, y1] = f.bbox;
    const i0 = Math.floor((x0 - res) / res), i1 = Math.ceil((x1 + res) / res);
    const j0 = Math.floor((y0 - res) / res), j1 = Math.ceil((y1 + res) / res);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = i * KEY + j;
        if (!seen.has(k)) {
          seen.add(k);
          cand.push(i, j);
        }
      }
    }
  }

  const shifts = params.holdCe90 ? holdShifts(params.holdCe90) : [];
  const total = cand.length / 2;
  const ix: number[] = [], iy: number[] = [], fld: number[] = [], zn: number[] = [];
  const own: number[] = [], held: number[] = [], oth: number[] = [], sam: number[] = [], opn: number[] = [];
  const near: number[] = [];
  const shares: number[] = [];

  for (let c = 0; c < total; c++) {
    if (onProgress && (c & 8191) === 0) onProgress(c, total);
    const i = cand[2 * c], j = cand[2 * c + 1];
    const cx = (i + 0.5) * res, cy = (j + 0.5) * res;
    const list = buckets.get(bkey(Math.floor(cx / B), Math.floor(cy / B)));
    if (!list) continue;
    near.length = 0;
    shares.length = 0;
    let sum = 0, best = -1, bestShare = 0;
    for (const fi of list) {
      const s = fieldShare(fields[fi], cx, cy, sigma);
      if (s <= 0) continue;
      near.push(fi);
      shares.push(s);
      sum += s;
      if (s > bestShare) { bestShare = s; best = fi; }
    }
    if (best < 0 || !fields[best].extract) continue;
    const outside = sum >= 1 ? 0 : 1 - sum;
    if (outside > bestShare) continue;
    const mine = fields[best].species;
    let other = 0, same = 0;
    for (let k = 0; k < near.length; k++) {
      if (near[k] === best) continue;
      const sp = fields[near[k]].species;
      if (mine !== null && sp === mine) same += shares[k];
      else other += shares[k];
    }
    let lowest = NaN;
    let pure = bestShare >= threshold;
    // What names a mixed pixel: the shares at the nominal centre, or, for a
    // pixel that only fails at a CE90 landing, the shares at its worst landing
    // (at the centre its neighbours may give it under MIX_MIN each).
    let nameOther = other, nameSame = same, nameOpen = outside;
    // Only a pixel pure at its centre has anything to lose at a landing.
    if (pure && shifts.length > 0) {
      lowest = bestShare;
      let worst = -1;
      for (let k = 0; k < shifts.length; k++) {
        const s = fieldShare(fields[best], cx + shifts[k][0], cy + shifts[k][1], sigma);
        if (s < lowest) { lowest = s; worst = k; }
      }
      if (lowest < threshold) {
        pure = false;
        const wx = cx + shifts[worst][0], wy = cy + shifts[worst][1];
        let o = 0, sm = 0, all = lowest;
        // Fields beyond reach of the centre give a landing under 2e-5 each.
        for (let k = 0; k < near.length; k++) {
          if (near[k] === best) continue;
          const s = fieldShare(fields[near[k]], wx, wy, sigma);
          all += s;
          if (mine !== null && fields[near[k]].species === mine) sm += s;
          else o += s;
        }
        nameOther = o;
        nameSame = sm;
        nameOpen = all >= 1 ? 0 : 1 - all;
      }
    }
    ix.push(i);
    iy.push(j);
    fld.push(best);
    zn.push(pure ? ZONE_PURE : mixedZone(nameOther, nameSame, nameOpen));
    own.push(bestShare);
    held.push(lowest);
    oth.push(other);
    sam.push(same);
    opn.push(outside);
  }
  onProgress?.(total, total);

  return {
    n: ix.length,
    ix: Int32Array.from(ix),
    iy: Int32Array.from(iy),
    field: Int32Array.from(fld),
    zone: Uint8Array.from(zn),
    own: Float32Array.from(own),
    held: Float32Array.from(held),
    other: Float32Array.from(oth),
    same: Float32Array.from(sam),
    open: Float32Array.from(opn),
  };
}

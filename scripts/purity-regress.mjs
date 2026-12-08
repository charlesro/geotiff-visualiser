/**
 * Regression suite for the PCA app's pixel purity (src/lib/purity.ts), run with
 * `npm run test:purity`.
 *
 * The app sorts every pixel of a real field into pure and mixed with the
 * designer's model, so the first thing held here is that it IS the designer's
 * model: same blur, same geolocation, and, on a rectangle, the same share as
 * the designer's closed form to a millionth. Then what a rectangle cannot test:
 * rotated and irregular fields against a brute-force integral, holes, rings
 * drawn the wrong way round, and the classification of a small real layout.
 */
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'purity-'));
const bundle = (rel, name) => {
  const outfile = path.join(OUT, name);
  buildSync({ entryPoints: [path.join(ROOT, rel)], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' });
  return import(outfile);
};
const P = await bundle('src/lib/purity.ts', 'purity.mjs');
const D = await bundle('src/pixel-grid/plot-size.ts', 'plot-size.mjs');
const S = await bundle('src/pixel-grid/sensors.ts', 'sensors.mjs');
const R = await bundle('src/pixel-grid/resolving.ts', 'resolving.mjs');

let bad = 0;
const ok = (name, cond, extra = '') => {
  if (!cond) bad++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
};
const id = (x, y) => [x, y];
const rect = (cx, cy, a, b, deg = 0) => {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const pts = [[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2, b / 2], [-a / 2, b / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
  return { type: 'Polygon', coordinates: [[...pts, pts[0]]] };
};
/** Brute force: midpoint rule on a fine grid over +-6 sigma, point-in-polygon by ray casting. */
function brute(geom, cx, cy, sigma, h = 0.05) {
  const rings = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat();
  const inside = (x, y) => {
    let c = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    }
    return c;
  };
  let s = 0;
  const R = 6 * sigma;
  for (let x = cx - R + h / 2; x < cx + R; x += h) for (let y = cy - R + h / 2; y < cy + R; y += h) {
    if (inside(x, y)) s += Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma * sigma));
  }
  return (s * h * h) / (2 * Math.PI * sigma * sigma);
}

console.log('A. the designer\'s Sentinel-2');
{
  const s2 = S.SOURCES.find(s => s.id === 's2-10');
  ok('blur: sigma = FWHM / 2.3548 = the designer\'s, in metres', Math.abs(P.S2_SIGMA_M - s2.psf * s2.res) < 1e-12, `${P.S2_SIGMA_M.toFixed(4)} m`);
  ok('pixel: 10 m', P.S2_PIXEL_M === s2.res);
  ok('geolocation: the CE90 as delivered', P.S2_CE90_M === s2.geo.ce90M, `${P.S2_CE90_M} m`);
  ok('pure means 90 % from the field, the designer\'s default', P.PURITY_DEFAULT === 0.9);
  ok('normCdf is the designer\'s', [-3, -1.2, -0.3, 0, 0.4, 1.7, 5].every(z => P.normCdf(z) === D.normCdf(z)));
  const sh = P.holdShifts(10.96);
  const r8 = R.ce90Shifts(10.96, 0, 8);
  ok('the CE90 landings include the designer\'s eight', r8.every(([x, y]) => sh.some(([a, b]) => Math.hypot(a - x, b - y) < 1e-9)), `${sh.length} directions`);
  ok('and every landing is exactly the CE90 away', sh.every(([x, y]) => Math.abs(Math.hypot(x, y) - 10.96) < 1e-9));
}

console.log('B. on a rectangle, the designer\'s closed form');
{
  const sigma = P.S2_SIGMA_M;
  let worst = 0, n = 0;
  for (const [a, b] of [[30, 30], [20, 60], [100, 40], [12, 12], [8, 200]]) {
    const f = P.prepareField(rect(0, 0, a, b), id);
    for (let x = -a / 2 - 20; x <= a / 2 + 20; x += 3.7) for (let y = -b / 2 - 20; y <= b / 2 + 20; y += 4.1) {
      const mine = P.fieldShare(f, x, y, sigma);
      const theirs = D.ownShare(x, y, { a, b }, sigma);
      worst = Math.max(worst, Math.abs(mine - theirs));
      n++;
    }
  }
  ok('same share at every position, to 1e-6', worst < 1e-6, `${n} positions, worst ${worst.toExponential(2)}`);
  const big = P.prepareField(rect(0, 0, 500, 500), id);
  ok('deep inside a big field the share is 1', Math.abs(P.fieldShare(big, 3, -7, sigma) - 1) < 1e-7);
  ok('far outside it is 0', P.fieldShare(big, 300, 0, sigma) === 0 && P.fieldShare(big, -300, 0, sigma) === 0 && P.fieldShare(big, 0, 300, sigma) === 0);
  ok('on a straight border it is one half', Math.abs(P.fieldShare(big, 250, 0, sigma) - 0.5) < 1e-7);
}

console.log('C. what a rectangle cannot test');
{
  const sigma = P.S2_SIGMA_M;
  const tilted = rect(5, -3, 40, 25, 33);
  const f = P.prepareField(tilted, id);
  let worst = 0;
  for (const [x, y] of [[5, -3], [20, 5], [-14, -12], [25, -20], [0, 12]]) worst = Math.max(worst, Math.abs(P.fieldShare(f, x, y, sigma) - brute(tilted, x, y, sigma)));
  ok('a field turned 33 degrees: brute force agrees', worst < 2e-3, `worst ${worst.toExponential(2)} (brute force on a 5 cm grid)`);

  const irregular = { type: 'Polygon', coordinates: [[[0, 0], [37, 4], [45, 30], [20, 41], [8, 22], [-6, 30], [0, 0]]] };
  const g = P.prepareField(irregular, id);
  worst = 0;
  for (const [x, y] of [[15, 15], [30, 20], [5, 10], [-2, 26], [40, 8]]) worst = Math.max(worst, Math.abs(P.fieldShare(g, x, y, sigma) - brute(irregular, x, y, sigma)));
  ok('an irregular, non-convex field: brute force agrees', worst < 2e-3, `worst ${worst.toExponential(2)}`);

  const reversed = { type: 'Polygon', coordinates: [[...irregular.coordinates[0]].reverse()] };
  const gr = P.prepareField(reversed, id);
  ok('a ring drawn the other way round gives the same share', Math.abs(P.fieldShare(gr, 15, 15, sigma) - P.fieldShare(g, 15, 15, sigma)) < 1e-12);

  const holed = { type: 'Polygon', coordinates: [rect(0, 0, 100, 100).coordinates[0], rect(0, 0, 30, 30).coordinates[0]] };
  const h = P.prepareField(holed, id);
  ok('a hole takes its share away', Math.abs(P.fieldShare(h, 0, 0, sigma) - (1 - D.ownShare(0, 0, { a: 30, b: 30 }, sigma))) < 1e-6);
  const multi = { type: 'MultiPolygon', coordinates: [rect(-20, 0, 20, 20).coordinates, rect(20, 0, 20, 20).coordinates] };
  const m = P.prepareField(multi, id);
  ok('the parts of a multipolygon add up', Math.abs(P.fieldShare(m, 0, 0, sigma) - 2 * D.ownShare(20, 0, { a: 20, b: 20 }, sigma)) < 1e-6);
  // A part whose outer ring has no area (a line) but carries a hole: nothing to cut from.
  const flatOuter = [[-40, 0], [-20, 0], [-30, 0], [-40, 0]];
  const orphan = { type: 'MultiPolygon', coordinates: [rect(-30, 0, 40, 40).coordinates, [flatOuter, rect(-30, 0, 6, 6).coordinates[0]]] };
  const o = P.prepareField(orphan, id);
  const whole = D.ownShare(0, 0, { a: 40, b: 40 }, sigma);
  ok('a hole in a part with no area takes nothing away', Math.abs(P.fieldShare(o, -30, 0, sigma) - whole) < 1e-6, `${P.fieldShare(o, -30, 0, sigma).toFixed(4)} vs ${whole.toFixed(4)}`);
}

console.log('D. sorting the pixels of a layout');
{
  // Two wheat fields side by side, a maize field across a 4 m track below them.
  const F = (geom, species, extract = true) => ({ ...P.prepareField(geom, id), species, extract });
  const fields = [
    F(rect(100, 100, 120, 80), 'wheat'),
    F(rect(220, 100, 120, 80), 'wheat'),
    F(rect(160, 18, 240, 76), 'maize', false),
  ];
  const r = P.classifyPixels(fields, { res: 10, sigma: P.S2_SIGMA_M, threshold: 0.9, holdCe90: null });
  const ofField = k => Array.from({ length: r.n }, (_, i) => i).filter(i => r.field[i] === k);
  ok('only the fields asked for get pixels', ofField(2).length === 0 && ofField(0).length > 0 && ofField(1).length > 0);
  const keys = new Set(Array.from({ length: r.n }, (_, i) => `${r.ix[i]},${r.iy[i]}`));
  ok('no pixel is counted twice', keys.size === r.n);
  const mixedOf = (k, z) => ofField(k).filter(i => r.zone[i] === z).length;
  ok('a pixel is pure exactly when its own share reaches 90 %', Array.from({ length: r.n }, (_, i) => (r.zone[i] === P.ZONE_PURE) === (r.own[i] >= 0.9)).every(Boolean));
  ok('the shared wheat border is mixed with the same crop', mixedOf(0, P.ZONE_MIXED_SAME) > 0 && mixedOf(1, P.ZONE_MIXED_SAME) > 0);
  ok('the side facing the maize is mixed with another crop', mixedOf(0, P.ZONE_MIXED_OTHER) > 0);
  ok('the open sides are mixed with land outside every field', mixedOf(0, P.ZONE_MIXED_OPEN) > 0);
  const row = k => ofField(0).filter(i => r.iy[i] === k && r.ix[i] > 4 && r.ix[i] < 15);
  ok('across a 4 m track the maize still names the first row', row(6).length > 0 && row(6).every(i => r.zone[i] === P.ZONE_MIXED_OTHER),
    `maize ${(r.other[row(6)[0]] * 100).toFixed(1)} %, track ${(r.open[row(6)[0]] * 100).toFixed(1)} %`);
  // Maize from y = -10 to 30: a 30 m road below the wheat (which starts at y = 60).
  const far = P.classifyPixels([F(rect(100, 100, 120, 80), 'wheat'), F(rect(100, 10, 120, 40), 'maize', false)],
    { res: 10, sigma: P.S2_SIGMA_M, threshold: 0.9, holdCe90: null });
  const farRow = Array.from({ length: far.n }, (_, i) => i).filter(i => far.field[i] === 0 && far.iy[i] === 6 && far.ix[i] > 4 && far.ix[i] < 15);
  ok('across a 30 m road it does not: the row is mixed with no field', farRow.length > 0 && farRow.every(i => far.zone[i] === P.ZONE_MIXED_OPEN));
  const centre = ofField(0).find(i => r.ix[i] === 9 && r.iy[i] === 9);
  ok('the middle of a field is pure', centre !== undefined && r.zone[centre] === P.ZONE_PURE, centre !== undefined ? `own ${r.own[centre].toFixed(4)}` : 'missing');
  ok('the shares of a pixel add up to one', Array.from({ length: r.n }, (_, i) => Math.abs(r.own[i] + r.other[i] + r.same[i] + r.open[i] - 1) < 1e-6).every(Boolean));

  const held = P.classifyPixels(fields, { res: 10, sigma: P.S2_SIGMA_M, threshold: 0.9, holdCe90: P.S2_CE90_M });
  const pure = x => Array.from({ length: x.n }, (_, i) => i).filter(i => x.zone[i] === P.ZONE_PURE).length;
  ok('fewer pixels hold within the CE90 than are pure', pure(held) < pure(r) && pure(held) > 0, `${pure(held)} of ${pure(r)}`);
  ok('a pixel that holds has a lowest share of at least 90 %', Array.from({ length: held.n }, (_, i) => held.zone[i] !== P.ZONE_PURE || held.held[i] >= 0.9).every(Boolean));
  // The designer's verdict on the same rectangle: held iff the share at every landing is >= 0.9.
  const f0 = fields[0];
  const agree = Array.from({ length: held.n }, (_, i) => i).filter(i => held.field[i] === 0).every(i => {
    const cx = (held.ix[i] + 0.5) * 10 - 100, cy = (held.iy[i] + 0.5) * 10 - 100;
    const v = { sigma: P.S2_SIGMA_M, shift: 0 };
    const all = [[0, 0], ...P.holdShifts(P.S2_CE90_M)].every(([dx, dy]) => D.ownShare(cx + dx, cy + dy, { a: 120, b: 80 }, v.sigma) >= 0.9);
    return (held.zone[i] === P.ZONE_PURE) === (all && held.own[i] >= 0.9 && f0 !== null);
  });
  ok('which pixels hold agrees with the designer\'s share at each landing', agree);

  // Two fields touching along x = 0: a wheat pixel 15 m from the maize gets
  // under 1 % from it at its centre, but loses 25 % to it at the landing 10.96 m
  // towards it. It is mixed with the maize, never with "no field".
  const sq = (x0, y0, x1, y1) => ({ type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] });
  const touching = sp => P.classifyPixels([F(sq(0, 0, 200, 200), 'wheat'), F(sq(-200, 0, 0, 200), sp, false)],
    { res: 10, sigma: P.S2_SIGMA_M, threshold: 0.9, holdCe90: P.S2_CE90_M });
  const t = touching('maize');
  const edge = Array.from({ length: t.n }, (_, i) => i).filter(i => t.ix[i] <= 2 && t.iy[i] > 3 && t.iy[i] < 16);
  const second = edge.filter(i => t.ix[i] === 1);
  ok('a pixel that fails only at a landing is named after the field it slides onto', second.length > 0 && second.every(i => t.zone[i] === P.ZONE_MIXED_OTHER),
    second.length ? `maize ${(t.other[second[0]] * 100).toFixed(2)} % at its centre, own ${(t.held[second[0]] * 100).toFixed(1)} % at the worst landing` : 'none');
  ok('no pixel along a shared border is named after open land', edge.every(i => t.zone[i] !== P.ZONE_MIXED_OPEN));
  const tw = touching('wheat');
  ok('and after the same crop when the neighbour is the same crop', tw.zone.length > 0 && Array.from({ length: tw.n }, (_, i) => i).filter(i => tw.ix[i] === 1 && tw.iy[i] > 3 && tw.iy[i] < 16).every(i => tw.zone[i] === P.ZONE_MIXED_SAME));
  const f0t = P.prepareField(sq(0, 0, 200, 200), id);
  const lowestOk = Array.from({ length: t.n }, (_, i) => i).filter(i => t.own[i] >= 0.9).every(i => {
    const cx = (t.ix[i] + 0.5) * 10, cy = (t.iy[i] + 0.5) * 10;
    const min = Math.min(...[[0, 0], ...P.holdShifts(P.S2_CE90_M)].map(([dx, dy]) => P.fieldShare(f0t, cx + dx, cy + dy, P.S2_SIGMA_M)));
    return Math.abs(t.held[i] - min) < 1e-6;
  });
  ok('the lowest share is the lowest over the centre and every landing', lowestOk);
  ok('and is only asked of a pixel pure at its centre', Array.from({ length: t.n }, (_, i) => i).every(i => (t.own[i] >= 0.9) === !Number.isNaN(t.held[i])));

  // A strict threshold: a corner pixel loses under 1 % to each neighbour and
  // almost nothing to open land; it is named after its largest contaminant.
  const strict = P.classifyPixels([F(sq(0, 0, 200, 200), 'wheat'), F(sq(-200, 0, 0, 200), 'maize', false), F(sq(0, -200, 200, -3), 'wheat', false)],
    { res: 10, sigma: P.S2_SIGMA_M, threshold: 0.995, holdCe90: null });
  const sneaky = Array.from({ length: strict.n }, (_, i) => i).filter(i => strict.zone[i] !== P.ZONE_PURE && strict.other[i] < P.MIX_MIN && strict.same[i] < P.MIX_MIN && strict.open[i] < P.MIX_MIN);
  ok('when no neighbour reaches 1 % the largest names the pixel', sneaky.length > 0 && sneaky.every(i => {
    const [o, s, u] = [strict.other[i], strict.same[i], strict.open[i]];
    const z = strict.zone[i];
    return z === P.ZONE_MIXED_OTHER ? o >= s && o >= u : z === P.ZONE_MIXED_SAME ? s > o && s >= u : u > o && u > s;
  }), `${sneaky.length} such pixels`);
}

console.log('E. the pixel table survives the cache with its columns hidden');
{
  // The columns are non-enumerable so React's development build does not walk
  // them (pixels.ts sealColumns); structured cloning, which is how IndexedDB
  // stores the table, keeps enumerable properties only.
  const X = await bundle('src/lib/pixels.ts', 'pixels.mjs');
  const n = 3, D = 2;
  const x = X.sealColumns({
    metric: 'NDVI', dates: ['2021-05-01', '2021-06-01'], crs: 'EPSG:32631', res: 10, sigma: P.S2_SIGMA_M, threshold: 0.9, holdCe90: null, n,
    ix: Int32Array.from([1, 2, 3]), iy: Int32Array.from([5, 5, 5]), field: Int32Array.from([0, 0, 0]), zone: Uint8Array.from([0, 1, 0]),
    own: Float32Array.from([1, 0.5, 0.95]), held: Float32Array.from([1, 0.4, 0.9]), other: Float32Array.from([0, 0.5, 0]),
    same: new Float32Array(n), open: Float32Array.from([0, 0, 0.05]), lng: Float64Array.from([4.7, 4.71, 4.72]), lat: Float64Array.from([50.6, 50.6, 50.6]),
    values: Float32Array.from([0.2, 0.8, 0.3, NaN, 0.25, 0.85]),
    fields: [{ key: 'F1', pid: 1, label: 'F1', species: 'Maize', props: { NewID: 'F1' }, counts: [2, 1, 0, 0], total: 3 }],
    counts: [2, 1, 0, 0], allCovered: false, createdAt: 1,
  });
  const keys = [];
  for (const k in x) keys.push(k);
  ok('the columns are hidden from for...in', !keys.includes('values') && !keys.includes('ix') && keys.includes('fields'), keys.join(','));
  ok('and read as before', x.values.length === n * D && x.values[1] === Float32Array.from([0.8])[0] && x.zone[1] === 1);
  ok('a plain structured clone would lose them (why the cache stores them apart)', structuredClone(x).values === undefined);
  const stored = structuredClone(X.storedParts(x));
  const back = X.fromStoredParts(stored.head, stored.parts);
  const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  ok('the stored copy comes back whole', ['ix', 'iy', 'field', 'zone', 'own', 'held', 'other', 'same', 'open', 'lng', 'lat', 'values'].every(k => same(back[k], x[k])));
  ok('hidden again after the restore', !Object.keys(back).includes('values') && back.n === 3 && back.fields[0].key === 'F1');
  const curve = X.fieldCurves(back).fields[0];
  ok('the field curve reads the restored table (pure pixels only)', curve && Math.abs(curve.curve[0] - 0.225) < 1e-6 && Math.abs(curve.curve[1] - 0.825) < 1e-6, curve ? curve.curve.map(v => v.toFixed(3)).join(' ') : 'none');
  const ins = X.inspectField(back, 0);
  ok('and so does the inspector', ins.pixels.length === 3 && ins.pixels[1].zone === 'mixed_other' && ins.series[0].pure !== undefined);

  // Chrome refuses one IndexedDB value over 127 MiB: a big column goes in parts,
  // each its own copy (a view would carry its whole buffer).
  const N = 4_500_000;
  const bigX = X.sealColumns({ ...x, n: N, dates: ['2021-05-01', '2021-06-01'],
    ix: new Int32Array(N), iy: new Int32Array(N), field: new Int32Array(N), zone: new Uint8Array(N), own: new Float32Array(N), held: new Float32Array(N),
    other: new Float32Array(N), same: new Float32Array(N), open: new Float32Array(N), lng: new Float64Array(N), lat: new Float64Array(N),
    values: Float32Array.from({ length: 2 * N }, (_, i) => i % 1000) });
  const bp = X.storedParts(bigX);
  const largest = Math.max(...bp.parts.map(p => p.data.buffer.byteLength));
  ok('every part is its own buffer of at most 32 MiB', largest <= 32 * 1024 * 1024 && bp.parts.filter(p => p.col === 'values').length === 2,
    `${bp.parts.length} parts, largest ${(largest / 1048576).toFixed(1)} MiB`);
  const bigBack = X.fromStoredParts(bp.head, bp.parts);
  ok('and they put the table back as it was', bigBack && bigBack.values.length === 2 * N && bigBack.values[2 * N - 1] === (2 * N - 1) % 1000 && bigBack.lat instanceof Float64Array);
  ok('a part missing is refused, not half-restored', X.fromStoredParts(bp.head, bp.parts.slice(1)) === null);
}

console.log(bad === 0 ? '\nAll purity checks pass.' : `\n${bad} purity check(s) FAILED.`);
process.exit(bad === 0 ? 0 : 1);

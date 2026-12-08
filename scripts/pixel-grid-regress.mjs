/**
 * Regression suite for the Pixel Grid Designer's pure modules:
 * run with `npm run test:pixel-grid`.
 *
 * The tool itself (src/pixel-grid/PixelGridApp.tsx) is one big component that
 * only orchestrates; everything that can be *wrong* lives in three dependency-
 * free-ish modules underneath it:
 *
 *   s2-grid.ts    the UTM lattice: if the phase slips by a metre the exported
 *                 shapefile no longer matches the product's pixels,
 *   simulate.ts   the mixed-pixel engine: purity is the number the agronomist
 *                 actually reads off the page,
 *   shapefile.ts  the byte writer: a malformed zip fails silently in QGIS.
 *
 * These are CHARACTERIZATION tests: they pin what the code does today so the
 * component above can be restructured without changing any of it. Where the
 * current behaviour looks wrong it is still asserted, marked with a comment.
 *
 * Same mechanism as the other two suites: transpile the TypeScript with the
 * esbuild that ships inside Vite and exercise it from node. Unlike those, these
 * modules import each other and proj4, so the transpiled tree is written under
 * node_modules/ (mirroring src/), where relative specifiers keep working and node
 * still resolves proj4 by walking up to the project's node_modules.
 *
 * Nothing here touches the network. The one section that exercises
 * `fetchCoveringGrids` (E2) replaces `fetch` with a catalogue of its own, so
 * what is tested is the deadline and the fallback, never a real API.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import proj4 from 'proj4';
import { PCA as MlPca } from 'ml-pca';
import { transformSync } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'node_modules/.pixel-grid-regress');

// Expose the internals under test without double-exporting what is already public.
const reveal = (t, decl) => (t.includes('export ' + decl) ? t : t.replace(decl, 'export ' + decl));
const REVEAL = {
  'src/pixel-grid/simulate.ts': ['const strideFor =', 'function patternCultureUV(', 'function buildCropMap(',
                                'function importedPixelCovers(', 'function aggregateImported('],
  'src/pixel-grid/imported-plan.ts': ['function narrowestFeature(', 'function foldRing('],
};

fs.rmSync(BUILD, { recursive: true, force: true });
for (const rel of ['src/pixel-grid/examples.ts', 'src/lib/geo.ts', 'src/lib/projections.ts', 'src/pixel-grid/s2-grid.ts', 'src/pixel-grid/geometry.ts', 'src/pixel-grid/simulate.ts', 'src/pixel-grid/resolving.ts', 'src/pixel-grid/shapefile.ts', 'src/pixel-grid/util.ts', 'src/pixel-grid/pca-field.ts', 'src/pixel-grid/ladder.ts', 'src/pixel-grid/ladder-rung.ts', 'src/pixel-grid/ladder-step.ts', 'src/pixel-grid/suggest-design.ts', 'src/pixel-grid/trial-seat.ts', 'src/pixel-grid/sensors.ts', 'src/pixel-grid/design-import.ts', 'src/pixel-grid/imported-plan.ts', 'src/pixel-grid/imported-rotate.ts', 'src/pixel-grid/field-membership.ts', 'src/pixel-grid/pixel-verdicts.ts', 'src/pixel-grid/plot-size.ts', 'src/pixel-grid/note-model.ts']) {
  let ts = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const decl of REVEAL[rel] ?? []) ts = reveal(ts, decl);
  // esbuild only strips types; relative specifiers still need an extension to
  // load as real ESM from disk.
  const js = transformSync(ts, { loader: 'ts', format: 'esm' }).code
    .replace(/(from\s*['"])(\.\.?\/[^'"]+?)(['"])/g, (_, a, spec, c) => a + spec + '.mjs' + c);
  const dest = path.join(BUILD, rel.replace(/\.ts$/, '.mjs'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, js);
}

const {
  utmZoneForLng, utmEpsg, centralMeridian, zoneFromEpsg, gridConvergence,
  buildS2Grid, aoiUtmOrigin, gridToGeoJson, fetchCoveringGrids, EARTH_SEARCH_URL, STAC_TIMEOUT_MS,
} = await import(path.join(BUILD, 'src/pixel-grid/s2-grid.mjs'));
const {
  makeTruth, makeBetaSchedule, cultureForCell, aggregate, simulate,
  simulateField, simulatePatch, bestPhaseOffset, cultureAt, utmEnvelope, strideFieldSim, geolocationSpread, shiftSamples,
  resolutionSweep, truthAt, strideFor, patternCultureUV, coverStats, buildCropMap, speciesChannel, importedCoverAt, pixelSources,
  buildBlockPlan, blockPermutation, blockCoverUV, blockPlots, minFeatureM, layoutKey, blockPlacement, stakeBlockPlan, plantedAreaPx,
  importedPixelCovers, aggregateImported, simulateFieldReference, followsSpot, FOOTPRINT_SIGMA,
  TMAX, DEFAULT_PARS, BARE, OFF_TRIAL, MIXED, MAX_COVER, MAX_PLOTS, PATTERNS, CROP_COLORS, cropById, parsOf,
} = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
const { mix3, mixN, distinctColors, coverShares } = await import(path.join(BUILD, 'src/pixel-grid/util.mjs'));
const { shiftedVerdict } = await import(path.join(BUILD, 'src/pixel-grid/pixel-verdicts.mjs'));
/** A landing of the image, as the page simulates it: the layout's verdicts with the image (dx, dy) away. */
const shiftedVerdictOf = (grid, layout, sensor, shift) => shiftedVerdict(grid, [0, 0], layout, sensor, shift);
const { embed } = await import(path.join(BUILD, 'src/lib/projections.mjs'));
const { fitCover, axisSigns, pointStyle, samplePts, linearPca, pixelId, MIN_PTS } = await import(path.join(BUILD, 'src/pixel-grid/pca-field.mjs'));
const { trialExtent, importedTrialExtent } = await import(path.join(BUILD, 'src/pixel-grid/ladder.mjs'));
const { ladderKey, rungCellOrigin } = await import(path.join(BUILD, 'src/pixel-grid/ladder-rung.mjs'));
// The real ladder, so a size added to the page is a size these checks cover.
const { RES_LADDER, SOURCES, ladderRungs } = await import(path.join(BUILD, 'src/pixel-grid/sensors.mjs'));
const { resolveImportedPlan, varietyKeyOf, convexHull, hullWidth, narrowestFeature, foldRing } = await import(path.join(BUILD, 'src/pixel-grid/imported-plan.mjs'));
const { purePixels, stakeOnGrid, rotateImportedPlan, alignedWithin, bestPlacement, placementSearch, heldPixels, shiftImportedPlan, trialAngle } = await import(path.join(BUILD, 'src/pixel-grid/imported-rotate.mjs'));
const { varietiesOf: readerVarietiesOf, varietyKeyOf: readerVarietyKeyOf } = await import(path.join(BUILD, 'src/pixel-grid/design-import.mjs'));
const { pointInPoly, fieldOverlapTest, viewShowsField } = await import(path.join(BUILD, 'src/pixel-grid/geometry.mjs'));
const { contrastInfo, pureEfficiency, plantedPixels, plantedShare, probit, bufferK, minPlotSideM, ce90Shifts, robustMask, plotTally, CE90_TO_SIGMA } = await import(path.join(BUILD, 'src/pixel-grid/resolving.mjs'));
const { cellInFieldTest } = await import(path.join(BUILD, 'src/pixel-grid/field-membership.mjs'));
const { gridToShapefileZip } = await import(path.join(BUILD, 'src/pixel-grid/shapefile.mjs'));

/**
 * The five two-species patterns, named explicitly rather than read from
 * PATTERNS. Every "did the legacy behaviour move" check iterates THIS: when the
 * block design joined PATTERNS, the pinned table silently grew from 40 rows to
 * 48 and the off-trial guard started testing a pattern it was never about.
 */
const LEGACY_PATTERNS = ['row', 'col', 'checker', 'strip-row-2', 'strip-col-2'];

let bad = 0;
const ok = (name, cond, extra = '') => {
  if (!cond) bad++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
};

/**
 * The note's model, worked out the slow way and by nothing the engine uses: a
 * pixel's spot as SPOT_N points that each stand for the same share of a
 * Gaussian, each asked what the layout has under it (cultureAt). The points
 * are a low-discrepancy sequence in the unit square (R2: multiples of the
 * plastic number's two inverse powers), sent to the plane by the normal
 * quantile along E and along N. Returns, per pixel asked for, the share of
 * every cover, the largest and whose it is.
 *
 * A share is a count of yes/no answers, so it carries an error of its own:
 * about 0.002 at 4096 points (measured against closed forms in H41), which is
 * why the checks that use it leave SPOT_TOL of room and no less.
 */
const SPOT_N = 4096, SPOT_TOL = 0.01;
const SPOT_Z = (() => {
  const g = 1.32471795724474602596, a1 = 1 / g, a2 = 1 / (g * g);
  const z = new Float64Array(2 * SPOT_N);
  for (let i = 0; i < SPOT_N; i++) { z[2 * i] = probitOf((0.5 + (i + 1) * a1) % 1 || 0.5); z[2 * i + 1] = probitOf((0.5 + (i + 1) * a2) % 1 || 0.5); }
  return z;
})();
function spotShares(E, N, sx, sy, layout, origin) {
  const tally = new Map();
  for (let i = 0; i < SPOT_N; i++) {
    const id = cultureAt(E + SPOT_Z[2 * i] * sx, N + SPOT_Z[2 * i + 1] * sy, layout, origin[0], origin[1]);
    tally.set(id, (tally.get(id) || 0) + 1);
  }
  let top = -1, best = 0, second = 0;
  for (const [id, c] of [...tally].sort((a, b) => a[0] - b[0])) { if (c > best) { second = best; best = c; top = id; } else if (c > second) second = c; }
  return { top, purity: best / SPOT_N, second: second / SPOT_N, shares: new Map([...tally].map(([id, c]) => [id, c / SPOT_N])) };
}
/** The oracle on the pixels `picks` names (indices into the grid, row-major from the south-west). */
function spotOracle(grid, origin, layout, sensor, picks) {
  const res = grid.res, [e0, n0, e1] = grid.utmBounds;
  const nx = Math.round((e1 - e0) / res);
  // No spot is narrower than a pixel's own footprint (simulate.ts spotSigma): the rule, said again here.
  const wide = v => Math.max(v, 1 / Math.sqrt(12));
  const sx = wide(sensor.sigmaX) * res, sy = wide(sensor.sigmaY) * res;
  const offE = (sensor.offX ?? 0) * res, offN = (sensor.offY ?? 0) * res;
  return picks.map(k => ({ k, ...spotShares(e0 + ((k % nx) + 0.5) * res + offE, n0 + (Math.floor(k / nx) + 0.5) * res + offN, sx, sy, layout, origin) }));
}
/**
 * What of a simulation disagrees with the oracle on those pixels, beyond the
 * oracle's own error: the purity, the cover called dominant (where the two
 * largest shares are clearly apart), and the verdict (where the purity is
 * clearly on one side of the threshold). Empty when it all agrees.
 */
function spotDisagreements(sim, grid, origin, layout, sensor, picks, verdicts = sim.mixed) {
  const out = [];
  // A checkerboard whose cells are smaller than the spot is hundreds of cells
  // under it, and the points fall on them as if at random: the count then
  // carries a random sample's error, and the room left is three of those.
  const fine = layout.pattern === 'checker' && layout.width < 2 * Math.max(sensor.sigmaX, sensor.sigmaY, 1 / Math.sqrt(12)) * grid.res;
  const tol = fine ? Math.max(SPOT_TOL, 3 * Math.sqrt(0.25 / SPOT_N)) : SPOT_TOL;
  for (const want of spotOracle(grid, origin, layout, sensor, picks)) {
    const k = want.k;
    if (sim.purity && Math.abs(sim.purity[k] - want.purity) > tol) out.push(`pixel ${k}: purity ${sim.purity[k].toFixed(4)} against ${want.purity.toFixed(4)}`);
    if (sim.dominant && want.purity - want.second > 2 * tol && sim.dominant[k] !== want.top) out.push(`pixel ${k}: dominant ${sim.dominant[k]} against ${want.top}`);
    if (want.purity >= sensor.mixThreshold + tol && verdicts[k] !== want.top) out.push(`pixel ${k}: verdict ${verdicts[k]} against pure ${want.top}`);
    if (want.purity <= sensor.mixThreshold - tol && verdicts[k] !== MIXED) out.push(`pixel ${k}: verdict ${verdicts[k]} against mixed`);
  }
  return out;
}
/** The standard normal's distribution function, from the error function's series and continued fraction (kept apart from the page's own). */
function normCdfOf(z) {
  const x = Math.abs(z) / Math.SQRT2;
  let erf;
  if (x < 2.5) { let term = x, sum = x; for (let n = 1; n < 80; n++) { term *= -x * x / n; sum += term / (2 * n + 1); } erf = (2 / Math.sqrt(Math.PI)) * sum; }
  else { let f = 0; for (let k = 60; k >= 1; k--) f = (k / 2) / (x + f); erf = 1 - Math.exp(-x * x) / (Math.sqrt(Math.PI) * (x + f)); }
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
/** The standard normal's quantile (Acklam), kept apart from the page's own. */
function probitOf(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - 0.02425) return -probitOf(1 - p);
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** A small field near Louvain-la-Neuve, UTM zone 31N, the app's home ground. */
const AOI = [4.7000, 50.6000, 4.7021, 50.6010];
const SHARP = { sigmaX: 0, sigmaY: 0, mixThreshold: 0.8 };
const phaseOf = (v, res) => ((v % res) + res) % res;

console.log('A. UTM zone algebra');
{
  ok('Belgium is zone 31', utmZoneForLng(4.7) === 31, `${utmZoneForLng(4.7)}`);
  ok('the antimeridian is zone 1, not 0 or 61',
    utmZoneForLng(-180) === 1 && utmZoneForLng(179.999) === 60 && utmZoneForLng(180) === 1,
    `${utmZoneForLng(-180)}/${utmZoneForLng(179.999)}/${utmZoneForLng(180)}`);
  ok('every longitude lands in 1..60',
    (() => { for (let l = -180; l <= 180; l += 0.25) { const z = utmZoneForLng(l); if (!(z >= 1 && z <= 60)) return false; } return true; })());
  ok('a zone is exactly 6° wide and its centre is the central meridian',
    (() => { for (let l = -179.9; l < 180; l += 0.1) { if (Math.abs(l - centralMeridian(utmZoneForLng(l))) > 3.0001) return false; } return true; })());
  ok('zone 31 has central meridian 3°E', centralMeridian(31) === 3);
  ok('EPSG picks the hemisphere', utmEpsg(31, false) === 32631 && utmEpsg(31, true) === 32731);
  ok('EPSG → zone round-trips for all 60 zones, both hemispheres',
    (() => { for (let z = 1; z <= 60; z++) for (const s of [false, true]) if (zoneFromEpsg(utmEpsg(z, s)) !== z) return false; return true; })());
}

console.log('\nB. grid convergence is the angle from true north to grid north');
{
  // γ ≈ (λ − λ0)·sin φ. Positive = grid north EAST of true north; this is the
  // rotation the UI reports so a plot staked to the pixels can be set out.
  let worst = 0;
  for (const [lng, lat] of [[3, 50], [6, 50], [0, 50], [5.5, 60], [1.2, 43], [6, -30], [1, -45]]) {
    const zone = utmZoneForLng(lng);
    const epsg = utmEpsg(zone, lat < 0);
    const got = gridConvergence(lng, lat, epsg);
    const approx = (lng - centralMeridian(zone)) * Math.sin((lat * Math.PI) / 180);
    worst = Math.max(worst, Math.abs(got - approx));
  }
  ok('matches (λ−λ0)·sin φ everywhere tested', worst < 0.01, `max |diff| = ${worst.toFixed(4)}°`);
  ok('it is zero on the central meridian', Math.abs(gridConvergence(3, 50, 32631)) < 1e-6);
  ok('east of the CM in the north, grid north is east of true north',
    gridConvergence(5.5, 50, 32631) > 0, `${gridConvergence(5.5, 50, 32631).toFixed(3)}°`);
  ok('the sign flips in the southern hemisphere',
    gridConvergence(5.5, -30, 32731) < 0, `${gridConvergence(5.5, -30, 32731).toFixed(3)}°`);
}

console.log('\nC. the pixel lattice');
{
  const r10 = buildS2Grid(AOI, { res: 10 });
  const r20 = buildS2Grid(AOI, { res: 20 });
  const r60 = buildS2Grid(AOI, { res: 60 });

  ok('the grid lands in zone 31N', r10.epsg === 32631 && r10.grid.zone === 31 && r10.grid.south === false);
  ok('every 10 m cell corner is a multiple of 10 m in UTM',
    r10.grid.cells.every(c => c.east % 10 === 0 && c.north % 10 === 0));
  ok('the snapped extent is a multiple of the resolution too',
    r10.utmBounds.every(v => v % 10 === 0) && r20.utmBounds.every(v => v % 20 === 0) && r60.utmBounds.every(v => v % 60 === 0),
    r60.utmBounds.join(','));
  ok('col/row are the zone-wide pixel indices',
    r10.grid.cells.every(c => c.col === c.east / 10 && c.row === c.north / 10));
  ok('cellCount agrees with the extent and with the cells produced',
    r10.cellCount === r10.grid.cells.length &&
    r10.cellCount === ((r10.utmBounds[2] - r10.utmBounds[0]) / 10) * ((r10.utmBounds[3] - r10.utmBounds[1]) / 10),
    `${r10.cellCount}`);
  ok('cells run row-major from the south-west corner',
    r10.grid.cells[0].east === r10.utmBounds[0] && r10.grid.cells[0].north === r10.utmBounds[1]);

  // The whole point of the tool: the three S2 grids nest exactly.
  const set10 = new Set(r10.grid.cells.map(c => `${c.east}/${c.north}`));
  const nested20 = r20.grid.cells.every(c =>
    [[0, 0], [10, 0], [0, 10], [10, 10]].every(([dx, dy]) => set10.has(`${c.east + dx}/${c.north + dy}`)));
  ok('every 20 m pixel is exactly 2×2 ten-metre pixels', nested20 && r20.grid.cells.length * 4 === r10.grid.cells.length,
    `${r20.grid.cells.length}×4 vs ${r10.grid.cells.length}`);
  const r10wide = buildS2Grid(AOI, { res: 10 });
  const set10w = new Set(r10wide.grid.cells.map(c => `${c.east}/${c.north}`));
  const inner60 = r60.grid.cells.filter(c =>
    c.east >= r10wide.utmBounds[0] && c.east + 60 <= r10wide.utmBounds[2] &&
    c.north >= r10wide.utmBounds[1] && c.north + 60 <= r10wide.utmBounds[3]);
  const nested60 = inner60.length > 0 && inner60.every(c => {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if (!set10w.has(`${c.east + i * 10}/${c.north + j * 10}`)) return false;
    return true;
  });
  ok('every interior 60 m pixel is exactly 6×6 ten-metre pixels', nested60, `${inner60.length} interior 60 m cells`);

  // Ring geometry: closed, correctly wound for Leaflet, and it really is the cell.
  const c0 = r10.grid.cells[0];
  const fwd = proj4('EPSG:4326', '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');
  const back = c0.ring.map(([lng, lat]) => fwd.forward([lng, lat]));
  ok('the ring is closed and has 5 vertices',
    c0.ring.length === 5 && c0.ring[0][0] === c0.ring[4][0] && c0.ring[0][1] === c0.ring[4][1]);
  ok('the ring reprojects back onto the exact cell square',
    Math.abs(back[0][0] - c0.east) < 1e-3 && Math.abs(back[0][1] - c0.north) < 1e-3 &&
    Math.abs(back[2][0] - (c0.east + 10)) < 1e-3 && Math.abs(back[2][1] - (c0.north + 10)) < 1e-3,
    `${back[0].map(v => v.toFixed(3)).join(',')}`);

  ok('aoiUtmOrigin is the unsnapped corner the extent snaps down from',
    (() => { const [oe, on] = aoiUtmOrigin(AOI, 32631);
      return oe - r10.utmBounds[0] >= 0 && oe - r10.utmBounds[0] < 10 && on - r10.utmBounds[1] >= 0 && on - r10.utmBounds[1] < 10; })());
  ok('utmEnvelope and aoiUtmOrigin agree on the lower-left corner',
    utmEnvelope(AOI, 32631).slice(0, 2).join(',') === aoiUtmOrigin(AOI, 32631).join(','));

  const gj = gridToGeoJson(r10.grid);
  ok('the GeoJSON carries one polygon per cell, with its indices',
    gj.type === 'FeatureCollection' && gj.features.length === r10.grid.cells.length &&
    gj.features[0].geometry.type === 'Polygon' &&
    gj.features[0].properties.col === c0.col && gj.features[0].properties.row === c0.row);
}

console.log('\nC2. what pixel is in the field');
{
  // The one rule five readers share: the map overlay and its "In field only"
  // view, the pixel count in the step-2 header, the shapefile export, the PCA's
  // pixel selection and every ladder rung all ask cellInFieldTest, which asks
  // geometry.ts's fieldOverlapTest. It used to be "the pixel's CENTRE is in the
  // field", which punched holes along the edge of a field tilted to the pixel
  // rows, so the properties below are pinned rather than left to the next edit.
  const sq = [[1000, 2000], [1030, 2000], [1030, 2030], [1000, 2030]];
  const t = fieldOverlapTest(sq);
  ok('a pixel wholly inside the ring is kept', t(1000, 2000, 10) && t(1010, 2010, 10));
  ok('a pixel sharing only part of its area is kept', t(995, 2000, 10) && t(1025, 2025, 10));
  ok('a pixel touching only along an edge is not', !t(1030, 2000, 10) && !t(990, 2000, 10));
  ok('a pixel touching only at a corner is not', !t(1030, 2030, 10) && !t(990, 1990, 10));
  ok('a pixel nowhere near the ring is not', !t(5000, 5000, 10));
  // The tolerance is 1e-9·size², an AREA: a micrometre of overlap along a 10 m
  // pixel is 1e-5 m² and counts, a nanometre of it is 1e-8 m² and does not.
  ok('the tolerance is on shared area, not on the overlap in metres',
    t(1030 - 1e-6, 2000, 10) && !t(1030 - 1e-9, 2000, 10));
  ok('a ring with fewer than three vertices keeps nothing',
    !fieldOverlapTest([[0, 0], [1, 1]])(0, 0, 10));

  // The case the centre rule got wrong, in one probe: a field tilted 45° to the
  // pixel rows has corner pixels that share area while their centres do not.
  const diamond = [[0, 0], [40, 40], [0, 80], [-40, 40]];
  const td = fieldOverlapTest(diamond);
  ok('a tilted field keeps the corner pixel whose CENTRE is outside',
    td(30, 30, 10) && !pointInPoly(35, 35, diamond));

  // cellInFieldTest is that test in the grid's own UTM metres against the exact
  // lattice square, NOT against the cell's reprojected WGS84 corners.
  const fieldWgs = [[4.7003, 50.6002], [4.7018, 50.6002], [4.7018, 50.6008], [4.7003, 50.6008]];
  const keep = cellInFieldTest(fieldWgs, 32631, 10);
  const toUtm = proj4('EPSG:4326', '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');
  const direct = fieldOverlapTest(fieldWgs.map(p => toUtm.forward(p)));
  const gC2 = buildS2Grid(AOI, { res: 10 });
  ok('cellInFieldTest is fieldOverlapTest on the projected ring, cell for cell',
    gC2.grid.cells.every(c => keep(c) === direct(c.east, c.north, 10)));
  ok('... and it keeps some of the grid but not all of it',
    (() => { const n = gC2.grid.cells.filter(keep).length; return n > 0 && n < gC2.grid.cells.length; })(),
    `${gC2.grid.cells.filter(keep).length}/${gC2.grid.cells.length}`);
  ok('no usable field ring means no test at all, so every pixel is in',
    cellInFieldTest(null, 32631, 10) === null && cellInFieldTest([[4.7, 50.6], [4.71, 50.6]], 32631, 10) === null);

  // The map reopens where it was left, and that view is saved under its own key
  // with nothing tying it to the field. An import moves the field to the trial,
  // Remove moves it back, a pinned default field can be on another continent:
  // the page then opened on bare ground with the field off screen, no grid and
  // nothing to click. It reads as a broken tool, not as "look elsewhere".
  const belgium = [4.6882, 50.5489, 4.6918, 50.5511];       // [w, s, e, n]
  const midBelgium = [(50.5489 + 50.5511) / 2, (4.6882 + 4.6918) / 2];   // leaflet [lat, lng]
  ok('the saved view is kept when it is looking at the field', viewShowsField(midBelgium, belgium));
  ok('and when it is just off the edge, where the field is still on screen',
    viewShowsField([50.5511 + 0.003, 4.6918 + 0.003], belgium));
  ok('but not from 800 km away, which is the split that showed 0 px over a 10,965 m2 field',
    viewShowsField([50.60046, 4.70027], [1.4943, 43.5320, 1.4963, 43.5329]) === false);
  ok('nor from the next town over',
    viewShowsField([50.5500, 4.7500], belgium) === false);
  ok('a field-less page keeps whatever view it had', viewShowsField(midBelgium, null));
  // A field far smaller than the floor still gets the floor, so a 20 m plot does
  // not send the map home every time the user nudges it.
  const tiny = [4.7000, 50.6000, 4.7002, 50.6001];
  ok('a tiny field is given a workable margin rather than its own span',
    viewShowsField([50.6000 + 0.008, 4.7001], tiny) && viewShowsField([50.6000 + 0.03, 4.7001], tiny) === false);
}

console.log('\nD. anchoring to a real product grid');
{
  // Landsat-style: a 30 m lattice whose origin is ≡15 mod 30, i.e. offset half a
  // pixel from the S2 rule. The whole grid must inherit that phase.
  const anchor = { epsg: 32631, ulx: 300015, uly: 4899975, tile: 'LC31N' };
  const r = buildS2Grid(AOI, { res: 30, anchor });
  ok('a phase-15 anchor snaps the whole lattice to 15 mod 30',
    r.grid.cells.every(c => phaseOf(c.east, 30) === 15 && phaseOf(c.north, 30) === 15));
  ok('and the snapped extent carries the same phase',
    r.utmBounds.every(v => phaseOf(v, 30) === 15), r.utmBounds.join(','));
  ok('the grid is flagged as anchored and keeps the tile id',
    r.grid.anchored === true && r.grid.tile === 'LC31N');
  ok('the anchor also chooses the CRS, overriding the zone rule',
    buildS2Grid(AOI, { res: 30, zone: 1, anchor }).epsg === 32631);
  // col/row are `round(east / res)`, so on an off-phase lattice they are the
  // nearest index rather than an exact division: the .5 is rounded away.
  ok('col/row round to the nearest index on an off-phase lattice',
    r.grid.cells.every(c => c.col === Math.round(c.east / 30) && Math.abs(c.col - c.east / 30) === 0.5));
  const zeroPhase = buildS2Grid(AOI, { res: 30, anchor: { epsg: 32631, ulx: 300000, uly: 4900020 } });
  ok('a phase-0 anchor is identical to the deterministic rule',
    zeroPhase.utmBounds.join(',') === buildS2Grid(AOI, { res: 30 }).utmBounds.join(','));

  // An anchor whose origin is missing comes from a catalogue item whose
  // proj:transform is short or holds a null. It used to travel the whole way:
  // phase() turned it into NaN, and NaN clears every guard written as a
  // comparison (nx > maxCells and nx <= 0 are BOTH false), so the builder
  // reached `new Array(NaN)` and threw "Invalid array length". buildS2Grid runs
  // in useFieldGrid's own body, outside every error boundary, and both the
  // source and the chosen grid are persisted: that unmounted the page and the
  // reload brought it straight back.
  // It falls back to the deterministic lattice rather than refusing a grid:
  // for every source here that lattice IS the product's (the tile origins are
  // multiples of the pixel size), so the user keeps an exact grid. What it must
  // not do is keep CLAIMING the product's tile it could not read.
  const plain = buildS2Grid(AOI, { res: 30 });
  for (const [what, bad] of [
    ['no origin at all', { epsg: 32631, tile: 'LC31N' }],
    ['a null easting', { epsg: 32631, ulx: null, uly: 4900020, tile: 'LC31N' }],
    ['a NaN northing', { epsg: 32631, ulx: 300000, uly: NaN, tile: 'LC31N' }],
    ['an infinite easting', { epsg: 32631, ulx: Infinity, uly: 4900020, tile: 'LC31N' }],
  ]) {
    let threw = null, out = null;
    try { out = buildS2Grid(AOI, { res: 30, anchor: bad }); } catch (e) { threw = e; }
    ok(`an anchor with ${what} falls back to the exact lattice instead of taking the page down`,
      threw === null && out.grid !== null &&
      out.utmBounds.join(',') === plain.utmBounds.join(',') &&
      out.grid.anchored === false && out.grid.tile === undefined,
      threw ? `threw ${threw.constructor.name}: ${threw.message}`
            : `anchored ${out.grid?.anchored}, tile ${out.grid?.tile}`);
  }
}

console.log('\nE. the cell cap and the viewport clip');
{
  const full = buildS2Grid(AOI, { res: 10 });
  const capped = buildS2Grid(AOI, { res: 10, maxCells: 10 });
  ok('over the cap no grid is built, but the count is still reported',
    capped.grid === null && capped.capped === true && capped.cellCount === full.cellCount, `${capped.cellCount}`);
  ok('and the extent is still returned when the grid is capped',
    capped.utmBounds.join(',') === full.utmBounds.join(','));
  ok('a grid under the cap is not flagged', full.capped === false && full.grid !== null);

  // The clip keeps the lattice phase: it only produces fewer cells.
  const clip = [4.7008, 50.6003, 4.7014, 50.6007];
  const clipped = buildS2Grid(AOI, { res: 10, clip });
  ok('clipping produces fewer cells', clipped.cellCount < full.cellCount, `${clipped.cellCount} vs ${full.cellCount}`);
  ok('the clipped lattice keeps the same origin phase',
    clipped.grid.cells.every(c => c.east % 10 === 0 && c.north % 10 === 0));
  ok('every clipped cell is one of the full grid\'s cells',
    (() => { const s = new Set(full.grid.cells.map(c => `${c.east}/${c.north}`));
      return clipped.grid.cells.every(c => s.has(`${c.east}/${c.north}`)); })());
  ok('the clipped extent sits inside the full one',
    clipped.utmBounds[0] >= full.utmBounds[0] && clipped.utmBounds[1] >= full.utmBounds[1] &&
    clipped.utmBounds[2] <= full.utmBounds[2] && clipped.utmBounds[3] <= full.utmBounds[3]);
  ok('a clip larger than the area changes nothing',
    buildS2Grid(AOI, { res: 10, clip: [4.69, 50.59, 4.71, 50.61] }).cellCount === full.cellCount);

  /**
   * A clip window that misses the area: panning the map away from a capped
   * field. Each axis is judged on its own, because two negative dimensions
   * multiply back into an ordinary looking count. That used to read as "too
   * large" when both axes missed, and, when only one did, as a grid of that many
   * EMPTY array holes, handed to the renderer as cells with no ring.
   */
  const gone = buildS2Grid(AOI, { res: 10, clip: [4.9, 50.9, 4.91, 50.91] });
  ok('a clip window that misses the area on both axes yields no grid',
    gone.grid === null && gone.cellCount === 0 && !gone.capped,
    `count=${gone.cellCount} capped=${gone.capped}`);
  const halfGone = buildS2Grid(AOI, { res: 10, clip: [4.9, 50.6, 4.91, 50.6008] });
  ok('and one that misses on a single axis yields no grid either, not a bag of holes',
    halfGone.grid === null && halfGone.cellCount === 0 && !halfGone.capped,
    `count=${halfGone.cellCount} capped=${halfGone.capped}`);
  const stillTooFine = buildS2Grid(AOI, { res: 0.05, maxCells: 6000 });
  ok('while a grid that is merely too fine is still capped, with its real count',
    stillTooFine.grid === null && stillTooFine.capped && stillTooFine.cellCount > 6000, `${stillTooFine.cellCount} cells`);
  const overField = buildS2Grid(AOI, { res: 10, clip: [4.7010, 50.6005, 4.7020, 50.6015] });
  ok('and a clip over the area still builds real cells',
    !!overField.grid && Array.from(overField.grid.cells).every(c => c && c.ring.length === 5),
    `${overField.grid?.cells.length} cells`);

  // A zero-area area still snaps outward to one whole pixel.
  const pt = buildS2Grid([4.7, 50.6, 4.7, 50.6], { res: 10 });
  ok('a zero-area area yields exactly one pixel', pt.cellCount === 1 && pt.grid.cells.length === 1);

  const south = buildS2Grid([-58.400, -34.620, -58.396, -34.618], { res: 10 });
  ok('a southern-hemisphere area gets a 327xx CRS',
    south.epsg === 32721 && south.grid.south === true && south.grid.zone === 21, `${south.epsg}`);
}

console.log('\nE2. the catalogue lookup gives up rather than hang');
{
  /**
   * Still no network: `fetch` is replaced for this section by a catalogue that
   * accepts the request and then says nothing, which is what a hung socket does
   * and what no error handler ever sees. Without a deadline of its own, step 2
   * sat on "Identifying" for as long as the browser's own timeout, so the
   * offline fallback never engaged.
   */
  const realFetch = globalThis.fetch;
  const cfg = { collection: 'sentinel-2-l2a', asset: 'B02', res: 10, gridLabel: () => 'T31UFS' };
  const ITEM = {
    features: [{ properties: { 'proj:epsg': 32631 }, assets: { B02: { 'proj:transform': [10, 0, 499980, 0, -10, 5600040] } } }],
  };
  const calls = [];
  // A socket that opens and then stops: it settles only when something aborts it.
  const stall = (url, init) => {
    calls.push(url);
    return new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal.reason)));
  };
  const settle = async p => p.then(v => ({ value: v }), e => ({ name: e?.name, message: e?.message }));

  globalThis.fetch = stall;
  const t0 = performance.now();
  const timedOut = await settle(fetchCoveringGrids(AOI, cfg, undefined, 40));
  const tookMs = performance.now() - t0;
  ok('a catalogue that never answers ends in a TimeoutError, not a hang',
    timedOut.name === 'TimeoutError' && tookMs < 1000, `${timedOut.name} after ${tookMs.toFixed(0)} ms`);
  // The cases below pass their own deadline; this is the one the page ships.
  ok('and the shipped deadline is a real one, in seconds not minutes',
    STAC_TIMEOUT_MS > 0 && STAC_TIMEOUT_MS <= 15000, `${STAC_TIMEOUT_MS} ms`);

  // The second catalogue is asked with a deadline of its own: a shared one
  // would already be spent by the time the first one's stall handed over.
  calls.length = 0;
  const withAlt = { ...cfg, alt: { ...cfg, url: EARTH_SEARCH_URL } };
  const bothOut = await settle(fetchCoveringGrids(AOI, withAlt, undefined, 40));
  ok('a stalled catalogue still hands over to the second one, which gets its own deadline',
    bothOut.name === 'TimeoutError' && calls.length === 2 && calls[1] === EARTH_SEARCH_URL, `${calls.length} calls`);

  // The caller's own abort (the user redraws the area) is not a timeout: it
  // must reach fetchCoveringGrids' catch as an abort so the alt is not asked.
  calls.length = 0;
  const ctrl = new AbortController();
  const aborted = settle(fetchCoveringGrids(AOI, withAlt, ctrl.signal, 5000));
  ctrl.abort(new Error('redrawn'));
  const abortRes = await aborted;
  ok('the caller\'s own abort is passed straight on, and no second catalogue is asked',
    abortRes.message === 'redrawn' && calls.length === 1, `${abortRes.message}, ${calls.length} calls`);

  // A deadline that is never cleared aborts a request that was already answered:
  // the signal handed to fetch must be dead in the water once the body is read.
  calls.length = 0;
  let served = null;
  globalThis.fetch = (url, init) => { calls.push(url); served = init.signal; return Promise.resolve({ ok: true, json: async () => ITEM }); };
  const found = await fetchCoveringGrids(AOI, cfg, undefined, 40);
  await new Promise(r => setTimeout(r, 120));
  ok('an answered lookup reads its grid and leaves no timer running behind it',
    found.length === 1 && found[0].epsg === 32631 && served.aborted === false,
    `${found.length} grid(s), signal aborted=${served.aborted}`);

  // A catalogue that answers with a transform it cannot honour. These are real
  // shapes in the wild (a cropped array, a null where a number belongs), and
  // every one of them used to become an "anchor" whose origin was undefined or
  // null: the first crashed the page out of a hook with no boundary above it,
  // the second silently anchored on 0. An item that cannot say where its pixels
  // are is not a covering grid, so it is not offered as one.
  for (const [what, transform] of [
    ['too short to hold an origin', [10, 0, 499980]],
    ['a null easting', [10, 0, null, 0, -10, 5600040]],
    ['a string northing', [10, 0, 499980, 0, -10, '5600040']],
    ['nothing at all', null],
  ]) {
    globalThis.fetch = () => Promise.resolve({ ok: true, json: async () => ({
      features: [{ properties: { 'proj:epsg': 32631 }, assets: { B02: { 'proj:transform': transform } } }],
    }) });
    let threw = null, grids = null;
    try { grids = await fetchCoveringGrids(AOI, cfg, undefined, 200); } catch (e) { threw = e; }
    ok(`a catalogue item whose transform is ${what} is skipped, not turned into an anchor`,
      threw === null && grids.length === 0,
      threw ? `threw ${threw.message}` : `${grids.length} grid(s): ${JSON.stringify(grids.map(g => [g.ulx, g.uly]))}`);
  }

  globalThis.fetch = realFetch;
}

console.log('\nE3. the catalogue is asked only for what a lattice is read from');
{
  // A catalogue item is 16 kB of links, footprint and every band's asset, and a
  // lattice is three numbers of it. A hundred whole items are 1.5 MB, which the
  // first catalogue sends uncompressed: on a 1.6 Mbit/s line that never arrived
  // within the deadline, so every visit waited 8 s and then asked the second
  // catalogue. Measured on the real answers, the trimmed one is 20 kB and gives
  // the same grid for every product. What is pinned here is that asking for
  // less can cost a second request and never an answer.
  const { latticeFields } = await import(path.join(BUILD, 'src/pixel-grid/s2-grid.mjs'));
  const realFetch = globalThis.fetch;
  const cfg = { collection: 'sentinel-2-l2a', asset: 'B04', res: 10, gridLabel: it => it.properties?.['s2:mgrs_tile'] ?? '' };
  const WHOLE = {
    id: 'HLS.S30.T31UFS.2026308T104131.v2.0', type: 'Feature', bbox: [4, 50, 6, 51], links: [{ rel: 'self', href: 'x' }],
    geometry: { type: 'Polygon', coordinates: [[[4, 50], [6, 50], [6, 51], [4, 50]]] }, collection: 'c', stac_version: '1.0.0',
    properties: { 'proj:epsg': 32631, 'proj:transform': [30, 0, 600000, 0, -30, 5700000], 's2:mgrs_tile': '31UFS', 'grid:code': 'MGRS-31UFS', datetime: '2026-11-17T10:52:41Z', 'eo:cloud_cover': 12 },
    assets: {
      B04: { href: 'b04', 'proj:transform': [10, 0, 600000, 0, -10, 5700000], 'proj:shape': [10980, 10980] },
      red: { href: 'red', 'proj:transform': [10, 0, 600000, 0, -10, 5700000], 'proj:epsg': 32631 },
      B8A: { href: 'b8a', 'proj:transform': [20, 0, 600000, 0, -20, 5700000] },
    },
  };
  /** What a catalogue that honours `fields` sends back: the included paths and nothing else. */
  const trim = (item, fields) => {
    const out = {};
    for (const dotted of fields.include) {
      const keys = dotted.split('.');
      let from = item, to = out;
      for (let k = 0; k < keys.length && from != null; k++) {
        if (!(keys[k] in from)) break;
        if (k === keys.length - 1) to[keys[k]] = from[keys[k]];
        else { to = to[keys[k]] ??= {}; from = from[keys[k]]; }
      }
    }
    return out;
  };
  const asked = [];
  const catalogue = answer => (url, init) => {
    const body = JSON.parse(init.body);
    asked.push({ url, trimmed: !!body.fields, body });
    return Promise.resolve(answer(body, url));
  };
  const okJson = data => ({ ok: true, status: 200, json: async () => data });

  globalThis.fetch = catalogue(body => okJson({ features: [body.fields ? trim(WHOLE, body.fields) : WHOLE] }));
  const lean = await fetchCoveringGrids(AOI, cfg, undefined, 500);
  const f = asked[0].body.fields;
  ok('one request, trimmed, and the grid is read from it', asked.length === 1 && asked[0].trimmed && lean.length === 1 && lean[0].label === '31UFS' && lean[0].ulx === 600000 && lean[0].uly === 5700000);
  ok('it asks for the origin on the band it is read from, and drops the heavy parts',
    f.include.includes('assets.B04.proj:transform') && f.include.includes('properties.proj:epsg') && ['geometry', 'links', 'bbox'].every(k => f.exclude.includes(k)));
  ok('but never the assets as a whole: Earth Search then drops the one band with the rest', !f.exclude.includes('assets'));
  ok('the question itself is unchanged: same collection, same point, same hundred items',
    asked[0].body.collections[0] === 'sentinel-2-l2a' && asked[0].body.limit === 100 && asked[0].body.intersects.type === 'Point');
  // (A real item is 16 kB and trims to 200 bytes; this stand-in has three assets where a real one has twenty.)
  ok('a trimmed item is under half of even this small stand-in', JSON.stringify(trim(WHOLE, f)).length < JSON.stringify(WHOLE).length / 2,
    `${JSON.stringify(trim(WHOLE, f)).length} against ${JSON.stringify(WHOLE).length} characters`);

  // A catalogue that does not know `fields` and says so.
  asked.length = 0;
  globalThis.fetch = catalogue(body => (body.fields ? { ok: false, status: 400, json: async () => ({}) } : okJson({ features: [WHOLE] })));
  const refused = await fetchCoveringGrids(AOI, cfg, undefined, 500);
  ok('a catalogue that refuses the trimmed request is asked for the whole items, and the grid is the same',
    asked.map(q => q.trimmed).join() === 'true,false' && JSON.stringify(refused) === JSON.stringify(lean));

  // One that trims more than it was asked to: items, and no lattice in them.
  asked.length = 0;
  globalThis.fetch = catalogue(body => okJson({ features: [body.fields ? { id: WHOLE.id, properties: { 'proj:epsg': 32631 } } : WHOLE] }));
  const overTrimmed = await fetchCoveringGrids(AOI, cfg, undefined, 500);
  ok('a trimmed answer with items but no lattice in them is not trusted: the whole items are asked for',
    asked.map(q => q.trimmed).join() === 'true,false' && JSON.stringify(overTrimmed) === JSON.stringify(lean));

  // No item at all is an answer, not a reason to ask again.
  asked.length = 0;
  globalThis.fetch = catalogue(() => okJson({ features: [] }));
  const none = await fetchCoveringGrids(AOI, cfg, undefined, 500);
  ok('an answer with no item in it is taken as it is', asked.length === 1 && none.length === 0);

  // A catalogue in trouble is not asked twice: the second catalogue is.
  asked.length = 0;
  globalThis.fetch = catalogue((body, url) => (url === EARTH_SEARCH_URL ? okJson({ features: [trim(WHOLE, body.fields)] }) : { ok: false, status: 503, json: async () => ({}) }));
  const viaAlt = await fetchCoveringGrids(AOI, { ...cfg, alt: { ...cfg, url: EARTH_SEARCH_URL } }, undefined, 500);
  ok('a server error goes straight to the second catalogue, with no second try at the first',
    asked.length === 2 && asked[1].url === EARTH_SEARCH_URL && viaAlt.length === 1, `${asked.length} requests`);

  // Every product of the list: the label and the lattice survive the trimming.
  {
    const failed = [];
    let n = 0;
    for (const src of SOURCES) {
      for (const c of [src.cfg, src.cfg?.alt].filter(Boolean)) {
        n++;
        const one = { ...c, alt: undefined };
        const label = c.gridLabel(WHOLE);
        if (!label || c.gridLabel(trim(WHOLE, latticeFields(c))) !== label) { failed.push(`${src.id}: label`); continue; }
        asked.length = 0;
        globalThis.fetch = catalogue(body => okJson({ features: [body.fields ? trim(WHOLE, body.fields) : WHOLE] }));
        const got = await fetchCoveringGrids(AOI, one, undefined, 500);
        if (asked.length !== 1 || got.length !== 1 || got[0].label !== label || !Number.isFinite(got[0].ulx)) failed.push(`${src.id}: lattice`);
      }
    }
    ok('for every satellite of the list, and its second catalogue, the label and the lattice are read from the trimmed item alone',
      failed.length === 0 && n >= 6, failed.length ? failed.join(', ') : `${n} catalogue configurations`);
  }
  globalThis.fetch = realFetch;
}

console.log('\nF. the truth curves');
{
  const P = DEFAULT_PARS;
  const [L1, , x01, , x02] = P;
  const t = makeTruth('double', TMAX, P);
  ok('the series is one value per day of year', t.length === TMAX && TMAX === 366);
  ok('x01 is the green-up half-maximum: exactly L1/2', Math.abs(t[x01] - L1 / 2) < 1e-6, `${t[x01].toFixed(9)} vs ${L1 / 2}`);
  // x02 is L1/2 on the senescence limb only; the blend has already handed over
  // by then, so the sum of the three periodic copies leaves ~4e-5.
  ok('x02 is the senescence half-maximum', Math.abs(t[x02] - L1 / 2) < 1e-3, `${t[x02].toFixed(6)} vs ${L1 / 2}`);
  const peak = Math.max(...t);
  ok('the peak is L1 and never exceeds it', peak <= L1 && L1 - peak < 1e-3, `peak=${peak.toFixed(6)} L1=${L1}`);
  ok('it is clamped strictly inside (0,1)', t.every(v => v > 0 && v < 1));
  ok('the curve rises to the peak and falls after it',
    (() => { const i = t.indexOf(peak); return i > x01 && i < x02 && t[x01] < t[i] && t[x02] < t[i]; })());

  ok('a constant truth is flat at 0.5', makeTruth('const', TMAX, P).every(v => v === 0.5));
  const lin = makeTruth('linear', TMAX, P);
  ok('a linear ramp runs 0.2 → 0.8', Math.abs(lin[0] - 0.2) < 1e-12 && Math.abs(lin[TMAX - 1] - 0.8) < 1e-12);
  ok('the ramp is strictly increasing', lin.every((v, i) => i === 0 || v > lin[i - 1]));
  const sine = makeTruth('sine', TMAX, P);
  ok('the sine has a 365-day period around 0.5',
    Math.abs(sine[0] - 0.5) < 1e-12 && Math.abs(sine[365] - 0.5) < 1e-12 && sine.every(v => v > 0 && v < 1));
  ok('and an amplitude of 0.4', Math.abs(Math.max(...sine) - 0.9) < 1e-4 && Math.abs(Math.min(...sine) - 0.1) < 1e-4);

  const maize = cropById('maize');
  ok('a preset id resolves, an unknown one falls back to the first',
    maize.id === 'maize' && cropById('nope').id === 'maize');
  ok('parsOf is the double-logistic parameter vector, in order',
    parsOf(maize).join(',') === [maize.L1, maize.k1, maize.x01, maize.k2, maize.x02, maize.tc].join(','));
  ok('truthAt indexes the curve and clamps out-of-range days',
    truthAt(maize, -50) === makeTruth('double', TMAX, parsOf(maize))[0] &&
    truthAt(maize, 1e6) === makeTruth('double', TMAX, parsOf(maize))[TMAX - 1]);
  ok('truthAt rounds a fractional day', truthAt(maize, 150.4) === truthAt(maize, 150) && truthAt(maize, 150.6) === truthAt(maize, 151));

  const beta = makeBetaSchedule(100, 2, 2, 0.05);
  ok('a beta schedule peaks at exactly the requested magnitude', Math.abs(Math.max(...beta) - 0.05) < 1e-15);
  ok('it is non-negative everywhere and the right length', beta.length === 100 && beta.every(v => v >= 0));
  ok('α = β is symmetric about mid-season',
    beta.every((v, i) => Math.abs(v - beta[99 - i]) < 1e-15) && beta.indexOf(Math.max(...beta)) === 49);
  ok('α = β = 1 is a flat schedule', makeBetaSchedule(10, 1, 1, 0.03).every(v => Math.abs(v - 0.03) < 1e-15));
  ok('zero magnitude means no noise at all', makeBetaSchedule(10, 2, 2, 0).every(v => v === 0));
}

console.log('\nG. the planting pattern');
{
  const cell = (mode) => [[0, 0], [0, 1], [1, 0], [1, 1], [2, 2], [3, 1]].map(([r, c]) => cultureForCell(r, c, mode)).join('');
  ok('alternating rows depend on the row only', cell('row') === '001101');
  ok('alternating columns depend on the column only', cell('col') === '010101');
  ok('the checkerboard is (r+c) mod 2', cell('checker') === '011000');
  ok('2:2 strips pair the rows', cell('strip-row-2') === '000011');
  ok('2:2 strips pair the columns', cell('strip-col-2') === '000010');

  // The map overlay indexes strips from a rotated frame whose origin sits inside
  // the field, so it asks for NEGATIVE rows. JavaScript's % keeps the dividend's
  // sign (-1 % 2 === -1), and a -1 matches neither crop id, and it used to render as
  // bare soil, which made crop B disappear from the drawn field at large rotations.
  const rowAt = (rs) => rs.map(r => cultureForCell(r, 0, 'row')).join('');
  const stripAt = (rs) => rs.map(r => cultureForCell(r, 0, 'strip-row-2')).join('');
  ok('rows alternate across zero, not just above it', rowAt([-4, -3, -2, -1, 0, 1, 2, 3]) === '01010101');
  ok('2:2 strips stay paired across zero', stripAt([-4, -3, -2, -1, 0, 1, 2, 3]) === '00110011');
  ok('every pattern returns a real crop id at negative indices', (() => {
    for (const mode of ['row', 'col', 'checker', 'strip-row-2', 'strip-col-2'])
      for (let r = -8; r <= 8; r++)
        for (let c = -8; c <= 8; c++) {
          const v = cultureForCell(r, c, mode);
          if (v !== 0 && v !== 1) return false;
        }
    return true;
  })());
  ok('the pattern is periodic: f(n) === f(n + 2·period)', (() => {
    for (const mode of ['row', 'col', 'checker', 'strip-row-2', 'strip-col-2'])
      for (let r = -6; r <= 6; r++)
        for (let c = -6; c <= 6; c++)
          if (cultureForCell(r, c, mode) !== cultureForCell(r + 4, c + 4, mode)) return false;
    return true;
  })());

  // cultureAt is the metric-space form used to draw the ground truth.
  const col = { pattern: 'col', width: 20, spacing: 0, rotationDeg: 0 };
  ok('20 m column strips alternate every 20 m east',
    [5, 25, 45, 65].map(u => cultureAt(1000 + u, 2000, col, 1000, 2000)).join(',') === '0,1,0,1');
  ok('and they keep alternating west of the origin (no negative-modulo hole)',
    [-5, -25, -45].map(u => cultureAt(1000 + u, 2000, col, 1000, 2000)).join(',') === '1,0,1');
  ok('column strips are constant along north', cultureAt(1005, 2000, col, 1000, 2000) === cultureAt(1005, 2999, col, 1000, 2000));

  const row = { ...col, pattern: 'row' };
  ok('row strips are the same pattern turned 90°',
    [5, 25, 45].map(v => cultureAt(1000, 2000 + v, row, 1000, 2000)).join(',') === '0,1,0' &&
    cultureAt(1005, 2005, row, 1000, 2000) === cultureAt(1999, 2005, row, 1000, 2000));
  ok('rotating column strips by 90° makes them run with north',
    [5, 25, 45].map(v => cultureAt(1000, 2000 + v, { ...col, rotationDeg: 90 }, 1000, 2000)).join(',') === '0,1,0' &&
    [5, 25, 45].map(u => cultureAt(1000 + u, 2000, { ...col, rotationDeg: 90 }, 1000, 2000)).join(',') === '0,0,0');

  const gap = { pattern: 'col', width: 20, spacing: 10, rotationDeg: 0 };
  ok('a spacing inserts a bare-soil alley between strips',
    [5, 25, 35, 65].map(u => cultureAt(1000 + u, 2000, gap, 1000, 2000)).join(',') === `0,${BARE.id},1,0`);
  ok('bare soil sits above the species id space, distinct from both crops',
    BARE.id === 254 && BARE.ndvi === 0);
  ok('the three sentinels are distinct and all above MAX_COVER',
    new Set([BARE.id, OFF_TRIAL.id, MIXED]).size === 3 &&
    [BARE.id, OFF_TRIAL.id, MIXED].every(v => v > MAX_COVER) && MAX_COVER === 252,
    `bare ${BARE.id} off ${OFF_TRIAL.id} mixed ${MIXED} max ${MAX_COVER}`);
  ok('no legacy pattern ever emits the off-trial sentinel',
    (() => {
      for (const id of LEGACY_PATTERNS) for (let u = -60; u <= 60; u += 0.7) for (let v = -60; v <= 60; v += 0.7) {
        const c = patternCultureUV(u, v, { pattern: id, width: 7, spacing: 3, rotationDeg: 0 });
        if (c !== 0 && c !== 1 && c !== BARE.id) return false;
      }
      return true;
    })());
  // The 2:2 strips are still the engine's (every check above runs them) and are
  // no longer offered: "remove all the 2:2".
  ok('and the layouts offered are the rows, the columns, the checkerboard, the block design and the imported trial',
    PATTERNS.map(p => p.id).join(',') === ['row', 'col', 'checker', 'block', 'imported'].join(','),
    PATTERNS.map(p => p.id).join(','));
  ok('with spacing 0 the alley never appears',
    (() => { for (let u = -200; u < 200; u += 0.5) if (patternCultureUV(u, 0, col) === BARE.id) return false; return true; })());
  ok('the checkerboard needs both axes inside a strip',
    patternCultureUV(5, 5, { ...gap, pattern: 'checker' }) === 0 &&
    patternCultureUV(25, 5, { ...gap, pattern: 'checker' }) === BARE.id &&
    patternCultureUV(5, 25, { ...gap, pattern: 'checker' }) === BARE.id);

  // The fine grid must resolve the strips, or coverage quantises to a flat 0.5.
  ok('the sub-sampling stride gives ≥4 fine cells per strip width',
    [[10, 20], [10, 5], [60, 2], [2, 100]].every(([gsd, w]) => strideFor(gsd, w) >= 4),
    [[10, 20], [10, 5], [60, 2], [2, 100]].map(([g, w]) => `${g}/${w}→${strideFor(g, w)}`).join(' '));
  ok('and it is capped at 24 so a hair-thin strip cannot explode the grid',
    strideFor(60, 0.05) === 24 && strideFor(10, 0.0001) === 24);
}

console.log('\nG2. the five two-species patterns, pinned byte for byte');
{
  // Measured from the build BEFORE the sentinels moved and the per-species
  // channel was added. Every row must reproduce exactly: these are the numbers
  // that prove the legacy paths did not drift when BARE went from 2 to 254.
  //
  // The twenty blurred rows are the REPO'S ENGINE's figures (a pixel averaged
  // over its square, then a Gaussian read at whole pixels), and that engine is
  // still here, unchanged: simulateFieldReference. The page no longer reads a
  // blur with it. A blur at least as wide as a pixel's own footprint is a spot
  // on the ground with no square under it (the note's model, section H41), so
  // simulateField gives those rows other figures, and they are checked there.
  const PINNED = `row 20/0 sharp 100.0000 96 96 0 0.500000\ncol 20/0 sharp 100.0000 96 96 0 0.500000\nchecker 20/0 sharp 100.0000 96 96 0 0.500000\nstrip-row-2 20/0 sharp 100.0000 128 64 0 0.666667\nstrip-col-2 20/0 sharp 100.0000 96 96 0 0.500000\nrow 13/0 sharp 41.6667 48 32 0 0.541667\ncol 13/0 sharp 43.7500 48 36 0 0.515625\nchecker 13/0 sharp 18.2292 18 17 0 0.501302\nstrip-row-2 13/0 sharp 66.6667 64 64 0 0.541667\nstrip-col-2 13/0 sharp 68.7500 60 72 0 0.500000\nrow 20/5 sharp 66.6667 96 32 0 0.500000\ncol 20/5 sharp 62.5000 84 36 0 0.437500\nchecker 20/5 sharp 41.6667 48 32 0 0.343750\nstrip-row-2 20/5 sharp 66.6667 80 48 0 0.500000\nstrip-col-2 20/5 sharp 62.5000 72 48 0 0.500000\nrow 30/10 sharp 75.0000 96 48 48 0.500000\ncol 30/10 sharp 75.0000 72 72 48 0.375000\nchecker 30/10 sharp 56.2500 54 54 84 0.281250\nstrip-row-2 30/10 sharp 75.0000 96 48 48 0.500000\nstrip-col-2 30/10 sharp 75.0000 72 72 48 0.375000\nrow 20/0 blur 100.0000 96 96 0 0.500000\ncol 20/0 blur 100.0000 96 96 0 0.500000\nchecker 20/0 blur 27.0833 26 26 0 0.500000\nstrip-row-2 20/0 blur 100.0000 128 64 0 0.666667\nstrip-col-2 20/0 blur 100.0000 96 96 0 0.500000\nrow 13/0 blur 8.3333 16 0 0 0.538455\ncol 13/0 blur 6.2500 12 0 0 0.513324\nchecker 13/0 blur 0.0000 0 0 0 0.501025\nstrip-row-2 13/0 blur 66.6667 64 64 0 0.539957\nstrip-col-2 13/0 blur 68.7500 60 72 0 0.498763\nrow 20/5 blur 66.6667 96 32 0 0.499766\ncol 20/5 blur 56.2500 72 36 0 0.435024\nchecker 20/5 blur 12.5000 16 8 0 0.342882\nstrip-row-2 20/5 blur 66.6667 80 48 0 0.499825\nstrip-col-2 20/5 blur 56.2500 72 36 0 0.501194\nrow 30/10 blur 75.0000 96 48 0 0.503183\ncol 30/10 blur 75.0000 72 72 0 0.374999\nchecker 30/10 blur 38.0208 37 36 24 0.283040\nstrip-row-2 30/10 blur 75.0000 96 48 0 0.499999\nstrip-col-2 30/10 blur 75.0000 72 72 0 0.374999`;
  const { grid } = buildS2Grid([4.7000, 50.6000, 4.7021, 50.6010], { res: 10 });
  const [minE, minN] = grid.utmBounds;
  const rows = [];
  for (const [label, sensor] of [['sharp', { sigmaX: 0, sigmaY: 0, mixThreshold: 0.8 }], ['blur', { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.8 }]])
    for (const [w, sp] of [[20, 0], [13, 0], [20, 5], [30, 10]])
      for (const id of LEGACY_PATTERNS) {
        const run = label === 'blur' ? simulateFieldReference : simulateField;
        const f = run(grid, [minE, minN], { pattern: id, width: w, spacing: sp, rotationDeg: 0 }, sensor);
        rows.push(`${id} ${w}/${sp} ${label} ${f.purePct.toFixed(4)} ${f.pureA} ${f.pureB} ${f.pureBare} ${f.meanPropA.toFixed(6)}`);
      }
  const got = rows.join('\n');
  const firstDiff = got === PINNED ? '' : got.split('\n').find((r, i) => r !== PINNED.split('\n')[i]);
  ok('all 40 legacy rows reproduce their pinned purity, counts and mean fraction',
    got === PINNED, firstDiff ? `first drift: ${firstDiff}` : `${rows.length} rows`);
  ok('a sharp sensor is still read by the repo engine, and this blur is a spot',
    !followsSpot({ sigmaX: 0, sigmaY: 0 }) && followsSpot({ sigmaX: 0.62, sigmaY: 0.62 }) && Math.abs(FOOTPRINT_SIGMA - 1 / Math.sqrt(12)) < 1e-15);
}

console.log('\nH. aggregate: PSF, majority and the mixed threshold');
{
  const rows = 16, cols = 16, g = 4;
  const empty = () => new Array(rows * cols).fill(new Float64Array(0));
  // Column blocks 4 fine cells wide = exactly one aggregated pixel wide.
  const stripes = (shift) => {
    const m = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) m[r * cols + c] = Math.floor(((c + shift) % 8) / 4);
    return m;
  };

  const aligned = aggregate(empty(), rows, cols, g, 0, 0, true, 0, stripes(0), 0.8);
  ok('the aggregated grid is the fine grid divided by the stride',
    aligned.rowsAgg === rows / g && aligned.colsAgg === cols / g);
  ok('strips aligned to the pixels give pure pixels, alternating',
    Array.from(aligned.cropMapMixed.slice(0, 4)).join('') === '0101' &&
    Array.from(aligned.cropMapProportionA.slice(0, 4)).join(',') === '1,0,1,0');
  ok('with no bare soil the bare fraction is zero everywhere',
    aligned.cropMapProportionBare.every(v => v === 0));

  const half = aggregate(empty(), rows, cols, g, 0, 0, true, 0, stripes(2), 0.8);
  ok('strips offset half a pixel give a 50/50 mix, flagged 255',
    Array.from(half.cropMapProportionA.slice(0, 4)).join(',') === '0.5,0.5,0.5,0.5' &&
    Array.from(half.cropMapMixed.slice(0, 4)).join('') === '255255255255');
  ok('the majority and centre maps still name a crop when the pixel is mixed',
    Array.from(half.cropMapMajority.slice(0, 4)).join('') === '0101' &&
    Array.from(half.cropMapCenter.slice(0, 4)).join('') === '0101');
  ok('lowering the mixed threshold to 0.5 accepts a 50/50 pixel as pure',
    aggregate(empty(), rows, cols, g, 0, 0, true, 0, stripes(2), 0.5).cropMapMixed.every(v => v !== 255));
  ok('a threshold above 1 makes every pixel mixed',
    aggregate(empty(), rows, cols, g, 0, 0, true, 0, stripes(0), 1.01).cropMapMixed.every(v => v === 255));

  // The PSF spreads signal across pixel edges: purity can only get worse.
  const pure = (s) => {
    const a = aggregate(empty(), rows, cols, g, s, s, true, 0, stripes(0), 0.8);
    return Array.from(a.cropMapMixed).filter(v => v !== 255).length;
  };
  const series = [0, 0.5, 1, 2].map(pure);
  ok('a wider PSF never increases the number of pure pixels',
    series.every((v, i) => i === 0 || v <= series[i - 1]), series.join(' → '));
  ok('a sharp sensor resolves the aligned strips completely', series[0] === (rows / g) * (cols / g));
  ok('a PSF as wide as a pixel destroys them', series[2] < series[0]);

  // Rotation grows the sampled bounding box, so it grows the aggregated grid.
  const rot = aggregate(empty(), rows, cols, g, 0, 0, true, 45, stripes(0), 0.8);
  ok('rotating the sensor enlarges the aggregated bounding box',
    rot.rowsAgg > aligned.rowsAgg && rot.colsAgg > aligned.colsAgg, `${rot.rowsAgg}×${rot.colsAgg}`);
  ok('every returned map has one entry per aggregated pixel',
    [rot.cropMapMixed, rot.cropMapMajority, rot.cropMapCenter, rot.cropMapProportionA, rot.cropMapProportionBare, rot.simsGrid]
      .every(m => m.length === rot.rowsAgg * rot.colsAgg));

  // PSF centre offset: the kernel peaks on a neighbour, so the pixel reads that
  // neighbour's crop. The numbers must move, not just the drawing on the map.
  const centred = aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, stripes(0), 0.8);
  const near = (a, b) => Math.abs(a - b) < 0.05;
  const east1 = aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, stripes(0), 0.8, 1, 0);
  const east2 = aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, stripes(0), 0.8, 2, 0);
  ok('a kernel offset one pixel east reads the eastern neighbour',
    near(east1.cropMapProportionA[0], centred.cropMapProportionA[1]) &&
    near(east1.cropMapProportionA[1], centred.cropMapProportionA[2]),
    `${east1.cropMapProportionA[0].toFixed(2)},${east1.cropMapProportionA[1].toFixed(2)} vs centred ${centred.cropMapProportionA.slice(0, 4).join(',')}`);
  ok('a two-pixel offset reaches two pixels over',
    near(east2.cropMapProportionA[0], centred.cropMapProportionA[2]));
  ok('a zero offset is byte-identical to a centred kernel',
    Array.from(aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, stripes(0), 0.8, 0, 0).cropMapProportionA).join(',') ===
    Array.from(centred.cropMapProportionA).join(','));

  // Hand-computed cross-check of the kernel. With sigma 1 and the centre pushed
  // 1.5 px east, pixel (1,1) averages its four columns with weights
  // exp(-0.5*(nc-2.5)^2) over column crops [1,0,1,0], which is 0.4342 by hand.
  // One number that pins the kernel shape, the sign of the offset and the window.
  const off15 = aggregate(empty(), rows, cols, g, 1, 1, true, 0, stripes(0), 0.8, 1.5, 0);
  const mid = off15.cropMapProportionA[1 * off15.colsAgg + 1];
  ok('the offset kernel matches a hand-computed weighted average',
    Math.abs(mid - 0.4342) < 0.005, mid.toFixed(4));

  // The Y AXIS, which the x-only checks above cannot see. Row indices grow
  // north (buildCropMap), so +offY must read the band to the north. A symmetric
  // design hides a flipped sign in the purity total, so compare per pixel.
  // ASYMMETRIC bands: one crop-A row, then two crop-B rows. An alternating
  // pattern gives a pixel the same crop to its north and to its south, so it
  // cannot tell the two directions apart, which is exactly how a flipped sign
  // survives a test suite. Rows grow north (buildCropMap), so agg row 0 is the
  // southern edge and the crop-A fractions run [1, 0, 0, 1] from south to north.
  const bands = () => {
    const m = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) m[r * cols + c] = Math.floor(r / g) % 3 === 0 ? 0 : 1;
    return m;
  };
  const bCentred = aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, bands(), 0.8);
  const W = bCentred.colsAgg;
  const bNorth = aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, bands(), 0.8, 0, 1);
  const bSouth = aggregate(empty(), rows, cols, g, 0.3, 0.3, true, 0, bands(), 0.8, 0, -1);
  ok('a kernel offset one pixel north reads the row to the NORTH',
    near(bNorth.cropMapProportionA[W], bCentred.cropMapProportionA[2 * W]),
    `${bNorth.cropMapProportionA[W].toFixed(2)} vs the row north of it ${bCentred.cropMapProportionA[2 * W].toFixed(2)}`);
  ok('a kernel offset one pixel south reads the row to the SOUTH',
    near(bSouth.cropMapProportionA[W], bCentred.cropMapProportionA[0]),
    `${bSouth.cropMapProportionA[W].toFixed(2)} vs the row south of it ${bCentred.cropMapProportionA[0].toFixed(2)}`);
  ok('north and south offsets disagree, so the sign cannot be lost',
    Math.abs(bNorth.cropMapProportionA[W] - bSouth.cropMapProportionA[W]) > 0.5,
    `north ${bNorth.cropMapProportionA[W].toFixed(2)} vs south ${bSouth.cropMapProportionA[W].toFixed(2)}`);

  // Offline lattices south of the equator. The two products are distributed
  // differently and the plain "multiple of the pixel size" rule fits neither:
  // measured against live metadata, S2 60 m was 20 m out and HLS 30 m 10 m out.
  const southAoi = [-51.10, -25.05, -51.09, -25.04];
  const mod = (v, r) => ((v % r) + r) % r;
  const s2South = buildS2Grid(southAoi, { res: 60, anchor: { epsg: utmEpsg(22, true), ulx: 0, uly: 10_000_000 } });
  ok('the Sentinel-2 southern offline lattice sits on the false northing',
    s2South.epsg === 32722 && s2South.grid.cells.every(c => mod(c.north, 60) === mod(10_000_000, 60)),
    `epsg ${s2South.epsg}, phase ${mod(s2South.grid.cells[0].north, 60)}`);
  const hlsSouth = buildS2Grid(southAoi, { res: 30, anchor: { epsg: utmEpsg(22, false), ulx: 0, uly: 0 } });
  ok('the HLS southern offline lattice stays in the northern CRS at phase 0',
    hlsSouth.epsg === 32622 && hlsSouth.grid.cells.every(c => mod(c.north, 30) === 0) && hlsSouth.grid.cells[0].north < 0,
    `epsg ${hlsSouth.epsg}, first northing ${hlsSouth.grid.cells[0].north}`);
}

console.log('\nH2. the per-species channel is additive, not a rewrite');
{
  const rows = 16, cols = 16, g = 4;
  const empty = () => new Array(rows * cols).fill(new Float64Array(0));
  const stripes = () => {
    const m = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) m[r * cols + c] = Math.floor((c % 8) / 4);
    return m;
  };
  const legacy = aggregate(empty(), rows, cols, g, 0.5, 0.5, true, 0, stripes(), 0.8);
  const withSp = aggregate(empty(), rows, cols, g, 0.5, 0.5, true, 0, stripes(), 0.8, 0, 0, null, 2);

  ok('asking for no species allocates no species channel',
    legacy.cropMapSpecies === null && legacy.cropMapDominant === null && legacy.cropMapProportionOffTrial === null);
  ok('and leaves every legacy array byte-identical',
    Array.from(legacy.cropMapProportionA).join(',') === Array.from(withSp.cropMapProportionA).join(',') &&
    Array.from(legacy.cropMapMixed).join(',') === Array.from(withSp.cropMapMixed).join(',') &&
    Array.from(legacy.cropMapProportionBare).join(',') === Array.from(withSp.cropMapProportionBare).join(','));
  // Not bit-exact by promise: proportionA divides once and stores once, while
  // the species fold sums then divides. Two orders, so the last bit may differ.
  // 1e-7 is under a float32 ULP near 0.5 and still catches any real fold error
  // (a dropped or double-counted cover moves this by orders of magnitude).
  ok('species 0 of the new channel is the old proportionA, to within a float32 ULP',
    withSp.cropMapProportionA.every((v, k) => Math.abs(withSp.cropMapSpecies[k * 2] - v) < 1e-7),
    `worst ${Math.max(...Array.from(withSp.cropMapProportionA, (v, k) => Math.abs(withSp.cropMapSpecies[k * 2] - v))).toExponential(2)}`);
  ok('every pixel is a partition: species + bare + off-trial sums to 1',
    withSp.cropMapProportionA.every((_, k) => {
      const s = withSp.cropMapSpecies[k * 2] + withSp.cropMapSpecies[k * 2 + 1];
      return Math.abs(s + withSp.cropMapProportionBare[k] + withSp.cropMapProportionOffTrial[k] - 1) < 1e-6;
    }));
  ok('the dominant species is the argmax of the species vector',
    withSp.cropMapDominant.every((d, k) => {
      const a = withSp.cropMapSpecies[k * 2], b = withSp.cropMapSpecies[k * 2 + 1];
      return d === (a >= b ? 0 : 1) && Math.abs(withSp.cropMapDominantFrac[k] - Math.max(a, b)) < 1e-6;
    }));

  const st = coverStats({ mixed: withSp.cropMapMixed, nSpecies: 2 });
  let pureA = 0, pureB = 0, pureBare = 0;
  for (const v of withSp.cropMapMixed) { if (v === 0) pureA++; else if (v === 1) pureB++; else if (v === BARE.id) pureBare++; }
  ok('coverStats reproduces the tally it replaced',
    st.pureBySpecies[0] === pureA && st.pureBySpecies[1] === pureB && st.pureBare === pureBare &&
    st.total === withSp.cropMapMixed.length && Math.abs(st.purePct - (100 * (pureA + pureB)) / st.total) < 1e-9,
    `A ${st.pureBySpecies[0]} B ${st.pureBySpecies[1]} bare ${st.pureBare} of ${st.total}`);
  ok('a pixel more than half off-trial is left out of the denominator',
    (() => {
      const mixed = new Uint8Array([0, 1, 0, 1]);
      const off = new Float32Array([0, 0, 0.9, 0.4]);
      const s = coverStats({ mixed, offTrial: off, nSpecies: 2 });
      return s.total === 3 && s.offTrial === 1 && s.pureCrop === 3;
    })());
}

console.log('\nH3. the randomised block design: geometry and reproducibility');
{
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const plan = buildBlockPlan(design, { centerU: 0, centerV: 0, snap: 0 });

  ok('the plan resolves to n species x n blocks plots',
    plan.nPlots === 16 && plan.plotSpecies.length === 16 && plan.design.nBlocks === 4);
  ok('a block spans its plots plus the alleys between them',
    Math.abs(plan.blockV - (4 * 2 + 3 * 0.5)) < 1e-9 && plan.blockU === 8,
    `${plan.blockU} x ${plan.blockV}`);
  // One block per row, so the four stack along v, each row a block deep. A row
  // of blocks runs along u; see buildBlockPlan on why it is that way round.
  ok('the footprint is the blocks plus the alleys between blocks, with none trailing',
    Math.abs(plan.totalU - plan.blockU) < 1e-9 && Math.abs(plan.totalV - (4 * (plan.blockV + 1.5) - 1.5)) < 1e-9,
    `${plan.totalU} x ${plan.totalV}`);
  // ... and asking for all four in ONE row turns it through the other way:
  // wider by four blocks, and only one block deep.
  ok('all the blocks in one row makes the trial wide rather than long',
    (() => {
      const wide = buildBlockPlan({ ...design, blocksPerRow: 4 }, { centerU: 0, centerV: 0, snap: 0 });
      return Math.abs(wide.totalU - (4 * (wide.blockU + 1.5) - 1.5)) < 1e-9 &&
             Math.abs(wide.totalV - wide.blockV) < 1e-9 && wide.totalU > wide.totalV;
    })(), 'four per row');

  // Randomisation: complete blocks, reproducible, and stable when extended.
  ok('every block is a complete permutation of the species',
    (() => {
      for (let sp = 2; sp <= 8; sp++) for (let nb = 1; nb <= 20; nb++) {
        const p = buildBlockPlan({ ...design, nSpecies: sp, nBlocks: nb }, { centerU: 0, centerV: 0 });
        for (let b = 0; b < p.design.nBlocks; b++) {
          const got = Array.from(p.plotSpecies.slice(b * sp, (b + 1) * sp)).sort((x, y) => x - y).join(',');
          if (got !== Array.from({ length: sp }, (_, i) => i).join(',')) return false;
        }
      }
      return true;
    })());
  ok('the same seed replays exactly, a different seed does not',
    Array.from(blockPermutation(4, 2, 7)).join(',') === Array.from(blockPermutation(4, 2, 7)).join(',') &&
    [0, 1, 2, 3].some(b => Array.from(blockPermutation(4, b, 7)).join(',') !== Array.from(blockPermutation(4, b, 8)).join(',')));
  ok('adding a repetition leaves every earlier block byte-identical',
    Array.from(buildBlockPlan({ ...design, nBlocks: 5 }, { centerU: 0, centerV: 0, snap: 0 }).plotSpecies.slice(0, 16)).join(',') ===
    Array.from(plan.plotSpecies).join(','));
  // No species beside itself. Neighbours are read off the plots' RECTANGLES,
  // not off the index rule blockOrders applies, so a rule that disagreed with
  // the geometry would show here.
  const besideItself = p => {
    const d = p.design, eps = 1e-6, gap = Math.max(d.plotAlley, d.blockAlley) + eps;
    const plots = blockPlots(p);
    let n = 0;
    for (let i = 0; i < plots.length; i++) for (let j = i + 1; j < plots.length; j++) {
      const a = plots[i], b = plots[j];
      if (a.species !== b.species) continue;
      const du = Math.max(a.u0, b.u0) - Math.min(a.u1, b.u1);   // gap along u, negative when they overlap
      const dv = Math.max(a.v0, b.v0) - Math.min(a.v1, b.v1);
      if ((du < -eps && dv >= -eps && dv <= gap) || (dv < -eps && du >= -eps && du <= gap)) n++;
    }
    return n;
  };
  const everyPlan = function* () {
    for (let sp = 2; sp <= 8; sp++) for (let nb = 1; nb <= 20; nb++) for (const per of new Set([1, 2, 3, 5, nb])) {
      for (let seed = 0; seed < 6; seed++) for (const alleys of [[0, 0], [0.5, 1.5]]) {
        yield buildBlockPlan({ ...design, nSpecies: sp, nBlocks: nb, blocksPerRow: per, seed, plotAlley: alleys[0], blockAlley: alleys[1] },
          { centerU: 0, centerV: 0 });
      }
    }
  };
  ok('no two plots that share a side carry the same species, whatever the arrangement',
    (() => {
      let plans = 0;
      for (const p of everyPlan()) { plans++; if (besideItself(p) > 0) return false; }
      return plans > 5000;
    })());
  ok('independent draws did put a species beside itself (the check above can fail)',
    (() => {
      // The old plan: every block its own first draw.
      let bad = 0, all = 0;
      for (let seed = 0; seed < 200; seed++) {
        const p = buildBlockPlan({ ...design, nSpecies: 2, nBlocks: 2, blocksPerRow: 2, seed }, { centerU: 0, centerV: 0 });
        const old = { ...p, plotSpecies: Uint8Array.from([...blockPermutation(2, 0, seed), ...blockPermutation(2, 1, seed)]) };
        all++; if (besideItself(old) > 0) bad++;
      }
      return bad > 0.35 * all && bad < 0.65 * all;
    })());
  ok('a block keeps its own first draw whenever that draw suits its neighbours',
    (() => {
      let kept = 0, redrawn = 0;
      for (const p of everyPlan()) {
        const n = p.design.nSpecies, sp = p.plotSpecies;
        for (let b = 0; b < p.design.nBlocks; b++) {
          const first = blockPermutation(n, b, p.design.seed);
          const left = b % p.cols > 0 ? b - 1 : -1, up = b >= p.cols ? b - p.cols : -1;
          let clash = up >= 0 && first[0] === sp[up * n + n - 1];
          if (left >= 0) for (let k = 0; k < n; k++) if (first[k] === sp[left * n + k]) clash = true;
          const same = first.every((s, k) => s === sp[b * n + k]);
          if (!clash && !same) return false;
          if (clash && same) return false;
          if (same) kept++; else redrawn++;
        }
      }
      return kept > 0 && redrawn > 0;
    })());
  ok('two species come out as a checkerboard',
    (() => {
      const p = buildBlockPlan({ ...design, nSpecies: 2, nBlocks: 6, blocksPerRow: 3, seed: 4 }, { centerU: 0, centerV: 0 });
      const s = Array.from(p.plotSpecies), a = s[0], b = 1 - a;
      return s.join(',') === [a, b, b, a, a, b, a, b, b, a, a, b].join(',');
    })());
  ok('adding a repetition leaves every earlier block byte-identical, several blocks per row too',
    (() => {
      for (let sp = 2; sp <= 8; sp++) for (const per of [1, 2, 3, 4]) for (let nb = 1; nb < 12; nb++) {
        const d = { ...design, nSpecies: sp, blocksPerRow: per, seed: 3 };
        const a = buildBlockPlan({ ...d, nBlocks: nb }, { centerU: 0, centerV: 0 }).plotSpecies;
        const b = buildBlockPlan({ ...d, nBlocks: nb + 1 }, { centerU: 0, centerV: 0 }).plotSpecies;
        if (Array.from(b.slice(0, a.length)).join(',') !== Array.from(a).join(',')) return false;
      }
      return true;
    })());
  ok('the orders stay random: with three species or more, seeds give different trials',
    new Set(Array.from({ length: 40 }, (_, seed) =>
      Array.from(buildBlockPlan({ ...design, nSpecies: 4, nBlocks: 4, blocksPerRow: 2, seed }, { centerU: 0, centerV: 0 }).plotSpecies).join(','))).size > 30);
  ok('the permutation is not the identity everywhere (the LCG warm-up works)',
    Array.from({ length: 12 }, (_, b) => Array.from(blockPermutation(4, b, 1)).join(',')).some(s => s !== '0,1,2,3'));
  ok('no clock and no global RNG: two plans built apart are identical',
    (() => {
      const a = buildBlockPlan(design, { centerU: 0, centerV: 0, snap: 0 });
      let x = 0; for (let i = 0; i < 2e5; i++) x += Math.sqrt(i);
      const b = buildBlockPlan(design, { centerU: 0, centerV: 0, snap: 0 });
      return x > 0 && Array.from(a.plotSpecies).join(',') === Array.from(b.plotSpecies).join(',') && a.u0 === b.u0;
    })());

  // Geometry: plots tile exactly, nothing leaks, negatives are safe.
  const step = 0.1, seen = new Map();
  let invalid = 0, bare = 0, off = 0;
  for (let u = plan.u0 - 3; u < plan.u0 + plan.totalU + 3; u += step)
    for (let v = plan.v0 - 3; v < plan.v0 + plan.totalV + 3; v += step) {
      const c = blockCoverUV(u, v, plan);
      if (c === OFF_TRIAL.id) { off++; continue; }
      if (c === BARE.id) { bare++; continue; }
      if (c < 0 || c >= plan.nPlots) { invalid++; continue; }
      seen.set(c, (seen.get(c) || 0) + 1);
    }
  ok('every plot appears and no sample lands on an invalid id',
    seen.size === 16 && invalid === 0 && bare > 0 && off > 0, `${seen.size} plots, ${invalid} invalid`);
  ok('each plot measures plotLength x plotWidth',
    [...seen.values()].every(n => Math.abs(n * step * step - 16) < 0.5),
    `${Math.min(...[...seen.values()].map(n => n * step * step)).toFixed(2)} to ${Math.max(...[...seen.values()].map(n => n * step * step)).toFixed(2)} m2`);
  ok('far negative coordinates are off-trial, never a wrapped plot id',
    (() => {
      for (let u = -200; u < -50; u += 0.7) for (let v = -200; v < -50; v += 0.7)
        if (blockCoverUV(u, v, plan) !== OFF_TRIAL.id) return false;
      return true;
    })());
  ok('with both alleys zero the trial tiles solid, no bare inside the footprint',
    (() => {
      const solid = buildBlockPlan({ ...design, plotAlley: 0, blockAlley: 0 }, { centerU: 0, centerV: 0, snap: 0 });
      for (let u = solid.u0 + 0.05; u < solid.u0 + solid.totalU; u += 0.25)
        for (let v = solid.v0 + 0.05; v < solid.v0 + solid.totalV; v += 0.25)
          if (blockCoverUV(u, v, solid) === BARE.id) return false;
      return true;
    })());
  ok('the ragged last row is off-trial, not a phantom block',
    (() => {
      const ragged = buildBlockPlan({ ...design, nBlocks: 3, blocksPerRow: 2 }, { centerU: 0, centerV: 0, snap: 0 });
      const u = ragged.u0 + ragged.pitchU + ragged.blockU / 2;   // second along the row
      const v = ragged.v0 + ragged.pitchV + ragged.blockV / 2;   // second row: block 3, absent
      return blockCoverUV(u, v, ragged) === OFF_TRIAL.id;
    })());

  // The map and the simulation must read the same plan.
  ok('every blockPlots rectangle centre returns that plot, with that species',
    blockPlots(plan).every(r =>
      blockCoverUV((r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2, plan) === r.plot &&
      plan.plotSpecies[r.plot] === r.species));

  // Ids are minted under the sentinels, whatever a UI might ask for.
  const huge = buildBlockPlan({ ...design, nSpecies: 8, nBlocks: 40 }, { centerU: 0, centerV: 0 });
  ok('the block count is capped where ids are minted, below the sentinels',
    huge.nPlots - 1 <= MAX_COVER && huge.design.nBlocks === Math.floor(MAX_PLOTS / 8),
    `${huge.design.nBlocks} blocks, highest id ${huge.nPlots - 1}, ceiling ${MAX_COVER}`);

  // Anchoring and the layout key.
  ok('the trial is centred on the field, and snaps to the pixel lattice when asked',
    (() => {
      const free = buildBlockPlan(design, { centerU: 100, centerV: 200, snap: 0 });
      const snapped = buildBlockPlan(design, { centerU: 100, centerV: 200, snap: 10 });
      return Math.abs(free.u0 + free.totalU / 2 - 100) < 1e-9 &&
             snapped.u0 % 10 === 0 && snapped.v0 % 10 === 0;
    })());
  ok('minFeatureM is the plot width for legacy layouts and the narrowest feature for a block',
    LEGACY_PATTERNS.every(id => minFeatureM({ pattern: id, width: 7, spacing: 3, rotationDeg: 0 }) === 7) &&
    minFeatureM({ pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan }) === 0.5);
  ok('layoutKey moves when any block parameter moves',
    (() => {
      const L = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
      const base = layoutKey(L);
      const perturbed = [
        { ...design, nSpecies: 3 }, { ...design, nBlocks: 5 }, { ...design, plotLength: 9 },
        { ...design, plotWidth: 3 }, { ...design, plotAlley: 1 }, { ...design, blockAlley: 2 },
        { ...design, blocksPerRow: 2 }, { ...design, seed: 2 },
      ].map(d => layoutKey({ ...L, block: buildBlockPlan(d, { centerU: 0, centerV: 0, snap: 0 }) }));
      const moved = layoutKey({ ...L, block: buildBlockPlan(design, { centerU: 7, centerV: 0, snap: 0 }) });
      return new Set([base, ...perturbed, moved]).size === perturbed.length + 2;
    })());
}

console.log('\nH5. a block trial is anchored in the frame the engine samples');
{
  // Every check in H3 builds its plan at centerU/centerV = 0, where a frame
  // error is invisible because zero is zero in every frame. This section uses
  // the page's REAL inputs, which is how the wiring bug it pins got through.
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const res = 10;
  const origin = aoiUtmOrigin(AOI, 32631);           // what the engine measures (u,v) from
  // A snapped grid whose edge is deliberately NOT a round multiple of the pixel
  // size: Landsat C2 really does sit at 15 m mod 30.
  const minE = Math.floor(origin[0] / res) * res + 5;
  const minN = Math.floor(origin[1] / res) * res + 5;
  const bounds = [minE, minN, minE + 150, minN + 120];
  const place = blockPlacement(bounds, origin, 0, res, true);
  const plan = buildBlockPlan(design, place);

  ok('the trial lands on the field, not 620 km away in raw UTM',
    blockPlots(plan).every(r => {
      const E = origin[0] + (r.u0 + r.u1) / 2, N = origin[1] + (r.v0 + r.v1) / 2;
      return E > bounds[0] && E < bounds[2] && N > bounds[1] && N < bounds[3];
    }), `u0 ${plan.u0.toFixed(2)}, v0 ${plan.v0.toFixed(2)}`);
  ok('every plot centre reads back as that plot through the engine frame',
    blockPlots(plan).every(r => blockCoverUV((r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2, plan) === r.plot));
  ok('anchoring the plan in raw UTM instead puts the whole field off-trial',
    (() => {
      const wrong = buildBlockPlan(design, { centerU: (bounds[0] + bounds[2]) / 2, centerV: (bounds[1] + bounds[3]) / 2, snap: 0 });
      for (let u = 0; u < 150; u += 7) for (let v = 0; v < 120; v += 7)
        if (blockCoverUV(u, v, wrong) !== OFF_TRIAL.id) return false;
      return true;
    })());
  ok('plot edges land on real pixel edges, whatever the lattice phase',
    phaseOf(plan.u0 - place.phaseU, res) < 1e-9 && phaseOf(plan.v0 - place.phaseV, res) < 1e-9,
    `u0 ${plan.u0.toFixed(2)}, lattice phase ${phaseOf(place.phaseU, res).toFixed(2)}`);
  ok('and a snap to bare multiples of the pixel size would have missed them',
    phaseOf(place.phaseU, res) > 1e-9 && phaseOf(place.phaseV, res) > 1e-9);
  ok('snapping is off for a rotated trial, whose plots cannot be pixel-aligned',
    blockPlacement(bounds, origin, 30, res, true).snap === 0 &&
    blockPlacement(bounds, origin, 0, res, true).snap === res &&
    blockPlacement(bounds, origin, 0, res, false).snap === 0);
  ok('snapping moves the trial by less than one pixel, so it stays centred',
    Math.abs(plan.u0 + plan.totalU / 2 - place.centerU) <= res &&
    Math.abs(plan.v0 + plan.totalV / 2 - place.centerV) <= res);
}

console.log('\nH6. purity is counted across ALL species, not the first two');
{
  // Nothing in this suite exercised a block trial's PER-SPECIES purity, which is
  // exactly how pureA/pureB could describe 2 plots out of 16 while every check
  // stayed green. simulateField and simulatePatch now pass the plot-to-species
  // table that aggregate and coverStats always accepted.
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const res = 0.5;
  const origin = aoiUtmOrigin(AOI, 32631);
  const minE = Math.floor(origin[0] / res) * res, minN = Math.floor(origin[1] / res) * res;
  const place = blockPlacement([minE, minN, minE + 260, minN + 245], origin, 0, res, true);
  const plan = buildBlockPlan(design, place);
  const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
  const patch = simulatePatch(origin[0] + plan.u0 - 5, origin[1] + plan.v0 - 5, 60, res,
    origin[0], origin[1], layout, { sigmaX: 0, sigmaY: 0, mixThreshold: 1.0 });

  ok('the patch carries the species count of the design it simulated',
    patch.nSpecies === 4, `${patch.nSpecies}`);
  ok('the per-species composition channel is populated, one row per pixel',
    patch.proportionBySpecies !== null &&
    patch.proportionBySpecies.length === patch.nx * patch.ny * 4,
    `${patch.proportionBySpecies ? patch.proportionBySpecies.length : 'null'}`);

  const st = coverStats({ mixed: patch.mixed, coverSpecies: plan.plotSpecies, nSpecies: 4 });
  ok('every one of the four species has pure pixels of its own',
    st.pureBySpecies.length === 4 && Array.from(st.pureBySpecies).every(v => v > 0),
    Array.from(st.pureBySpecies).join(', '));
  ok('the per-species counts account for every pure pixel, none lost',
    Array.from(st.pureBySpecies).reduce((a, b) => a + b, 0) === st.pureCrop,
    `${Array.from(st.pureBySpecies).reduce((a, b) => a + b, 0)} vs ${st.pureCrop}`);

  // The defect this section exists for, stated as a measurement.
  let twoIdOnly = 0;
  for (let k = 0; k < patch.mixed.length; k++) if (patch.mixed[k] === 0 || patch.mixed[k] === 1) twoIdOnly++;
  ok('reading only cover ids 0 and 1 undercounts a 16-plot trial badly',
    twoIdOnly < st.pureCrop / 4,
    `${twoIdOnly} of ${st.pureCrop} pure pixels, ${(100 * twoIdOnly / st.pureCrop).toFixed(0)}%`);

  // A balanced RCBD gives every species the same area, so the sensor should see
  // about the same amount of each. This is what feeds the season curve.
  const mean = Array.from(patch.meanBySpecies);
  ok('the mean composition is balanced across species, as a complete block is',
    mean.length === 4 && mean.every(v => v > 0) &&
    Math.max(...mean) - Math.min(...mean) < 0.25 * Math.max(...mean),
    mean.map(v => v.toFixed(3)).join(', '));
  ok('species fractions never exceed the whole pixel',
    mean.reduce((a, b) => a + b, 0) <= 1 + 1e-6,
    mean.reduce((a, b) => a + b, 0).toFixed(3));

  // Identity for the five periodic layouts: they carry no block plan, so the
  // channel is the two-species one and every legacy answer is untouched.
  const rows = simulatePatch(origin[0], origin[1], 40, 1, origin[0], origin[1],
    { pattern: 'row', width: 3, spacing: 0, rotationDeg: 0 }, { sigmaX: 0, sigmaY: 0, mixThreshold: 1.0 });
  ok('a periodic layout still reports exactly two species',
    rows.nSpecies === 2 && rows.meanBySpecies.length === 2, `${rows.nSpecies}`);
}

console.log('\nH7. no cell is painted black: the blend is told about off-trial ground');
{
  // The map overlay colours a cell by handing its composition to mixN. A cell
  // OUTSIDE a finite trial has an all-zero species vector, so mixN skips every
  // fraction, ends with zero weight and divides by `w || 1`: solid black, over
  // most of the field. Nothing in this suite touches simStyle, so the colour
  // rule is pinned here against the sentinels it must respect.
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const res = 2;
  const origin = aoiUtmOrigin(AOI, 32631);
  const minE = Math.floor(origin[0] / res) * res, minN = Math.floor(origin[1] / res) * res;
  const place = blockPlacement([minE, minN, minE + 260, minN + 245], origin, 0, res, true);
  const plan = buildBlockPlan(design, place);
  const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
  const patch = simulatePatch(origin[0] + plan.u0 - 24, origin[1] + plan.v0 - 24, 90, res,
    origin[0], origin[1], layout, { sigmaX: 0.6, sigmaY: 0.55, mixThreshold: 1.0 });
  const COLORS = CROP_COLORS.slice(0, 4);

  ok('a pixel entirely outside the trial blends to off-trial grey, not black',
    mixN([0, 0, 0, 0], COLORS, 0, 1) === OFF_TRIAL.color,
    `${mixN([0, 0, 0, 0], COLORS, 0, 1)} vs ${OFF_TRIAL.color}`);
  ok('and without the off-trial weight that same pixel is solid black',
    mixN([0, 0, 0, 0], COLORS, 0, 0) === '#000000');

  // Every cell of a real trial, coloured with the SAME weights the map passes:
  // the continuous off-trial fraction, not a 0/1 stand-in for it. A partly
  // off-trial cell with faint species fractions is exactly the case a coarse
  // proxy would wave through.
  ok('the patch reports a per-pixel off-trial fraction for the blend to weight',
    patch.proportionOffTrial !== null && patch.proportionOffTrial.length === patch.nx * patch.ny,
    `${patch.proportionOffTrial ? patch.proportionOffTrial.length : 'null'}`);
  const n = patch.nSpecies, sp = patch.proportionBySpecies;
  let black = 0, cells = 0, partial = 0;
  for (let k = 0; k < patch.mixed.length; k++) {
    const fr = Array.from(sp.subarray(k * n, k * n + n));
    const off = patch.proportionOffTrial ? patch.proportionOffTrial[k] : 0;
    if (off > 0.01 && off < 0.99) partial++;
    cells++;
    if (mixN(fr, COLORS, patch.proportionBare[k], off) === '#000000') black++;
  }
  ok('no cell in a whole simulated patch comes back black',
    black === 0, `${black} black of ${cells}`);
  ok('the patch really does contain off-trial ground, so the check has teeth',
    Array.from(patch.mixed).some(m => m === OFF_TRIAL.id),
    `${Array.from(patch.mixed).filter(m => m === OFF_TRIAL.id).length} off-trial cells`);
}

console.log('\nH8. the PCA embedding can see more than two species');
{
  // The DR embedding had NO test coverage anywhere in this repo, which is how a
  // two-species reconstruction survived unnoticed inside both PCA visuals. What
  // matters is not the picture but the arithmetic: a mixture of N distinct
  // species spans N-1 directions, while a mixture of two spans exactly one, no
  // matter how many species the design actually contains.
  const NPT = 24;
  const curveOf = (f) => {
    const full = makeTruth(f.truth, TMAX, parsOf(f));
    return Array.from({ length: NPT }, (_, i) => full[Math.round((i * (TMAX - 1)) / (NPT - 1))]);
  };
  const species = ['maize', 'wheat', 'soy', 'beet'].map(id => cropById(id));
  const curves = species.map(curveOf);
  const rows = [], fracs = [];
  const push = (fr) => {
    fracs.push(fr);
    rows.push(Array.from({ length: NPT }, (_, t) => fr.reduce((m, f, i) => m + f * curves[i][t], 0)));
  };
  for (let i = 0; i < 4; i++) { const fr = [0, 0, 0, 0]; fr[i] = 1; for (let r = 0; r < 6; r++) push(fr.slice()); }
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const fr = [0, 0, 0, 0]; fr[i] = 0.5; fr[j] = 0.5; for (let r = 0; r < 3; r++) push(fr.slice());
  }

  const res = embed('pca', { fit: rows, proj: rows, components: 4 });
  ok('the embedding returns one score row per pixel and the components asked for',
    res.scores.length === rows.length && res.explained.length === 4,
    `${res.scores.length} rows, ${res.explained.length} components`);
  ok('a four-species mixture carries real variance on a THIRD axis',
    res.explained[2] > 1, `PC3 ${res.explained[2].toFixed(1)}%`);

  // The reconstruction both visuals used to build: one scalar, everything else
  // declared to be a second crop. It is rank one by construction.
  const rows2 = fracs.map(fr => {
    const pA = fr[0], pB = 1 - pA;
    return Array.from({ length: NPT }, (_, t) => pA * curves[0][t] + pB * curves[1][t]);
  });
  const res2 = embed('pca', { fit: rows2, proj: rows2, components: 4 });
  ok('the two-curve reconstruction it replaced has essentially none, whatever the design',
    res2.explained[2] < 0.5, `PC3 ${res2.explained[2].toFixed(3)}%`);
  ok('so the old path could not have shown a third species even in principle',
    res.explained[2] > res2.explained[2] * 10 + 1,
    `${res.explained[2].toFixed(1)}% vs ${res2.explained[2].toFixed(3)}%`);
}

console.log('\nH9. a pixel is described by its WHOLE footprint, bare soil included');
{
  // The PCA tooltip, species colouring and purity test divided each species by
  // the CROP cover alone. A pixel lying in an alley holds two slivers of blur
  // spill from the plots either side, so dividing them by each other called a
  // mostly bare pixel "50% maize, 50% grass". Pinned on a REAL alley pixel.
  const design = { nSpecies: 4, nBlocks: 2, plotLength: 8, plotWidth: 2, plotAlley: 1.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const res = 0.5;
  const origin = aoiUtmOrigin(AOI, 32631);
  const minE = Math.floor(origin[0] / res) * res, minN = Math.floor(origin[1] / res) * res;
  const plan = buildBlockPlan(design, blockPlacement([minE, minN, minE + 120, minN + 120], origin, 0, res, true));
  const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
  const patch = simulatePatch(origin[0] + plan.u0 - 2, origin[1] + plan.v0 - 2, 44, res,
    origin[0], origin[1], layout, { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: 1.0 });
  const n = patch.nSpecies, sp = patch.proportionBySpecies, off = patch.proportionOffTrial;
  const at = k => Array.from(sp.subarray(k * n, k * n + n));
  let alley = -1, interior = -1;
  for (let k = 0; k < patch.mixed.length; k++) {
    const fr = at(k), crop = fr.reduce((a, b) => a + b, 0), bare = patch.proportionBare[k];
    if (alley < 0 && bare > 0.8 && crop > 1e-3 && (off ? off[k] : 0) < 0.05) alley = k;
    if (interior < 0 && Math.max(...fr) > 0.99) interior = k;
  }
  ok('the simulated trial has an alley pixel carrying some blur spill', alley >= 0);
  const fr = at(alley), bare = patch.proportionBare[alley], o = off ? off[alley] : 0;
  const c = coverShares(fr, bare, o);
  ok('that alley pixel is dominated by bare soil, not by a crop',
    c.dominant.kind === 'bare', `${c.dominant.kind} ${(100 * c.dominant.share).toFixed(0)}%`);
  ok('its crops are slivers of the pixel, not an even split',
    Math.max(...c.species) < 0.2, c.species.map(v => (100 * v).toFixed(1) + '%').join(' '));
  const cropOnly = fr.map(v => v / fr.reduce((a, b) => a + b, 0));
  ok('dividing by the crop cover alone is what made it look like a crop mix',
    Math.max(...cropOnly) >= 0.4, cropOnly.map(v => (100 * v).toFixed(0) + '%').filter(s => s !== '0%').join(' / '));
  ok('shares of the whole footprint sum to one',
    Math.abs(c.species.reduce((a, b) => a + b, 0) + c.bare + c.off - 1) < 1e-9);
  ok('a pixel inside a plot is dominated by that plot\'s own species',
    interior >= 0 && coverShares(at(interior), patch.proportionBare[interior], off ? off[interior] : 0).dominant.kind === 'species');
  ok('an empty footprint names no crop at all',
    coverShares([0, 0, 0], 0, 0).dominant.kind === 'off');
  ok('ground outside the trial is named as such, not as a crop',
    coverShares([0.02, 0], 0.03, 0.95).dominant.kind === 'off');
}

console.log('\nH10. the big PCA and its ladder thumbnails are one computation');
{
  // The thumbnail at the current resolution used to sample a central window with
  // its own noise, signs and colours, so it could not look like the chart above
  // it. Both now go through pca-field; these pin the properties that make the
  // thumbnail the big chart in miniature.
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const res = 0.5;
  const origin = aoiUtmOrigin(AOI, 32631);
  const minE = Math.floor(origin[0] / res) * res, minN = Math.floor(origin[1] / res) * res;
  const plan = buildBlockPlan(design, blockPlacement([minE, minN, minE + 120, minN + 120], origin, 0, res, true));
  const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
  const src = simulatePatch(origin[0] + plan.u0 - 3, origin[1] + plan.v0 - 3, 44, res,
    origin[0], origin[1], layout, { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: 0.95 });
  const species = ['maize', 'wheat', 'soy', 'grass'].map(id => cropById(id));

  const big = fitCover(src, species, 0.04, 'pca');
  ok('asking again with the same data returns the very same fit object',
    fitCover(src, species, 0.04, 'pca') === big);
  ok('a capped fit is a different computation, not a cache hit',
    fitCover(src, species, 0.04, 'pca', { fitCap: 500 }) !== big);

  const offAll = src.proportionOffTrial;
  const trial = Array.from(src.proportionA, (_, k) => k).filter(k => (offAll ? offAll[k] : 0) <= 0.5).length;
  ok('every trial pixel becomes a point, and ground mostly outside the trial does not',
    big.pts.length === trial && big.tooFew === 0, `${big.pts.length} points, ${trial} trial pixels`);

  // Capped fits for the other resolutions: the axes they find must be the same axes.
  const cap = fitCover(src, species, 0.04, 'pca', { fitCap: 500 });
  const corr = (a, b) => { const n = a.length; const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
    let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
    return sab / Math.sqrt(saa * sbb); };
  const r1 = corr(big.pts.map(p => p.s[0]), cap.pts.map(p => p.s[0]));
  const r2 = corr(big.pts.map(p => p.s[1]), cap.pts.map(p => p.s[1]));
  ok('a fit on a subset finds the same first two axes as the full fit',
    Math.abs(r1) > 0.99 && Math.abs(r2) > 0.99, `|r| PC1 ${Math.abs(r1).toFixed(4)}, PC2 ${Math.abs(r2).toFixed(4)}`);

  // One orientation rule for every view: a mirrored fit (scores AND loadings
  // negated, which is all a PCA's sign ambiguity is) comes back facing the same way.
  const [sx, sy] = axisSigns(big, 0, 1, species);
  const mirrored = { ...big, pts: big.pts.map(p => ({ ...p, s: p.s.map((v, i) => (i < 2 ? -v : v)) })),
    loadings: big.loadings.map((l, i) => (i < 2 ? l.map(v => -v) : l)) };
  const [mx, my] = axisSigns(mirrored, 0, 1, species);
  ok('a mirrored fit gets the opposite signs, so both views end up facing the same way',
    mx === -sx && my === -sy && big.pts.every((p, i) => sx * p.s[0] === mx * mirrored.pts[i].s[0]));
  const noLoadings = { ...big, loadings: [] };
  const [nx1, ny1] = axisSigns(noLoadings, 0, 1, species);
  const [nx2, ny2] = axisSigns({ ...mirrored, loadings: [] }, 0, 1, species);
  ok('a method without loadings is oriented from the pixels instead, by the same promise',
    nx2 === -nx1 && ny2 === -ny1);

  const alley = big.pts.find(p => p.bare > 0.9);
  ok('an alley pixel is drawn in bare-soil colour in species mode, in both views',
    !!alley && pointStyle(alley, 'species', 'none', CROP_COLORS).color === BARE.color);

  // The ladder's thumbnails embed a hashed sample, not every pixel.
  const sampled = fitCover(src, species, 0.04, 'pca', { sample: 300 });
  const fullKs = new Set(big.pts.map(p => p.k));
  ok('a sampled thumbnail keeps about the requested number of trial pixels, all real ones',
    sampled.pts.length > 200 && sampled.pts.length < 400 && sampled.pts.every(p => fullKs.has(p.k)),
    `${sampled.pts.length} of ${big.pts.length}`);
  ok('drawing a subsample of the big fit keeps the same pixels on every call',
    samplePts(big.pts, 300).map(p => p.k).join() === samplePts(big.pts, 300).map(p => p.k).join() &&
    samplePts(big.pts, 300).length < big.pts.length);

  const tiny = { ...src, proportionA: src.proportionA.slice(0, MIN_PTS - 1), proportionBare: src.proportionBare.slice(0, MIN_PTS - 1),
    proportionBySpecies: src.proportionBySpecies.slice(0, (MIN_PTS - 1) * src.nSpecies), proportionOffTrial: null };
  const small = fitCover(tiny, species, 0.04, 'pca');
  ok('too few trial pixels is reported, not embedded into a meaningless chart',
    small.pts.length === 0 && small.tooFew === MIN_PTS - 1, `${small.tooFew}`);

  // The big chart's PCA is solved from the covariance, not by ml-pca's SVD of
  // the whole matrix (that SVD was most of a resolution change at 0.5 m). It
  // must be the SAME PCA: same variance per axis, same scores up to sign.
  const NTP = 24;
  const curvesP = species.map(f => { const full = makeTruth(f.truth, TMAX, parsOf(f)); return Array.from({ length: NTP }, (_, i) => full[Math.round((i * (TMAX - 1)) / (NTP - 1))]); });
  let seed = 11; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const nP = 3000, rowsP = [];
  for (let j = 0; j < nP; j++) {
    const w = species.map(() => rnd() ** 3), tot = w.reduce((a, b) => a + b, 0) + rnd() * 0.3;
    rowsP.push(Array.from({ length: NTP }, (_, t) => w.reduce((m, wi, i) => m + (wi / tot) * curvesP[i][t], 0) + (rnd() - 0.5) * 0.02));
  }
  const flat = Float64Array.from(rowsP.flat());
  // The reference is ml-pca itself (an SVD of the whole matrix). The PCA app's
  // embed('pca') is solved from the covariance too, so both are held to it.
  for (const step of [1, 7]) {
    const fitP = step > 1 ? rowsP.filter((_, i) => i % step === 0) : rowsP;
    const ml = new MlPca(fitP, { center: true, scale: false });
    const ref = { explained: ml.getExplainedVariance().slice(0, 4).map(v => v * 100), scores: ml.predict(rowsP, { nComponents: 4 }).to2DArray() };
    for (const [who, mine] of [['the designer\'s', linearPca(flat, nP, NTP, step, 4)], ['the PCA app\'s', embed('pca', { fit: fitP, proj: rowsP, components: 4 })]]) {
      const dExp = Math.max(...mine.explained.map((v, i) => Math.abs(v - ref.explained[i])));
      const rs = [0, 1, 2].map(c => Math.abs(corr(mine.scores.map(s => s[c]), ref.scores.map(s => s[c]))));
      const dScale = Math.max(...[0, 1, 2].map(c => Math.abs(Math.hypot(...mine.scores.map(s => s[c])) - Math.hypot(...ref.scores.map(s => s[c]))) / Math.hypot(...ref.scores.map(s => s[c]))));
      ok(`${who} covariance PCA is ml-pca's PCA${step > 1 ? ', fitted on a subset' : ''}: same variance per axis, same scores up to sign`,
        dExp < 1e-6 && rs.every(r => r > 0.999999) && dScale < 1e-6,
        `max explained diff ${dExp.toExponential(1)}, |r| ${rs.map(r => r.toFixed(7)).join(' ')}, scale diff ${dScale.toExponential(1)}`);
    }
  }
}

console.log('\nH10b. the scatter and the purity numbers decide pure/mixed by ONE rule');
{
// The scatter's pure/mixed and the page's pure/mixed are ONE decision. They used
// to be two: pointStyle read the species-FOLDED share while the engine weighs a
// single cover id, which on a block or imported trial is one PLOT. A pixel
// sitting in two plots of the same variety was mixed in the purity card and in
// every ladder count, and green in the scatter, at the same time.
{
  // Two species, six touching blocks, and a purity threshold of 90%: the plots
  // that meet along the block boundaries carry the same variety on both sides.
  // All six blocks in ONE row, so they sit end to end along u. The page's own
  // randomisation no longer puts a variety beside itself (blockOrders), but an
  // imported trial can, and the rule is about any plot table: the order is set
  // by hand here, every block alike, two strips of one variety each.
  const design = { nSpecies: 2, nBlocks: 6, plotLength: 6, plotWidth: 6, plotAlley: 0, blockAlley: 0, blocksPerRow: 6, seed: 3 };
  const pureT = 90;
  const resP = 1;
  const originP = aoiUtmOrigin(AOI, 32631);
  const minE = Math.floor(originP[0] / resP) * resP, minN = Math.floor(originP[1] / resP) * resP;
  const planP = {
    ...buildBlockPlan(design, blockPlacement([minE, minN, minE + 120, minN + 120], originP, 0, resP, true)),
    plotSpecies: Uint8Array.from({ length: 12 }, (_, i) => i % 2),
  };
  const layoutP = { pattern: 'block', width: 6, spacing: 0, rotationDeg: 0, block: planP };
  const srcP = simulatePatch(originP[0] + planP.u0 - 2, originP[1] + planP.v0 - 2, 60, resP,
    originP[0], originP[1], layoutP, { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: pureT / 100 });
  const speciesP = ['maize', 'wheat'].map(id => cropById(id));
  const fitP = fitCover(srcP, speciesP, 0.04, 'pca');
  const greenP = p => pointStyle(p, 'purity', 'purity', CROP_COLORS, pureT).color === '#22c55e';
  const foldedPure = p => {
    const d = coverShares(p.fr, p.bare, p.off).dominant;
    return d.kind === 'species' && d.share >= pureT / 100;
  };

  // Without this the checks below would pass on a fixture that never exercises
  // the disagreement. These are exactly the pixels the old rule drew green.
  const split = fitP.pts.filter(p => srcP.mixed[p.k] === MIXED && foldedPure(p));
  ok('the fixture really does hold pixels the two rules used to disagree about',
    split.length > 50, `${split.length} of ${fitP.pts.length}`);
  ok('a pixel in two plots of one variety is drawn mixed, as the purity card counts it',
    split.every(p => !greenP(p)));
  ok('every point in the scatter is pure exactly when the engine says it is',
    fitP.pts.every(p => greenP(p) === (srcP.mixed[p.k] !== MIXED)));

  // The verdict survives the thinning a thumbnail applies, so a ladder rung and
  // the big chart cannot colour one pixel two ways.
  const thumbP = fitCover(srcP, speciesP, 0.04, 'pca', { sample: 300 });
  ok('and in a sampled thumbnail of the same simulation',
    thumbP.pts.every(p => greenP(p) === (srcP.mixed[p.k] !== MIXED)));

  // A source with no engine verdict (a hand-built fixture, a caller that never
  // ran the engine) still gets the share rule rather than everything called pure.
  const fitN = fitCover({ ...srcP, mixed: null }, speciesP, 0.04, 'pca');
  ok('with no verdict to read, the share rule against the slider still decides',
    fitN.pts.some(foldedPure) && fitN.pts.every(p => greenP(p) === foldedPure(p)));

  // A verdict array that does not describe these pixels is ignored rather than
  // applied off by one: the shares and the verdicts are assembled separately.
  const shortV = { ...srcP, mixed: srcP.mixed.slice(0, MIN_PTS) };
  ok('a verdict array of the wrong length is refused rather than shifted onto the wrong pixels',
    fitCover(shortV, speciesP, 0.04, 'pca').pts.every(p => p.mixed === undefined));
}
}

console.log('\nH11. a ladder rung is independent of the displayed size, and costs only the trial');
{
  // Every thumbnail click used to rebuild the whole ladder: each rung borrowed
  // the map's block plan, snapped to the DISPLAYED pixel size, and simulated the
  // whole field. A rung now resolves its own plan at its own size and simulates
  // only the trial's footprint. These pin that the result is unchanged.
  const epsg = 32631;
  const species = ['maize', 'wheat', 'soy', 'grass'].map(id => cropById(id));
  const cases = [
    { aoi: [4.7000, 50.6000, 4.70347, 50.60220], sensor: { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: 0.95 },
      design: { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 } },
    { aoi: [4.7000, 50.6000, 4.70347, 50.60220], sensor: { sigmaX: 1.2, sigmaY: 0.4, mixThreshold: 0.8, offX: 0.7, offY: -0.3 },
      design: { nSpecies: 3, nBlocks: 6, plotLength: 6, plotWidth: 3, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 3 } },
    { aoi: [4.7000, 50.6000, 4.7021, 50.6010], sensor: { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.95 },
      design: { nSpecies: 4, nBlocks: 4, plotLength: 30, plotWidth: 8, plotAlley: 1.5, blockAlley: 1.5, blocksPerRow: 2, seed: 8 } },
  ];
  const rungOf = (c, r, footprint) => {
    const [minE, minN, maxE, maxN] = utmEnvelope(c.aoi, epsg);
    const base = aoiUtmOrigin(c.aoi, epsg);
    const whole = [Math.floor(minE / r) * r, Math.floor(minN / r) * r, Math.ceil(maxE / r) * r, Math.ceil(maxN / r) * r];
    const plan = buildBlockPlan(c.design, blockPlacement(whole, base, 0, r, true));
    const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
    const [e0, n0, e1, n1] = footprint ? trialExtent(plan, base, 0, r, c.sensor, whole) : whole;
    const all = simulateField({ res: r, utmBounds: [e0, n0, e1, n1] }, base, layout, c.sensor);
    const nx = Math.round((e1 - e0) / r);
    const pixelIds = Float64Array.from(all.mixed, (_, k) => pixelId(Math.round((e0 + (k % nx) * r) / r), Math.round((n0 + Math.floor(k / nx) * r) / r)));
    const st = coverStats({ mixed: all.mixed, coverSpecies: plan.plotSpecies, nSpecies: all.nSpecies, offTrial: all.proportionOffTrial });
    return { src: { ...all, pixelIds }, st, plan, whole, n: all.mixed.length };
  };
  let identical = true, smaller = 0, idsMatch = true, plansMatch = true, detail = '';
  for (const c of cases) for (const r of [0.5, 1, 3, 10]) {
    const W = rungOf(c, r, false), T = rungOf(c, r, true);
    const fW = fitCover(W.src, species, 0.04, 'pca'), fT = fitCover(T.src, species, 0.04, 'pca');
    const same = fW.pts.length === fT.pts.length && W.st.purePct === T.st.purePct && W.st.total === T.st.total &&
      fW.pts.every((p, i) => fT.pts[i].id === p.id && p.s.every((v, j) => v === fT.pts[i].s[j]));
    if (!same && identical) detail = `differs at ${r} m`;
    identical = identical && same;
    if (T.n < W.n) smaller++;
    // The big chart's grid at this size names its pixels the way the rung does,
    // and resolves the same trial, so picking the rung shows what it drew.
    const g = buildS2Grid(c.aoi, { res: r, zone: 31, south: false, maxCells: 1e7 });
    idsMatch = idsMatch && g.grid.cells.length === W.n && g.grid.cells.every((cell, k) => pixelId(cell.col, cell.row) === W.src.pixelIds[k]);
    const page = buildBlockPlan(c.design, blockPlacement(g.utmBounds, aoiUtmOrigin(c.aoi, epsg), 0, r, true));
    plansMatch = plansMatch && page.u0 === W.plan.u0 && page.v0 === W.plan.v0;
  }
  ok('a rung simulated over the trial footprint equals the whole-field rung, bitwise, points and purity', identical, detail);
  ok('and it simulates fewer pixels on fields larger than their trial', smaller >= 6, `${smaller} of 12 rungs smaller`);
  ok('a rung names its pixels exactly as the big chart\'s grid does, so noise and sampling agree', idsMatch);
  ok('a rung resolves the same trial the page resolves when that size is picked', plansMatch);

  // The thumbnail and the big chart at that size are ONE fit: same rows in the
  // same order, so the same scores and the same signs. Pinned on a design whose
  // second axis separates two crops (grass twice), where signs taken from a
  // 500-pixel fit used to disagree with the full fit.
  const dup = ['maize', 'wheat', 'soy', 'grass', 'grass'].map(id => cropById(id));
  const userLike = { aoi: [4.746909141540528, 50.53835595467376, 4.74836826324463, 50.53896282711907], sensor: { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.95 },
    design: { nSpecies: 5, nBlocks: 5, plotLength: 15, plotWidth: 15, plotAlley: 1.5, blockAlley: 1.5, blocksPerRow: 1, seed: 8 } };
  let oneFit = true, sameFace = true, detail2 = '';
  for (const r of [1, 2, 3]) {
    const rung = rungOf(userLike, r, true);
    const g = buildS2Grid(userLike.aoi, { res: r, zone: 31, south: false, maxCells: 1e7 }).grid;
    const whole = [g.utmBounds[0], g.utmBounds[1], g.utmBounds[2], g.utmBounds[3]];
    const plan = buildBlockPlan(userLike.design, blockPlacement(whole, aoiUtmOrigin(userLike.aoi, epsg), 0, r, true));
    const chartSim = simulateField(g, aoiUtmOrigin(userLike.aoi, epsg), { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan }, userLike.sensor);
    const chart = fitCover({ ...chartSim, pixelIds: Float64Array.from(g.cells, c => pixelId(c.col, c.row)) }, dup, 0.04, 'pca');
    const thumb = fitCover(rung.src, dup, 0.04, 'pca');
    const same = chart.pts.length === thumb.pts.length && chart.pts.every((p, i) => thumb.pts[i].id === p.id && p.s.every((v, j) => v === thumb.pts[i].s[j]));
    if (!same && oneFit) detail2 = `scores differ at ${r} m`;
    oneFit = oneFit && same;
    const a1 = axisSigns(chart, 0, 1, dup), a2 = axisSigns(thumb, 0, 1, dup);
    sameFace = sameFace && a1[0] === a2[0] && a1[1] === a2[1];
  }
  ok('a thumbnail is the big chart\'s own fit at that size: identical scores, pixel for pixel', oneFit, detail2);
  ok('and it faces the same way, so picking it changes nothing', sameFace);
}

console.log('\nH12. an imported trial');
{
  // A design uploaded as a file: real plot polygons, each variety its own
  // species, several plots of one variety its repetitions. Every fixture here is
  // SYNTHETIC. The trials are shaped like a real one (contiguous plots rotated
  // off grid north, more plots than varieties, closed shapefile rings) and carry
  // none of anyone's data.
  const epsg = 32631;
  const toUtm = proj4('EPSG:4326', '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');
  let seed = 20260917;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const [E0, N0] = toUtm.forward([1.495, 43.532]);

  /** Plots given as rings in metres become a design in WGS84, as a reader hands it over. */
  const designOf = (plots, keys, varietyColumn = 'Variety') => ({
    fileName: 'synthetic.zip', columns: ['Name', 'Variety'], varietyColumn, nameColumn: 'Name', warnings: [],
    plots: plots.map((rings, i) => ({
      rings: rings.map(ring => ring.map(([x, y]) => toUtm.inverse([x, y]))),
      props: { Name: `SYN_${String(i + 1).padStart(3, '0')}`, Variety: keys[i] },
    })),
  });
  /** The varieties as the reader lists them: first appearance order, with their repetitions. */
  const varietiesOf = (design) => {
    const count = new Map();
    design.plots.forEach((_, i) => { const k = varietyKeyOf(design, i); count.set(k, (count.get(k) ?? 0) + 1); });
    return [...count].map(([key, plots]) => ({ key, label: key, plots, crop: 'wheat' }));
  };
  const resolve = (plots, keys) => { const d = designOf(plots, keys); return resolveImportedPlan(d, varietiesOf(d), epsg); };
  const rect = (cx, cy, w, h, deg) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([u, v]) => [cx + u * c - v * s, cy + u * s + v * c]);
  };
  /**
   * A trial laid out like the kind of file this feature is for: nx x ny
   * contiguous w x h plots rotated `deg` off grid north, `nVar` varieties, the
   * plots beyond them repeating earlier varieties (never next to each other).
   */
  const gridTrial = ({ nx = 10, ny = 5, w = 15.0, h = 14.6, alley = 0, deg = 11, nVar = 40 } = {}) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    const at = (u, v) => [E0 + u * c - v * s, N0 + u * s + v * c];
    const plots = [], keys = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const u0 = i * (w + alley), v0 = j * (h + alley), k = plots.length;
      plots.push([[at(u0, v0), at(u0 + w, v0), at(u0 + w, v0 + h), at(u0, v0 + h), at(u0, v0)]]);
      keys.push(`http://example.org/wheat/SYN${String(k < nVar ? k : ((k - nVar) * 7) % nVar).padStart(2, '0')}/`);
    }
    return { plots, keys };
  };
  /** Independent of the rasteriser: pointInPoly on one centre, later plots winning. */
  const expectedCover = (plan, E, N) => {
    let id = pointInPoly(E, N, plan.footprint) ? BARE.id : OFF_TRIAL.id;
    plan.plots.forEach((p, i) => {
      let inside = false;
      for (const ring of p.rings) if (pointInPoly(E, N, ring)) inside = !inside;
      if (inside) id = plan.plotIds ? i : p.species;
    });
    return id;
  };
  const layoutOf = (plan) => ({ pattern: 'imported', width: 2, spacing: 0, rotationDeg: 0, imported: plan });

  // ---- the cover map is pointInPoly, cell centre by cell centre ------------
  {
    const shapes = [], keys = [];
    for (let i = 0; i < 30; i++) {
      const cx = E0 + rnd() * 80, cy = N0 + rnd() * 60, deg = rnd() * 180;
      switch (i % 6) {
        case 0: shapes.push([rect(cx, cy, 2 + rnd() * 12, 1 + rnd() * 8, deg)]); break;
        case 1: {   // a concave star
          const n = 5 + Math.floor(rnd() * 8);
          shapes.push([Array.from({ length: 2 * n }, (_, k) => {
            const a = (k * Math.PI) / n + rnd() * 0.2, r = (k % 2 ? 1.5 : 5) * (0.6 + rnd() * 0.8);
            return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
          })]);
          break;
        }
        case 2: shapes.push([rect(cx, cy, 12, 9, deg), rect(cx + 1, cy - 0.5, 4, 3, deg + 20)]); break;        // a hole
        case 3: shapes.push([rect(cx, cy, 4, 3, deg), rect(cx + 7, cy + 2, 3, 5, deg + 45)]); break;           // two parts
        case 4: shapes.push([rect(cx, cy, 6, 4, deg), rect(cx + 2, cy + 1, 6, 4, deg + 10)]); break;           // overlapping parts
        default: shapes.push([[[cx - 4, cy - 3], [cx + 4, cy + 3], [cx + 4, cy - 3], [cx - 4, cy + 3]]]);      // a bow tie
      }
      keys.push(`V${i % 7}`);
    }
    const plan = resolve(shapes, keys);
    let cells = 0, wrong = 0, viaCultureAt = 0, overlaps = 0;
    for (const [fineRes, minE, minN] of [[0.25, E0 - 10.3, N0 - 7.7], [10 / 24, E0 - 12.1, N0 - 9.05]]) {
      const rows = Math.ceil(80 / fineRes), cols = Math.ceil(100 / fineRes);
      const map = buildCropMap(minE, minN, rows, cols, fineRes, 0, 0, layoutOf(plan));
      for (let r = 0; r < rows; r++) {
        const N = minN + (r + 0.5) * fineRes;
        for (let c = 0; c < cols; c++) {
          const E = minE + (c + 0.5) * fineRes;
          const want = expectedCover(plan, E, N), got = map[r * cols + c];
          cells++;
          if (got !== want) wrong++;
          if (cultureAt(E, N, layoutOf(plan), 0, 0) !== got) viaCultureAt++;
          if (got < plan.plots.length) {
            let hits = 0;
            for (const p of plan.plots) { let inside = false; for (const ring of p.rings) if (pointInPoly(E, N, ring)) inside = !inside; if (inside) hits++; }
            if (hits > 1) overlaps++;
          }
        }
      }
    }
    ok('every fine cell of rotated, concave, holed, multipart and overlapping plots is exactly pointInPoly at its centre',
      wrong === 0, `${wrong} of ${cells} cells differ`);
    ok('cultureAt answers the same cover as the map on every one of those centres', viaCultureAt === 0, `${viaCultureAt} differ`);
    ok('where plots overlap the later plot wins, and the fixture really has overlaps', overlaps > 100, `${overlaps} overlapped cells`);

    // Centres lying exactly ON an edge: the one case a "sample the centre"
    // raster is usually excused from. This one computes pointInPoly's own
    // crossings, so it agrees there too.
    const fineRes = 0.125, minE = E0 + 0.37, minN = N0 - 0.19, rows = 160, cols = 200;
    const cx = c => minE + (c + 0.5) * fineRes, cy = r => minN + (r + 0.5) * fineRes;
    const onLattice = [
      { rings: [[[cx(10), cy(10)], [cx(60), cy(10)], [cx(60), cy(50)], [cx(10), cy(50)]]], species: 0 },
      { rings: [[[cx(60), cy(20)], [cx(110), cy(20)], [cx(110), cy(70)]]], species: 1 },
      { rings: [[[cx(120), cy(5)], [cx(190), cy(5)], [cx(190), cy(150)], [cx(120), cy(150)]], [[cx(140), cy(40)], [cx(170), cy(40)], [cx(170), cy(100)], [cx(140), cy(100)]]], species: 0 },
    ];
    const all = onLattice.flatMap(p => p.rings.flat());
    const hand = { epsg, plots: onLattice, coverSpecies: Uint8Array.from([0, 1, 0]), plotIds: true, nSpecies: 2, footprint: convexHull(all),
      bbox: [Math.min(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))],
      minFeature: 1, sig: 'hand' };
    const map = buildCropMap(minE, minN, rows, cols, fineRes, 0, 0, layoutOf(hand));
    let edgeWrong = 0, onEdge = 0;
    const xsEdge = new Set(all.map(p => p[0])), ysEdge = new Set(all.map(p => p[1]));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (xsEdge.has(cx(c)) || ysEdge.has(cy(r))) onEdge++;
      if (map[r * cols + c] !== expectedCover(hand, cx(c), cy(r))) edgeWrong++;
    }
    ok('and it agrees on centres lying exactly on plot edges and vertices too', edgeWrong === 0 && onEdge > 1000,
      `${edgeWrong} differ, ${onEdge} centres on an edge line`);
  }

  // ---- bare alley inside the footprint, off-trial outside it ----------------
  const alleyTrial = gridTrial({ nx: 3, ny: 2, w: 8, h: 6, alley: 0.5, deg: 11, nVar: 6 });
  const alleyPlan = resolve(alleyTrial.plots, alleyTrial.keys);
  {
    const t = (11 * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    const at = (u, v) => [E0 + u * c - v * s, N0 + u * s + v * c];
    const L = layoutOf(alleyPlan);
    ok('the middle of an alley between two plots is bare soil', cultureAt(...at(8.25, 3), L, 0, 0) === BARE.id);
    ok('the middle of a plot is that plot', cultureAt(...at(4, 3), L, 0, 0) === 0 && cultureAt(...at(12.5, 9.5), L, 0, 0) === 4);
    ok('ground beyond the trial\'s footprint is off-trial, not alley',
      cultureAt(...at(-3, 3), L, 0, 0) === OFF_TRIAL.id && cultureAt(...at(12, 20), L, 0, 0) === OFF_TRIAL.id);
    ok('an imported trial ignores rotation, strip width and the pattern origin',
      [[4, 3], [8.25, 3], [-3, 3]].every(([u, v]) => cultureAt(...at(u, v), { ...L, rotationDeg: 37, width: 9, spacing: 3 }, 123, 456) === cultureAt(...at(u, v), L, 0, 0)));
    const fineRes = 0.125, [bx0, by0, bx1, by1] = alleyPlan.bbox;
    const minE = bx0 - 5, minN = by0 - 5, rows = Math.ceil((by1 - by0 + 10) / fineRes), cols = Math.ceil((bx1 - bx0 + 10) / fineRes);
    const map = buildCropMap(minE, minN, rows, cols, fineRes, 0, 0, L);
    const n = { bare: 0, off: 0, plot: 0, bareOutside: 0 };
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
      const id = map[r * cols + q];
      if (id === BARE.id) { n.bare++; if (!pointInPoly(minE + (q + 0.5) * fineRes, minN + (r + 0.5) * fineRes, alleyPlan.footprint)) n.bareOutside++; }
      else if (id === OFF_TRIAL.id) n.off++;
      else n.plot++;
    }
    // Two 0.5 m alleys across 8 x 6 m plots: about (2 * 12.5 + 16.5) * 0.5 m2 of alley.
    const bareM2 = n.bare * fineRes * fineRes;
    ok('the alleys are bare, about as much as the design leaves, and all of it inside the footprint',
      Math.abs(bareM2 - (2 * 12.5 + 25) * 0.5) < 2 && n.bareOutside === 0 && n.off > 0,
      `${bareM2.toFixed(2)} m2 bare, ${n.bareOutside} outside`);
    const contiguous = gridTrial({ nx: 4, ny: 3, w: 15, h: 14.6, deg: 11, nVar: 12 });
    const cPlan = resolve(contiguous.plots, contiguous.keys);
    const cMap = buildCropMap(cPlan.bbox[0] - 2, cPlan.bbox[1] - 2, 520, 520, fineRes, 0, 0, layoutOf(cPlan));
    ok('a trial of contiguous plots has no bare ground inside it at all', !cMap.includes(BARE.id));
  }

  // ---- the resolver: species, cover ids, minFeature, signature --------------
  const trial50 = gridTrial();
  const trialDesign = designOf(trial50.plots, trial50.keys);
  const trialVarieties = varietiesOf(trialDesign);
  const plan = resolveImportedPlan(trialDesign, trialVarieties, epsg);
  {
    ok('a plot\'s species is the index of its variety, and repetitions share it',
      plan.nSpecies === 40 && trialVarieties.filter(v => v.plots === 2).length === 10 &&
      plan.plots.every((p, i) => trialVarieties[p.species].key === trial50.keys[i]) &&
      plan.plots[40].species === plan.plots[0].species && plan.plots[41].species === plan.plots[7].species);
    ok('up to 253 plots the cover ids are plot ids, folded to species by coverSpecies',
      plan.plotIds && plan.coverSpecies.length === 50 && plan.plots.every((p, i) => plan.coverSpecies[i] === p.species));
    // A convex hull holds every vertex it is built from; the one of a rectangular
    // block of plots is that rectangle, 150 x 73 m.
    const hullArea = plan.footprint.reduce((a, [x, y], i) => { const [x2, y2] = plan.footprint[(i + 1) % plan.footprint.length]; return a + (x * y2 - x2 * y) / 2; }, 0);
    const holds = plan.plots.every(p => p.rings.every(ring => ring.every(([x, y]) => plan.footprint.every(([ax, ay], i) => {
      const [bx, by] = plan.footprint[(i + 1) % plan.footprint.length];
      return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= -1e-6;
    }))));
    const all = plan.plots.flatMap(p => p.rings.flat());
    ok('the footprint is the convex hull of every plot and its bbox the trial\'s',
      holds && Math.abs(hullArea - 150 * 73) < 1e-3 &&
      plan.bbox.join() === [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))].join() &&
      Math.abs((plan.bbox[2] - plan.bbox[0]) - (150 * Math.cos(11 * Math.PI / 180) + 73 * Math.sin(11 * Math.PI / 180))) < 1e-3,
      `hull ${hullArea.toFixed(3)} m2, bbox ${(plan.bbox[2] - plan.bbox[0]).toFixed(2)} x ${(plan.bbox[3] - plan.bbox[1]).toFixed(2)} m`);
    ok('the narrowest feature of contiguous plots is the plot width', Math.abs(plan.minFeature - 14.6) < 1e-6, `${plan.minFeature}`);
    ok('with 0.5 m alleys between plots it is the alley', Math.abs(alleyPlan.minFeature - 0.5) < 1e-6, `${alleyPlan.minFeature}`);
    ok('minFeatureM hands the engine that measurement',
      minFeatureM(layoutOf(plan)) === plan.minFeature && minFeatureM(layoutOf(alleyPlan)) === alleyPlan.minFeature);
    // Rows of 6 m plots overlapping by 2 cm: the corners of one row sit 2 cm
    // inside the next. What is left visible of a plot, 5.98 m, is a real feature;
    // those 2 cm are not, and taking them for a gap would pin the stride at its cap.
    const overlapping = gridTrial({ nx: 3, ny: 2, w: 8, h: 6, alley: -0.02, deg: 11, nVar: 6 });
    const overlapFeature = resolve(overlapping.plots, overlapping.keys).minFeature;
    ok('a 2 cm overlap between hand-drawn plots is not a gap the grid must resolve',
      Math.abs(overlapFeature - 5.98) < 1e-6, `${overlapFeature}`);
    const ell = [[[E0, N0], [E0 + 20, N0], [E0 + 20, N0 + 3], [E0 + 3, N0 + 3], [E0 + 3, N0 + 20], [E0, N0 + 20]]];
    // A 20 m L with 3 m arms. Its hull is narrowest across the diagonal cut,
    // 23 / sqrt 2 = 16.3 m, which is what this measured before: the grid then
    // sampled 3 m arms as if they were 16 m wide.
    ok('a concave plot is measured by its narrowest arm, not by its hull',
      Math.abs(resolve([ell], ['L']).minFeature - 3) < 1e-6, `${resolve([ell], ['L']).minFeature.toFixed(3)} m`);
    ok('rotating calipers find the brute-force minimum width of random hulls',
      (() => {
        for (let t = 0; t < 400; t++) {
          const h = convexHull(Array.from({ length: 3 + Math.floor(rnd() * 30) }, () => [rnd() * 60, rnd() * 25]));
          if (h.length < 3) continue;
          let brute = Infinity;
          for (let i = 0; i < h.length; i++) {
            const a = h[i], b = h[(i + 1) % h.length], ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
            brute = Math.min(brute, Math.max(...h.map(p => Math.abs(ex * (p[1] - a[1]) - ey * (p[0] - a[0])) / len)));
          }
          if (Math.abs(brute - hullWidth(h)) > 1e-9) return false;
        }
        return true;
      })());

    const key = layoutKey(layoutOf(plan));
    const again = layoutKey(layoutOf(resolveImportedPlan(designOf(trial50.plots, trial50.keys), trialVarieties, epsg)));
    const moved = trial50.plots.map((rings, i) => (i === 17 ? [rings[0].map(([x, y], k) => (k === 2 ? [x + 0.004, y] : [x, y]))] : rings));
    // Plots 40 and 41 repeat varieties first seen earlier, so swapping them moves
    // species indices; renaming a variety moves no index at all.
    const swapped = trial50.keys.slice(); [swapped[40], swapped[41]] = [swapped[41], swapped[40]];
    const renamed = trial50.keys.map(k => (k === trial50.keys[5] ? k + 'bis' : k));
    const keys = [key, layoutKey(layoutOf(resolve(moved, trial50.keys))), layoutKey(layoutOf(resolve(trial50.plots, swapped))),
      layoutKey(layoutOf(resolve(trial50.plots, renamed))), layoutKey(layoutOf(resolve(trial50.plots.slice(0, 49), trial50.keys.slice(0, 49)))),
      layoutKey(layoutOf(resolveImportedPlan(trialDesign, trialVarieties, 32630)))];
    ok('layoutKey is stable for the same file and moves when geometry or the assignment moves',
      key === again && new Set(keys).size === keys.length, keys.map(k => k.slice(-8)).join(' '));
    // The cover map reads coordinates exactly, so the key must too: a signature
    // rounded to the millimetre kept serving a map this 0.3 mm move changes.
    const edgeAt = (x) => [[[x, N0 + 0.5], [E0 + 10.3, N0 + 0.5], [E0 + 10.3, N0 + 10.5], [x, N0 + 10.5]]];
    const nearA = resolve([edgeAt(E0 + 0.2001)], ['A']), nearB = resolve([edgeAt(E0 + 0.2004)], ['A']);
    const fineA = buildCropMap(E0 + 0.2, N0 + 1, 4, 8, 0.0001, 0, 0, layoutOf(nearA)), fineB = buildCropMap(E0 + 0.2, N0 + 1, 4, 8, 0.0001, 0, 0, layoutOf(nearB));
    ok('a sub-millimetre move of a plot edge moves the key, as it moves the cover map',
      layoutKey(layoutOf(nearA)) !== layoutKey(layoutOf(nearB)) && fineA.some((v, k) => v !== fineB[k]));
    ok('and it ignores the sliders an imported trial does not read',
      layoutKey({ ...layoutOf(plan), rotationDeg: 30, width: 7, spacing: 2 }) === key);
    ok('a plan left on a strip layout is ignored by every reader of the cover map',
      speciesChannel({ ...layoutOf(plan), pattern: 'row' }).nSpecies === 2 && minFeatureM({ ...layoutOf(plan), pattern: 'row' }) === 2 &&
      !layoutKey({ ...layoutOf(plan), pattern: 'row' }).includes(plan.sig));

    // Through the READER's own variety list, whatever it spells the keys: the
    // two once spelled them differently ("plot N" and "#N"), and every plot of
    // a design without a variety column was then unlisted.
    // One function, not two that agree today: the resolver re-exports the
    // reader's, so there is no second spelling left to drift.
    ok('the resolver\'s varietyKeyOf IS the reader\'s, the same function object',
      varietyKeyOf === readerVarietyKeyOf);
    const perPlot = designOf(trial50.plots.slice(0, 6), trial50.keys.slice(0, 6), '');
    const perPlotVarieties = readerVarietiesOf(perPlot);
    const perPlotPlan = resolveImportedPlan(perPlot, perPlotVarieties, epsg);
    ok('with no variety column every plot is its own variety, keyed as the reader keys it',
      perPlotVarieties.length === 6 && new Set(perPlotVarieties.map(v => v.key)).size === 6 &&
      perPlotVarieties.every((v, i) => v.key === varietyKeyOf(perPlot, i)) &&
      perPlotPlan.nSpecies === 6 && perPlotPlan.plots.every((p, i) => p.species === i),
      perPlotVarieties.map(v => v.key).join());
    const readerPlan = resolveImportedPlan(trialDesign, readerVarietiesOf(trialDesign), epsg);
    ok('and the reader\'s variety list resolves a design with a variety column the same way',
      readerPlan.nSpecies === 40 && readerPlan.plots.every((p, i) => p.species === plan.plots[i].species));
    const throws = (f) => { try { f(); return false; } catch { return true; } };
    ok('the resolver refuses a plot whose variety is not listed, and more varieties than it can number',
      throws(() => resolveImportedPlan(trialDesign, trialVarieties.slice(1), epsg)) &&
      throws(() => resolveImportedPlan(trialDesign, [...trialVarieties, ...Array.from({ length: 214 }, (_, i) => ({ key: `x${i}`, label: '', plots: 0, crop: 'wheat' }))], epsg)) &&
      !throws(() => resolveImportedPlan(trialDesign, [...trialVarieties, ...Array.from({ length: 213 }, (_, i) => ({ key: `x${i}`, label: '', plots: 0, crop: 'wheat' }))], epsg)));
  }

  // ---- what the fine grid must resolve: seams, wedges, and ground inside a plot --
  {
    const strideAt = (p, gsd) => strideFor(gsd, minFeatureM(layoutOf(p)));
    // Two contiguous 10 x 10 m plots covering exactly the same ground, their
    // straight edges cut into more pieces. Measuring from each vertex to the
    // neighbour's nearest corner read 5 m, then 0.1 m, and pinned the stride.
    const square = (u0, cuts) => [[[u0, 0], ...cuts.map(f => [u0 + 10 * f, 0]), [u0 + 10, 0], [u0 + 10, 10],
      ...cuts.map(f => [u0 + 10 * (1 - f), 10]), [u0, 10], [u0, 0]].map(([u, v]) => [E0 + u, N0 + v])];
    const cutPairs = [[], [0.5], [0.99], [0.25, 0.5, 0.75]].map(cuts => resolve([square(0, cuts), square(10, cuts)], ['A', 'B']).minFeature);
    ok('extra vertices along a straight edge are not gaps: contiguous 10 m plots measure 10 m however their edges are cut',
      cutPairs.every(m => Math.abs(m - 10) < 1e-6), cutPairs.map(m => m.toFixed(3)).join(' '));

    // The same trial with every vertex nudged, as a survey or a hand digitises it.
    const jittered = (t, amount) => t.plots.map(rings => {
      const ring = rings[0].slice(0, -1).map(([x, y]) => [x + (rnd() * 2 - 1) * amount, y + (rnd() * 2 - 1) * amount]);
      return [[...ring, ring[0]]];
    });
    const noisy = [0.01, 0.03].map(j => resolve(jittered(trial50, j), trial50.keys));
    ok('centimetre seams between plots meant to touch are not alleys: the stride stays the plot width\'s',
      noisy.every(p => p.minFeature > 14.4 && p.minFeature <= 14.6 + 1e-9 && strideAt(p, 10) === strideAt(plan, 10) && strideAt(p, 3) === strideAt(plan, 3)),
      noisy.map(p => p.minFeature.toFixed(3)).join(' '));
    const noisyAlley = resolve(jittered(alleyTrial, 0.01), alleyTrial.keys);
    ok('while a real 0.5 m alley between jittered plots is still the alley', Math.abs(noisyAlley.minFeature - 0.5) < 0.03, noisyAlley.minFeature.toFixed(3));

    // Ground a plot leaves bare INSIDE itself: its width used to be its hull's.
    const box = (u0, v0, w, h) => [[E0 + u0, N0 + v0], [E0 + u0 + w, N0 + v0], [E0 + u0 + w, N0 + v0 + h], [E0 + u0, N0 + v0 + h], [E0 + u0, N0 + v0]];
    const multi = [], split = [], kM = [], kS = [];
    for (let i = 0; i < 8; i++) {
      multi.push([box(6.5 * i, 0, 3, 20), box(6.5 * i + 3.5, 0, 3, 20)]); kM.push(`SYN_${i % 3}`);
      split.push([box(6.5 * i, 0, 3, 20)], [box(6.5 * i + 3.5, 0, 3, 20)]); kS.push(`SYN_${i % 3}`, `SYN_${i % 3}`);
    }
    const multiPlan = resolve(multi, kM), splitPlan = resolve(split, kS);
    const inside = {
      'two parts 0.5 m apart': multiPlan.minFeature,
      'a 0.3 m hole': resolve([[box(0, 0, 12, 12), box(3, 5.85, 6, 0.3)]], ['A']).minFeature,
      'a 0.5 m rim': resolve([[box(0, 0, 12, 12), box(0.5, 0.5, 11, 11)]], ['A']).minFeature,
      'a 0.4 m slit': resolve([[[[0, 0], [12, 0], [12, 12], [6.2, 12], [6.2, 2], [5.8, 2], [5.8, 12], [0, 12]].map(([u, v]) => [E0 + u, N0 + v])]], ['A']).minFeature,
      'an L with 1 m arms': resolve([[[[0, 0], [20, 0], [20, 1], [1, 1], [1, 20], [0, 20]].map(([u, v]) => [E0 + u, N0 + v])]], ['A']).minFeature,
    };
    const wantInside = [0.5, 0.3, 0.5, 0.4, 1];
    ok('a gap between the parts of a plot, a hole, a rim, a notch and an arm are each measured',
      Object.values(inside).every((m, i) => Math.abs(m - wantInside[i]) < 1e-6), Object.entries(inside).map(([k, m]) => `${k}: ${m.toFixed(3)}`).join(', '));
    const bareOf = (p) => simulateField(boxAt5(p), [0, 0], layoutOf(p), { sigmaX: 0, sigmaY: 0, mixThreshold: 0.8 }).proportionBare;
    const boxAt5 = (p) => ({ res: 5, utmBounds: [Math.floor((p.bbox[0] - 10) / 5) * 5, Math.floor((p.bbox[1] - 10) / 5) * 5, Math.ceil((p.bbox[2] + 10) / 5) * 5, Math.ceil((p.bbox[3] + 10) / 5) * 5] });
    const bM = bareOf(multiPlan), bS = bareOf(splitPlan);
    ok('so the same ground as one multipart plot or as two plots is sampled alike: same stride, same bare share per pixel',
      strideAt(multiPlan, 5) === strideAt(splitPlan, 5) && bM.every((v, k) => Math.abs(v - bS[k]) < 1e-6),
      `stride ${strideAt(multiPlan, 5)} vs ${strideAt(splitPlan, 5)}`);

    // Slivers that are not strips: every width down to 0 occurs in them, over hardly any ground.
    const circle = (cx, cy, r, n) => [Array.from({ length: n }, (_, k) => [cx + r * Math.cos((2 * Math.PI * k) / n), cy + r * Math.sin((2 * Math.PI * k) / n)])];
    const apart = resolve([circle(E0, N0, 5, 64), circle(E0 + 11, N0, 5, 64)], ['A', 'B']).minFeature;
    const tangent = resolve([circle(E0, N0, 5, 1000), circle(E0 + 10, N0, 5, 1000)], ['A', 'B']).minFeature;
    // A plot's corner on its neighbour's side, turned 10 degrees away from it:
    // the bare wedge between them is 0.7 m wide half way up, and 0 at the corner.
    const turned = (() => {
      const t = (-10 * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
      return [[[0, 0], [10, 0], [10, 10], [0, 10]].map(([u, v]) => [E0 + 10 + u * c - v * s, N0 + 2 + u * s + v * c])];
    })();
    const corner = resolve([[box(0, 0, 10, 10)], turned], ['A', 'B']).minFeature;
    ok('round plots 1 m apart measure the 1 m between them, and cusps and wedges are not features',
      apart > 1 && apart < 1.05 && tangent > 9 && Math.abs(corner - 10) < 1e-6,
      `apart ${apart.toFixed(3)}, tangent ${tangent.toFixed(2)}, corner on a side ${corner.toFixed(3)}`);

    // Folding: what the strip search sees of a ring. Kept vertices are the
    // ring's own, in order; everything dropped stays within sqrt 2 times the
    // fold of the chord that replaced it; clean corners survive.
    const FOLD = 0.025;
    const foldHolds = (ring) => {
      const f = foldRing(ring, FOLD), open = ring.slice(0, ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? -1 : undefined);
      let at = 0, worst = 0;
      for (let k = 0; k < f.length; k++) {
        const a = f[k], b = f[(k + 1) % f.length], from = open.indexOf(a, at);
        if (from < 0) return Infinity;
        const to = k + 1 < f.length ? open.indexOf(b, from + 1) : open.length;
        for (let i = from + 1; i < to; i++) worst = Math.max(worst, pointSegDist(open[i][0], open[i][1], a[0], a[1], b[0], b[1]));
        at = from + 1;
      }
      return worst;
    };
    const pointSegDist = (px, py, ax, ay, bx, by) => {
      const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
      const t = Math.max(0, Math.min(1, l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0));
      return Math.hypot(px - ax - t * dx, py - ay - t * dy);
    };
    const saw = (cx, cy, n, depth) => [Array.from({ length: n }, (_, k) => {
      const a = (2 * Math.PI * k) / n, r = k % 2 ? 5 - depth : 5;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    })];
    let foldWorst = 0, foldKept = true;
    for (let it = 0; it < 300; it++) {
      const n = 3 + Math.floor(rnd() * 400), ring = [];
      let x = E0, y = N0, heading = rnd() * 6.3;
      for (let k = 0; k < n; k++) { ring.push([x, y]); heading += (rnd() - 0.5) * (rnd() < 0.2 ? 3 : 0.2); const step = rnd() < 0.5 ? rnd() * 0.05 : rnd() * 3; x += step * Math.cos(heading); y += step * Math.sin(heading); }
      const w = foldHolds(rnd() < 0.5 ? ring : [...ring, ring[0]]);
      if (!Number.isFinite(w)) foldKept = false; else foldWorst = Math.max(foldWorst, w);
    }
    const denseEdge = square(0, Array.from({ length: 99 }, (_, k) => (k + 1) / 100))[0];
    ok('folding keeps a ring\'s own vertices in order, and everything it drops within sqrt 2 folds of its chord',
      foldKept && foldWorst <= Math.SQRT2 * FOLD + 1e-9 && foldRing(denseEdge, FOLD).length === 4 && foldRing(box(0, 0, 0.3, 0.2), FOLD).length === 4 &&
      foldHolds(saw(E0, N0, 2000, 0.02)[0]) <= Math.SQRT2 * FOLD + 1e-9, `worst ${foldWorst.toFixed(4)} m over 300 random walks`);

    // A ring whose edge is 20,000 teeth 2 cm deep: each tooth faces the others
    // across every width, and their pieces were compared with each other one by
    // one (six minutes for one design, and a 17 cm "strip" found by chance).
    let tMark = performance.now();
    const jagged = resolve([saw(E0, N0, 20000, 0.02)], ['A']).minFeature;
    const tJagged = performance.now() - tMark;
    ok('a jagged edge is not a comb of strips, and resolves at once',
      Math.abs(jagged - 10) < 0.05 && tJagged < 1000, `${jagged.toFixed(3)} m in ${tJagged.toFixed(0)} ms`);

    // A plot narrower than the fold is still the narrowest thing in the design.
    const sliver = resolve([[box(0, 0, 10, 10)], [box(10, 0, 0.02, 10)], [box(10.02, 0, 10, 10)]], ['A', 'B', 'C']).minFeature;
    ok('a 2 cm plot among 10 m plots is measured by its own width, floored', sliver === 0.05, `${sliver}`);

    // The bucketed search against every pair of folded boundaries, on random designs.
    const SEAM = 0.1, SIN15 = Math.sin(Math.PI / 12), COS15 = Math.cos(Math.PI / 12);
    const segGap = (a, b) => {
      const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      const A = [a[0], a[1]], B = [a[2], a[3]], Cq = [b[0], b[1]], D = [b[2], b[3]];
      if (o(A, B, Cq) * o(A, B, D) < 0 && o(Cq, D, A) * o(Cq, D, B) < 0) return 0;
      return Math.min(pointSegDist(...A, ...b), pointSegDist(...B, ...b), pointSegDist(...Cq, ...a), pointSegDist(...D, ...a));
    };
    const allPairs = (p) => {
      let best = Infinity;
      for (const q of p.plots) for (const ring of q.rings) { const w = hullWidth(convexHull(ring)); if (w > 0) best = Math.min(best, w); }
      const segs = [];
      [...p.plots.flatMap(q => q.rings), p.footprint].map(ring => foldRing(ring, FOLD)).forEach((ring, ri) => {
        if (ring.length < 2) return;
        ring.forEach((a, k) => {
          const b = ring[(k + 1) % ring.length];
          segs.push({ s: [a[0], a[1], b[0], b[1]], ri, k, n: ring.length, len: Math.hypot(b[0] - a[0], b[1] - a[1]) });
        });
      });
      const stretch = (g) => {
        const u = [(g.s[2] - g.s[0]) / g.len, (g.s[3] - g.s[1]) / g.len], mine = segs.filter(h => h.ri === g.ri), out = [g];
        const along = h => h.len > 0 && (h.s[2] - h.s[0]) * u[0] + (h.s[3] - h.s[1]) * u[1] >= COS15 * h.len;
        let f = 1;
        for (; f < g.n && along(mine[(g.k + f) % g.n]); f++) out.push(mine[(g.k + f) % g.n]);
        for (let b = 1; b < g.n - f + 1 && along(mine[(g.k - b + g.n) % g.n]); b++) out.push(mine[(g.k - b + g.n) % g.n]);
        return out;
      };
      const found = [];
      for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
        const S = segs[i], T = segs[j];
        if (!S.len || !T.len) continue;
        const [ax, ay, bx, by] = S.s, [px, py, qx, qy] = T.s, ux = (bx - ax) / S.len, uy = (by - ay) / S.len;
        if (Math.abs(ux * (qy - py) - uy * (qx - px)) > SIN15 * T.len) continue;
        const tp = (px - ax) * ux + (py - ay) * uy, tq = (qx - ax) * ux + (qy - ay) * uy;
        const lo = Math.max(0, Math.min(tp, tq)), hi = Math.min(S.len, Math.max(tp, tq));
        if (!(hi > lo)) continue;
        const np = (px - ax) * -uy + (py - ay) * ux, nq = (qx - ax) * -uy + (qy - ay) * ux;
        const across = m => np + ((m - tp) / (tq - tp)) * (nq - np);
        if ((across(lo) > 0) !== (across(hi) > 0)) continue;
        const w = Math.min(Math.abs(across(lo)), Math.abs(across(hi)));
        if (w >= SEAM) found.push({ w, S, T, ax, ay, ux, uy, tm: (lo + hi) / 2, across: across((lo + hi) / 2) });
      }
      found.sort((a, b) => a.w - b.w);
      for (const { w, S, T, ax, ay, ux, uy, tm, across } of found) {
        if (w >= best) break;
        const tS = stretch(S), tT = stretch(T);
        const span = (tr) => { const ps = tr.flatMap(g => [(g.s[0] - ax) * ux + (g.s[1] - ay) * uy, (g.s[2] - ax) * ux + (g.s[3] - ay) * uy]); return [Math.min(...ps), Math.max(...ps)]; };
        const [s0, s1] = span(tS), [t0s, t1s] = span(tT);
        if (!(Math.min(s1, t1s) - Math.max(s0, t0s) >= w / 2)) continue;
        if (tS.some(a => tT.some(b => segGap(a.s, b.s) < SEAM))) continue;
        const ox = ax + tm * ux, oy = ay + tm * uy, sg = Math.sign(across), d = Math.min(0.05, w / 4);
        const at = k => importedCoverAt(ox - k * uy, oy + k * ux, p);
        const mid = at(across / 2);
        if (mid !== at(sg * d) || mid !== at(across - sg * d) || mid === at(-sg * d) || mid === at(across + sg * d)) continue;
        return w;
      }
      return best;
    };
    const handPlan = (plots) => {
      const all = plots.flatMap(q => q.rings.flat());
      return { epsg, plots, plotIds: plots.length <= MAX_PLOTS, nSpecies: 4,
        coverSpecies: plots.length <= MAX_PLOTS ? Uint8Array.from(plots, q => q.species) : Uint8Array.from([0, 1, 2, 3]), footprint: convexHull(all),
        bbox: all.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [Infinity, Infinity, -Infinity, -Infinity]),
        minFeature: 1, sig: 'hand' };
    };
    const turn = (cx, cy, deg) => { const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t); return ([u, v]) => [cx + u * c - v * s, cy + u * s + v * c]; };
    let designs = 0, differ = 0, detail = '';
    for (let it = 0; it < 150; it++) {
      const plots = [], base = rnd() * 90, aligned = rnd() < 0.5;
      for (let k = 2 + Math.floor(rnd() * 10); k > 0; k--) {
        const cx = E0 + rnd() * 40, cy = N0 + rnd() * 30, deg = aligned ? base + (rnd() * 6 - 3) : rnd() * 180, at = turn(cx, cy, deg), sp = Math.floor(rnd() * 4);
        const rectAt = (u0, v0, w, h) => [[u0, v0], [u0 + w, v0], [u0 + w, v0 + h], [u0, v0 + h]].map(at);
        switch (Math.floor(rnd() * 6)) {
          case 0: plots.push({ rings: [rectAt(0, 0, 0.3 + rnd() * 9, 0.3 + rnd() * 9)], species: sp }); break;
          case 1: plots.push({ rings: [rectAt(0, 0, 4 + rnd() * 8, 4 + rnd() * 8), rectAt(1 + rnd(), 1 + rnd(), 0.2 + rnd() * 2, 0.2 + rnd() * 2)], species: sp }); break;
          case 2: plots.push({ rings: [circle(cx, cy, 1 + rnd() * 5, 12 + Math.floor(rnd() * 60))[0]], species: sp }); break;
          case 3: { const a = 0.3 + rnd() * 2.7, L = 5 + rnd() * 10; plots.push({ rings: [[[0, 0], [L, 0], [L, a], [a, a], [a, L], [0, L]].map(at)], species: sp }); break; }
          case 4: {   // a jittered, densified plot: pieces that fold, and some that do not
            const w = 2 + rnd() * 8, h = 2 + rnd() * 8, jit = rnd() * 0.06, ring = [];
            for (let q = 0; q < 4; q++) for (let m = 0; m < 12; m++) {
              const [u0, v0] = [[0, 0], [w, 0], [w, h], [0, h]][q], [u1, v1] = [[w, 0], [w, h], [0, h], [0, 0]][q];
              ring.push(at([u0 + ((u1 - u0) * m) / 12 + (rnd() * 2 - 1) * jit, v0 + ((v1 - v0) * m) / 12 + (rnd() * 2 - 1) * jit]));
            }
            plots.push({ rings: [ring], species: sp });
            break;
          }
          default: {   // a row of three, with an alley or a seam between them
            const w = 1 + rnd() * 5, h = 3 + rnd() * 9, gap = rnd() < 0.5 ? rnd() * 0.4 : rnd() * 0.1 - 0.05;
            for (let q = 0; q < 3; q++) plots.push({ rings: [rectAt(q * (w + gap), 0, w, h)], species: sp });
          }
        }
      }
      const p = handPlan(plots);
      designs++;
      const got = narrowestFeature(p), want = allPairs(p);
      if (!(got === want || Math.abs(got - want) < 1e-9)) { differ++; detail ||= `design ${it}: ${got} vs ${want}`; }
    }
    ok('the bucketed strip search finds exactly what comparing every pair of folded boundaries finds',
      differ === 0 && designs === 150, detail || `${designs} random designs`);

    // Buckets far smaller than the strip being looked for: 300 round plots (20
    // unfoldable sides each) below two long strips 1 m apart. The band read
    // beside a segment must still reach across the whole alley. The outer
    // plots touch the footprint's sides, so no sliver of bare ground runs
    // between a plot and a hull edge passing just beside it.
    const dots = [];
    for (let j = 0; j < 12; j++) for (let i = 0; i < 25; i++) dots.push({ rings: circle(E0 + 0.6 + 2.4 * i, N0 - 2 - 2.4 * j, 0.6, 20), species: 2 });
    const reachPlan = handPlan([{ rings: [box(0, 0, 58.8, 2).slice(0, -1)], species: 0 }, { rings: [box(0, 3, 58.8, 2).slice(0, -1)], species: 1 }, ...dots]);
    const reach = narrowestFeature(reachPlan);
    ok('however small the buckets, the search reaches across the alley it is looking for', Math.abs(reach - 1) < 1e-9, `${reach}`);

    // Built to defeat the search: 1200 square frames 1 m wide, nested, so a
    // probe near the middle tests every frame around it. Finished, the search
    // answers 1 m; it gives up instead and samples as finely as a seam, never
    // coarser, where piles like it once froze the page for minutes.
    const nested = [];
    for (let i = 0; i < 1200; i++) nested.push({ rings: [box(-7 - i, -7 - i, 14 + 2 * i, 14 + 2 * i).slice(0, -1), box(-6 - i, -6 - i, 12 + 2 * i, 12 + 2 * i).slice(0, -1)], species: i % 4 });
    tMark = performance.now();
    const piled = narrowestFeature(handPlan(nested));
    const tPiled = performance.now() - tMark;
    ok('a design built to exhaust the strip search stops within its budget and answers a seam, never coarser',
      piled === 0.1 && tPiled < 3000, `${piled} in ${tPiled.toFixed(0)} ms`);

    // The budget charges a probe for the plots it really tests. The same 80
    // plots hidden under one drawn over them, and 80 frames around it, in two
    // file orders: with the frames drawn last every probe tests them all before
    // reaching the plot on top (about 9.7 million units), drawn before it the
    // plot on top answers at once (about 4.5 million). A budget between the two
    // must stop the first and not the second.
    const pileOf = (framesLast) => {
      const hidden = [], frames = [];
      for (let i = 0; i < 80; i++) { const w = 5 + rnd(); hidden.push({ rings: [box(rnd() * 30, rnd() * 30, w, w).slice(0, -1)], species: 1 }); }
      const cover = { rings: [box(-5, -5, 50, 50).slice(0, -1)], species: 0 };
      for (let i = 0; i < 80; i++) {
        const h = 28 + 6 * i;
        frames.push({ rings: [box(17 - h, 17 - h, 2 * h + 6, 2 * h + 6).slice(0, -1), box(20 - h, 20 - h, 2 * h, 2 * h).slice(0, -1)], species: 2 + (i % 2) });
      }
      return handPlan(framesLast ? [...hidden, cover, ...frames] : [...hidden, ...frames, cover]);
    };
    const seedBefore = seed;
    const probedLast = narrowestFeature(pileOf(true), 7e6);
    seed = seedBefore;
    const probedFirst = narrowestFeature(pileOf(false), 7e6);
    ok('and it charges each probe for every plot the probe tests, so piling plots over a probe exhausts it',
      probedLast === 0.1 && probedFirst === 3, `frames drawn last ${probedLast}, drawn before the plot on top ${probedFirst}`);

    // Densified plots: 200 contiguous squares of 1000 vertices each took 4.7 s
    // to resolve, on the page's main thread, whenever a variety was reassigned.
    const dense = [], denseKeys = [];
    for (let j = 0; j < 10; j++) for (let i = 0; i < 20; i++) {
      const ring = [];
      for (let side = 0; side < 4; side++) for (let k = 0; k < 250; k++) {
        const [x0, y0] = [[0, 0], [10, 0], [10, 10], [0, 10]][side], [x1, y1] = [[10, 0], [10, 10], [0, 10], [0, 0]][side];
        ring.push([E0 + 10 * i + x0 + ((x1 - x0) * k) / 250, N0 + 10 * j + y0 + ((y1 - y0) * k) / 250]);
      }
      dense.push([ring]); denseKeys.push(`SYN_${(i + j) % 50}`);
    }
    const denseDesign = designOf(dense, denseKeys);
    const denseVarieties = varietiesOf(denseDesign);
    const t0 = performance.now();
    const densePlan = resolveImportedPlan(denseDesign, denseVarieties, epsg);
    const tDense = performance.now() - t0;
    ok('a design of densified plots resolves in well under two seconds, and measures its plots',
      tDense < 2000 && Math.abs(densePlan.minFeature - 10) < 0.01, `${tDense.toFixed(0)} ms for 200 plots x 1000 vertices, ${densePlan.minFeature.toFixed(3)} m`);
  }

  // ---- a PSF with no weight anywhere on the grid ------------------------------
  {
    // Narrow and pushed off centre (sigma 0.05 px, 2 px north, both typeable):
    // every kernel weight an edge pixel reaches underflows to 0, and aggregate
    // left such a pixel as a pure pixel of cover 0.
    const sq = (e0, n0, w, h) => [[e0, n0], [e0 + w, n0], [e0 + w, n0 + h], [e0, n0 + h], [e0, n0]];
    const one = { epsg, plots: [{ rings: [sq(640040, 5605040, 10, 10)], species: 1 }], plotIds: true, nSpecies: 2, coverSpecies: Uint8Array.from([1]),
      footprint: convexHull(sq(640040, 5605040, 10, 10)), bbox: [640040, 5605040, 640050, 5605050], minFeature: 10, sig: 'one' };
    const whole = [640000, 5605000, 640100, 5605100];
    const blind = { sigmaX: 0.05, sigmaY: 0.05, offX: 0, offY: 2, mixThreshold: 0.8 };
    const W = simulateField({ res: 10, utmBounds: whole }, [0, 0], layoutOf(one), blind);
    const part = importedTrialExtent(one, 10, blind, whole);
    const T = simulateField({ res: 10, utmBounds: part }, [0, 0], layoutOf(one), blind);
    ok('a pixel whose PSF weighs nothing on the grid is off-trial, not a pure pixel of cover 0',
      W.total === 1 && Array.from(W.pureBySpecies).join() === '0,1' &&
      Array.from(W.mixed.slice(90)).every(id => id === OFF_TRIAL.id) && Array.from(W.proportionOffTrial.slice(90)).every(v => v === 1),
      `total ${W.total}, pure ${Array.from(W.pureBySpecies)}`);
    ok('so the ladder rung over the trial\'s extent counts what the whole field counts',
      T.total === W.total && T.purePct === W.purePct && Array.from(T.pureBySpecies).join() === Array.from(W.pureBySpecies).join(),
      `${T.total} vs ${W.total}`);
    const design = { nSpecies: 2, nBlocks: 1, plotLength: 10, plotWidth: 10, plotAlley: 0, blockAlley: 0, blocksPerRow: 1, seed: 1 };
    const bp = buildBlockPlan(design, blockPlacement(whole, [640040, 5605040], 0, 10, true));
    const blockL = { pattern: 'block', width: 1, spacing: 0, rotationDeg: 0, block: bp };
    const Bb = simulateField({ res: 10, utmBounds: whole }, [640040, 5605040], blockL, blind);
    const Bs = simulateField({ res: 10, utmBounds: whole }, [640040, 5605040], blockL, { ...blind, sigmaX: 0.1, sigmaY: 0.1 });
    ok('a block trial counts the same pixels with that kernel as with one just wide enough not to underflow',
      Bb.total === Bs.total && Array.from(Bb.pureBySpecies).join() === Array.from(Bs.pureBySpecies).join(), `${Bb.total} vs ${Bs.total}`);
    const bnd = [4.7, 50.6, 4.702, 50.6015], strips = { pattern: 'col', width: 20, spacing: 0, rotationDeg: 0 };
    const sweepOf = (sensorS) => resolutionSweep(bnd, 32631, strips, [10, 5], sensorS).map(q => q.purePct).join();
    // The page reads any blur as a spot, no narrower than a pixel's footprint: a
    // spot always lands on some ground, so no pixel is blind to it, and two
    // blurs under the footprint are one and the same spot.
    ok('the purity sweep reads two blurs under the footprint alike, pushed off the pixel or not',
      sweepOf(blind) === sweepOf({ ...blind, sigmaX: 0.1, sigmaY: 0.1 }) &&
      sweepOf({ sigmaX: 0.01, sigmaY: 0.01, offX: 0.5, offY: 0, mixThreshold: 0.8 }) === sweepOf({ sigmaX: 0.2, sigmaY: 0.2, offX: 0.5, offY: 0, mixThreshold: 0.8 }));
    // What follows is the REPO ENGINE's blind pixel (a kernel read at whole pixels can weigh nothing anywhere), through the engine kept for it.
    // Exactly those pixels: the ones aggregate gave no weight at all, which are
    // the ones with no species, no bare and no off-trial share.
    let pixels = 0, zero = 0, wrong = 0;
    // Fixed kernels first: one seen only by its own row's neighbours at the
    // grid's northern edge, one blind everywhere, one blind only along an edge.
    const fixedZ = [{ sigmaX: 0.02, sigmaY: 0.02, offX: 1, offY: 0.3 }, { sigmaX: 0.02, sigmaY: 0.02, offX: -1, offY: -0.3 },
      { sigmaX: 0.01, sigmaY: 0.5, offX: 0.5, offY: 0 }, { sigmaX: 0.05, sigmaY: 0.05, offX: 0, offY: 2 }];
    for (let it = 0; it < 40; it++) {
      const sensorZ = it < fixedZ.length ? { ...fixedZ[it], mixThreshold: 0.8 }
        : { sigmaX: rnd() * 0.08, sigmaY: rnd() < 0.3 ? 1.5 * rnd() : rnd() * 0.08, offX: rnd() * 4 - 2, offY: rnd() * 4 - 2, mixThreshold: 0.8 };
      // The grid's northern edge cuts through the trial, so its top row holds
      // plots rather than off-trial margin (which reads the same either way).
      const r = 1, [b0, b1, b2, b3] = alleyPlan.bbox;
      const grid = { res: r, utmBounds: [Math.floor(b0) - 2, Math.floor(b1) - 2, Math.ceil(b2) + 2, Math.round((b1 + b3) / 2)] };
      const L = layoutOf(alleyPlan);
      const nxZ = Math.round((grid.utmBounds[2] - grid.utmBounds[0]) / r), nyZ = Math.round((grid.utmBounds[3] - grid.utmBounds[1]) / r);
      const { coverSpecies, nSpecies } = speciesChannel(L);
      // The engine's own aggregation of this trial, before the blind pixels are
      // marked: an imported trial is measured by exact areas, not sampled.
      const agg = aggregateImported(alleyPlan, grid.utmBounds[0], grid.utmBounds[1], nxZ, nyZ, r,
        { ...sensorZ, mixThreshold: 0.8 }, coverSpecies, nSpecies);
      const sim = simulateFieldReference(grid, [0, 0], L, sensorZ);
      for (let k = 0; k < sim.mixed.length; k++) {
        pixels++;
        const none = agg.cropMapDominantFrac[k] === 0 && agg.cropMapProportionBare[k] === 0 && agg.cropMapProportionOffTrial[k] === 0;
        if (none) zero++;
        if (none ? !(sim.mixed[k] === OFF_TRIAL.id && sim.proportionOffTrial[k] === 1)
                 : !(sim.mixed[k] === agg.cropMapMixed[k] && Object.is(sim.proportionOffTrial[k], agg.cropMapProportionOffTrial[k]))) wrong++;
      }
    }
    ok('and exactly those: every pixel aggregate gave no weight, and no other', wrong === 0 && zero > 0, `${zero} of ${pixels} weightless, ${wrong} wrong`);
  }

  // ---- more plots than the cover map can number ------------------------------
  {
    // A 17 x 15 grid of 2 m plots, all one variety but the last plot. With plot
    // ids a pixel straddling two plots of that variety is mixed; with species
    // ids it is pure. That difference is the whole point of plot ids.
    const t = gridTrial({ nx: 17, ny: 15, w: 2, h: 2, deg: 0, nVar: 1 });
    const keysOf = n => Array.from({ length: n }, (_, i) => (i === n - 1 ? 'B' : 'A'));
    const byPlot = resolve(t.plots.slice(0, 253), keysOf(253));
    const bySpecies = resolve(t.plots.slice(0, 254), keysOf(254));
    ok('253 plots keep plot ids; the 254th falls back to species ids with an identity table',
      byPlot.plotIds && byPlot.coverSpecies.length === 253 &&
      !bySpecies.plotIds && Array.from(bySpecies.coverSpecies).join() === '0,1' && bySpecies.nSpecies === 2);
    const sensor = { sigmaX: 0, sigmaY: 0, mixThreshold: 0.95 };
    // One-metre pixels centred on the plot edges: every other pixel in each axis
    // straddles one, so about three pixels in four touch two plots.
    const box = (p) => ({ res: 1, utmBounds: [p.bbox[0] - 0.5, p.bbox[1] - 0.5, p.bbox[0] + 34.5, p.bbox[1] + 30.5] });
    const simP = simulateField(box(byPlot), [0, 0], layoutOf(byPlot), sensor);
    const simS = simulateField(box(bySpecies), [0, 0], layoutOf(bySpecies), sensor);
    const fb = coverStats({ mixed: simS.mixed, coverSpecies: bySpecies.coverSpecies, nSpecies: 2, offTrial: simS.proportionOffTrial });
    ok('with species ids the cover map holds species, and the tallies still add up',
      Array.from(simS.mixed).every(id => id <= 1 || id >= OFF_TRIAL.id) && fb.pureBySpecies[0] + fb.pureBySpecies[1] === fb.pureCrop && fb.pureBySpecies[1] > 0,
      `${fb.pureBySpecies[0]} + ${fb.pureBySpecies[1]} of ${fb.total}`);
    ok('a pixel straddling two plots of one variety is mixed with plot ids and pure with species ids',
      // Species ids lose only the pixels half off the trial's edge; plot ids keep about one pixel in four.
      simS.purePct > 80 && simP.purePct < 30, `${simP.purePct.toFixed(1)}% vs ${simS.purePct.toFixed(1)}%`);
  }

  // ---- a synthetic trial shaped like a real one, end to end ------------------
  const layout = layoutOf(plan);
  const sensor = { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.95 };
  const boxAt = (r, margin) => ({ res: r, utmBounds: [Math.floor((plan.bbox[0] - margin) / r) * r, Math.floor((plan.bbox[1] - margin) / r) * r,
    Math.ceil((plan.bbox[2] + margin) / r) * r, Math.ceil((plan.bbox[3] + margin) / r) * r] });
  {
    let t0 = performance.now();
    const fine = simulateField(boxAt(0.5, 10), [0, 0], layout, sensor);
    const tFine = performance.now() - t0;
    const coarse = simulateField(boxAt(10, 10), [0, 0], layout, sensor);
    const g = strideFor(0.5, minFeatureM(layout));
    const e0 = Math.floor(plan.bbox[0]), n0 = Math.floor(plan.bbox[1]);
    const times = [];
    for (let i = 0; i < 9; i++) { t0 = performance.now(); buildCropMap(e0, n0, 105 * 2 * g, 160 * 2 * g, 0.5 / g, 0, 0, layout); times.push(performance.now() - t0); }
    times.sort((a, b) => a - b);
    console.log(`        (a ${160 * 2 * g} x ${105 * 2 * g} fine cover map at stride ${g} takes ${times[4].toFixed(2)} ms; simulateField, ` +
      `which measures the plots rather than sampling them, takes ${tFine.toFixed(0)} ms over the whole ${fine.mixed.length}-pixel box)`);
    ok('the trial runs end to end with one species per variety',
      fine.nSpecies === 40 && fine.pureBySpecies.length === 40 && fine.proportionBySpecies.length === fine.mixed.length * 40);
    ok('at 0.5 m most trial pixels are pure, every variety has pure pixels and there is no alley',
      fine.purePct > 75 && Array.from(fine.pureBySpecies).every(v => v > 0) && fine.pureBare === 0,
      `${fine.purePct.toFixed(1)}% of ${fine.total}, fewest ${Math.min(...fine.pureBySpecies)} for one variety`);
    ok('at 10 m, pixels as wide as two thirds of a rotated plot, almost nothing is pure',
      coarse.purePct < 10 && coarse.total > 50, `${coarse.purePct.toFixed(1)}% of ${coarse.total}`);
    const trialM2 = 50 * 15 * 14.6, meanSum = Array.from(fine.meanBySpecies).reduce((a, b) => a + b, 0);
    ok('the trial pixels cover the trial\'s area, and the species share them out',
      Math.abs(fine.total * 0.25 - trialM2) < 0.05 * trialM2 && meanSum > 0.97 && meanSum <= 1 + 1e-6,
      `${(fine.total * 0.25).toFixed(0)} vs ${trialM2} m2, species sum ${meanSum.toFixed(3)}`);

    // Repetitions: pure pixels of a variety are the pure pixels of all its plots.
    const perPlot = new Uint32Array(50);
    for (const id of fine.mixed) if (id < 50) perPlot[id]++;
    ok('a variety\'s pure pixels are exactly the pure pixels of its plots, summed',
      Array.from(fine.pureBySpecies).every((n, s) => n === plan.plots.reduce((a, p, i) => a + (p.species === s ? perPlot[i] : 0), 0)));
    const reps = trialVarieties.map((v, s) => ({ plots: v.plots, pure: fine.pureBySpecies[s] }));
    ok('so a variety grown on two plots reads about twice the pure ground of one grown on one',
      Math.min(...reps.filter(r => r.plots === 2).map(r => r.pure)) > 1.6 * Math.max(...reps.filter(r => r.plots === 1).map(r => r.pure)),
      `${Math.min(...reps.filter(r => r.plots === 2).map(r => r.pure))} vs ${Math.max(...reps.filter(r => r.plots === 1).map(r => r.pure))}`);
    const { res, utmBounds } = boxAt(0.5, 10), nx = Math.round((utmBounds[2] - utmBounds[0]) / res);
    ok('a pixel well inside a plot is pure for that plot, whose species is its variety',
      plan.plots.every((p, i) => {
        const [cx, cy] = p.rings[0].slice(0, 4).reduce((a, q) => [a[0] + q[0] / 4, a[1] + q[1] / 4], [0, 0]);
        const k = Math.floor((cy - utmBounds[1]) / res) * nx + Math.floor((cx - utmBounds[0]) / res);
        return fine.mixed[k] === i && plan.coverSpecies[fine.mixed[k]] === trialVarieties.findIndex(v => v.key === trial50.keys[i]);
      }));

    const patchBox = boxAt(1, 5), side = Math.max(patchBox.utmBounds[2] - patchBox.utmBounds[0], patchBox.utmBounds[3] - patchBox.utmBounds[1]);
    const patch = simulatePatch(patchBox.utmBounds[0], patchBox.utmBounds[1], side, 1, 999, -999, layout, sensor);
    const field = simulateField({ res: 1, utmBounds: [patchBox.utmBounds[0], patchBox.utmBounds[1], patchBox.utmBounds[0] + side, patchBox.utmBounds[1] + side] }, [0, 0], layout, sensor);
    ok('simulatePatch over the same square is simulateField, whatever origin it is handed',
      patch.purePct === field.purePct && patch.mixed.every((v, k) => v === field.mixed[k]) &&
      patch.proportionBySpecies.every((v, k) => Object.is(v, field.proportionBySpecies[k])));
    ok('phase optimisation leaves an imported trial where the file put it',
      bestPhaseOffset('imported', 10, 2, 0, 0.8, E0, N0).join() === '0,0');
    const lng = trialDesign.plots.flatMap(p => p.rings[0]).map(q => q[0]), lat = trialDesign.plots.flatMap(p => p.rings[0]).map(q => q[1]);
    const sweep = resolutionSweep([Math.min(...lng) - 0.001, Math.min(...lat) - 0.001, Math.max(...lng) + 0.001, Math.max(...lat) + 0.001], epsg, layout, [20, 10, 1], sensor);
    ok('the purity sweep measures the trial itself: finer pixels resolve more of it',
      sweep.every(s => s.purePct >= 0 && s.purePct <= 100) && sweep[2].purePct > 70 && sweep[2].purePct > sweep[0].purePct,
      sweep.map(s => `${s.gsd}:${s.purePct.toFixed(1)}`).join(' '));
  }

  // ---- a ladder rung over the trial's extent is the whole-field rung --------
  {
    const sensors = [
      { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.95 },
      { sigmaX: 1.2, sigmaY: 0.4, mixThreshold: 0.8, offX: 0.7, offY: -0.3 },
    ];
    const small = gridTrial({ nx: 4, ny: 3, w: 8, h: 6, alley: 0.5, deg: 23, nVar: 5 });
    const trials = [[plan, 'trial-like'], [resolve(small.plots, small.keys), 'alleys']];
    let identical = true, smaller = 0, larger = 0, runs = 0, detail = '';
    for (const [p, name] of trials) for (const sensorL of sensors) for (const r of name === 'alleys' ? [0.5, 1, 3, 10] : [1, 3, 10]) {
      const L = layoutOf(p);
      const whole = [Math.floor((p.bbox[0] - 45) / r) * r, Math.floor((p.bbox[1] - 30) / r) * r, Math.ceil((p.bbox[2] + 25) / r) * r, Math.ceil((p.bbox[3] + 40) / r) * r];
      const part = importedTrialExtent(p, r, sensorL, whole);
      const W = simulateField({ res: r, utmBounds: whole }, [0, 0], L, sensorL);
      const T = simulateField({ res: r, utmBounds: part }, [0, 0], L, sensorL);
      const nW = Math.round((whole[2] - whole[0]) / r), nT = Math.round((part[2] - part[0]) / r);
      const dc = Math.round((part[0] - whole[0]) / r), dr = Math.round((part[1] - whole[1]) / r);
      const nSp = W.nSpecies;
      let same = W.purePct === T.purePct && W.total === T.total && Array.from(W.pureBySpecies).join() === Array.from(T.pureBySpecies).join();
      let trialInT = 0;
      for (let k = 0; k < T.mixed.length && same; k++) {
        if (T.proportionOffTrial[k] > 0.5) continue;
        trialInT++;
        const kw = (Math.floor(k / nT) + dr) * nW + (k % nT) + dc;
        same = T.mixed[k] === W.mixed[kw] && Object.is(T.proportionA[k], W.proportionA[kw]) && Object.is(T.proportionBare[k], W.proportionBare[kw]) &&
          Object.is(T.proportionOffTrial[k], W.proportionOffTrial[kw]);
        for (let s = 0; s < nSp && same; s++) same = Object.is(T.proportionBySpecies[k * nSp + s], W.proportionBySpecies[kw * nSp + s]);
      }
      same = same && trialInT === W.total;
      if (!same && identical) detail = `${name} differs at ${r} m`;
      identical = identical && same;
      runs++;
      if (T.mixed.length < W.mixed.length) smaller++;
      if (T.mixed.length > W.mixed.length) larger++;
    }
    ok('a rung simulated over the imported trial\'s extent equals the whole-field rung, bitwise, pixel for pixel', identical, detail || `${runs} rungs`);
    ok('and it never simulates more pixels than the field, and fewer on most rungs',
      larger === 0 && smaller >= runs / 2, `${smaller} of ${runs} smaller`);
    const extent = [0, 0, 100, 100];
    const farAway = { ...plan, bbox: [5000, 5000, 5100, 5100] };
    ok('importedTrialExtent never reaches outside the field, even for a trial that is not on it',
      importedTrialExtent(farAway, 1, sensors[0], extent).join() === '0,0,1,1');
  }
}

console.log('\nH13. an imported trial is measured, not sampled');
{
  // The engine sampled a pixel by classifying g x g fine cells by their centres,
  // and g is 4 wherever plots are wider than the pixel: a pixel's share of a
  // plot came in quarters. Along a tilted edge those roundings cancel out;
  // along an edge PARALLEL to the pixel rows every pixel rounds the same way,
  // so a trial staked along the grid lost pure pixels it really had and the page
  // told the agronomist that lining a trial up with the satellite does not pay.
  // Shares are polygon areas now. This section pins them against arithmetic
  // anyone can redo by hand, against sampling fine enough to be trusted, and
  // against that conclusion.
  const epsg = 32631;
  // Whole metres, where a coordinate and an offset of a few metres are both
  // exact: an area computed here is the analytic one to the last bit, not to
  // the 1e-9 m a six-figure easting would round every vertex to.
  const E0 = 500000, N0 = 4000000;
  let seed13 = 424242;
  const rnd13 = () => (seed13 = (Math.imul(seed13, 1664525) + 1013904223) >>> 0) / 4294967296;
  const boxRing = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  const turnRing = (cx, cy, w, h, deg) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([u, v]) => [cx + u * c - v * s, cy + u * s + v * c]);
  };
  const circleRing = (cx, cy, r, n) => Array.from({ length: n }, (_, k) => [cx + r * Math.cos((2 * Math.PI * k) / n), cy + r * Math.sin((2 * Math.PI * k) / n)]);
  /** A plan built by hand, so a fixture is its geometry and nothing else. */
  const planOf = (plots, nSpecies, tag) => {
    const all = plots.flatMap(p => p.rings.flat());
    return {
      epsg, plots, coverSpecies: Uint8Array.from(plots, p => p.species), plotIds: true, nSpecies,
      footprint: convexHull(all),
      bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))],
      minFeature: 1, sig: `h13-${tag}`,
    };
  };
  const importedLayout = (plan) => ({ pattern: 'imported', width: 2, spacing: 0, rotationDeg: 0, imported: plan });
  /** What each cover holds of each pixel, in square metres: the engine's phase 1 itself. */
  const sharesOf = (plan, minE, minN, nx, ny, res) => {
    const { pc } = importedPixelCovers(plan, minE, minN, nx, ny, res);
    return Array.from({ length: nx * ny }, (_, k) => {
      const m = new Map();
      for (let q = pc.pairStart[k]; q < pc.pairStart[k + 1]; q++) m.set(pc.pairSlot[q], (m.get(pc.pairSlot[q]) ?? 0) + pc.pairW[q]);
      return m;
    });
  };
  const orderOf = (plan, minE, minN, nx, ny, res) => {
    const { pc } = importedPixelCovers(plan, minE, minN, nx, ny, res);
    return Array.from({ length: nx * ny }, (_, k) => Array.from(pc.pairSlot.slice(pc.pairStart[k], pc.pairStart[k + 1])));
  };
  /** Independent of the engine: the cover of a point, straight from pointInPoly, later plots winning. */
  const coverAtPoint = (plan, E, N) => {
    let id = pointInPoly(E, N, plan.footprint) ? BARE.id : OFF_TRIAL.id;
    plan.plots.forEach((p, i) => {
      let inside = false;
      for (const ring of p.rings) if (pointInPoly(E, N, ring)) inside = !inside;
      if (inside) id = plan.plotIds ? i : p.species;
    });
    return id;
  };

  // ---- areas anyone can check by hand ---------------------------------------
  {
    const rect = planOf([{ rings: [boxRing(E0 + 2.25, N0 + 1.25, 3.5, 2.5)], species: 0 }], 2, 'rect');
    const sh = sharesOf(rect, E0, N0, 8, 8, 1);
    const at = (i, j, cover) => sh[j * 8 + i].get(cover) ?? 0;
    ok('the pixel holding a rectangle\'s corner gets exactly the corner\'s area',
      at(2, 1, 0) === 0.75 * 0.75, `${at(2, 1, 0)} vs ${0.75 * 0.75}`);
    ok('a pixel inside the plot is the whole pixel, one outside it none of it',
      at(3, 2, 0) === 1 && at(6, 6, 0) === 0 && at(6, 6, OFF_TRIAL.id) === 1);
    ok('and the plot\'s shares add up to its area',
      Math.abs(sh.reduce((a, m) => a + (m.get(0) ?? 0), 0) - 3.5 * 2.5) < 1e-12);

    // A 4 x 4 square turned 45 degrees: every pixel it meets is cut by a slope,
    // the very case a centre-sampled quarter cannot express.
    const diamond = planOf([{ rings: [turnRing(E0 + 4, N0 + 4, 4, 4, 45)], species: 0 }], 2, 'diamond');
    const dsh = sharesOf(diamond, E0, N0, 8, 8, 1);
    // Its corners are irrational, so they land on the 1e-10 m lattice a
    // six-figure easting has: that rounding, not the clipping, is what these
    // two are allowed to differ by.
    const leg = 4 + 2 * Math.SQRT2 - 6;   // how far its east corner reaches past x = 6
    ok('a rotated square keeps its area, and the pixel past its corner holds the triangle it cuts',
      Math.abs(dsh.reduce((a, m) => a + (m.get(0) ?? 0), 0) - 16) < 1e-9 &&
      Math.abs((dsh[4 * 8 + 6].get(0) ?? 0) - (leg * leg) / 2) < 1e-9,
      `${dsh.reduce((a, m) => a + (m.get(0) ?? 0), 0)} m2, corner pixel ${(dsh[4 * 8 + 6].get(0) ?? 0).toFixed(9)}`);

    // A hole, by the even-odd rule the rasteriser uses: the ring inside the ring
    // is not covered, whichever way either of them is wound.
    const holed = planOf([{ rings: [boxRing(E0 + 1, N0 + 1, 6, 6), boxRing(E0 + 2.5, N0 + 2.5, 3, 3).slice().reverse()], species: 0 }], 2, 'hole');
    const hsh = sharesOf(holed, E0, N0, 8, 8, 1);
    ok('a plot with a hole covers its area less the hole\'s, and the hole is bare ground',
      Math.abs(hsh.reduce((a, m) => a + (m.get(0) ?? 0), 0) - (36 - 9)) < 1e-9 &&
      (hsh[3 * 8 + 3].get(BARE.id) ?? 0) === 1 && (hsh[3 * 8 + 3].get(0) ?? 0) === 0 &&
      Math.abs((hsh[2 * 8 + 2].get(0) ?? 0) - 0.75) < 1e-12 && Math.abs((hsh[2 * 8 + 2].get(BARE.id) ?? 0) - 0.25) < 1e-12,
      `${hsh.reduce((a, m) => a + (m.get(0) ?? 0), 0)} m2`);

    const multi = planOf([{ rings: [boxRing(E0 + 1, N0 + 1, 2.5, 2), boxRing(E0 + 5, N0 + 4.5, 2, 2.5)], species: 0 }], 2, 'multi');
    const msh = sharesOf(multi, E0, N0, 8, 8, 1);
    ok('a plot in two parts covers both of them and nothing between',
      Math.abs(msh.reduce((a, m) => a + (m.get(0) ?? 0), 0) - (2.5 * 2 + 2 * 2.5)) < 1e-12 &&
      (msh[3 * 8 + 3].get(0) ?? 0) === 0);

    const over = planOf([{ rings: [boxRing(E0 - 2.5, N0 + 2, 5, 3)], species: 0 }], 2, 'edge');
    const osh = sharesOf(over, E0, N0, 8, 8, 1);
    ok('a plot running off the grid is counted only where the grid is',
      Math.abs(osh.reduce((a, m) => a + (m.get(0) ?? 0), 0) - 2.5 * 3) < 1e-12);

    // Overlapping plots: the rasteriser paints them in file order, so the later
    // one holds the ground they share, and the earlier one keeps the rest.
    const lap = planOf([{ rings: [boxRing(E0 + 1, N0 + 1, 4, 4)], species: 0 }, { rings: [boxRing(E0 + 3, N0 + 3, 4, 4)], species: 1 }], 2, 'lap');
    const lsh = sharesOf(lap, E0, N0, 8, 8, 1);
    ok('where two plots overlap the later one takes the ground they share',
      Math.abs(lsh.reduce((a, m) => a + (m.get(1) ?? 0), 0) - 16) < 1e-9 &&
      Math.abs(lsh.reduce((a, m) => a + (m.get(0) ?? 0), 0) - (16 - 4)) < 1e-9 &&
      (lsh[3 * 8 + 3].get(0) ?? 0) === 0 && (lsh[3 * 8 + 3].get(1) ?? 0) === 1,
      `${lsh.reduce((a, m) => a + (m.get(0) ?? 0), 0).toFixed(6)} m2 left of ${4 * 4} for the earlier plot`);

    // The order the covers are listed in is part of the answer: phase 2 adds the
    // weights in it and breaks a dominance tie by it.
    const order = orderOf(lap, E0, N0, 8, 8, 1).concat(orderOf(holed, E0, N0, 8, 8, 1));
    const ordered = order.every(ids => {
      const plots = ids.filter(id => id <= MAX_COVER), rest = ids.filter(id => id > MAX_COVER);
      return plots.every((id, i) => i === 0 || id > plots[i - 1]) &&
             ids.slice(0, plots.length).join() === plots.join() &&
             (rest.length < 2 || (rest[0] === BARE.id && rest[1] === OFF_TRIAL.id)) &&
             new Set(ids).size === ids.length;
    });
    ok('a pixel lists its covers in ascending cover id, then bare alley, then off-trial ground', ordered);
  }

  // ---- against sampling fine enough to be trusted ----------------------------
  {
    // 64 x 64 samples per pixel, classified by the independent point test above:
    // an edge crossing a pixel is then resolved to a 64th of it, so the exact
    // area and the sampled one may differ by about that much and no more.
    let worst = 0, worstWhat = '', sums = 0, neg = 0, pixels = 0, designs = 0;
    for (let it = 0; it < 8; it++) {
      const plots = [];
      for (let p = 0; p < 3 + (it % 3); p++) {
        const cx = E0 + 3 + rnd13() * 6, cy = N0 + 3 + rnd13() * 6, deg = rnd13() * 180, sp = p % 3;
        if (it % 4 === 0) plots.push({ rings: [turnRing(cx, cy, 2 + rnd13() * 5, 2 + rnd13() * 5, deg)], species: sp });
        else if (it % 4 === 1) plots.push({ rings: [turnRing(cx, cy, 5, 5, deg), turnRing(cx, cy, 2, 2, deg + 25)], species: sp });      // a hole
        else if (it % 4 === 2) plots.push({ rings: [circleRing(cx, cy, 1 + rnd13() * 2, 9 + Math.floor(rnd13() * 20))], species: sp });  // round
        else plots.push({ rings: [[[cx - 3, cy - 2], [cx + 3, cy + 2], [cx + 3, cy - 2], [cx - 3, cy + 2]]], species: sp });             // a bow tie
      }
      const plan = planOf(plots, 3, `sample${it}`);
      const res = [0.5, 1, 2][it % 3];
      const minE = Math.floor((plan.bbox[0] - res) / res) * res, minN = Math.floor((plan.bbox[1] - res) / res) * res;
      const nx = Math.min(24, Math.ceil((plan.bbox[2] + res - minE) / res)), ny = Math.min(24, Math.ceil((plan.bbox[3] + res - minN) / res));
      const got = sharesOf(plan, minE, minN, nx, ny, res);
      designs++;
      const S = 64, cell = (res * res) / (S * S);
      for (let k = 0; k < nx * ny; k++) {
        pixels++;
        let sum = 0;
        for (const v of got[k].values()) { sum += v; if (!(v > 0)) neg++; }
        if (Math.abs(sum - res * res) > 1e-9 * res * res) sums++;
        const want = new Map();
        const i = k % nx, j = (k / nx) | 0;
        for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) {
          const id = coverAtPoint(plan, minE + i * res + ((b + 0.5) * res) / S, minN + j * res + ((a + 0.5) * res) / S);
          want.set(id, (want.get(id) ?? 0) + cell);
        }
        for (const id of new Set([...got[k].keys(), ...want.keys()])) {
          const d = Math.abs((got[k].get(id) ?? 0) - (want.get(id) ?? 0)) / (res * res);
          if (d > worst) { worst = d; worstWhat = `design ${it} at ${res} m, pixel ${k}, cover ${id}`; }
        }
      }
    }
    ok('exact shares agree with 64 x 64 sampling of rotated, holed, round and self-crossing plots',
      worst < 0.05, `worst ${worst.toFixed(4)} of a pixel (${worstWhat}), ${designs} designs, ${pixels} pixels`);
    ok('and every pixel\'s shares add up to its area, with nothing negative in them',
      sums === 0 && neg === 0, `${sums} pixels off, ${neg} shares not positive`);
  }

  // ---- what the sampling cost the agronomist --------------------------------
  {
    // The file this feature was built for: 50 contiguous plots of about 14.6 x
    // 15 m, ten across and five up, drawn 11.36 degrees off the pixel rows, 40
    // varieties with ten of them grown twice.
    const trial = (deg) => {
      const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
      const at = (u, v) => [E0 + u * c - v * s, N0 + u * s + v * c];
      const w = 14.63, h = 14.99, plots = [];
      for (let j = 0; j < 5; j++) for (let i = 0; i < 10; i++) {
        const u0 = i * w, v0 = j * h, k = plots.length;
        plots.push({ rings: [[at(u0, v0), at(u0 + w, v0), at(u0 + w, v0 + h), at(u0, v0 + h), at(u0, v0)]], species: k < 40 ? k : ((k - 40) * 7) % 40 });
      }
      return planOf(plots, 40, `trial${deg}`);
    };
    const shift = (plan, dx, dy) => ({
      ...plan,
      plots: plan.plots.map(p => ({ ...p, rings: p.rings.map(r => r.map(([x, y]) => [x + dx, y + dy])) })),
      footprint: plan.footprint.map(([x, y]) => [x + dx, y + dy]),
      bbox: [plan.bbox[0] + dx, plan.bbox[1] + dy, plan.bbox[2] + dx, plan.bbox[3] + dy],
      sig: `${plan.sig}|${dx},${dy}`,
    });
    const s2 = { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.9 };
    /** Pure pixels of a trial on the pixel lattice of size r, over its own ground. */
    const pureCount = (plan, r) => {
      const m = 6 * r, b = plan.bbox;
      const ext = [Math.floor((b[0] - m) / r) * r, Math.floor((b[1] - m) / r) * r, Math.ceil((b[2] + m) / r) * r, Math.ceil((b[3] + m) / r) * r];
      const sim = simulateField({ res: r, utmBounds: ext }, [0, 0], importedLayout(plan), s2);
      return Array.from(sim.pureBySpecies).reduce((a, c) => a + c, 0);
    };
    const drawn = trial(11.36), aligned = trial(0);
    const rows = [];
    let wins = true;
    for (const r of [2, 4, 5]) {
      const asDrawn = pureCount(drawn, r);
      let best = -1;
      for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) best = Math.max(best, pureCount(shift(aligned, (i * r) / 10, (j * r) / 10), r));
      rows.push(`${r} m: ${best} aligned vs ${asDrawn} as drawn`);
      wins = wins && best >= asDrawn;
    }
    // Sampled in quarters, this very trial read 1660 aligned against 1679 as
    // drawn at 2 m, and the user's own file 1650 against 1657: staking a trial
    // along the pixel rows looked like a mistake, because every pixel beside an
    // edge parallel to those rows had its neighbour's share rounded the same way.
    ok('a trial staked along the pixel rows now keeps at least what the same trial drawn across them keeps',
      wins, rows.join(', '));

    // The old answer depended on the stride the fine grid would have used, which
    // is a property of the narrowest plot, not of the ground.
    const coarse = { ...drawn, minFeature: 40, sig: `${drawn.sig}|coarse` };
    ok('and the measurement no longer depends on how finely the old grid would have sampled',
      pureCount(coarse, 4) === pureCount(drawn, 4) && minFeatureM(importedLayout(coarse)) !== minFeatureM(importedLayout(drawn)));
  }

  // ---- the edges of the exact path ------------------------------------------
  {
    // Two plots are added up rather than swept unless the pair can be PROVEN to
    // overlap, and the proof allows a billionth of the smaller plot for the
    // width a shared edge picks up from rounding. Plots that really overlap by
    // less than that are added up, so the earlier one keeps a sliver the later
    // one should win, and the sliver is counted twice: the pixel's background
    // is short by it. It comes out of the background and never out of the
    // pixel's area, and it is bounded by the tolerance itself. Both plots are
    // 15 m2 here, so the tolerance is 1.5e-8 m2 of shared ground.
    const lapPlan = (d) => planOf([
      { rings: [boxRing(E0, N0, 5, 3)], species: 0 },
      { rings: [boxRing(E0 + 5 - d, N0, 5, 3)], species: 1 },
      { rings: [boxRing(E0, N0 + 5, 10, 3)], species: 2 },   // a third plot, so the pixel below is inside the footprint
    ], 3, `lap${d}`);
    // The pixel x [E0+4, E0+6], y [N0+2, N0+4]: plot 0 holds 1 m2 of it, plot 1
    // holds 1 m2 plus the overlap, and the 2 m2 above the plots is bare alley.
    const lapPixel = (d) => sharesOf(lapPlan(d), E0, N0, 5, 4, 2)[1 * 5 + 2];
    {
      const d = 4e-9, m = lapPixel(d);                       // 4e-9 m2 of shared ground, under the 1.5e-8 tolerance
      const sum = [...m.values()].reduce((a, b) => a + b, 0);
      ok('an overlap below the proof tolerance is left with the earlier plot, out of the background',
        Math.abs((m.get(0) ?? 0) - 1) < 1e-10 && Math.abs((m.get(BARE.id) ?? 0) - (2 - d)) < 1e-10 &&
        Math.abs((m.get(BARE.id) ?? 0) - 2) <= 1e-9 * 15,
        `plot 0 ${(m.get(0) ?? 0).toFixed(12)}, bare ${(m.get(BARE.id) ?? 0).toFixed(12)} of 2`);
      ok('and the pixel is still shared out whole, with nothing negative in it',
        sum === 4 && [...m.values()].every(v => v > 0), `${sum} m2 of 4`);
    }
    {
      const d = 4e-6, m = lapPixel(d);                       // a thousand times wider: proven, and swept exactly
      const sum = [...m.values()].reduce((a, b) => a + b, 0);
      ok('an overlap the proof can see is measured exactly, the later plot taking the shared ground',
        Math.abs((m.get(0) ?? 0) - (1 - d)) < 1e-10 && Math.abs((m.get(1) ?? 0) - (1 + d)) < 1e-10 &&
        Math.abs((m.get(BARE.id) ?? 0) - 2) < 1e-10 && sum === 4,
        `plot 0 ${(m.get(0) ?? 0).toFixed(12)}, plot 1 ${(m.get(1) ?? 0).toFixed(12)}, bare ${(m.get(BARE.id) ?? 0).toFixed(12)}`);
    }

    // The sweep cuts a pixel at every height where two of its edges cross. It
    // used to ask for room for every PAIR of edges before looking for one: a
    // dense ring inside a single pixel meant hundreds of megabytes of zeroed
    // array for the handful of crossings it actually has. The crossings are
    // appended as they are found now, and the edges are read lowest end first
    // so the pairs whose heights cannot meet are skipped instead of tested.
    const dense = planOf([{ rings: [circleRing(E0, N0, 20, 2000), circleRing(E0, N0, 8, 1000)] , species: 0 }], 1, 'dense');
    const buffers = () => process.memoryUsage().arrayBuffers ?? process.memoryUsage().external ?? 0;
    const memBefore = buffers();
    const dsh = sharesOf(dense, E0 - 30, N0 - 30, 1, 1, 60)[0];
    const grewMB = (buffers() - memBefore) / 1e6;
    const dsum = [...dsh.values()].reduce((a, b) => a + b, 0);
    // 3000 edges in one pixel: the pair array alone was 100 MB of it.
    ok('a dense ring swept inside one pixel does not ask for room for every pair of its edges',
      grewMB < 16, `${grewMB.toFixed(1)} MB`);
    ok('and the ring with the hole in it still measures its own area',
      Math.abs((dsh.get(0) ?? 0) - Math.PI * (400 - 64)) < 0.01 && Math.abs(dsum - 60 * 60) < 1e-9,
      `${(dsh.get(0) ?? 0).toFixed(3)} of ${(Math.PI * (400 - 64)).toFixed(3)} m2, pixel ${dsum}`);

    // Staking the aligned comparison: the trial is tried at an N x N grid of
    // sub-pixel shifts, N chosen so the search stays within a budget of
    // simulated pixels. A trial too big for ONE simulation to fit that budget
    // leaves N at 1, which offers the trial where it stands and nothing to
    // choose between, and counting its pure pixels answered a question nobody
    // asked: half a second of blocked page here, 1.6 s on a 2000-plot import.
    const s13 = { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.9 };
    const wide = planOf([[0, 0], [380, 0], [0, 380], [380, 380]].map(([u, v], i) =>
      ({ rings: [boxRing(E0 + u, N0 + v, 20, 20)], species: i })), 4, 'wide');
    const wideField = [wide.bbox[0] - 20, wide.bbox[1] - 20, wide.bbox[2] + 20, wide.bbox[3] + 20];
    const t13 = performance.now();
    const staked = stakeOnGrid(wide, 0.5, s13, wideField);   // 660,000 pixels: one call is already over budget
    const stakeMs = performance.now() - t13;
    ok('a trial too big to search is staked where it stands, without simulating it to find that out',
      staked.plan === wide && staked.shift[0] === 0 && staked.shift[1] === 0 && stakeMs < 50,
      `${stakeMs.toFixed(1)} ms, shift ${staked.shift.join(',')}`);
    // ... and SAYS it never searched. Without this flag "aligned" is the best of
    // a search at one pixel size and merely "turned" at another, and the page
    // has no way to tell the reader which of the two it is looking at.
    ok('and it reports that it was not staked, so the page can say so',
      staked.staked === false, `staked=${staked.staked}`);

    // and a trial the budget does cover is still searched, and the search still
    // pays: this one keeps pure pixels at a shift it loses where it stands.
    const small = planOf(Array.from({ length: 12 }, (_, i) =>
      ({ rings: [boxRing(E0 + (i % 4) * 15, N0 + ((i / 4) | 0) * 15, 14, 14)], species: i })), 12, 'small');
    const smallField = [small.bbox[0] - 20, small.bbox[1] - 20, small.bbox[2] + 20, small.bbox[3] + 20];
    const picked = stakeOnGrid(small, 2, s13, smallField);
    // STRICTLY better at a NON-ZERO shift, because the search starts at (0, 0)
    // and only replaces its best on a strict improvement: with `>=` and no test
    // on the shift, a stakeOnGrid that had quietly stopped moving anything would
    // pass this section unchanged.
    ok('a trial the budget covers is still staked at the best sub-pixel shift it can find',
      picked.staked === true &&
      purePixels(picked.plan, 2, s13, smallField) > purePixels(small, 2, s13, smallField) &&
      (picked.shift[0] !== 0 || picked.shift[1] !== 0) &&
      picked.shift.every(v => v >= 0 && v < 2),
      `shift ${picked.shift.join(',')}: ${purePixels(picked.plan, 2, s13, smallField)} pure vs ${purePixels(small, 2, s13, smallField)} where it stands`);

    // Whether a trial is searched is decided by the PIXELS it covers, never by
    // how many plots are drawn on them. A factor of plots/50 here once inverted
    // the budget it was meant to enforce: the denser of two trials over ONE
    // footprint was refused a search that the sparser one was granted and paid
    // for. The cost really is flat in plot count (one candidate over a fixed
    // 100 x 100 m at 0.5 m: 32 ms at 50 plots, 28 at 600), because a pixel's
    // work is the plot boundaries crossing THAT pixel.
    //
    // Plots do cost something, but ADDED (about two pixels each, for the
    // per-candidate shifting) rather than multiplied, so 200 of them cannot
    // decide whether a 900-pixel footprint is searched at all.
    //
    // An explicit small `budget` puts the two trials on either side of the old
    // factor's threshold while simulating only a few hundred pixels: with the
    // factor the 200-plot trial gets N = 1 and the 16-plot one N = 2; with the
    // additive term both get N = 2. A test at the default budget cannot see
    // this, because both land on N > 1 either way.
    const plotsOver = (n, tag) => {
      const cols = Math.ceil(Math.sqrt(n)), w = 48 / cols;
      return planOf(Array.from({ length: n }, (_, i) =>
        ({ rings: [boxRing(E0 + (i % cols) * w, N0 + (((i / cols) | 0) * w), w * 0.9, w * 0.9)], species: i % 4 })), 4, tag);
    };
    const sameField = [E0 - 6, N0 - 6, E0 + 54, N0 + 54];
    const fewPlots = stakeOnGrid(plotsOver(16, 'few'), 2, s13, sameField, 8000);
    const manyPlots = stakeOnGrid(plotsOver(200, 'many'), 2, s13, sameField, 8000);
    ok('the same footprint is searched whether 16 plots are drawn on it or 200',
      fewPlots.staked === true && manyPlots.staked === true,
      `16 plots staked=${fewPlots.staked}, 200 plots staked=${manyPlots.staked}`);
  }

  // ---- every other layout is untouched --------------------------------------
  {
    // A strip or block layout still goes through the fine grid, bit for bit:
    // only an imported trial takes the exact path.
    const res = 2, minE = 500040, minN = 4000060, nx = 24, ny = 18;
    const grid = { res, utmBounds: [minE, minN, minE + nx * res, minN + ny * res] };
    const origin = [minE - 3.25, minN + 1.5];
    const design = { nSpecies: 4, nBlocks: 3, plotLength: 12, plotWidth: 3, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 2, seed: 5 };
    const layouts = [
      { pattern: 'row', width: 3, spacing: 0, rotationDeg: 0 },
      { pattern: 'col', width: 5, spacing: 1.5, rotationDeg: 17 },
      { pattern: 'checker', width: 4, spacing: 0, rotationDeg: 0 },
      { pattern: 'block', width: 3, spacing: 0, rotationDeg: 0, block: buildBlockPlan(design, blockPlacement(grid.utmBounds, origin, 0, res, true)) },
    ];
    let same = true, detail = '';
    for (const layout of layouts) {
      // The repo engine as the page still runs it (no blur at all), and as it is
      // kept for any blur (simulateFieldReference): the page reads those as spots.
      for (const sensor of [{ sigmaX: 0, sigmaY: 0, mixThreshold: 0.8 }, { sigmaX: 0.25, sigmaY: 0.25, mixThreshold: 0.95, offX: 0.3, offY: -0.2 },
                            { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.95, offX: 0.3, offY: -0.2 }]) {
        const sim = (followsSpot(sensor) ? simulateFieldReference : simulateField)(grid, origin, layout, sensor);
        const g = strideFor(res, minFeatureM(layout));
        const cropMap = buildCropMap(minE, minN, ny * g, nx * g, res / g, origin[0], origin[1], layout);
        const { coverSpecies, nSpecies } = speciesChannel(layout);
        const agg = aggregate(new Array(ny * g * nx * g).fill(new Float64Array(0)), ny * g, nx * g, g, sensor.sigmaX, sensor.sigmaY, true, 0, cropMap,
          sensor.mixThreshold, sensor.offX ?? 0, sensor.offY ?? 0, coverSpecies, nSpecies);
        const fields = sim.mixed.every((v, k) => v === agg.cropMapMixed[k]) &&
          sim.proportionA.every((v, k) => Object.is(v, agg.cropMapProportionA[k])) &&
          sim.proportionBare.every((v, k) => Object.is(v, agg.cropMapProportionBare[k])) &&
          sim.proportionBySpecies.every((v, k) => Object.is(v, agg.cropMapSpecies[k]));
        if (!fields && same) detail = `${layout.pattern} at sigma ${sensor.sigmaX}`;
        same = same && fields;
      }
    }
    ok('a strip or block layout is still the fine grid\'s own aggregation, bitwise', same, detail || '4 layouts x 3 sensors');
  }
}

console.log('\nH4. one blend in the codebase: mix3 is the two-species spelling of mixN');
{
  // mix3 paints the map's mixture overlay. It now delegates to mixN, so this
  // pins the reduction against the arithmetic it replaced: same weights, same
  // rounding, same hex. Without it "provably unchanged" is only an argument.
  const hexRgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix3Old = (pA, pB, pBare, colA, colB) => {
    const [aR, aG, aB] = hexRgb(colA), [bR, bG, bB] = hexRgb(colB), [sR, sG, sB] = hexRgb(BARE.color);
    const w = pA + pB + pBare || 1;
    const c = [(pA * aR + pB * bR + pBare * sR) / w, (pA * aG + pB * bG + pBare * sG) / w, (pA * aB + pB * bB + pBare * sB) / w];
    return `#${c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  };
  let worst = '';
  const same = (() => {
    for (const colA of ['#e69f00', '#0072b2', '#999999'])
      for (const colB of ['#009e73', '#cc79a7', '#e69f00'])
        for (let a = 0; a <= 1.0001; a += 0.1)
          for (let b = 0; a + b <= 1.0001; b += 0.1) {
            const bare = Math.max(0, 1 - a - b);
            const got = mix3(a, b, bare, colA, colB), want = mix3Old(a, b, bare, colA, colB);
            if (got !== want) { worst = `${a.toFixed(1)}/${b.toFixed(1)}/${bare.toFixed(1)} ${colA}+${colB}: ${got} vs ${want}`; return false; }
          }
    return true;
  })();
  ok('mix3 through mixN is byte-identical to the blend it replaced', same, worst || 'swept 3 x 3 colours x 66 fraction splits');
  ok('mixN of one species at full cover is that species colour exactly',
    mixN([1], ['#e69f00']) === '#e69f00' && mixN([0, 1], ['#e69f00', '#0072b2']) === '#0072b2');
  ok('mixN weights four species evenly and stays inside the palette range',
    (() => {
      const c = mixN([0.25, 0.25, 0.25, 0.25], CROP_COLORS.slice(0, 4));
      return /^#[0-9a-f]{6}$/.test(c) && c !== CROP_COLORS[0];
    })());
  ok('off-trial ground darkens a pixel without being counted as a species',
    mixN([1], ['#e69f00'], 0, 0) === '#e69f00' && mixN([1], ['#e69f00'], 0, 1) !== '#e69f00');

  // Two species on the same preset must not be drawn identically.
  // The duplicate must move onto a colour NOBODY wants: filling from the first
  // merely-unused colour hands it one a later species asked for, which then
  // gets bumped in turn, and every species after it shifts by one.
  const picked = distinctColors(['#e69f00', '#e69f00', '#0072b2'], CROP_COLORS);
  ok('a duplicate moves aside without stealing a colour a later species asked for',
    picked[0] === '#e69f00' && picked[2] === '#0072b2' &&
    picked[1] !== '#e69f00' && picked[1] !== '#0072b2' &&
    new Set(picked.map(c => c.toLowerCase())).size === 3, picked.join(' '));
  ok('and the species that asked first keeps the colour, whatever its position',
    (() => {
      const p = distinctColors(['#0072b2', '#e69f00', '#0072b2', '#e69f00'], CROP_COLORS);
      return p[0] === '#0072b2' && p[1] === '#e69f00' &&
             p[2] !== '#0072b2' && p[3] !== '#e69f00' &&
             new Set(p.map(c => c.toLowerCase())).size === 4;
    })());
  ok('and leaves an already-distinct set untouched',
    distinctColors(CROP_COLORS.slice(0, 5), CROP_COLORS).join(',') === CROP_COLORS.slice(0, 5).join(','));
  ok('the palette carries one colour per species up to the eight-species cap',
    CROP_COLORS.length === 8 && new Set(CROP_COLORS).size === 8);
}

console.log('\nI. field purity: the documented 50% → 100% phase case');
{
  // 16 × 12 ten-metre pixels; 20 m column strips, i.e. two pixels per strip.
  const { grid } = buildS2Grid(AOI, { res: 10 });
  const [minE, minN] = grid.utmBounds;
  const layout = { pattern: 'col', width: 20, spacing: 0, rotationDeg: 0 };
  ok('the test field is 16 × 12 pixels', grid.cells.length === 192);

  const on = simulateField(grid, [minE, minN], layout, SHARP);
  const off = simulateField(grid, [minE + 5, minN], layout, SHARP);
  ok('strips on the lattice: every pixel is a pure single crop',
    on.purePct === 100 && on.pureA + on.pureB === on.total, `${on.pureA}A + ${on.pureB}B of ${on.total}`);
  ok('strips half a pixel off the lattice: exactly half the pixels straddle an edge',
    off.purePct === 50, `${off.purePct}%`);
  ok('aligning the phase doubles the usable pixels', on.pureA + on.pureB === 2 * (off.pureA + off.pureB));
  ok('the mean crop-A fraction is unchanged by the phase, only its packing moves',
    Math.abs(on.meanPropA - off.meanPropA) < 1e-6, `${on.meanPropA.toFixed(4)} vs ${off.meanPropA.toFixed(4)}`);
  ok('the per-pixel arrays are one entry per grid cell',
    [on.proportionA, on.proportionBare, on.mixed].every(a => a.length === grid.cells.length));

  // bestPhaseOffset must find the 5 m shift that puts the edges back on the lattice.
  const [du, dv] = bestPhaseOffset('col', 10, 20, 0, 0.8, minE + 5, minN);
  ok('the search only moves the striping axis', dv === 0 && du > 0);
  // The search now scores with the engine itself, so it can only be as precise
  // as the engine's own fine cell (2.5 m for 20 m strips at 10 m pixels): every
  // shift from 4.0 to 6.25 m scores 100% there, and the search keeps the FIRST
  // maximiser. The old tolerance, one of its private 16 sub-samples (0.625 m),
  // demanded a precision the engine cannot see; "restores 100%" below is the
  // check with teeth.
  const cell = 10 / strideFor(10, minFeatureM(layout));
  ok('it lands on the plateau the engine scores as fully aligned',
    Math.abs(du - 5) < cell, `du=${du.toFixed(4)}, engine fine cell=${cell.toFixed(3)} m`);
  ok('and applying it restores 100% purity',
    simulateField(grid, [minE + 5 + du, minN + dv], layout, SHARP).purePct === 100);
  ok('an already-aligned pattern is left effectively alone',
    simulateField(grid, [minE + bestPhaseOffset('col', 10, 20, 0, 0.8, minE, minN)[0], minN], layout, SHARP).purePct === 100);
  ok('a row pattern moves the cross-row axis instead',
    (() => { const [u, v] = bestPhaseOffset('row', 10, 20, 0, 0.8, minE, minN + 5); return u === 0 && v > 0; })());

  // Bare soil is a land cover, but it is NOT a resolvable crop pixel.
  const withGap = simulateField(grid, [minE, minN], { ...layout, spacing: 20 }, SHARP);
  ok('a bare alley produces pure bare pixels', withGap.pureBare > 0, `${withGap.pureBare} bare of ${withGap.total}`);
  ok('every pixel is still classified (nothing is mixed here)',
    withGap.pureA + withGap.pureB + withGap.pureBare === withGap.total);
  ok('but purePct counts crop pixels only, excluding bare soil',
    Math.abs(withGap.purePct - (100 * (withGap.pureA + withGap.pureB)) / withGap.total) < 1e-9 && withGap.purePct < 100,
    `${withGap.purePct.toFixed(2)}% with ${withGap.pureBare} bare`);
  ok('the bare fraction is reported per pixel and averages the alley width',
    Math.abs([...withGap.proportionBare].reduce((a, b) => a + b, 0) / withGap.total - 0.5) < 0.05);

  // The PSF is set in step 2 but consumed here, a coupling a refactor must keep.
  const blurred = simulateField(grid, [minE, minN], layout, { sigmaX: 1, sigmaY: 1, mixThreshold: 0.8 });
  ok('a blurred sensor loses the pure pixels an aligned pattern would have given',
    blurred.purePct < on.purePct, `${blurred.purePct.toFixed(1)}% vs ${on.purePct}%`);
}

console.log('\nJ. resolution');
{
  const { grid } = buildS2Grid(AOI, { res: 10 });
  const [minE, minN] = grid.utmBounds;
  const layout = { pattern: 'col', width: 25, spacing: 0, rotationDeg: 0 };

  // Same pattern, same origin, only the pixel size changes.
  const patch = gsd => simulatePatch(minE, minN, 200, gsd, minE, minN, layout, SHARP);
  const p = [50, 25, 20, 10, 5, 2.5, 1].map(patch);
  ok('a pixel twice the strip width resolves nothing', p[0].purePct === 0, `${p[0].purePct}%`);
  ok('a pixel at or below a quarter of the strip width resolves everything',
    p[4].purePct === 100 && p[5].purePct === 100 && p[6].purePct === 100,
    [p[4], p[5], p[6]].map(x => x.purePct).join(' '));
  ok('the finest resolution is far better than the coarsest', p[6].purePct - p[0].purePct === 100);
  // characterizes current behaviour, and it is correct: purity is not monotone
  // in the GSD. A 25 m pixel on a 25 m strip is perfect, a 20 m pixel on it is
  // not: divisibility beats fineness. The UI's sweep chart is meant to show this.
  ok('purity is NOT monotone in the GSD: divisibility wins',
    p[1].purePct === 100 && p[2].purePct < p[1].purePct, `25 m→${p[1].purePct}% 20 m→${p[2].purePct}%`);
  ok('the patch reports its own pixel dimensions and one value per pixel',
    p[3].nx === 20 && p[3].ny === 20 && p[3].proportionA.length === p[3].nx * p[3].ny);
  ok('shifting the pattern off the patch lattice halves purity',
    simulatePatch(minE, minN, 200, 10, minE + 5, minN, { ...layout, width: 20 }, SHARP).purePct === 50);

  // resolutionSweep runs the same engine over a 100 m window at the AOI centre.
  const gsds = [60, 30, 20, 10, 5];
  const sweep = resolutionSweep(AOI, 32631, { pattern: 'col', width: 20, spacing: 0, rotationDeg: 0 }, gsds, SHARP);
  ok('the sweep returns one point per requested GSD, tagged with it',
    sweep.length === gsds.length && sweep.every((s, i) => s.gsd === gsds[i]));
  ok('every purity is a percentage', sweep.every(s => s.purePct >= 0 && s.purePct <= 100));
  ok('pixels at or coarser than the strip width resolve nothing',
    sweep.slice(0, 3).every(s => s.purePct === 0), sweep.map(s => `${s.gsd}:${s.purePct.toFixed(1)}`).join(' '));
  ok('pixels finer than the strips do resolve them',
    sweep[4].purePct === 100 && sweep[3].purePct > 0, `10 m→${sweep[3].purePct.toFixed(1)}% 5 m→${sweep[4].purePct}%`);
  ok('the sweep is deterministic',
    JSON.stringify(resolutionSweep(AOI, 32631, { pattern: 'col', width: 20, spacing: 0, rotationDeg: 0 }, gsds, SHARP)) === JSON.stringify(sweep));
  // Unlike simulateField, the sweep counts a pure BARE pixel as resolved.
  const withGap = resolutionSweep(AOI, 32631, { pattern: 'col', width: 20, spacing: 20, rotationDeg: 0 }, [5], SHARP);
  ok('the sweep counts any unmixed pixel, bare soil included', withGap[0].purePct === 100, `${withGap[0].purePct}%`);
}

console.log('\nK. observation noise is seeded and bounded');
{
  const truth = makeTruth('double', 120, DEFAULT_PARS);
  const varPx = makeBetaSchedule(120, 2, 2, 0.02);
  const a = simulate(truth, varPx, { n: 8, seed: 42 });
  const b = simulate(truth, varPx, { n: 8, seed: 42 });
  const c = simulate(truth, varPx, { n: 8, seed: 43 });
  ok('the shape is n series of T days', a.length === 8 && a[0].length === 120);
  ok('the same seed replays exactly', a.every((r, i) => r.every((v, t) => v === b[i][t])));
  ok('a different seed gives a different draw',
    a.some((r, i) => r.some((v, t) => v !== c[i][t])));
  ok('every value stays strictly inside (0,1)', a.every(r => r.every(v => v > 0 && v < 1)));
  ok('zero variance reproduces the truth exactly',
    simulate(truth, new Float64Array(120), { n: 3, seed: 1 }).every(r => r.every((v, t) => Math.abs(v - truth[t]) < 1e-12)));
  ok('variance is capped at the binomial maximum, so nothing blows up',
    simulate(truth, new Float64Array(120).fill(1e6), { n: 4, seed: 7 }).every(r => r.every(v => v > 0 && v < 1)));
}

console.log('\nL. the exported shapefile is a real zipped shapefile');
{
  const { grid } = buildS2Grid([4.7, 50.6, 4.7005, 50.6003], { res: 10 });
  const n = grid.cells.length;
  const blob = gridToShapefileZip(grid, 's2_pixels_10m');
  ok('it is a zip Blob', blob.type === 'application/zip' && blob.size > 0, `${blob.size} bytes`);

  const buf = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(buf.buffer);
  const crcTable = (() => { const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let x = i; for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1; t[i] = x >>> 0; } return t; })();
  const crc32 = d => { let x = 0xffffffff; for (let i = 0; i < d.length; i++) x = crcTable[(x ^ d[i]) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };

  const files = new Map();
  let off = 0;
  while (off + 4 <= buf.length && dv.getUint32(off, true) === 0x04034b50) {
    const method = dv.getUint16(off + 8, true);
    const crc = dv.getUint32(off + 14, true);
    const size = dv.getUint32(off + 18, true);
    const nlen = dv.getUint16(off + 26, true), elen = dv.getUint16(off + 28, true);
    const name = String.fromCharCode(...buf.slice(off + 30, off + 30 + nlen));
    files.set(name, { method, crc, data: buf.slice(off + 30 + nlen + elen, off + 30 + nlen + elen + size) });
    off += 30 + nlen + elen + size;
  }
  // The simulation's verdict per pixel rides in the same .dbf, as extra
  // whole-number columns after the geometry ones.
  {
    const n = grid.cells.length;
    const pure = Uint8Array.from({ length: n }, (_, i) => i % 2), robust = Uint8Array.from({ length: n }, (_, i) => (i % 4 === 1 ? 1 : 0));
    const xb = new Uint8Array(await gridToShapefileZip(grid, 'x', [{ name: 'PURE', values: pure }, { name: 'ROBUST', values: robust }]).arrayBuffer());
    const xv = new DataView(xb.buffer);
    let o = 0, dbf = null;
    while (o + 4 <= xb.length && xv.getUint32(o, true) === 0x04034b50) {
      const size = xv.getUint32(o + 18, true), nl = xv.getUint16(o + 26, true), el = xv.getUint16(o + 28, true);
      if (String.fromCharCode(...xb.slice(o + 30, o + 30 + nl)) === 'x.dbf') dbf = xb.slice(o + 30 + nl + el, o + 30 + nl + el + size);
      o += 30 + nl + el + size;
    }
    const dd = new DataView(dbf.buffer, dbf.byteOffset, dbf.byteLength);
    const hdr = dd.getUint16(8, true), rec = dd.getUint16(10, true), names = [], lens = [];
    for (let f = 32; f + 32 <= hdr - 1; f += 32) { names.push(String.fromCharCode(...dbf.slice(f, f + 11)).replace(/\0.*$/, '')); lens.push(dbf[f + 16]); }
    ok('the export can carry PURE and ROBUST columns after the geometry', names.slice(-2).join(',') === 'PURE,ROBUST', names.join(' '));
    const tail = k => String.fromCharCode(...dbf.slice(hdr + k * rec + rec - 12, hdr + k * rec + rec)).replace(/ /g, '');
    ok('holding each pixel\'s own value', tail(0) === '00' && tail(1) === '11' && tail(2) === '00' && tail(3) === '10', [0, 1, 2, 3].map(tail).join(' '));
    ok('and a plain export is unchanged', dd.getUint32(4, true) === n && rec === 1 + lens.reduce((a, b) => a + b, 0));
  }
  ok('the local file headers name every sidecar the GIS needs',
    [...files.keys()].join(' ') === 's2_pixels_10m.shp s2_pixels_10m.shx s2_pixels_10m.dbf s2_pixels_10m.prj s2_pixels_10m.cpg',
    [...files.keys()].join(' '));
  ok('every member is STOREd, not deflated', [...files.values()].every(f => f.method === 0));
  ok('every stored CRC matches its bytes', [...files.values()].every(f => crc32(f.data) === f.crc));

  let cd = 0, p = off;
  while (p + 4 <= buf.length && dv.getUint32(p, true) === 0x02014b50) {
    cd++;
    p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  ok('the central directory lists all five members', cd === 5, `${cd}`);
  ok('the end-of-central-directory record closes the file',
    dv.getUint32(p, true) === 0x06054b50 && dv.getUint16(p + 10, true) === 5 &&
    dv.getUint32(p + 16, true) === off && p + 22 === buf.length);

  const shp = files.get('s2_pixels_10m.shp').data;
  const sv = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  ok('the .shp header carries file code 9994 and shape type 5 (Polygon)',
    sv.getInt32(0, false) === 9994 && sv.getInt32(28, true) === 1000 && sv.getInt32(32, true) === 5);
  ok('the declared file length in 16-bit words is the real length',
    sv.getInt32(24, false) === shp.length / 2, `${sv.getInt32(24, false)} vs ${shp.length / 2}`);
  ok('an unclipped export declares the grid\'s full snapped UTM extent',
    [0, 1, 2, 3].every(i => sv.getFloat64(36 + 8 * i, true) === grid.utmBounds[i]),
    grid.utmBounds.join(','));

  // A field-clipped export writes only the pixels inside the traced shape, so
  // the declared extent has to shrink with them. GIS software reads this header
  // for "zoom to layer", and it used to describe the whole drawn box however
  // little of it the file covered.
  const keep = grid.cells.filter(c => c.east < grid.utmBounds[0] + 20 && c.north < grid.utmBounds[1] + 20);
  const cbuf = new Uint8Array(await gridToShapefileZip({ ...grid, cells: keep }, 'clipped').arrayBuffer());
  const cdv = new DataView(cbuf.buffer);
  const cfiles = new Map();
  let coff = 0;
  while (coff + 4 <= cbuf.length && cdv.getUint32(coff, true) === 0x04034b50) {
    const size = cdv.getUint32(coff + 18, true);
    const nlen = cdv.getUint16(coff + 26, true), elen = cdv.getUint16(coff + 28, true);
    const name = String.fromCharCode(...cbuf.slice(coff + 30, coff + 30 + nlen));
    cfiles.set(name, cbuf.slice(coff + 30 + nlen + elen, coff + 30 + nlen + elen + size));
    coff += 30 + nlen + elen + size;
  }
  const cshp = cfiles.get('clipped.shp');
  const csv = new DataView(cshp.buffer, cshp.byteOffset, cshp.byteLength);
  const want = [
    Math.min(...keep.map(c => c.east)), Math.min(...keep.map(c => c.north)),
    Math.max(...keep.map(c => c.east)) + 10, Math.max(...keep.map(c => c.north)) + 10,
  ];
  ok('a clipped export declares the extent of the pixels it actually contains',
    keep.length > 0 && [0, 1, 2, 3].every(i => csv.getFloat64(36 + 8 * i, true) === want[i]),
    `${[0, 1, 2, 3].map(i => csv.getFloat64(36 + 8 * i, true)).join(',')} vs ${want.join(',')}`);
  ok('and that extent is smaller than the whole drawn box',
    want[2] - want[0] < grid.utmBounds[2] - grid.utmBounds[0],
    `${want[2] - want[0]} m wide vs the box's ${grid.utmBounds[2] - grid.utmBounds[0]} m`);
  ok('there is exactly one fixed-size record per cell',
    (shp.length / 2 - 50) / (4 + 64) === n, `${(shp.length / 2 - 50) / (4 + 64)} vs ${n}`);
  ok('record 1 is a 1-based, 64-word, single-part 5-point polygon',
    sv.getInt32(100, false) === 1 && sv.getInt32(104, false) === 64 &&
    sv.getInt32(108, true) === 5 && sv.getInt32(144, true) === 1 && sv.getInt32(148, true) === 5);
  const ring = [0, 1, 2, 3, 4].map(i => [sv.getFloat64(156 + 16 * i, true), sv.getFloat64(164 + 16 * i, true)]);
  const c0 = grid.cells[0];
  ok('its ring is the cell square, closed and wound clockwise',
    JSON.stringify(ring) === JSON.stringify([
      [c0.east, c0.north], [c0.east, c0.north + 10],
      [c0.east + 10, c0.north + 10], [c0.east + 10, c0.north], [c0.east, c0.north]]),
    JSON.stringify(ring[0]));

  const shx = files.get('s2_pixels_10m.shx').data;
  const xv = new DataView(shx.buffer, shx.byteOffset, shx.byteLength);
  ok('the .shx is a 100-byte header plus one 8-byte entry per record', shx.length === 100 + 8 * n);
  ok('its first entry points just past the .shp header, with the same record length',
    xv.getInt32(100, false) === 50 && xv.getInt32(104, false) === 64);
  ok('its offsets step by one whole record', xv.getInt32(108, false) === 50 + 4 + 64);

  const dbf = files.get('s2_pixels_10m.dbf').data;
  const bv = new DataView(dbf.buffer, dbf.byteOffset, dbf.byteLength);
  const headerSize = bv.getUint16(8, true), recSize = bv.getUint16(10, true);
  ok('the .dbf is dBASE III with one record per cell', dbf[0] === 0x03 && bv.getUint32(4, true) === n);
  ok('its length is header + n·record + EOF marker',
    dbf.length === headerSize + n * recSize + 1 && dbf[dbf.length - 1] === 0x1a);
  const fields = [];
  for (let i = 32; i < headerSize - 1; i += 32) {
    fields.push(String.fromCharCode(...dbf.slice(i, i + 11)).replace(/\0+$/, '') + ':' + String.fromCharCode(dbf[i + 11]));
  }
  ok('it carries the nine attributes the workflow needs',
    fields.join(' ') === 'COL:N ROW:N EAST:N NORTH:N ZONE:N HEMI:C EPSG:N RES_M:N MGRS_TILE:C', fields.join(' '));
  const rec0 = String.fromCharCode(...dbf.slice(headerSize, headerSize + recSize));
  ok('record 0 is undeleted and holds the first cell\'s indices and coordinates',
    rec0[0] === ' ' && rec0.includes(String(c0.col)) && rec0.includes(String(c0.row)) &&
    rec0.includes(c0.east.toFixed(2)) && rec0.includes(c0.north.toFixed(2)), `[${rec0}]`);
  ok('and its zone / hemisphere / EPSG / resolution',
    rec0.includes(' 31') && rec0.includes('N') && rec0.includes('32631') && rec0.includes('10.00'));

  const prj = String.fromCharCode(...files.get('s2_pixels_10m.prj').data);
  ok('the .prj names the grid\'s own UTM zone', prj.includes('PROJCS["WGS_1984_UTM_Zone_31N"'), prj.slice(0, 38));
  ok('with the matching central meridian and UTM constants',
    prj.includes('PARAMETER["Central_Meridian",3.0]') && prj.includes('PARAMETER["Scale_Factor",0.9996]') &&
    prj.includes('PARAMETER["False_Easting",500000.0]') && prj.includes('PARAMETER["Latitude_Of_Origin",0.0]'));
  // characterizes current behaviour; cosmetic only: every other WKT constant is
  // a hard-coded "0.0"-style literal, but the false northing is interpolated
  // from a JS number, so it renders as "0" / "10000000" with no decimal point.
  // ESRI/GDAL parse it fine, noted so a refactor does not "fix" it by accident.
  ok('the false northing is written without a decimal point',
    prj.includes('PARAMETER["False_Northing",0]'), /False_Northing",[-\d.]+/.exec(prj)?.[0]);
  ok('the .cpg declares UTF-8', String.fromCharCode(...files.get('s2_pixels_10m.cpg').data) === 'UTF-8');

  // A southern grid must get the 10 000 km false northing, or every plot is 10 000 km out.
  const sg = buildS2Grid([-58.400, -34.620, -58.3995, -34.6197], { res: 10 }).grid;
  const sbuf = new Uint8Array(await gridToShapefileZip(sg, 'south').arrayBuffer());
  const stext = String.fromCharCode(...sbuf);
  ok('a southern grid is written with the southern false northing and zone name',
    stext.includes('WGS_1984_UTM_Zone_21S') && stext.includes('PARAMETER["False_Northing",10000000]'),
    /WGS_1984_UTM_Zone_\w+/.exec(stext)?.[0] + ' ' + /False_Northing",[-\d.]+/.exec(stext)?.[0]);
}

console.log('\nH13b. a ladder rung is measured in its own placement, not the adopted one');
{
  // The comparison's two ladders are two PLACEMENTS of one trial, and the page
  // lets the user adopt either. A rung has to report the same purity whichever
  // one is adopted, or the act of choosing changes the numbers the choice was
  // made on. It failed twice, for two different reasons, and both are here.
  //
  // (1) The rung's outer box came from the FIELD, and the field is the outline
  // of whatever placement is adopted. Measuring the other placement inside it
  // cut that trial's corners off: the same rung read 10,445 trial pixels where
  // it had read 11,037.
  const sensorB = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 };
  const E0 = 500000, N0 = 4000000, epsgB = 32631;
  const planB = (plots, nSpecies, tag) => {
    const all = plots.flatMap(p => p.rings.flat());
    return { epsg: epsgB, plots, coverSpecies: Uint8Array.from(plots, p => p.species), plotIds: true, nSpecies,
      footprint: convexHull(all),
      bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))],
      minFeature: 1, sig: `h13b-${tag}` };
  };
  const UNCLIPPED = [-Infinity, -Infinity, Infinity, Infinity];
  // The other placement's own box, snapped, with no room to spare: this is what
  // the field's envelope amounts to once the aligned placement has been adopted.
  const boxOf = (plan, r) => {
    const [a, b, c, d] = plan.bbox;
    return [Math.floor(a / r) * r, Math.floor(b / r) * r, Math.ceil(c / r) * r, Math.ceil(d / r) * r];
  };
  const tilted = planB(Array.from({ length: 24 }, (_, i) => {
    const t = 11.6 * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
    const X = (i % 6) * 12, Y = ((i / 6) | 0) * 9;
    const ring = [[0, 0], [10, 0], [10, 7], [0, 7]].map(([dx, dy]) =>
      [E0 + (X + dx) * cs - (Y + dy) * sn, N0 + (X + dx) * sn + (Y + dy) * cs]);
    ring.push(ring[0]);
    return { rings: [ring], species: i % 4 };
  }), 4, 'tilted');
  const straight = rotateImportedPlan(tilted, -11.6);

  const moved = [];
  for (const r of [1, 2, 3]) {
    // What the page measures now: the trial's own widened box, clamped by
    // nothing, so the same rung answers the same whichever placement is adopted.
    const own = importedTrialExtent(tilted, r, sensorB, UNCLIPPED);
    const [a, b, c, d] = tilted.bbox;
    ok(`at ${r} m the tilted trial is measured over its OWN box, not a field's`,
      own[0] <= Math.floor(a / r) * r && own[1] <= Math.floor(b / r) * r &&
      own[2] >= Math.ceil(c / r) * r && own[3] >= Math.ceil(d / r) * r, own.join());
    // What it used to do once the aligned placement had been adopted: the field
    // was that placement's outline, and the tilted trial was measured inside it.
    const clipped = importedTrialExtent(tilted, r, sensorB, boxOf(straight, r));
    ok(`... and measuring it inside the ALIGNED hull really would cut it, at ${r} m`,
      clipped.join() !== own.join(), `${clipped.join()} vs ${own.join()}`);
    moved.push([r, purePixels(tilted, r, sensorB, clipped), purePixels(tilted, r, sensorB, own)]);
  }
  // Not "always lower": a smaller window drops edge pixels, and at a coarse size
  // where the trial is barely a pixel per plot that can go either way. The point
  // is that the number MOVES, which is what a click must never do to it.
  ok('and a rung\'s purity really does move when it is measured in the wrong hull',
    moved.some(([, cut, full]) => cut !== full),
    moved.map(([r, cut, full]) => `${r} m: ${cut} vs ${full}`).join(', '));

  // (2) The comparison rung re-stakes at every size, and that must not depend on
  // where the design happens to sit: staking the aligned plan is a function of
  // the plan and the pixel size, nothing else.
  const a1 = stakeOnGrid(straight, 2, sensorB, importedTrialExtent(straight, 2, sensorB, UNCLIPPED));
  const a2 = stakeOnGrid(straight, 2, sensorB, importedTrialExtent(straight, 2, sensorB, UNCLIPPED));
  ok('staking the aligned placement is reproducible, so its ladder cannot drift',
    a1.shift.join() === a2.shift.join() &&
    purePixels(a1.plan, 2, sensorB, importedTrialExtent(a1.plan, 2, sensorB, UNCLIPPED)) ===
    purePixels(a2.plan, 2, sensorB, importedTrialExtent(a2.plan, 2, sensorB, UNCLIPPED)),
    `shift ${a1.shift.join()}`);
}

console.log('\nH15. the PCA samples the WHOLE field, in the order its cells come in');
{
  // The PCA used to clip to a central square of about 2,500 cells and call it
  // representative. On a 25 m plot trial at 0.5 m that square is 25 m across:
  // one or two plots, so the chart showed whichever species sat in the middle.
  // It strides the whole field instead. Two things have to hold: the sample
  // reaches everywhere, and its order is the order buildS2Grid emits cells in,
  // or every point on the chart carries a neighbour's season.
  const AOI15 = [4.7000, 50.6000, 4.7030, 50.6014];
  const whole = buildS2Grid(AOI15, { res: 1, zone: 31, south: false, maxCells: 1e7 });
  const strided = buildS2Grid(AOI15, { res: 1, zone: 31, south: false, stride: 6, maxCells: 1e7 });
  ok('a strided grid covers the same ground as the whole one',
    strided.utmBounds.join() === whole.utmBounds.join(), strided.utmBounds.join());
  ok('... with about 1 cell in stride squared', 
    Math.abs(strided.grid.cells.length - whole.cellCount / 36) / (whole.cellCount / 36) < 0.25,
    `${strided.grid.cells.length} of ${whole.cellCount}`);
  ok('... and it reaches the far corners, which a central window never does',
    (() => {
      const c = strided.grid.cells, w = whole.grid.cells;
      const ext = a => [Math.min(...a.map(x => x.east)), Math.min(...a.map(x => x.north)),
                        Math.max(...a.map(x => x.east)), Math.max(...a.map(x => x.north))];
      const [e0, n0, e1, n1] = ext(c), [E0w, N0w, E1w, N1w] = ext(w);
      // within one stride of the whole grid's own extent on every side
      return e0 - E0w < 6 && n0 - N0w < 6 && E1w - e1 < 6 && N1w - n1 < 6;
    })());
  ok('the cells stay on the real lattice, so a sampled pixel is a true pixel',
    strided.grid.cells.every(c => c.col === Math.round(c.east / 1) && c.row === Math.round(c.north / 1)));
  ok('and the grid says how it was sampled', strided.grid.stride === 6 && (whole.grid.stride ?? 1) === 1);

  // The ORDER. strideFieldSim keeps pixels of a whole-rectangle simulation, and
  // the cells must line up with it one for one: this is the assertion that
  // fails if either loop is ever rewritten on its own.
  const design15 = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 2, seed: 1 };
  const base15 = aoiUtmOrigin(AOI15, 32631);
  const plan15 = buildBlockPlan(design15, blockPlacement(whole.utmBounds, base15, 0, 1, true));
  const layout15 = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan15 };
  const sensor15 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 };
  const simWhole = simulateField(whole.grid, base15, layout15, sensor15);
  const [bE0, bN0, bE1, bN1] = whole.utmBounds;
  const nx15 = Math.round((bE1 - bE0) / 1), ny15 = Math.round((bN1 - bN0) / 1);
  const sampled = strideFieldSim(simWhole, nx15, ny15, 6, layout15);
  ok('the sample has one value per cell of the strided grid',
    sampled.mixed.length === strided.grid.cells.length,
    `${sampled.mixed.length} values, ${strided.grid.cells.length} cells`);
  ok('and value k really is the pixel cell k stands on',
    strided.grid.cells.every((cell, k) => {
      const i = Math.round((cell.east - bE0) / 1), j = Math.round((cell.north - bN0) / 1);
      return simWhole.mixed[j * nx15 + i] === sampled.mixed[k];
    }));
  ok('a stride of 1 is the simulation itself, untouched',
    strideFieldSim(simWhole, nx15, ny15, 1, layout15) === simWhole);
}

console.log('\nH16. what the purity is worth when the imagery is not where it says');
{
  // Every other number here assumes a perfectly georeferenced product. Real
  // ones are off by a few metres, which at these pixel sizes is a large part of
  // one pixel, and the design cannot be moved to compensate because nobody
  // knows the offset when the trial is planted.
  const E16 = 600000, N16 = 5600000, W16 = 200;
  const design16 = { nSpecies: 4, nBlocks: 4, plotLength: 20, plotWidth: 12, plotAlley: 1.5, blockAlley: 1.5, blocksPerRow: 2, seed: 3 };
  const sensor16 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 };
  const at = (r) => {
    const box = [E16, N16, E16 + W16, N16 + W16];
    const plan = buildBlockPlan(design16, blockPlacement(box, [E16, N16], 0, r, true));
    return { grid: { res: r, utmBounds: box }, layout: { pattern: 'block', width: 3, spacing: 0, rotationDeg: 0, block: plan } };
  };

  // The offsets sampled. Purity is periodic in the offset with the pixel size,
  // so half a pixel already reaches every distinct case and a bigger figure
  // must not cost more samples or claim a different answer.
  ok('no uncertainty means no sweep', shiftSamples(0, 10, 4).length === 1);
  ok('the window is clamped at half a pixel, since past that the phases repeat',
    shiftSamples(50, 10, 4).length === shiftSamples(5, 10, 4).length &&
    Math.max(...shiftSamples(50, 10, 4).map(([x]) => Math.abs(x))) <= 5 + 1e-9);
  ok('at half a pixel or more the whole unit cell is sampled, corners included',
    shiftSamples(5, 10, 4).length === 17 && shiftSamples(50, 10, 4).length === 17);
  // Zero belongs in the set: the imagery MAY land where it says, and without it
  // an even grid never samples its own centre, so the range could exclude the
  // nominal purity printed right above it (seen on a real trial: "50%" over
  // "52% to 57%").
  ok('and zero is always among the offsets, exactly once',
    [0.4, 1.5, 5, 50].every(d => shiftSamples(d, 10, 4).filter(([x, y]) => x === 0 && y === 0).length === 1));
  // Below half a pixel the reachable offsets are a DISC. Sampling the square
  // around it would report a spread from offsets that cannot occur.
  ok('below it, every sample sits inside the uncertainty it was asked for',
    shiftSamples(1.5, 10, 4).every(([x, y]) => Math.hypot(x, y) <= 1.5 + 1e-9) &&
    shiftSamples(1.5, 10, 4).length < 17);

  const { grid, layout } = at(2);
  const g = geolocationSpread(grid, [E16, N16], layout, sensor16, 5, 4);
  ok('a real design has a purity RANGE, not a figure',
    g && g.worst < g.median && g.median < g.best && g.spread > 1,
    g && `${g.worst.toFixed(1)}% to ${g.best.toFixed(1)}%, spread ${g.spread.toFixed(1)} pts over ${g.samples} offsets`);
  // In the SAME currency as the range, which is the page's headline share:
  // pure pixels over the crop the design plants. Compared against purePct, over
  // trial pixels, this read a nominal outside its own range for no reason but
  // the units, which is the mistake the purity tab shipped.
  ok('the nominal purity is inside its own range',
    (() => {
      const sim = simulateField(grid, [E16, N16], layout, sensor16);
      const st = coverStats({ mixed: sim.mixed, coverSpecies: speciesChannel(layout).coverSpecies,
                             nSpecies: sim.nSpecies, offTrial: sim.proportionOffTrial });
      const planted = plantedAreaPx(layout, grid.res);
      const nominal = (100 * st.pureCrop) / planted;
      return nominal >= g.worst - 1e-9 && nominal <= g.best + 1e-9;
    })());
  ok('past half a pixel it says so, because a bigger number changes nothing',
    geolocationSpread(grid, [E16, N16], layout, sensor16, 5, 4).anyPhase === true &&
    geolocationSpread(grid, [E16, N16], layout, sensor16, 0.2, 4).anyPhase === false);
  const wide = geolocationSpread(grid, [E16, N16], layout, sensor16, 50, 4);
  ok('and 50 m of uncertainty reports the same range as 5 m, at 2 m pixels',
    Math.abs(wide.best - g.best) < 1e-9 && Math.abs(wide.worst - g.worst) < 1e-9,
    `${wide.worst.toFixed(1)}-${wide.best.toFixed(1)} vs ${g.worst.toFixed(1)}-${g.best.toFixed(1)}`);
  ok('a tighter uncertainty cannot report a WIDER range than a looser one',
    geolocationSpread(grid, [E16, N16], layout, sensor16, 0.3, 4).spread <= g.spread + 1e-9);

  // The method itself. Each sample MOVES THE TRIAL under a fixed lattice, which
  // is the same relative displacement as the imagery landing elsewhere. The two
  // checks below are a pair: the first pins that this design is one where
  // offsetting the PSF instead happens to agree, which is why the old
  // implementation survived; the second pins a design where it does NOT, which
  // is why it had to go.
  const noSnap = (r) => {
    const box = [E16, N16, E16 + W16, N16 + W16];
    const plan = buildBlockPlan(design16, blockPlacement(box, [E16, N16], 0, r, false));
    return { box, layout: { pattern: 'block', width: 3, spacing: 0, rotationDeg: 0, block: plan } };
  };
  const purity16 = (r, off, originShift) => {
    const { box, layout: L } = noSnap(r);
    const sim = simulateField({ res: r, utmBounds: box }, [E16 + originShift, N16], L,
      { ...sensor16, offX: off / r, offY: 0 });
    return coverStats({ mixed: sim.mixed, coverSpecies: speciesChannel(L).coverSpecies,
                        nSpecies: sim.nSpecies, offTrial: sim.proportionOffTrial }).purePct;
  };
  let worstGap = 0;
  for (const m of [0, 0.5, 1, 1.5, 2, 3]) worstGap = Math.max(worstGap, Math.abs(purity16(2, m, 0) - purity16(2, 0, -m)));
  ok('on THIS design the blur centre and the trial happen to agree',
    worstGap < 0.5, `worst disagreement ${worstGap.toFixed(3)} points`);

  /**
   * And on one where they do not, which is the whole reason the sampler moves
   * the trial rather than the kernel. Same window, same plan, no snapping: only
   * the sub-pixel phase differs, and the two methods part company by a tenth of
   * the pure pixels. WHOLE pixels are excluded because the two agree exactly
   * there, a whole-pixel shift being a relabelling of the same configuration,
   * and that is what made the disagreement easy to miss: check it only on round
   * offsets and the methods look interchangeable.
   *
   * That is the REPO ENGINE, whose blur is read at whole pixels and so cannot
   * be moved by part of one (simulateFieldReference, kept for a sharp sensor).
   * Under the note's model the blur is a spot on the ground: moving it by a
   * third of a pixel and moving the trial the other way are one and the same
   * displacement, and the engine the page reads a blur with gives one count.
   */
  {
    const res = 3, D = { nSpecies: 5, nBlocks: 4, plotLength: 20, plotWidth: 40, plotAlley: 5, blockAlley: 5, blocksPerRow: 4, seed: 3 };
    const [q0, r0, q1, r1] = utmEnvelope([1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308], 32631);
    const org = aoiUtmOrigin([1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308], 32631);
    const box = [Math.floor(q0 / res) * res, Math.floor(r0 / res) * res, Math.ceil(q1 / res) * res, Math.ceil(r1 / res) * res];
    const plan = buildBlockPlan(D, blockPlacement(box, org, 0, res, false));
    const L = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
    const sen = off => ({ sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9, offX: off, offY: 0 });
    const pureAt = (off, shift, run = simulateFieldReference) => {
      const sim = run({ res, utmBounds: box }, [org[0] + shift, org[1]], L, sen(off));
      return coverStats({ mixed: sim.mixed, coverSpecies: speciesChannel(L).coverSpecies,
                          nSpecies: sim.nSpecies, offTrial: sim.proportionOffTrial }).pureCrop;
    };
    let gap = 0, ref = 0, gapSpot = 0, refSpot = 0;
    for (const px of [0.1, 0.25, 0.75]) {
      gap = Math.max(gap, Math.abs(pureAt(px, 0) - pureAt(0, -px * res)));
      ref = Math.max(ref, pureAt(0, -px * res));
      gapSpot = Math.max(gapSpot, Math.abs(pureAt(px, 0, simulateField) - pureAt(0, -px * res, simulateField)));
      refSpot = Math.max(refSpot, pureAt(0, -px * res, simulateField));
    }
    ok('but on another they part company by about a tenth of the pure pixels, in the repo engine',
      gap > 0.05 * ref, `${gap} pure pixels of about ${ref}`);
    ok('while agreeing exactly at WHOLE pixels, which is what hid it',
      [0, 1, 2].every(px => pureAt(px, 0) === pureAt(0, -px * res)));
    ok('under the note\'s spot they are one displacement: the same count at every part of a pixel',
      gapSpot === 0 && refSpot > 500, `${gapSpot} pure pixels apart, of about ${refSpot}`);
  }
}

console.log('\nH14. the two rules the resolution ladder is built on');
{
  // ladderKey and rungCellOrigin (ladder-rung.ts) were both inside a React hook,
  // where nothing could reach them, and both had already been wrong once: the
  // ladder rebuilt itself on every thumbnail click, and a second copy of the
  // pixel-origin formula could hand a pixel's season to its neighbour.
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 8, plotWidth: 2, plotAlley: 0.5, blockAlley: 1.5, blocksPerRow: 1, seed: 1 };
  const bounds = [600000, 5600000, 600300, 5600300], base = [600000, 5600000];
  // Angle 0: that is when a block plan is SNAPPED to the pixel lattice, so its
  // corner really does follow the pixel size (a turned trial is not snapped).
  const layoutAt = (r, d = design) => ({
    pattern: 'block', width: 3, spacing: 0, rotationDeg: 0,
    block: buildBlockPlan(d, blockPlacement(bounds, base, 0, r, true)),
  });
  const keys = RES_LADDER.map(r => ladderKey(layoutAt(r)));
  ok('one ladder key across every rung, so finished rungs survive a thumbnail click',
    new Set(keys).size === 1, `${new Set(keys).size} distinct`);
  const corners = new Set(RES_LADDER.map(r => `${layoutAt(r).block.u0},${layoutAt(r).block.v0}`));
  ok('and the key is not constant by accident: each rung snaps the plan to its own lattice',
    corners.size > 1, `${corners.size} distinct corners`);
  let allMove = true, missed = '';
  for (const k of Object.keys(design)) {
    const moved = { ...design, [k]: design[k] + 1 };
    if (ladderKey(layoutAt(2, moved)) === ladderKey(layoutAt(2))) { allMove = false; missed += ' ' + k; }
  }
  ok('every field of the design moves the key, so no rung is reused for a different trial', allMove, missed);
  ok('the strip angle moves it too', ladderKey({ ...layoutAt(2), rotationDeg: 12 }) !== ladderKey(layoutAt(2)));
  ok('a layout with no block plan keys on its own fields',
    ladderKey({ pattern: 'row', width: 3, spacing: 0, rotationDeg: 0 }) !==
    ladderKey({ pattern: 'row', width: 4, spacing: 0, rotationDeg: 0 }));

  // Row by row from the SOUTH, west to east: the order simulateField fills.
  ok('rung cell 0 is the south-west corner', String(rungCellOrigin(0, 10, 100, 200, 2)) === '100,200');
  ok('rung cell 9 is the east end of the first row', String(rungCellOrigin(9, 10, 100, 200, 2)) === '118,200');
  ok('rung cell 10 starts the row above', String(rungCellOrigin(10, 10, 100, 200, 2)) === '100,202');
  // and it is the formula H11 already pins the simulation against
  const r = 2, nx = 7;
  ok('it is the formula the rest of the ladder reads pixel identities with',
    Array.from({ length: nx * 3 }, (_, k) => String(rungCellOrigin(k, nx, 100, 200, r)))
      .every((v, k) => v === `${100 + (k % nx) * r},${200 + Math.floor(k / nx) * r}`));
}


console.log('\nH18. an aligned block trial is STAKED on its best phase, not corner-snapped');
{
  /**
   * blockPlacement's corner snap is one arbitrary phase. It is a good one only
   * where plot and alley are whole pixels, and where they are not it landed at
   * the 13th percentile of the available phases, which made "turned onto the
   * pixel grid" report WORSE than the same trial left at an angle. stakeBlockPlan
   * searches instead. The corner snap is one of its candidates, so it can never
   * do worse than the thing it replaced.
   */
  const AOI18 = [1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308];
  const base18 = aoiUtmOrigin(AOI18, 32631);
  const [q0, r0, q1, r1] = utmEnvelope(AOI18, 32631);
  const D18 = { nSpecies: 5, nBlocks: 4, plotLength: 40, plotWidth: 40, plotAlley: 5, blockAlley: 5, blocksPerRow: 4, seed: 3 };
  const SEN18 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.95, offX: 0, offY: 0 };
  const pureAt = (rot, staked, res) => {
    const w = [Math.floor(q0 / res) * res, Math.floor(r0 / res) * res, Math.ceil(q1 / res) * res, Math.ceil(r1 / res) * res];
    const place = blockPlacement(w, base18, rot, res, true);
    const plan = staked ? stakeBlockPlan(D18, place, base18, rot, res, SEN18, w).plan : buildBlockPlan(D18, place);
    return simulateField({ res, utmBounds: w }, base18,
      { pattern: 'block', width: 2, spacing: 0, rotationDeg: rot, block: plan }, SEN18).pureCrop;
  };
  const LAD18 = [2, 3, 4, 5, 6, 8, 10];

  // (1) Never worse than the corner snap it replaced, at any size.
  const snapped = LAD18.map(r => pureAt(0, false, r));
  const staked = LAD18.map(r => pureAt(0, true, r));
  ok('staking is never worse than the corner snap',
    staked.every((v, i) => v >= snapped[i]),
    LAD18.map((r, i) => `${r}m:${snapped[i]}->${staked[i]}`).join(' '));
  ok('and is strictly better where plot and alley are NOT whole pixels',
    staked[LAD18.indexOf(6)] > snapped[LAD18.indexOf(6)] && staked[LAD18.indexOf(8)] > snapped[LAD18.indexOf(8)],
    `6 m ${snapped[LAD18.indexOf(6)]}->${staked[LAD18.indexOf(6)]}, 8 m ${snapped[LAD18.indexOf(8)]}->${staked[LAD18.indexOf(8)]}`);

  // (2) The defect this fixes: aligning onto the pixel grid must never report
  // worse than leaving the trial at an angle. That is the contradiction the
  // user saw, and it is the invariant worth pinning.
  const own = LAD18.map(r => pureAt(10, false, r));
  ok('aligned beat by the same trial left at 10 degrees: BEFORE the fix',
    snapped.some((v, i) => v < own[i]),
    LAD18.map((r, i) => `${r}m ${snapped[i]} vs ${own[i]}`).filter((_, i) => snapped[i] < own[i]).join(', '));
  ok('and never after it',
    staked.every((v, i) => v >= own[i]),
    LAD18.map((r, i) => `${r}m:${staked[i]}/${own[i]}`).join(' '));

  // (3) There is no phase to choose at an angle where plot edges cannot be
  // parallel to pixel edges, and the search must say so rather than pretend.
  {
    const res = 6, w = [Math.floor(q0 / res) * res, Math.floor(r0 / res) * res, Math.ceil(q1 / res) * res, Math.ceil(r1 / res) * res];
    const at10 = stakeBlockPlan(D18, blockPlacement(w, base18, 10, res, true), base18, 10, res, SEN18, w);
    ok('a rotated trial is not staked, and is returned untouched',
      at10.staked === false && at10.offset[0] === 0 && at10.offset[1] === 0);
  }
}

console.log('\nH19. a strip planting is phased for the BLURRED sensor, not a sharp one');
{
  /**
   * searchPhaseOffset maximised sharp coverage, which peaks with strip edges on
   * pixel edges. Under a blur that is the WORST phase: an edge between two
   * pixels contaminates both. On 3 m strips at 2 m pixels it chose the bottom of
   * the range at three rungs in four, and turning the trial onto the pixel rows
   * then reported worse than leaving it at 10 degrees.
   */
  const AOI19 = [1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308];
  const base19 = aoiUtmOrigin(AOI19, 32631);
  const [c0, d0, c1, d1] = utmEnvelope(AOI19, 32631);
  const W19 = 3, PAT19 = 'strip-row-2';
  const S19 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9, offX: 0, offY: 0 };
  const pure19 = (res, rot, du, dv, sen = S19) => {
    const w = [Math.floor(c0 / res) * res, Math.floor(d0 / res) * res, Math.ceil(c1 / res) * res, Math.ceil(d1 / res) * res];
    const t = rot * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const L = { pattern: PAT19, width: W19, spacing: 0, rotationDeg: rot };
    const sim = simulateField({ res, utmBounds: w }, [base19[0] + du * c - dv * s, base19[1] + du * s + dv * c], L, sen);
    return coverStats({ mixed: sim.mixed, coverSpecies: speciesChannel(L).coverSpecies, nSpecies: sim.nSpecies,
                        offTrial: sim.proportionOffTrial }).pureCrop;
  };

  // (1) The trap itself, pinned: the sharp optimum IS the blurred worst here.
  {
    const res = 2, sharp = { ...S19, sigmaX: 0, sigmaY: 0 };
    const at = f => [pure19(res, 0, 0, f * res, sharp), pure19(res, 0, 0, f * res)];
    const [s0, b0] = at(0), [sHalf, bHalf] = at(0.5);
    ok('a sharp sensor prefers strip edges mid-pixel here', sHalf > s0, `${sHalf} vs ${s0}`);
    ok('while the blurred sensor gets HALF as many pure pixels there', bHalf < 0.6 * b0, `${bHalf} vs ${b0}`);
  }

  // (2) With the sensor passed, the search lands on the best blurred phase.
  for (const res of [1, 2]) {
    const [du, dv] = bestPhaseOffset(PAT19, res, W19, 0, 0.9, base19[0], base19[1], S19);
    const chosen = pure19(res, 0, du, dv);
    // Counted over whole periods of the pattern (6 m, and a whole number of
    // pixels at both sizes): a phase a whole pixel further is the same picture
    // one pixel along, and over a window of any other height it would win or
    // lose a row by where the window happens to end.
    const whole = (dvv) => {
      const w = [Math.floor(c0 / res) * res, Math.floor(d0 / res) * res, Math.ceil(c1 / res) * res, Math.ceil(d1 / res) * res];
      const rows = Math.floor(Math.round((w[3] - w[1]) / res) / 6) * 6;
      const L = { pattern: PAT19, width: W19, spacing: 0, rotationDeg: 0 };
      const sim = simulateField({ res, utmBounds: [w[0], w[1], w[2], w[1] + rows * res] }, [base19[0] + du, base19[1] + dvv], L, S19);
      return sim.pureCrop;
    };
    let best = 0;
    for (let i = 0; i < 48; i++) best = Math.max(best, whole((i / 48) * 2 * W19));
    ok(`at ${res} m the chosen phase is the best one available`, whole(dv) === best && best > 0, `${whole(dv)} of a best ${best}`);
    // (3) The contradiction this fixes: aligned must not lose to 10 degrees.
    const ten = pure19(res, 10, du, dv);
    ok(`and turned onto the pixel rows it beats the same trial at 10 degrees`, chosen > ten, `${chosen} vs ${ten}`);
  }

  // (4) The search covers a "-2" pattern's full period, two strips, not one.
  {
    const res = 2;
    const [, dv] = bestPhaseOffset(PAT19, res, W19, 0, 0.9, base19[0], base19[1], S19);
    ok('a -2 pattern is searched over two strips', dv >= 0 && dv < 2 * W19, `dv=${dv.toFixed(3)}`);
  }

  // (5) Without a sensor it is still the sharp search, so older callers keep
  // their meaning: this is what the four legacy checks in section C rely on.
  {
    const res = 2;
    const withNone = bestPhaseOffset(PAT19, res, W19, 0, 0.9, base19[0] + 0.01, base19[1]);
    const withSharp = bestPhaseOffset(PAT19, res, W19, 0, 0.9, base19[0] + 0.01, base19[1],
      { sigmaX: 0, sigmaY: 0, mixThreshold: 0.9, offX: 0, offY: 0 });
    ok('no sensor means a sharp sensor at the given threshold', withNone.join() === withSharp.join());
  }
}

console.log('\nH20. the ladder geolocation range, in the units of the share it qualifies');
{
  // (1) The one share rule every printed purity goes through.
  const a = plantedShare(500, 1900, 2000);   // the window holds the trial: the design's area
  const b = plantedShare(500, 1000, 2000);   // a sample holds half of it: the crop in view
  const c = plantedShare(0, 0.4, 0.4);       // less than one pixel of crop at all
  ok('a window holding the trial is divided by the design\'s planted area', a.planted === 2000 && a.pct === 25);
  ok('a sampled window is divided by the crop it can see', b.planted === 1000 && b.pct === 50);
  ok('under one pixel of crop there is no share, not 0%', c.pct === null);
  ok('and a share cannot pass 100%', plantedShare(3000, 2000, 2000).pct === 100);

  // (2) The range method the ladder uses, on a strip and a block design.
  const AOI20 = [1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308];
  const base20 = aoiUtmOrigin(AOI20, 32631);
  const [g0, h0, g1, h1] = utmEnvelope(AOI20, 32631);
  const S20 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 };
  const setup = (kind, res) => {
    const w = [Math.floor(g0 / res) * res, Math.floor(h0 / res) * res, Math.ceil(g1 / res) * res, Math.ceil(h1 / res) * res];
    if (kind === 'strip') {
      const [du, dv] = bestPhaseOffset('strip-row-2', res, 3, 0, 0.9, base20[0], base20[1], S20);
      return { w, layout: { pattern: 'strip-row-2', width: 3, spacing: 0, rotationDeg: 0 }, org: [base20[0] + du, base20[1] + dv] };
    }
    const D = { nSpecies: 5, nBlocks: 4, plotLength: 20, plotWidth: 40, plotAlley: 5, blockAlley: 5, blocksPerRow: 4, seed: 3 };
    return { w, layout: { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0,
      block: stakeBlockPlan(D, blockPlacement(w, base20, 0, res, true), base20, 0, res, S20, w).plan }, org: base20 };
  };
  const shareOf = (w, lay, org, res) => {
    const sim = simulateField({ res, utmBounds: w }, org, lay, S20);
    const st = coverStats({ mixed: sim.mixed, coverSpecies: speciesChannel(lay).coverSpecies, nSpecies: sim.nSpecies, offTrial: sim.proportionOffTrial });
    return plantedShare(st.pureCrop, plantedPixels({ species: sim.proportionBySpecies, offTrial: sim.proportionOffTrial,
      nSpecies: sim.nSpecies, count: sim.mixed.length }), plantedAreaPx(lay, res)).pct;
  };
  const rangeOf = (kind, res, geoErr, n) => {
    const { w, layout, org } = setup(kind, res);
    const v = shiftSamples(geoErr, res, n).map(([dx, dy]) => shareOf(w, layout, [org[0] - dx, org[1] - dy], res));
    return { lo: Math.min(...v), hi: Math.max(...v), nominal: shareOf(w, layout, org, res) };
  };
  for (const kind of ['strip', 'block']) {
    const r2 = rangeOf(kind, 2, 5, 2), r4 = rangeOf(kind, 2, 5, 4);
    ok(`${kind}: the printed share sits inside its own range`, r2.nominal >= r2.lo - 1e-9 && r2.nominal <= r2.hi + 1e-9,
      `${r2.nominal.toFixed(1)}% in ${r2.lo.toFixed(1)}-${r2.hi.toFixed(1)}%`);
    // Five samples and seventeen agree on the top of the range, which is the
    // position the trial was staked at, and on the bottom to within three points.
    // They used to agree exactly, and that was the repo engine's fine grid: its
    // count could only change at a few places within a pixel, and both samplings
    // saw them all. Under the note's spot the count changes wherever a pixel
    // crosses the threshold, and no handful of samples is promised the lowest.
    ok(`${kind}: five samples find the top of the range seventeen do, and its bottom within three points`,
      Math.abs(r2.hi - r4.hi) < 1e-3 && Math.abs(r2.lo - r4.lo) < 3,
      `${r2.lo.toFixed(1)}-${r2.hi.toFixed(1)} vs ${r4.lo.toFixed(1)}-${r4.hi.toFixed(1)}`);
  }
  // (3) It is the fragility the aligned figure hides. The best phase of a
  // narrow strip design is a knife edge, and a metre of error loses half of it.
  const s1 = rangeOf('strip', 2, 1, 2);
  ok('an aligned strip trial\'s best case halves within a metre of error',
    s1.hi > 60 && s1.lo < 0.6 * s1.hi, `${s1.lo.toFixed(0)}-${s1.hi.toFixed(0)}%`);
}

console.log('\nH21. a trial angle may be negative, and negative is not aligned');
{
  // A grid of plots repeats every 90 degrees and the angle can run either side
  // of the pixel rows. Written out by hand as Math.min(angle, 90 - angle) < tol,
  // the test reads -3.6 as -3.6, below any tolerance, so a trial 3.6 degrees
  // anticlockwise called itself already aligned and switched the "vs aligned"
  // comparison off. Three copies of that expression were live.
  const oldForm = (a, tol) => Math.min(a, 90 - a) < tol;
  ok('a negative angle is NOT aligned', alignedWithin(-3.6, 0.05) === false);
  ok('and the hand-written form said it was, which is the bug', oldForm(-3.6, 0.05) === true);
  ok('while the two agree on every positive angle',
    [0, 0.01, 3.6, 45, 86.4, 89.99, 90].every(a => alignedWithin(a, 0.05) === oldForm(a, 0.05)));

  // The axes themselves, from either side and past a full turn.
  for (const a of [0, 90, -90, 180, -180, 270]) ok(`${a} degrees is on a pixel axis`, alignedWithin(a, 0.05) === true);
  for (const a of [-3.6, 3.6, -45, 45, -86.4, 86.4, 93.6]) ok(`${a} degrees is not`, alignedWithin(a, 0.05) === false);

  // The engine's own snap test must agree: a negative angle is snappable only
  // on an axis, or an off-axis trial would be staked as if it were aligned.
  const snapOf = rot => blockPlacement([0, 0, 100, 100], [0, 0], rot, 10, true).snap;
  ok('blockPlacement snaps on a negative axis angle', snapOf(-90) === 10 && snapOf(0) === 10);
  ok('and refuses to snap a negative off-axis angle', snapOf(-3.6) === 0 && snapOf(3.6) === 0);
}

console.log('\nH17. the purity pair: pure pixels, over the crop area actually planted');
{
  const AOI17 = [1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308];
  const base17 = aoiUtmOrigin(AOI17, 32631);
  const [a0, b0, a1, b1] = utmEnvelope(AOI17, 32631);
  const SEN17 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9, offX: 0, offY: 0 };
  const boxOf = res => [Math.floor(a0 / res) * res, Math.floor(b0 / res) * res, Math.ceil(a1 / res) * res, Math.ceil(b1 / res) * res];
  const run = (D, res, rot, stake) => {
    const w = boxOf(res), place = blockPlacement(w, base17, rot, res, true);
    const plan = stake ? stakeBlockPlan(D, place, base17, rot, res, SEN17, w).plan : buildBlockPlan(D, place);
    const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: rot, block: plan };
    const sim = simulateField({ res, utmBounds: w }, base17, layout, SEN17);
    const st = coverStats({ mixed: sim.mixed, coverSpecies: speciesChannel(layout).coverSpecies, nSpecies: sim.nSpecies, offTrial: sim.proportionOffTrial });
    return { e: pureEfficiency(sim, plantedAreaPx(layout, res)), plantCount: st.pureCrop + st.mixedCount, sim, layout };
  };
  const WIDE = { nSpecies: 5, nBlocks: 4, plotLength: 40, plotWidth: 40, plotAlley: 5, blockAlley: 5, blocksPerRow: 4, seed: 3 };
  const BAD = { nSpecies: 5, nBlocks: 4, plotLength: 30, plotWidth: 30, plotAlley: 10, blockAlley: 10, blocksPerRow: 4, seed: 3 };

  // (1) THE DENOMINATOR IS PLANTED AREA, not the count of pixels that happen to
  // have crop in them. That count moves whenever the trial moves, so it absorbs
  // exactly the improvement the reader is looking for. This is what fails if
  // anyone swaps it back.
  {
    const own = run(WIDE, 4, 10, false), ali = run(WIDE, 4, 0, true);
    const gain = ali.e.pure / own.e.pure - 1;
    ok('a better placement really does win pure pixels here', gain > 0.02, `+${(100 * gain).toFixed(1)}%`);
    ok('the planted denominator is IDENTICAL for the two placements',
      ali.e.planted === own.e.planted,
      `${own.e.planted.toFixed(1)} vs ${ali.e.planted.toFixed(1)}`);
    ok('while the plant-pixel COUNT moves an order of magnitude more',
      Math.abs(ali.plantCount / own.plantCount - 1) > 3 * Math.abs(ali.e.planted / own.e.planted - 1),
      `planted ${(100 * Math.abs(ali.e.planted / own.e.planted - 1)).toFixed(2)}% vs plant count ${(100 * Math.abs(ali.plantCount / own.plantCount - 1)).toFixed(2)}%`);
    const shareGain = ali.e.pct / own.e.pct - 1;
    // The point of the whole exercise: the gain the reader can count on the
    // panel is the gain the percentage reports.
    ok('so a gain in pure pixels IS the gain in the share, exactly',
      Math.abs(shareGain - gain) < 1e-12, `pure +${(100 * gain).toFixed(1)}%, share +${(100 * shareGain).toFixed(1)}%`);
    const oldShareGain = (ali.e.pure / ali.plantCount) / (own.e.pure / own.plantCount) - 1;
    ok('where counting plant PIXELS instead would have swallowed a quarter of it or more',
      oldShareGain < 0.75 * gain, `it would have shown +${(100 * oldShareGain).toFixed(1)}%`);
    // The other near-miss: summing crop but skipping half-off-trial pixels. A
    // turned trial has more of those, so more of its crop was dropped.
    const skipped = (sim) => {
      let p = 0; const F = sim.proportionBySpecies, S = sim.nSpecies, off = sim.proportionOffTrial;
      for (let k = 0; k < sim.mixed.length; k++) { if (off && off[k] > 0.5) continue; for (let x = 0; x < S; x++) p += F[k * S + x]; }
      return p;
    };
    const skewGain = (ali.e.pure / skipped(ali.sim)) / (own.e.pure / skipped(own.sim)) - 1;
    ok('and skipping half-off-trial pixels would have swallowed a third of it',
      skewGain < 0.85 * gain, `it would have shown +${(100 * skewGain).toFixed(1)}%`);
    // Against a constant denominator the better placement simply reads higher,
    // and a trial that spills outside its field is charged for the crop it loses
    // rather than having that loss divided out of its own denominator.
    ok('the better placement simply reads higher',
      own.e.pct < ali.e.pct, `${own.e.pct.toFixed(1)}% vs ${ali.e.pct.toFixed(1)}%`);
  }

  // (2) planted pixels ARE the crop area: they must match the plot geometry, up
  // to the part of the trial the field clips off.
  {
    const r = run(WIDE, 4, 0, false);
    const geom = (WIDE.nSpecies * WIDE.nBlocks * WIDE.plotLength * WIDE.plotWidth) / 16;
    ok('planted pixels ARE the plot geometry the user typed',
      r.e.planted === geom, `${r.e.planted.toFixed(1)} vs ${geom.toFixed(1)} from the plot sizes`);
    ok('and a periodic pattern, which has no trial of its own, falls back to the mixture',
      plantedAreaPx({ pattern: 'strip-row-2', width: 20, spacing: 0, rotationDeg: 0 }, 4) === null);
  }

  // (3) The count IS coverStats' pure-crop count, so the card and the Purity tab
  // can never describe different pixels.
  for (const [D, res] of [[BAD, 10], [WIDE, 4]]) {
    const r = run(D, res, 0, false);
    ok(`the count at ${res} m is the engine's own pure-crop count`, r.e.pure === r.sim.pureCrop, `${r.e.pure}`);
  }

  // (4) KNOWN AND ACCEPTED, pinned so nobody is surprised and nobody "fixes" it:
  // purity genuinely is not monotone in pixel size, so the share is not either.
  // The COUNT beside it is what does not mislead, which is why both are printed.
  {
    // Between 5 and 6 m, which is where this design's inversion lives: its plot
    // and its alley are whole pixels at 6 m and not at 5 m. (Under the repo
    // engine it sat between 8 and 10 m at a 95% threshold. The note's spot moved
    // it; it did not remove it.)
    const at = res => {
      const w = boxOf(res), plan = buildBlockPlan(BAD, blockPlacement(w, base17, 0, res, true));
      const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan };
      return pureEfficiency(simulateField({ res, utmBounds: w }, base17, layout, SEN17), plantedAreaPx(layout, res));
    };
    const p5 = at(5), p6 = at(6);
    ok('the share can rank a finer sensor below a coarser one (documented, not a bug)',
      p5.pct < p6.pct, `5 m ${p5.pct.toFixed(1)}%, 6 m ${p6.pct.toFixed(1)}%`);
    ok('while the count does not invert there', p5.pure >= p6.pure, `${p5.pure} then ${p6.pure}`);
  }

  // (5) A design that plants nothing measurable is n/a, never 0%.
  {
    const TINY = { nSpecies: 5, nBlocks: 4, plotLength: 4, plotWidth: 4, plotAlley: 2, blockAlley: 2, blocksPerRow: 4, seed: 3 };
    const e = run(TINY, 60, 0, false).e;
    ok('less than one pixel of planted crop reports n/a, not 0%',
      e.planted < 1 && e.pct === null, `planted ${e.planted.toFixed(3)} px, pct ${e.pct}`);
  }

  // (6) contrastInfo, the tooltip's threshold-free reading, and the only thing
  // here that can see two varieties being impossible to tell apart.
  const conf = alpha => {
    const S = 3, n = 40, N = 3 * n, sp = new Float32Array(N * S);
    for (let i = 0; i < n; i++) { sp[i * S] = 1 - alpha; sp[i * S + 1] = alpha; }
    for (let i = n; i < 2 * n; i++) { sp[i * S] = alpha; sp[i * S + 1] = 1 - alpha; }
    for (let i = 2 * n; i < N; i++) sp[i * S + 2] = 1;
    return contrastInfo({ species: sp, bare: new Float32Array(N), offTrial: null, nSpecies: S, count: N });
  };
  const sweep17 = [0, 0.2, 0.4, 0.49].map(conf);
  ok('confounding two varieties drives it down, never up',
    sweep17.every((v, i) => i === 0 || v.nEff < sweep17[i - 1].nEff), sweep17.map(v => v.nEff.toFixed(3)).join(' > '));
  ok('and an unestimable comparison is reported dead, not as a number',
    conf(0.5).dead === true && conf(0.5).nEff === 0);

  // (7) Guards. A plot narrower than a pixel leaves nothing to measure, and that
  // is exactly the regime where the answer matters, so none of these may throw.
  const z = new Float32Array(0);
  for (const [name, args] of [
    ['no species channel', { species: null, bare: new Float32Array(4), offTrial: null, nSpecies: 5, count: 4 }],
    ['one variety', { species: new Float32Array(4), bare: new Float32Array(4), offTrial: null, nSpecies: 1, count: 4 }],
    ['no pixels', { species: z, bare: z, offTrial: null, nSpecies: 5, count: 0 }],
    ['every pixel off-trial', { species: new Float32Array(10), bare: new Float32Array(2), offTrial: Float32Array.from([1, 1]), nSpecies: 5, count: 2 }],
  ]) {
    let out = null, threw = false;
    try { out = contrastInfo(args); } catch { threw = true; }
    ok(`${name}: a labelled zero, never a throw`, !threw && out.nEff === 0 && out.dead === true);
  }
  ok('plantedPixels with no species channel is 0, never a throw',
    plantedPixels({ species: null, offTrial: null, nSpecies: 5, count: 4 }) === 0);
  {
    const S = 2, N = 40, sp = new Float32Array(N * S);
    for (let i = 0; i < N; i++) sp[i * S + (i % 2)] = 1;
    const out = contrastInfo({ species: sp, bare: new Float32Array(N), offTrial: null, nSpecies: S, count: N });
    ok('an all-zero soil column does not make a no-alley trial unidentifiable', !out.dead && out.nEff > 0, out.nEff.toFixed(2));
  }
}

console.log('\nH22. the PHENET note: its closed forms, its table, and what survives a geolocation error');
{
  // The closed forms, against the figures printed in the note itself.
  ok('probit inverts the normal CDF', Math.abs(probit(0.975) - 1.959964) < 1e-5 && Math.abs(probit(0.5)) < 1e-12, probit(0.975).toFixed(6));
  ok('the buffer is 1.28 sigma at 90 % and 1.64 at 95 %',
    Math.abs(bufferK(0.9) - 1.2816) < 1e-3 && Math.abs(bufferK(0.95) - 1.6449) < 1e-3, `${bufferK(0.9).toFixed(4)}, ${bufferK(0.95).toFixed(4)}`);
  // "Formula" column of the note's any-pixel table: GSD, sigma_eff, L_min.
  for (const [name, gsd, sEff, want] of [['WorldView-2', 1.6, 0.97, 4.8], ['Pleiades', 2, 2.23, 9.3], ['PlanetScope', 3, 4.24, 16.8], ['Sentinel-2', 10, 6.82, 32.2]]) {
    const got = minPlotSideM(gsd, sEff, 0.9);
    // The note prints one decimal from a sigma_eff it rounds to two, so 0.1 m is its own precision.
    ok(`smallest plot, ${name}: the note's ${want} m`, Math.abs(got - want) < 0.1, got.toFixed(2));
  }
  ok('no closed form at 100 %, where a Gaussian never clears', minPlotSideM(10, 6, 1) === null && minPlotSideM(10, 0, 0.9) === null);
  ok('CE90 = 2.146 sigma (Rayleigh)', Math.abs(CE90_TO_SIGMA - Math.sqrt(-2 * Math.log(0.1))) < 1e-4, String(CE90_TO_SIGMA));

  // The shifts go to the CE90 itself and are never clamped to half a pixel.
  const sh = ce90Shifts(3.5);
  ok('eight shifts on the CE90 circle, unclamped', sh.length === 8 && sh.every(([x, y]) => Math.abs(Math.hypot(x, y) - 3.5) < 1e-9));
  ok('none when no error is set', ce90Shifts(0).length === 0);

  // robustMask: same cover at EVERY placement, crop covers only.
  const nominal = Uint8Array.of(0, 0, 1, 255, 254, 3);
  const mask = robustMask(nominal, [Uint8Array.of(0, 255, 1, 255, 254, 4), Uint8Array.of(0, 0, 1, 0, 254, 3)]);
  ok('a pixel is robust only when every placement gives the same crop cover',
    Array.from(mask).join('') === '101000', Array.from(mask).join(''));
  // 255 mixed and 254 bare never count; a pixel that changes plot (3 then 4) does not either.

  const t = plotTally(Uint8Array.of(0, 0, 0, 1, 255, 3, 3), 4);
  ok('plot tally: fewest, median and plots with none', t.plots === 4 && t.min === 0 && t.median === 1.5 && t.none === 1,
    JSON.stringify(t));
  ok('and over a mask it counts only the marked pixels',
    plotTally(Uint8Array.of(0, 0, 1), 2, Uint8Array.of(1, 0, 0)).none === 1);
  ok('no tally without plots', plotTally(Uint8Array.of(0), 0) === null);

  // The note's own scene, through the real engine: one 15 m plot among others.
  const scene = (res, sig, thr, g, dx = 0, dy = 0) => {
    const nPx = Math.ceil(15 / res) + 2 * (Math.ceil(3 * sig) + 6), rows = nPx * g, cols = nPx * g, f = res / g;
    const x0 = Math.round(((nPx * res - 15) / 2 + dx) / f) * f, y0 = Math.round(((nPx * res - 15) / 2 + dy) / f) * f;
    const map = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) { const iy = Math.floor(((r + 0.5) * f - y0) / 15);
      for (let c = 0; c < cols; c++) map[r * cols + c] = (Math.floor(((c + 0.5) * f - x0) / 15) === 0 && iy === 0) ? 0 : 1; }
    return aggregate(new Array(rows * cols).fill(new Float64Array(0)), rows, cols, g, sig, sig, true, 0, map, thr, 0, 0, Uint8Array.of(0, 1), 2).cropMapMixed;
  };
  const count = m => { let n = 0; for (const v of m) if (v === 0) n++; return n; };
  // Pleiades native MS, 2 m pixels, measured FWHM 5 m: the note counts about 20.
  const plSig = 5 / 2.3548 / 2;
  const at90 = count(scene(2, plSig, 0.9, 8)), at100 = count(scene(2, plSig, 1.0, 8));
  ok('at 90 % the engine finds the note\'s pure pixels on Pleiades (about 20)', at90 >= 16 && at90 <= 23, String(at90));
  ok('at 100 % it found none, which is why 100 is no longer offered', at100 === 0, String(at100));

  // WorldView-2 native MS at its 3.5 m CE90: the COUNT barely moves, the SET does.
  const wvSig = 1.9 / 2.3548 / 1.6;
  const nom = scene(1.6, wvSig, 0.9, 16);
  const shifted = ce90Shifts(3.5).map(([dx, dy]) => scene(1.6, wvSig, 0.9, 16, dx, dy));
  // Of the CENTRAL plot's pixels only: the surroundings share one id in this
  // scene and are pure, and robust, far from it.
  const counts = shifted.map(count), survivors = robustMask(nom, shifted).reduce((a, v, k) => a + (v && nom[k] === 0 ? 1 : 0), 0);
  ok('the count of pure pixels hides a geolocation error',
    Math.min(...counts) >= 0.9 * count(nom), `${count(nom)} nominal, ${Math.min(...counts)}..${Math.max(...counts)} shifted`);
  ok('the robust set does not: under a third of the nominal pixels survive',
    survivors > 0 && survivors < count(nom) / 3, `${survivors} of ${count(nom)}`);
}

console.log('\nH23. the plot size a trial needs: any shape, any count, three readings of the geolocation error');
{
  const { normCdf, ownShare, heldShare, pureScales, requiredScale, fewestPure, purestShare, imageCases, importedPlotBoxes, seatedTrial } =
    await import(path.join(BUILD, 'src/pixel-grid/plot-size.mjs'));
  const K = 2.3548, near = (a, b, tol) => Math.abs(a - b) <= tol;
  const SENSORS = [['WorldView-2', 1.6, 1.9], ['Pleiades', 2, 5], ['PlanetScope', 3, 9.7], ['Sentinel-2', 10, 14]];
  const view = (gsd, c, angleDeg = 0, threshold = 0.9) => ({ gsd, sigma: c.sigma, shift: c.shift, threshold, angleDeg });
  const casesOf = (gsd, fwhm) => imageCases(fwhm / K, (CE90_TO_SIGMA * gsd) / 3);

  ok('the normal law used for the shares', near(normCdf(1.2816), 0.9, 1e-4) && near(normCdf(-1), 0.158655, 1e-6) && near(normCdf(0), 0.5, 1e-7) && near(normCdf(3) + normCdf(-3), 1, 1e-12));

  // The share a pixel keeps: every side counted with its own distance. A 15 m
  // plot seen by PlanetScope with the note's default geolocation (sigma_eff 4.24 m).
  const se = Math.hypot(9.7 / K, 1), P15 = { a: 15, b: 15 };
  const out = (x, y) => 100 * (1 - ownShare(x, y, P15, se));
  ok('a pixel in the middle of a 15 m plot takes 14.8 % from outside it', near(out(0, 0), 14.8, 0.05), out(0, 0).toFixed(2));
  ok('2 m from one border, 37.2 %', near(out(5.5, 0), 37.2, 0.05), out(5.5, 0).toFixed(2));
  ok('2 m from a corner, 53.7 %: less than the two sides added, which count the corner twice', near(out(5.5, 5.5), 53.7, 0.05), out(5.5, 5.5).toFixed(2));
  {
    const cx = 1 - ownShare(5.5, 0, { a: 15, b: Infinity }, se), cy = 1 - ownShare(0, 5.5, { a: Infinity, b: 15 }, se);
    ok('the two directions multiply: outside = cx + cy - cx cy', near(1 - ownShare(5.5, 5.5, P15, se), cx + cy - cx * cy, 1e-12));
  }
  ok('a shift can only lower the share a pixel is sure of',
    heldShare(2, 1, P15, { gsd: 3, sigma: 4.1, shift: 2, threshold: 0.9, angleDeg: 0 }) < ownShare(2, 1, P15, 4.1)
    && near(heldShare(2, 0, { a: 15, b: Infinity }, { gsd: 3, sigma: 4.1, shift: 2, threshold: 0.9, angleDeg: 0 }), ownShare(4, 0, { a: 15, b: Infinity }, 4.1), 1e-12));

  // One pure pixel in a square plot, average image: the note's own case. The
  // answer is the plot whose pixel half a pixel from the centre on both axes
  // just reaches the threshold, and it is LARGER than the note's closed form,
  // which counts the nearest border on each side and not the opposite one.
  for (const [name, gsd, fwhm] of SENSORS) {
    const avg = casesOf(gsd, fwhm)[1], side = requiredScale(1, { a: 1, b: 1 }, view(gsd, avg));
    const exact = ownShare(gsd / 2, gsd / 2, { a: side / 1.006, b: side / 1.006 }, avg.sigma);
    const closed = minPlotSideM(gsd, avg.sigma, 0.9);
    ok(`one pure pixel, ${name}: the corner pixel just reaches 90 %`, near(exact, 0.9, 2e-4), `${side.toFixed(2)} m, share ${exact.toFixed(5)}`);
    ok(`and the plot is no smaller than the note's closed form (${closed.toFixed(1)} m)`, side >= closed, side.toFixed(2));
    ok('which, at its own size, leaves that pixel under the threshold', ownShare(gsd / 2, gsd / 2, { a: closed, b: closed }, avg.sigma) < 0.9,
      ownShare(gsd / 2, gsd / 2, { a: closed, b: closed }, avg.sigma).toFixed(4));
  }
  {
    // PlanetScope: 17.5 m where the closed form says 16.8 m.
    const side = requiredScale(1, { a: 1, b: 1 }, view(3, casesOf(3, 9.7)[1]));
    ok('PlanetScope needs 17.6 m for one pure pixel, not 16.8 m', near(side, 17.56, 0.06), side.toFixed(2));
  }

  // The three readings. With no geolocation error they are one.
  ok('no geolocation error: one reading', imageCases(2, 0).length === 1 && imageCases(2, 0)[0].shift === 0 && imageCases(2, 0)[0].sigma === 2);
  {
    const [c, a, r] = imageCases(4, 2.146);
    ok('corrected is the blur alone, average is sigma_eff, robust is the blur with the image within its CE90',
      c.sigma === 4 && c.shift === 0 && near(a.sigma, Math.hypot(4, 1), 1e-9) && a.shift === 0 && r.sigma === 4 && r.shift === 2.146);
  }
  for (const [name, gsd, fwhm] of SENSORS) {
    const [c, a, r] = casesOf(gsd, fwhm).map(k => pureScales({ a: 1, b: 1 }, view(gsd, k), [1, 4, 9, 16]));
    ok(`${name}: a larger count never needs a smaller plot`, [c, a, r].every(s => s.every((v, i) => i === 0 || v >= s[i - 1])),
      [c, a, r].map(s => s.map(v => v.toFixed(1)).join('/')).join(' | '));
    ok('and putting the images back in place never asks for more than the other two readings', c.every((v, i) => v <= a[i] && v <= r[i]));
  }
  {
    // Sentinel-2, one pure pixel: 29.6 m corrected, 32.5 m on average, 40.2 m for 9 images in 10.
    const got = casesOf(10, 14).map(k => requiredScale(1, { a: 1, b: 1 }, view(10, k)));
    ok('Sentinel-2, one pure pixel: 29.6, 32.5 and 40.2 m', near(got[0], 29.55, 0.1) && near(got[1], 32.47, 0.1) && near(got[2], 40.24, 0.15), got.map(v => v.toFixed(2)).join(', '));
  }

  // A strip: n pixels across. Far from the opposite border it is the closed
  // form n GSD + 2 (k sigma + shift); a narrow strip needs more than that.
  {
    const k = bufferK(0.9), [c, , r] = casesOf(3, 9.7);
    const wide = pureScales({ a: 1, b: Infinity }, view(3, r), [3])[0], closedWide = 3 * 3 + 2 * (k * r.sigma + r.shift);
    ok('a wide strip follows n GSD + 2 (k sigma + CE90)', near(wide, closedWide, 0.01), `${wide.toFixed(3)} vs ${closedWide.toFixed(3)}`);
    const narrow = pureScales({ a: 1, b: Infinity }, view(3, c), [1])[0], closedNarrow = 3 + 2 * k * c.sigma;
    ok('a narrow one needs more, because its other border is close too', narrow > closedNarrow + 0.5, `${narrow.toFixed(2)} vs ${closedNarrow.toFixed(2)}`);
    ok('a strip given along either axis is the same strip', pureScales({ a: Infinity, b: 1 }, view(3, c), [2])[0] === pureScales({ a: 1, b: Infinity }, view(3, c), [2])[0]);
    ok('the strip the design has holds what it should',
      fewestPure({ a: wide, b: Infinity }, view(3, r)).count === 3 && fewestPure({ a: wide - 0.05, b: Infinity }, view(3, r)).count === 2);
  }

  // A TRIAL ON A KNOWN GRID (2026-11-24, "16 doesn't seem correct for shift corrected"): each plot counted
  // where it falls, the trial put where its weakest plot keeps the most. Pinned against an exact recount
  // of every plot at the place found (the held share over 181 landings): 64.9 m plots with no alleys keep
  // 25 / 24 / 16 in every plot (the worst grid position says 16 / 16 / 9), 60 m plots 25 / 22 / 16. A count
  // with the trial moved by 0.5 m steps found 24 and 15: the places that give one pixel more are narrow.
  {
    const sp = 0.5946 * 10, ce = 6.9, se = Math.hypot(sp, ce / CE90_TO_SIGMA);
    const reads = [{ sigma: sp, shift: 0 }, { sigma: se, shift: 0 }, { sigma: sp, shift: ce }].map(r => ({ gsd: 10, ...r, threshold: 0.9, angleDeg: 0 }));
    const blocks = (L, alley = 0) => { const out = []; for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) out.push([c * (L + alley) + L / 2, k * (L + alley) + L / 2]); return out; };
    const counts = L => reads.map(v => seatedTrial(blocks(L), { a: L, b: L }, v).count);
    ok('on a known grid each plot is counted where it falls: 64.9 m plots keep 25, 24 and 16 in every plot, 60 m plots 25, 22 and 16',
      counts(64.9).join() === '25,24,16' && counts(60).join() === '25,22,16', `${counts(64.9)} and ${counts(60)}`);
    // Plots a whole number of pixels apart all sit at the same place: the trial keeps what one plot keeps at its best place.
    const best = reads.map(v => pureScales({ a: 1, b: 1 }, v, [1, 4, 9], 'best')), worst = reads.map(v => pureScales({ a: 1, b: 1 }, v, [1, 4, 9]));
    const held = reads.every((v, r) => [1, 4, 9].every((n, k) => { const side = best[r][k]; return seatedTrial([[side / 2, side / 2]], { a: side, b: side }, v).count >= n; }));
    ok('a plot at its best place needs no more than at its worst, and a plot of the size given keeps what it was asked for',
      held && best.every((row, r) => row.every((x, k) => x <= worst[r][k] + 1e-9)) && best[0].map(x => x.toFixed(2)).join() === '23.31,29.64,39.65',
      `shift corrected, best ${best[0].map(x => x.toFixed(2))} against worst ${worst[0].map(x => x.toFixed(2))}`);
  }

  // Against a count that knows nothing of the search: every placement of a fine
  // grid of them, each pixel tested on 48 landings of the image.
  const brute = (plot, v, m = 41) => {
    const t = (v.angleDeg * Math.PI) / 180, ux = Math.cos(t) * v.gsd, uy = Math.sin(t) * v.gsd;
    const reach = Math.ceil(Math.hypot(plot.a, plot.b) / 2 / v.gsd) + 2;
    let fewest = Infinity;
    for (let pa = 0; pa < m; pa++) for (let pb = 0; pb < m; pb++) {
      const fa = (pa + 0.37) / m, fb = (pb + 0.61) / m;
      let count = 0;
      for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) {
        const p = i + fa, q = j + fb, x = p * ux - q * uy, y = p * uy + q * ux;
        if (Math.abs(x) > plot.a / 2 || Math.abs(y) > plot.b / 2) continue;
        let low = ownShare(x, y, plot, v.sigma);
        for (let d = 0; d < 48 && v.shift > 0 && low >= v.threshold; d++) {
          const a = (2 * Math.PI * d) / 48;
          low = Math.min(low, ownShare(x + v.shift * Math.cos(a), y + v.shift * Math.sin(a), plot, v.sigma));
        }
        if (low >= v.threshold) count++;
      }
      fewest = Math.min(fewest, count);
    }
    return fewest;
  };
  for (const [name, gsd, fwhm, which, n, shape, angle] of [
    ['PlanetScope, average, 4 px, square', 3, 9.7, 1, 4, { a: 1, b: 1 }, 0],
    ['Pleiades, corrected, 9 px, plot 2:1', 2, 5, 0, 9, { a: 2, b: 1 }, 0],
    ['Sentinel-2, 9 images in 10, 4 px, square', 10, 14, 2, 4, { a: 1, b: 1 }, 0],
    ['PlanetScope, 9 images in 10, 5 px, plot 3:1 at 45°', 3, 9.7, 2, 5, { a: 3, b: 1 }, 45],
    ['Sentinel-2, average, 4 px, square at 30°', 10, 14, 1, 4, { a: 1, b: 1 }, 30],
  ]) {
    const v = view(gsd, casesOf(gsd, fwhm)[which], angle), s = requiredScale(n, shape, v);
    const at = k => ({ a: shape.a * s * k, b: shape.b * s * k });
    const enough = brute(at(1), v), under = brute(at(0.97), v);
    ok(`${name}: the size holds ${n} pixels at every placement`, enough >= n, `${(s * Math.min(shape.a, shape.b)).toFixed(2)} m, fewest ${enough}`);
    ok('and 3 % smaller does not', under < n, `fewest ${under}`);
    ok('the count of the design agrees with the size on both sides', fewestPure(at(1), v).count >= n && fewestPure(at(0.97), v).count < n,
      `${fewestPure(at(1), v).count} and ${fewestPure(at(0.97), v).count}`);
  }
  {
    // A grid turned 45° leaves a square plot's corners unused: it needs no less.
    const v0 = view(3, casesOf(3, 9.7)[1], 0), v45 = view(3, casesOf(3, 9.7)[1], 45);
    const s0 = requiredScale(4, { a: 1, b: 1 }, v0), s45 = requiredScale(4, { a: 1, b: 1 }, v45);
    ok('a turned grid is its own answer, and 90° is the grid again', s45 !== s0 && near(requiredScale(4, { a: 1, b: 1 }, view(3, casesOf(3, 9.7)[1], 90)), s0, 1e-9),
      `${s0.toFixed(2)} at 0°, ${s45.toFixed(2)} at 45°`);
  }

  // What the design has now: a 15 m plot.
  {
    const now = (gsd, fwhm) => casesOf(gsd, fwhm).map(k => fewestPure(P15, view(gsd, k)).count);
    const ps = now(3, 9.7), pl = now(2, 5), wv = now(1.6, 1.9);
    ok('a 15 m plot holds no pure pixel for PlanetScope, in any reading', ps.every(c => c === 0), ps.join('/'));
    ok('Pleiades keeps pure pixels in it, fewer once the image may move', pl[0] >= pl[1] && pl[1] > pl[2] && pl[2] > 0, pl.join('/'));
    ok('and WorldView-2 more still', wv[2] > pl[2], wv.join('/'));
    const keeps = purestShare(P15, view(3, casesOf(3, 9.7)[1]));
    ok('its purest pixel takes 18 % from outside at the worst placement, where 10 % is allowed', near(100 * (1 - keeps), 18.2, 0.2), (100 * (1 - keeps)).toFixed(1));
    ok('which is the pixel half a pixel from the centre on both axes', near(keeps, ownShare(1.5, 1.5, P15, se), 1e-9));
    ok('a plot too large to try many placements says its count is approximate',
      fewestPure({ a: 400, b: 400 }, view(0.4, casesOf(0.4, 1.1)[0])).approx === true && fewestPure(P15, view(3, casesOf(3, 9.7)[0])).approx === false);
  }

  // Nothing to answer: a labelled nothing, never a throw or a NaN.
  ok('no size at 100 %, with no pixel size, or for a count under one',
    requiredScale(1, { a: 1, b: 1 }, { gsd: 3, sigma: 4, shift: 0, threshold: 1, angleDeg: 0 }) === null
    && requiredScale(1, { a: 1, b: 1 }, { gsd: 0, sigma: 4, shift: 0, threshold: 0.9, angleDeg: 0 }) === null
    && requiredScale(0, { a: 1, b: 1 }, { gsd: 3, sigma: 4, shift: 0, threshold: 0.9, angleDeg: 0 }) === null
    && fewestPure({ a: 0, b: 5 }, { gsd: 3, sigma: 4, shift: 0, threshold: 0.9, angleDeg: 0 }).count === 0);
  {
    const s = requiredScale(4, { a: 1, b: 1 }, { gsd: 2, sigma: 0, shift: 0, threshold: 0.9, angleDeg: 0 });
    ok('with no blur at all a 2 x 2 block of pixels fits in two pixels', near(s, 4 * 1.006, 0.02), s.toFixed(3));
  }

  // An imported trial: each plot as the box around it in the trial's own frame.
  {
    const rect = (cx, cy, a, b, deg) => {
      const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
      return [[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2, b / 2], [-a / 2, b / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
    };
    const plan = { plots: [{ rings: [rect(100, 50, 12, 6, 30)], species: 0 }, { rings: [rect(130, 80, 12, 6, 30)], species: 1 }, { rings: [rect(60, 20, 3, 8, 30)], species: 0 }] };
    const boxes = importedPlotBoxes(plan, 30);
    ok('plots of a turned trial are measured along its own sides, smallest first',
      boxes.length === 2 && boxes[0].a === 3 && boxes[0].b === 8 && boxes[0].count === 1 && boxes[1].a === 12 && boxes[1].b === 6 && boxes[1].count === 2,
      JSON.stringify(boxes));
    ok('measured along the map instead, the same plots read larger', importedPlotBoxes(plan, 0)[0].a > 3.5);
  }
}

console.log('\nH24. each pixel keeps its purity, the figure the threshold is compared with');
{
  // The engine worked out every pixel's dominant share, compared it with the
  // threshold, and dropped it: a pixel could say whether it was pure but not
  // how pure. The map reads it for the pixel under the pointer.
  const sensor = { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: 0.9 };
  const box = { res: 10, utmBounds: [0, 0, 300, 300] };
  const strips = simulateField(box, [0, 0], { pattern: 'row', width: 30, spacing: 0, rotationDeg: 17 }, sensor);
  const n = strips.mixed.length;
  ok('a simulated field carries a purity and a dominant cover for every pixel',
    strips.purity instanceof Float32Array && strips.dominant instanceof Uint8Array && strips.purity.length === n && strips.dominant.length === n && n === 900);
  let inRange = true, agrees = true, names = true, some = 0;
  for (let k = 0; k < n; k++) {
    const p = strips.purity[k], pure = strips.mixed[k] !== 255;
    if (!(p > 0 && p <= 1 + 1e-6)) inRange = false;
    // Exactly the engine's own test, on the value it stored (a float32).
    if (pure !== (p >= 0.9 - 1e-6)) agrees = false;
    if (pure && strips.dominant[k] !== strips.mixed[k]) names = false;
    if (!pure) some++;
  }
  ok('the purity is a share, between 0 and 1', inRange);
  ok('a pixel is pure exactly when its purity reaches the threshold', agrees && some > 0 && some < n, `${some} mixed of ${n}`);
  ok('and the dominant cover is the one a pure pixel is pure for', names);
  {
    // Two species only, no alley: the dominant share is the larger of the two.
    let same = true;
    for (let k = 0; k < n; k++) if (Math.abs(strips.purity[k] - Math.max(strips.proportionA[k], 1 - strips.proportionA[k])) > 1e-5) same = false;
    ok('with two crops and no alley it is the larger of the two shares', same);
  }
  {
    // No blur and strips along the pixel rows, two pixels wide: every pixel is one crop.
    const sharp = simulateField(box, [0, 0], { pattern: 'row', width: 20, spacing: 0, rotationDeg: 0 }, { sigmaX: 0, sigmaY: 0, mixThreshold: 0.9 });
    ok('with no blur, strips two pixels wide leave every pixel at 100 %', sharp.purity.every(p => Math.abs(p - 1) < 1e-6));
    // The same strips one and a half pixels wide: the pixel across a border is split 50/50.
    const half = simulateField(box, [0, 0], { pattern: 'row', width: 15, spacing: 0, rotationDeg: 0 }, { sigmaX: 0, sigmaY: 0, mixThreshold: 0.9 });
    const lows = Array.from(half.purity).filter(p => p < 0.99);
    ok('and a pixel cut in two by a border reads 50 %', lows.length > 0 && lows.every(p => Math.abs(p - 0.5) < 1e-6), `${lows.length} such pixels`);
  }
  {
    // A block trial: the cover is the PLOT, so two plots of one species do not add up.
    const design = { nSpecies: 2, nBlocks: 2, plotLength: 20, plotWidth: 20, plotAlley: 0, blockAlley: 0, blocksPerRow: 2, seed: 3 };
    const place = blockPlacement([0, 0, 300, 300], [100, 100], 0, 10, true);
    const plan = buildBlockPlan(design, place);
    const block = simulateField(box, [100, 100], { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan }, { sigmaX: 0.8, sigmaY: 0.8, mixThreshold: 0.9 });
    let underSpecies = 0;
    for (let k = 0; k < block.purity.length; k++) {
      const d = block.dominant[k];
      if (d > 252) continue;
      const sp = plan.plotSpecies[d];
      if (block.purity[k] < block.proportionBySpecies[k * block.nSpecies + sp] - 1e-4) underSpecies++;
    }
    ok('on a block trial it is the share of one PLOT, not of every plot of that species', underSpecies > 0, `${underSpecies} pixels where the species holds more than the plot`);
  }
}

console.log('\nH25. one placement of the image at a time gives the export\'s own robust set');
{
  const { pixelVerdicts, shiftedVerdict } = await import(path.join(BUILD, 'src/pixel-grid/pixel-verdicts.mjs'));
  const sensor = { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 };
  const box = { res: 3, utmBounds: [0, 0, 150, 150] };
  const layout = { pattern: 'row', width: 17, spacing: 5, rotationDeg: 12 };
  const nominal = simulateField(box, [0, 0], layout, sensor).mixed;
  ok('an image that lands where it should gives the nominal verdict', shiftedVerdict(box, [0, 0], layout, sensor, [0, 0]).every((v, k) => v === nominal[k]));
  const moved = shiftedVerdict(box, [0, 0], layout, sensor, [2.15, 0]);
  ok('and one that lands 2.15 m away does not', moved.some((v, k) => v !== nominal[k]));
  // The map asks for the eight placements one by one; the export runs them in a row.
  const whole = pixelVerdicts(box, [0, 0], layout, sensor, 2.15);
  // The eight are the strips' own directions, 12 degrees off the grid's (ce90Shifts' angle).
  const byOne = robustMask(nominal, ce90Shifts(2.15, 12).map(sh => shiftedVerdict(box, [0, 0], layout, sensor, sh)));
  let pure = 0, held = 0;
  for (let k = 0; k < nominal.length; k++) { if (nominal[k] <= 252) pure++; if (byOne[k]) held++; }
  ok('asked for one by one, the eight placements give the export\'s PURE_CE90 set', whole.robust.length === byOne.length && whole.robust.every((v, k) => v === byOne[k]));
  ok('which is part of the pure pixels, and here a small part', held > 0 && held < pure / 2 && byOne.every((v, k) => !v || nominal[k] <= 252), `${held} of ${pure} pure pixels`);
}

console.log('\nH26. a clicked point is read as the pixel it falls in');
{
  const { pixelCentreAt } = await import(path.join(BUILD, 'src/pixel-grid/s2-grid.mjs'));
  const epsg = 32631, bounds = [640000, 5605000, 640300, 5605240], res = 10;
  const toLL = proj4(`+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`, 'EPSG:4326');
  const toUtm = proj4('EPSG:4326', `+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`);
  const at = (E, N) => { const [lng, lat] = toLL.forward([E, N]); return pixelCentreAt(lng, lat, epsg, bounds, res); };
  const utm = c => toUtm.forward([c[1], c[0]]);
  const near = (c, E, N) => { const [e, n] = utm(c); return Math.abs(e - E) < 1e-3 && Math.abs(n - N) < 1e-3; };
  ok('a point anywhere in a pixel gives that pixel\'s centre', near(at(640123.4, 5605067.9), 640125, 5605065) && near(at(640120.01, 5605060.01), 640125, 5605065) && near(at(640129.99, 5605069.99), 640125, 5605065));
  ok('the centre of a pixel is its own centre', near(at(640125, 5605065), 640125, 5605065));
  ok('the next pixel starts on the edge', near(at(640130, 5605065), 640135, 5605065) && near(at(640125, 5605070), 640125, 5605075));
  ok('a point outside the grid is no pixel of it', at(639999.5, 5605100) === null && at(640300.5, 5605100) === null && at(640100, 5605240.5) === null && at(640100, 5604999.5) === null);
  ok('it follows the pixel size: the same point is another pixel on a 3 m lattice', (() => {
    const [lng, lat] = toLL.forward([640123.4, 5605067.9]);
    return near(pixelCentreAt(lng, lat, epsg, bounds, 3), 640124.5, 5605067.5);
  })());
  ok('and a lattice with no pixel size has none', pixelCentreAt(4.9, 50.5, epsg, bounds, 0) === null);
}

console.log('\nH27. the circle that holds 90 % of a pixel\'s signal, everything counted');
{
  const { signalRadius } = await import(path.join(BUILD, 'src/pixel-grid/plot-size.mjs'));
  const near = (a, b, rel) => Math.abs(a - b) <= rel * b;
  // A round Gaussian alone has a closed form: sigma sqrt(-2 ln(1 - p)).
  ok('a round blur alone: 2.146 sigma holds 90 %', near(signalRadius(0.9, 1, 1), Math.sqrt(-2 * Math.log(0.1)), 0.002), signalRadius(0.9, 1, 1).toFixed(4));
  ok('and 1.177 sigma holds half, which is half the FWHM', near(signalRadius(0.5, 3, 3), 3 * Math.sqrt(-2 * Math.log(0.5)), 0.002), signalRadius(0.5, 3, 3).toFixed(4));
  ok('it scales with the blur', near(signalRadius(0.9, 4, 4), 4 * signalRadius(0.9, 1, 1), 0.003));
  // The footprint alone: a circle that holds 90 % of a square of side b cuts its
  // four corners. It reaches past the square's edge (b/2) and stops short of
  // its corner (b/sqrt 2): 0.5576 b, from the segments it leaves out.
  {
    const r = signalRadius(0.9, 0, 0, 2);
    const area = rr => { const h = 1, t = Math.acos(h / rr); return Math.PI * rr * rr - 4 * (rr * rr * t - h * Math.sqrt(rr * rr - h * h)); };
    ok('the footprint alone: the circle holds 90 % of the square, corners cut', r > 1 && r < Math.SQRT2 && near(area(r) / 4, 0.9, 0.003), `${r.toFixed(4)} m for a 2 m pixel`);
  }
  // Against an independent draw: the blur as normal deviates, the footprint as uniform ones.
  {
    let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; };
    const g = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    const draw = (sx, sy, b) => { const d = []; for (let i = 0; i < 200000; i++) d.push(Math.hypot(sx * g() + b * (rnd() - 0.5), sy * g() + b * (rnd() - 0.5))); d.sort((p, q) => p - q); return d[Math.floor(0.9 * d.length)]; };
    for (const [name, sx, sy, b] of [['2 m pixels, sigma_eff 2.82 m', 2.82, 2.82, 2], ['Sentinel-2, sigma_eff 6.78 m, 10 m pixels', 6.78, 6.78, 10], ['a sharp sensor, 0.5 m blur on 2 m pixels', 0.5, 0.5, 2], ['a blur that is not round, 9.4 by 6.5 m, 10 m pixels', 9.42, 6.53, 10]]) {
      const r = signalRadius(0.9, sx, sy, b), mc = draw(sx, sy, b);
      ok(`${name}: within half a percent of 200,000 draws`, near(r, mc, 0.005), `${r.toFixed(3)} m against ${mc.toFixed(3)} m`);
    }
  }
  ok('the footprint widens it, and a wider blur widens it', signalRadius(0.9, 2, 2, 3) > signalRadius(0.9, 2, 2, 0) && signalRadius(0.9, 3, 3, 3) > signalRadius(0.9, 2, 2, 3));
  ok('it is wider than one sigma_eff by a factor of two and more: one sigma holds 39 % of a round spot',
    signalRadius(0.9, 2.82, 2.82, 2) > 2 * 2.82 && near(signalRadius(0.3935, 1, 1), 1, 0.003));
  ok('nothing to spread, or no share to hold, is no circle', signalRadius(0.9, 0, 0, 0) === 0 && signalRadius(0, 1, 1) === 0 && signalRadius(1, 1, 1) === 0);
}

console.log('\nH28. where one pixel\'s signal lands, cover by cover');
{
  // The map draws a pixel's signal as dots and prints the share of each cover.
  // Those shares have to be the engine's own: the first one is printed beside
  // the purity the pointer reads, and the two may not differ in the last digit.
  const epsg = 32631;
  const sq = (e0, n0, w, h) => [[e0, n0], [e0 + w, n0], [e0 + w, n0 + h], [e0, n0 + h], [e0, n0]];
  const box = (res, nx, ny) => ({ res, utmBounds: [619680, 5601180, 619680 + nx * res, 5601180 + ny * res] });
  const org = [619680, 5601180];
  const strips = { pattern: 'row', width: 6, spacing: 1.5, rotationDeg: 17 };
  const checker = { pattern: 'checker', width: 9, spacing: 0, rotationDeg: 0 };
  const design = { nSpecies: 4, nBlocks: 3, plotLength: 8, plotWidth: 6, plotAlley: 1, blockAlley: 2, blocksPerRow: 3, seed: 7 };
  const block = { pattern: 'block', width: 1, spacing: 0, rotationDeg: 12,
    block: buildBlockPlan(design, blockPlacement([619680, 5601180, 619750, 5601240], [619690, 5601190], 12, 2, false)) };
  // Four plots that touch, one apart behind an alley, a slanted one: sides and corners inside pixels.
  const plots = [
    { rings: [sq(619691.3, 5601191.7, 15.5, 14.2)], species: 0 }, { rings: [sq(619706.8, 5601191.7, 15.5, 14.2)], species: 1 },
    { rings: [sq(619691.3, 5601205.9, 15.5, 14.2)], species: 2 }, { rings: [sq(619706.8, 5601205.9, 15.5, 14.2)], species: 0 },
    { rings: [sq(619724.1, 5601191.7, 9, 28.4)], species: 3 },
    { rings: [[[619692, 5601223], [619710, 5601225], [619709, 5601234], [619691, 5601232], [619692, 5601223]]], species: 1 },
  ];
  const all = plots.flatMap(q => q.rings.flat());
  const plan = { epsg, plots, coverSpecies: Uint8Array.from(plots, q => q.species), plotIds: true, nSpecies: 4, footprint: convexHull(all),
    bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))],
    minFeature: 1, sig: 'h28' };
  const trial = { pattern: 'imported', width: 2, spacing: 0, rotationDeg: 0, imported: plan };
  const cases = [
    ['strips at 17 degrees with alleys, 2 m pixels, sigma 1.37 px', strips, box(2, 34, 28), { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }],
    ['a checkerboard under a blur that is neither round nor centred', checker, box(3, 22, 18), { sigmaX: 0.6, sigmaY: 1.1, offX: 0.3, offY: -0.2, mixThreshold: 0.8 }],
    ['a block trial at 12 degrees, 2 m pixels', block, box(2, 35, 30), { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }],
    ['an imported trial, 2 m pixels, sigma 1.37 px', trial, box(2, 34, 30), { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }],
    ['the same trial on 10 m pixels, sigma 0.6 px', trial, box(10, 8, 7), { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: 0.8 }],
    ['the same trial with no blur at all', trial, box(2, 34, 30), { sigmaX: 0, sigmaY: 0, mixThreshold: 0.8 }],
  ];
  let worstDots = 0;
  for (const [name, layout, grid, sensor] of cases) {
    const sim = simulateField(grid, org, layout, sensor);
    const nx = Math.round((grid.utmBounds[2] - grid.utmBounds[0]) / grid.res), ny = Math.round((grid.utmBounds[3] - grid.utmBounds[1]) / grid.res);
    let sums = 0, purity = 0, dominant = 0, sorted = 0, dots = 0, where = 0, several = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, src = pixelSources(grid, org, layout, sensor, i, j);
      if (!src) { sums++; continue; }
      const total = src.covers.reduce((a, c) => a + c.share, 0);
      if (Math.abs(total - 1) > 1e-12) sums++;
      if (Math.abs(src.covers[0].share - sim.purity[k]) > 1e-6) purity++;
      if (src.covers[0].id !== sim.dominant[k]) dominant++;
      if (src.covers.some((c, q) => q > 0 && c.share > src.covers[q - 1].share)) sorted++;
      if (src.covers.length > 1) several++;
      if (src.dotCover.length !== 1000 || src.dotE.length !== 1000 || src.dotN.length !== 1000) dots++;
      // Every dot under the cover the layout has there, and the dots of a cover
      // within a few of its share. On the grid too for the repo engine, whose
      // kernel is cut at the grid's edge; a spot is not, and a pixel at the edge
      // has dots on the ground beyond it.
      const tally = new Map();
      for (let m = 0; m < 1000; m++) {
        if (!followsSpot(sensor) && !(src.dotE[m] >= grid.utmBounds[0] && src.dotE[m] <= grid.utmBounds[2] && src.dotN[m] >= grid.utmBounds[1] && src.dotN[m] <= grid.utmBounds[3])) where++;
        if (src.dotCover[m] !== cultureAt(src.dotE[m], src.dotN[m], layout, org[0], org[1])) where++;
        tally.set(src.dotCover[m], (tally.get(src.dotCover[m]) ?? 0) + 1);
      }
      for (const c of src.covers) worstDots = Math.max(worstDots, Math.abs((tally.get(c.id) ?? 0) / 1000 - c.share));
    }
    ok(`${name}: the shares of every pixel add up to 1, largest first`, sums === 0 && sorted === 0 && (several > 0 || sensor.sigmaX === 0), `${nx * ny} pixels, ${several} on more than one cover`);
    ok('  and the first is the purity the simulation gives that pixel, on the cover it calls dominant', purity === 0 && dominant === 0, `${purity} purities off, ${dominant} covers off`);
    ok('  and each is drawn as 1000 dots, each under the cover the layout has there', dots === 0 && where === 0);
  }
  // A picture, not a count.
  ok('counting the dots of a cover lands within 2.5 points of its share', worstDots < 0.025, `worst ${(100 * worstDots).toFixed(2)} points`);
  {
    const grid = box(2, 34, 30), sensor = { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 };
    ok('a pixel that is not in the grid has no sources',
      pixelSources(grid, org, trial, sensor, -1, 3) === null && pixelSources(grid, org, trial, sensor, 34, 3) === null &&
      pixelSources(grid, org, trial, sensor, 3, 30) === null && pixelSources(grid, org, trial, sensor, 2.5, 3) === null);
    const none = pixelSources(grid, org, trial, sensor, 9, 9, 0), few = pixelSources(grid, org, trial, sensor, 9, 9, 50);
    ok('the number of dots is the caller\'s, and none is still the shares', none.dotCover.length === 0 && none.covers.length > 0 && few.dotCover.length === 50 &&
      few.covers[0].share === none.covers[0].share);
    // The dots thin out with the weight: densest at the spot's centre, where
    // 1000 dots of a Gaussian 2.74 m wide stand sqrt(2 pi sigma^2 / 1000) apart,
    // and the pixel's own 2 m square holds the share of the spot it has.
    const src = pixelSources(grid, org, trial, sensor, 9, 9);
    const inPixel = Array.from(src.dotE).filter((E, m) => E >= 619698 && E < 619700 && src.dotN[m] >= 5601198 && src.dotN[m] < 5601200).length;
    const sig = 1.37 * 2, own = (2 * normCdfOf(1 / sig) - 1) ** 2;
    ok('the dots are a spot: densest at its centre, their spacing there says so, and the pixel\'s own square holds its share of them',
      Math.abs(src.spacingM - Math.sqrt((2 * Math.PI * sig * sig) / 1000)) < 1e-12 && Math.abs(inPixel / 1000 - own) < 0.01,
      `${inPixel} dots in its own square for a share of ${(100 * own).toFixed(1)} %, ${src.spacingM.toFixed(3)} m apart`);
    // A blur typed in under a pixel's own footprint is drawn as the footprint's spot, the least there can be.
    {
      const narrow = pixelSources(grid, org, trial, { sigmaX: 0.1, sigmaY: 0.1, mixThreshold: 0.9 }, 9, 9);
      const foot = 2 / Math.sqrt(12);
      ok('a blur narrower than a pixel\'s footprint is drawn at the footprint\'s width', Math.abs(narrow.spacingM - Math.sqrt((2 * Math.PI * foot * foot) / 1000)) < 1e-12, `${narrow.spacingM.toFixed(4)} m apart`);
    }
    // A spot pushed two pixels north reads the ground there: under the repo engine such a kernel weighed nothing and the pixel had no sources.
    {
      const far = pixelSources({ res: 10, utmBounds: [619680, 5601180, 619780, 5601280] }, org, trial, { sigmaX: 0.05, sigmaY: 0.05, offX: 0, offY: 2, mixThreshold: 0.8 }, 3, 9);
      const meanN = far ? Array.from(far.dotN).reduce((a, v) => a + v, 0) / far.dotN.length : NaN;
      ok('a spot pushed off its pixel still reads the ground it lands on', far !== null && Math.abs(meanN - (5601180 + 9.5 * 10 + 20)) < 0.5 && Math.abs(far.covers.reduce((a, c) => a + c.share, 0) - 1) < 1e-12, `dots centred ${(meanN - 5601180).toFixed(1)} m up the grid`);
    }
  }
}

console.log('\nH29. the placement of an imported trial that keeps the most pure pixels');
{
  // "Aligned" turned a trial along the pixel rows and called that the best it
  // could be. It is one placement among others; the search looks at every
  // angle and position and lets the engine decide between the best of them.
  const epsg = 32631, ALL = [-Infinity, -Infinity, Infinity, Infinity];
  /** cols x rows plots of w x h metres, touching, the whole turned by `deg` about (cx, cy). */
  const trial = (cols, rows, w, h, deg, tag, cx = 619730.3, cy = 5601220.7) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
    const at = (u, v) => [cx + u * c - v * sn, cy + u * sn + v * c];
    const plots = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const u = (i - cols / 2) * w, v = (j - rows / 2) * h;
      plots.push({ rings: [[at(u, v), at(u + w, v), at(u + w, v + h), at(u, v + h), at(u, v)]], species: (i + j) % 3 });
    }
    const all = plots.flatMap(q => q.rings.flat());
    return { epsg, plots, coverSpecies: Uint8Array.from(plots, q => q.species), plotIds: true, nSpecies: 3, footprint: convexHull(all),
      bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))],
      minFeature: Math.min(w, h), sig: `h29-${tag}` };
  };
  const pure = (plan, r, sensor) => purePixels(plan, r, sensor, importedTrialExtent(plan, r, sensor, ALL));
  const sharp = { sigmaX: 0, sigmaY: 0, mixThreshold: 0.9 }, blur = { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 };

  // Plots of whole pixels: along the rows and on the lattice every pixel is pure, and nothing else gets there.
  {
    const base = trial(4, 3, 6, 6, 17, 'whole');
    const best = bestPlacement(base, 2, sharp);
    ok('plots of 3 x 3 pixels drawn at 17 degrees: the best placement is along the rows, every pixel pure',
      best.searched && best.pure === 4 * 3 * 9 && alignedWithin(best.angle, 0.01) && pure(base, 2, sharp) < best.pure,
      `${best.pure} pure at ${best.angle.toFixed(2)} deg, ${pure(base, 2, sharp)} as drawn`);
    const there = shiftImportedPlan(rotateImportedPlan(base, best.turn), best.shift[0], best.shift[1]);
    ok('the turn and the shift it returns are the placement it counted', pure(there, 2, sharp) === best.pure && alignedWithin(trialAngle(there) - best.angle, 1e-6));
  }
  // Plots that are not whole pixels, under a blur: the rows are not the answer.
  {
    const base = trial(6, 9, 14.19, 15.49, 50.42, 'real');
    const drawn = pure(base, 2, blur);
    const turned = rotateImportedPlan(base, -50.42);
    const rows = pure(stakeOnGrid(turned, 2, blur, importedTrialExtent(turned, 2, blur, ALL)).plan, 2, blur);
    const best = bestPlacement(base, 2, blur);
    ok('54 plots of 14.19 x 15.49 m on 2 m pixels, sigma 1.37 px: the best placement beats the trial as drawn and the trial along the rows',
      best.searched && best.pure > drawn && best.pure > rows && !alignedWithin(best.angle, 1),
      `${best.pure} pure at ${best.angle.toFixed(2)} deg, ${drawn} as drawn, ${rows} along the rows`);
    ok('and the count it returns is the engine\'s, at that placement', pure(best.plan, 2, blur) === best.pure);
    // The same search, a slice at a time, and asked for twice.
    const again = placementSearch(base, 2, blur);
    ok('a search already run is kept: asked again, it is the same one, finished', again.found === best && again.step() === true);
    const fresh = placementSearch(trial(6, 9, 14.19, 15.49, 50.42, 'real-2'), 2, blur);
    let slices = 0; while (!fresh.step()) slices++;
    ok('run a slice at a time it comes to the same placement, in more than a handful of slices',
      slices >= 5 && fresh.found.pure === best.pure && fresh.found.turn === best.turn && fresh.found.shift.join() === best.shift.join(), `${slices + 1} slices`);
    // With a geolocation error the page judges on the pixels that hold within it.
    const ce90 = 1.43;
    const held = bestPlacement(base, 2, blur, ce90);
    ok('with a CE90 it is searched on the pixels that hold within it, and returns that count',
      held.searched && held.pure === heldPixels(held.plan, 2, blur, ce90) && held.pure > heldPixels(base, 2, blur, ce90) && held.pure < best.pure,
      `${held.pure} hold at ${held.angle.toFixed(2)} deg, ${heldPixels(base, 2, blur, ce90)} as drawn`);
    ok('the pixels that hold are fewer than the pure ones, and all of them with no error at all',
      heldPixels(base, 2, blur, ce90) < drawn && heldPixels(base, 2, blur, 0) === drawn);
    // Where nothing is pure there is nothing to gain, and the trial stays where it is.
    const coarse = bestPlacement(base, 10, blur);
    ok('at a size where no pixel is pure the trial is left as drawn', coarse.searched && coarse.pure === 0 && coarse.turn === 0 && coarse.shift.join() === '0,0' && coarse.plan === base);
    // Too little budget for the trial as drawn and one other: no search, and it says so.
    const none = bestPlacement(base, 2, blur, 0, 5000);
    ok('a budget that does not pay for two placements searches nothing, and says so', !none.searched && none.plan === base && none.turn === 0 && Number.isNaN(none.pure));
  }
  // Never worse than the trial as drawn, whatever the stand-in thought.
  {
    let worse = 0, gained = 0, n = 0;
    for (const [cols, rows, w, h, deg, r, sensor] of [
      [3, 3, 9, 7, 31, 3, blur], [5, 2, 4.5, 11, 72.5, 1, sharp], [2, 6, 12.3, 5.2, 8, 2, { sigmaX: 0.6, sigmaY: 1.1, mixThreshold: 0.8 }],
      [4, 4, 10, 10, 0, 2, blur], [3, 5, 7.7, 13.1, 45, 2.5, blur],
    ]) {
      const base = trial(cols, rows, w, h, deg, `sweep-${n++}`);
      const best = bestPlacement(base, r, sensor), drawn = pure(base, r, sensor);
      if (best.pure < drawn || pure(best.plan, r, sensor) !== best.pure) worse++;
      if (best.pure > drawn) gained++;
    }
    ok('over five other trials and sensors it is never below the trial as drawn, and above it on some', worse === 0 && gained >= 2, `${gained} of 5 gained`);
  }
}

console.log('\nH30. the ladder\'s rows are satellites');
{
  const sats = SOURCES.filter(q => q.id !== 'custom');
  const s2psf = SOURCES.find(q => q.id === 's2-10').psf;
  const rows = ladderRungs({ id: 's2-10', res: 10, sigmaX: s2psf, sigmaY: s2psf });
  ok('every satellite of the list has a row, and a custom sensor none while a satellite is selected',
    rows.length === sats.length && sats.every(q => rows.some(g => g.id === q.id)) && !rows.some(g => g.id === 'custom'), `${rows.length} rows`);
  ok('finest pixels first, two satellites with the same pixels in the order of the list',
    rows.every((g, k) => k === 0 || g.res >= rows[k - 1].res)
    && rows.findIndex(g => g.id === 'pleiades-ps') < rows.findIndex(g => g.id === 'skysat') && rows.findIndex(g => g.id === 'hls-30') < rows.findIndex(g => g.id === 'ls-30'));
  ok('each at its own pixel size and blur, both axes',
    rows.every(g => { const q = SOURCES.find(x => x.id === g.id); return g.res === q.res && g.sigmaX === q.psf && g.sigmaY === q.psf && g.name === q.short; }));
  // The measured blurs are the note's FWHM itself, not a sigma kept to two decimals (0.59 px was 13.9 m for Sentinel-2).
  // The note's newer version (aligned 2026-11-24): WorldView-2 native 2.0 m (was 1.9), PlanetScope 11.8 m (was 9.7);
  // its version of 2026-12-01: PlanetScope 11.66 m ("every number should strictly be as in the artifact").
  ok('the six measured blurs are the note\'s FWHM to the last digit: 14, 2.0, 1.1, 5, 3 and 11.66 m',
    [['s2-10', 14], ['wv', 2.0], ['wv-ps', 1.1], ['pleiades', 5], ['pleiades-ps', 3], ['planet', 11.66]]
      .every(([id, fwhm]) => { const q = SOURCES.find(x => x.id === id); return q.psfMeasured && Math.abs(q.psf * q.res * 2.3548 - fwhm) < 1e-12; }));
  // Nothing in the panel: the documentation page says what a pansharpened row flatters, and names each of them.
  {
    const docs = fs.readFileSync(path.resolve(ROOT, 'pixel-grid-docs.html'), 'utf8');
    const panAt = docs.indexOf('<h3 id="pansharpened">'), pan = panAt < 0 ? '' : docs.slice(panAt, docs.indexOf('<h3', panAt + 4));
    ok('every pansharpened product is one the documentation warns about, the two the note measured to size on the native row',
      SOURCES.filter(q => /pansharpened/.test(q.provider)).map(q => q.id).join() === 'wv-ps,pleiades-ps,skysat,spot' && SOURCES.every(q => q.warn === undefined)
      // In the guide's words since 2026-11-25: the two with a native row are sized on it, the two without overstate purity.
      && /<b>WorldView-2 and Pléiades\.<\/b> To size a trial followed with an index, use the native row of the same satellite/.test(pan)
      && /<b>SkySat and SPOT 6\/7\.<\/b> The list has no native row for them[^<]*: their pansharpened values overstate purity/.test(pan)
      && /but only its panchromatic band is/.test(pan) && ['wv', 'pleiades'].every(id => SOURCES.some(q => q.id === id && /native MS/.test(q.provider))));
  }
  {
    // The documentation's table of satellites is written by hand: every figure of it is held against the list itself.
    const docs = fs.readFileSync(path.resolve(ROOT, 'pixel-grid-docs.html'), 'utf8');
    const three = v => String(+v.toPrecision(3));
    const cells = id => { const m = docs.match(new RegExp(`<tr data-sat="${id}">([\\s\\S]*?)</tr>`)); return m ? [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, '').trim()) : null; };
    const wrong = SOURCES.filter(q => q.id !== 'custom').filter(q => {
      const c = cells(q.id);
      if (!c || c.length !== 7) return true;
      const fwhm = q.psf * 2.3548 * q.res;
      // A measured blur as the note writes it, to the centimetre (PlanetScope 11.66 m); one from an MTF to three figures.
      return c[1] !== `${q.res} m` || c[2] !== `${q.psfMeasured ? +fwhm.toFixed(2) : three(fwhm)} m` || c[3] !== (fwhm / q.res).toFixed(2)
        || c[4] !== (q.psfMeasured ? 'measured' : q.psfAssumed ? 'assumed' : 'published MTF')
        || c[5] !== `${q.geo.ce90M} m`;
    }).map(q => q.id);
    ok(`the documentation's table gives every satellite its own pixel, FWHM, ratio, blur source and CE90 as delivered${wrong.length ? `: wrong for ${wrong.join(', ')}` : ''}`,
      wrong.length === 0 && (docs.match(/<tr data-sat="/g) || []).length === SOURCES.length - 1);
    ok('and the links of that table are the list\'s own',
      SOURCES.filter(q => q.psfSrc?.url).every(q => docs.includes(`href="${q.psfSrc.url}"`)) && SOURCES.filter(q => q.geo?.url).every(q => docs.includes(`href="${q.geo.url}"`)));
    // Its figures and its worked example are built by scripts/docs-figures.mjs from this same engine: the page must carry them as built.
    const { docsParts, readParts, sameParts } = await import(path.join(ROOT, 'scripts/docs-figures.mjs'));
    let built = null, why = '';
    try { built = await docsParts(rel => import(path.join(BUILD, rel.replace(/\.ts$/, '.mjs')))); } catch (err) { why = String(err.message || err); }
    const onPage = readParts(docs);
    // Word for word, and number for number to the tenth: a coordinate's last digit may differ from one machine to the next (sameParts).
    const stale = built ? Object.keys(built).filter(k => !sameParts(onPage[k], built[k])) : [];
    ok('a part that differs by a count or by a word is not taken for the same',
      sameParts('<rect x="12.3"/> 64 pure', '<rect x="12.4"/> 64 pure') && !sameParts('<rect x="12.3"/> 64 pure', '<rect x="12.3"/> 65 pure')
      && !sameParts('64 pure', '64 held') && !sameParts('1,424 pure', '1,425 pure') && !sameParts('a 1 b', 'a 1 b 2')
      // A figure that is read is text: only a coordinate inside a tag may move by a tenth.
      && !sameParts('<td>90.1 %</td>', '<td>90.2 %</td>') && !sameParts('<text x="3">0.17</text>', '<text x="3">0.27</text>') && !sameParts('<rect x="12.3"/>', '<rect x="12.5"/>'));
    ok(`every figure and the worked example of the documentation are the engine's own${why ? `: ${why}` : stale.length ? `: run node scripts/docs-figures.mjs (${stale.join(', ')})` : ''}`,
      !!built && stale.length === 0 && Object.keys(onPage).length === Object.keys(built).length && Object.keys(built).length >= 8);
    // The quick guide carries the four worked examples in full (2026-12-07: "keep the extensive development of
    // the examples"), less the two references to drawings only the documentation has (guideParts).
    {
      const { GUIDE_PARTS, guideParts } = await import(path.join(ROOT, 'scripts/docs-figures.mjs'));
      const inGuide = readParts(fs.readFileSync(path.resolve(ROOT, 'pixel-grid-guide.html'), 'utf8'));
      let forGuide = null;
      try { forGuide = built && guideParts(built); } catch (err) { why = why || String(err.message || err); }
      const staleGuide = forGuide ? GUIDE_PARTS.filter(k => !sameParts(inGuide[k], forGuide[k])) : GUIDE_PARTS;
      ok(`and the quick guide's four examples are the same, to the word${why ? `: ${why}` : staleGuide.length ? `: run node scripts/docs-figures.mjs (${staleGuide.join(', ')})` : ''}`,
        !!forGuide && staleGuide.length === 0 && Object.keys(inGuide).join() === GUIDE_PARTS.join()
        && GUIDE_PARTS.every(k => !/href="#(hold|suggest)"/.test(forGuide[k])));
    }
    ok('and each of them is a drawing with its caption, with no script in it',
      !!built && Object.entries(built).filter(([k]) => !/^(ex|shots)/.test(k)).every(([, h]) => /^<figure class="fig"/.test(h) && /<svg viewBox=/.test(h) && /<figcaption>[^<]/.test(h)) && Object.values(built).every(h => !/<script|\u2014/.test(h)));
    // "every menu every concept should be illustrated [...] illustrate a lot" (2026-11-22): the drawings of the ideas, the worked examples, and the pictures of the menus.
    {
      // The examples the designer opens from the documentation's links (examples.ts).
      const { DOC_EXAMPLES, exampleFromSearch, exampleTrialFile, exampleBox } = await import(path.join(BUILD, 'src/pixel-grid/examples.mjs'));
      const box = exampleBox(280), file = exampleTrialFile();
      ok('an address names an example by its id, and anything else names none',
        exampleFromSearch('?example=file')?.id === 'file' && exampleFromSearch('?x=1&example=reps')?.id === 'reps'
        && exampleFromSearch('?example=nope') === null && exampleFromSearch('') === null && exampleFromSearch('?example=') === null);
      ok('each example is a satellite of the list at its own blur, a threshold, a field and a design the page can restore',
        // Four since 2026-11-25: an imported trial, a field (coarsest satellite), a satellite (Sentinel-2), both (most repetitions).
        DOC_EXAMPLES.map(e => e.id).join() === 'file,fit,varieties,reps' && DOC_EXAMPLES.every(({ seed: q }) => {
          const src = SOURCES.find(z => z.id === q.sourceId);
          return !!src && q.sigmaX === src.psf && q.sigmaY === src.psf && q.gsd === src.res && q.threshold >= 50 && q.threshold <= 99 && q.geoTyped === false
            && Array.isArray(q.aoi) && q.aoi.length === 4 && q.aoi[0] < q.aoi[2] && q.aoi[1] < q.aoi[3] && ['block', 'row', 'imported'].includes(q.pattern)
            && (q.pattern !== 'block' || (q.blockDesign.nSpecies === 4 && q.blockDesign.nBlocks === 4 && q.blockDesign.plotLength === q.blockDesign.plotWidth));
        }));
      ok('the examples\' field is a 280 m square in Belgium, and the made-up trial is 24 plots of 6 varieties',
        Math.abs(box[0] - 4.68) < 0.05 && Math.abs(box[1] - 50.55) < 0.05 && box[2] - box[0] > 0.003 && box[2] - box[0] < 0.005
        && file.plots.length === 24 && new Set(file.plots.map(p => p.props.Variety)).size === 6 && file.plots.every(p => p.rings.length === 1 && p.rings[0].length === 4));
    }
    // 29 since the pixel footprint's drawing was removed with every mention of it (2026-11-24).
    ok('there is a drawing for each idea, four worked examples, and a picture of each menu',
      !!built && Object.keys(built).filter(k => !/^(ex|shots)/.test(k)).length >= 29 && Object.keys(built).filter(k => /^ex/.test(k)).length === 4
      && Object.entries(built).filter(([k]) => /^shots/.test(k)).reduce((a, [, h]) => a + (h.match(/<figure class="shot"/g) || []).length, 0) >= 24);
    {
      const sizes = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'docs-img/shots.json'), 'utf8'));
      // SVG since 2026-11-25, its size on its own root element, and no picture left as PNG.
      const svg = name => fs.readFileSync(path.resolve(ROOT, 'docs-img', `${name}.svg`), 'utf8');
      const off = Object.entries(sizes).filter(([name, q]) => { try { const m = /^<svg [^>]*width="(\d+)" height="(\d+)" viewBox="0 0 (\d+) (\d+)"/.exec(svg(name)); return !m || +m[1] !== q.w || +m[2] !== q.h || +m[3] !== q.w || +m[4] !== q.h; } catch { return true; } }).map(([name]) => name);
      const stray = fs.readdirSync(path.resolve(ROOT, 'docs-img')).filter(f => f.endsWith('.png') || (f.endsWith('.svg') && !sizes[f.slice(0, -4)]));
      ok(`every picture the page shows is there, at the size written, and none is left over${off.length ? `: ${off.join(', ')}` : ''}${stray.length ? `: stray ${stray.join(', ')}` : ''}`,
        off.length === 0 && stray.length === 0 && Object.keys(sizes).length >= 24 && Object.keys(sizes).every(name => docs.includes(`./docs-img/${name}.svg`)));
    }
  }
  ok('a fixed grid is counted where the trial is best placed on it, a tasked one where it is worst: the rung says which',
    rows.every(g => g.anyPosition === (SOURCES.find(x => x.id === g.id).kind !== 'catalog'))
    && rows.filter(g => !g.anyPosition).map(g => g.id).sort().join() === 'hls-30,ls-30,s2-10,s2-20,s2-60');
  // The one selected is the trial on the map: its figures are the page's, edits included.
  const edited = ladderRungs({ id: 'pleiades', res: 2.5, sigmaX: 1.3, sigmaY: 0.9 });
  const p = edited.find(g => g.id === 'pleiades');
  ok('the satellite selected is taken as it stands on the page, and moves to where its pixel size puts it',
    p.res === 2.5 && p.sigmaX === 1.3 && p.sigmaY === 0.9 && edited.findIndex(g => g.id === 'pleiades') === edited.findIndex(g => g.id === 'planet') - 1
    && edited.filter(g => g.id !== 'pleiades').every(g => g.res === SOURCES.find(x => x.id === g.id).res));
  const custom = ladderRungs({ id: 'custom', res: 3, sigmaX: 1.37, sigmaY: 1.37 });
  const c = custom.find(g => g.id === 'custom');
  ok('a custom sensor has a row while it is the one in use, at its own figures',
    custom.length === sats.length + 1 && !!c && c.res === 3 && c.sigmaX === 1.37 && c.name === 'Custom');
  ok('no two rows share an id, and every name fits a narrow table', new Set(custom.map(g => g.id)).size === custom.length && SOURCES.every(q => q.short.length <= 12), SOURCES.map(q => q.short).join(', '));
}

console.log('\nH31. the driver\'s own path through the engine: aggregate to the last bit for a sharp sensor, the note\'s spot for a blurred one');
{
  // simulateField no longer goes through `aggregate`: it runs the one case the
  // page ever asks for (no series, no rotation of the fine grid, the outside
  // weighed in) on its own, reading a fine cell once, summing in a register and
  // settling a pixel whose whole window is one cover without summing at all.
  // That is only allowed if every figure is the one `aggregate` gives.
  // simulateFieldReference IS the old path, so the two are compared whole.
  //
  // That holds for a sensor with no blur, or with one narrower than a pixel's
  // own footprint. A wider blur is the note's spot on the ground (followsSpot):
  // there is no `aggregate` to equal, and what it must equal is the model
  // itself, which spotOracle works out from nothing the engine uses.
  const { simulateFieldReference, fieldVerdicts, pureVerdictCount } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const sameArr = (x, y) => (x === null || y === null ? x === y
    : x.constructor === y.constructor && x.length === y.length && bytes(x).every((v, i) => v === bytes(y)[i]));
  const ARR = ['mixed', 'proportionA', 'proportionBare', 'purity', 'dominant', 'pureBySpecies', 'meanBySpecies', 'proportionBySpecies', 'proportionOffTrial'];
  const NUM = ['purePct', 'pureCrop', 'pureBare', 'total', 'meanPropA', 'nSpecies', 'pureA', 'pureB'];
  const differs = (x, y) => ARR.find(k => !sameArr(x[k], y[k])) ?? NUM.find(k => !Object.is(x[k], y[k])) ?? null;

  const E0 = 619280, N0 = 5600840, epsg = 32631;
  const boxOf = (nx, ny, r, dE = 0, dN = 0) => ({ res: r, utmBounds: [E0 + dE, N0 + dN, E0 + dE + nx * r, N0 + dN + ny * r] });
  const design = { nSpecies: 4, nBlocks: 3, plotLength: 15.5, plotWidth: 6, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 7 };
  const blockAt = (deg, r, box) => ({ pattern: 'block', width: 2, spacing: 0, rotationDeg: deg,
    block: buildBlockPlan(design, blockPlacement(box.utmBounds, [E0, N0], deg, r, true)) });
  const trial = (cols, rows, w, h, deg, tag) => {
    const cx = E0 + 41.3, cy = N0 + 33.7, t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
    const at = (u, v) => [cx + u * c - v * sn, cy + u * sn + v * c];
    const plots = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const u = (i - cols / 2) * (w + 0.7), v = (j - rows / 2) * h;
      plots.push({ rings: [[at(u, v), at(u + w, v), at(u + w, v + h), at(u, v + h), at(u, v)]], species: (i + 2 * j) % 3 });
    }
    const all = plots.flatMap(q => q.rings.flat());
    return { epsg, plots, coverSpecies: Uint8Array.from(plots, q => q.species), plotIds: true, nSpecies: 3, footprint: convexHull(all),
      bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))],
      minFeature: 0.7, sig: `h31-${tag}` };
  };
  const sensors = [
    { sigmaX: 0, sigmaY: 0, mixThreshold: 0.9 }, { sigmaX: 0.3, sigmaY: 0.3, mixThreshold: 0.8 }, { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 },
    { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }, { sigmaX: 0.6, sigmaY: 1.1, mixThreshold: 0.75 },
    { sigmaX: 0.8, sigmaY: 0.8, offX: 0.4, offY: -0.3, mixThreshold: 0.85 }, { sigmaX: 2.4, sigmaY: 0.2, mixThreshold: 0.5 },
    { sigmaX: 1, sigmaY: 1, mixThreshold: 1.01 },                                   // nothing can be pure
    { sigmaX: 0.05, sigmaY: 0.05, offX: 2, offY: 0, mixThreshold: 0.9 },              // a kernel that underflows on the pixel itself
    { sigmaX: 0.25, sigmaY: 0.25, offX: 0.2, offY: 0.1, mixThreshold: 0.8 },          // a blur, but under a pixel's own footprint
    { sigmaX: 0, sigmaY: 0, mixThreshold: 0.75 }, { sigmaX: 0, sigmaY: 0, mixThreshold: 1.01 },   // no blur again: the pixel as a square
  ];
  // Any blur at all is a spot, read no narrower than a pixel's own footprint
  // along either axis; only no blur at all is the repo engine's square pixel.
  ok('three of these sensors have no blur and are the repo engine\'s, and the nine with one are spots, the narrow ones included',
    sensors.filter(s => !followsSpot(s)).length === 3 && sensors.filter(followsSpot).length === 9
    && followsSpot({ sigmaX: 0.05, sigmaY: 0.05 }) && followsSpot({ sigmaX: 2.4, sigmaY: 0 }) && !followsSpot({ sigmaX: 0, sigmaY: 0 }) && !followsSpot({ sigmaX: NaN, sigmaY: 1 }));
  const layouts = [];
  for (const pattern of ['row', 'col', 'checker', 'strip-row-2', 'strip-col-2']) {
    for (const [deg, spacing] of [[0, 0], [0, 0.6], [17, 0], [90, 0.4], [-33, 1.1], [180, 0]]) {
      layouts.push([`${pattern} ${deg} deg, alley ${spacing}`, () => ({ pattern, width: 3.3, spacing, rotationDeg: deg }), [E0 + 1.234, N0 - 0.777]]);
    }
  }
  for (const deg of [0, 12, 90, -45]) layouts.push([`block ${deg} deg`, (r, box) => blockAt(deg, r, box), [E0, N0]]);
  layouts.push(['block with no plan', () => ({ pattern: 'block', width: 2, spacing: 0, rotationDeg: 0 }), [E0, N0]]);
  for (const deg of [0, 23.5, 50.42]) {
    const plan = trial(4, 3, 9.1, 12.3, deg, `t${deg}`);
    layouts.push([`imported ${deg} deg`, () => ({ pattern: 'imported', width: 1, spacing: 0, rotationDeg: 0, imported: plan }), [0, 0]]);
  }
  const grids = [[36, 29, 2], [9, 7, 10], [1, 1, 5], [1, 23, 3], [31, 2, 2.5], [60, 44, 1]];

  let runs = 0, flatPixels = 0, spotRuns = 0, spotPixels = 0;
  const wrong = [], wrongCount = [], wrongVerdict = [], wrongNeed = [], wrongSpot = [];
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const [name, make, origin] of layouts) {
    for (const [nx, ny, r] of grids) {
      const box = boxOf(nx, ny, r, 0.5 * r * Math.floor(name.length % 3), 0);
      const layout = make(r, box);
      for (const sensor of sensors) {
        // The slow reference for every sensor on the small grids, for four on the large one.
        if (nx * ny > 2000 && ![sensors[0], sensors[2], sensors[3], sensors[5], sensors[10]].includes(sensor)) continue;
        const tag = `${name} | ${nx}x${ny} @${r} | ${JSON.stringify(sensor)}`;
        const got = simulateField(box, origin, layout, sensor);
        let ref = got;
        if (followsSpot(sensor)) {
          // The note's model, on a dozen pixels drawn anew for each run.
          spotRuns++;
          const picks = Array.from({ length: Math.min(12, nx * ny) }, () => Math.floor(rnd() * nx * ny));
          spotPixels += picks.length;
          const off = spotDisagreements(got, box, origin, layout, sensor, picks);
          if (off.length) wrongSpot.push(`${tag}: ${off[0]}`);
        } else {
          runs++;
          ref = simulateFieldReference(box, origin, layout, sensor);
          const d = differs(got, ref);
          if (d) wrong.push(`${tag}: ${d}`);
        }
        if (ref !== got) for (let k = 0; k < ref.purity.length; k++) if (ref.purity[k] === 1) flatPixels++;
        if (pureVerdictCount(ref.mixed) !== ref.pureCrop) wrongCount.push(tag);
        if (!sameArr(fieldVerdicts(box, origin, layout, sensor), ref.mixed)) wrongVerdict.push(tag);
        // Asked about some pixels only: those are the whole simulation's, the others read mixed (or off-trial, for a blind one).
        const need = Uint8Array.from({ length: nx * ny }, () => (rnd() < 0.3 ? 1 : 0));
        const part = fieldVerdicts(box, origin, layout, sensor, need);
        for (let k = 0; k < need.length; k++) {
          if (need[k] ? part[k] !== ref.mixed[k] : (part[k] !== MIXED && part[k] !== OFF_TRIAL.id)) { wrongNeed.push(`${tag} at ${k}`); break; }
        }
      }
    }
  }
  ok('with no blur simulateField equals the path through aggregate on every array and every figure', wrong.length === 0 && runs > 500,
    wrong.length ? wrong.slice(0, 3).join(' ;; ') : `${runs} simulations, ${layouts.length} layouts`);
  ok('for any blur it gives the note\'s model: purity, dominant cover and verdict, pixel for pixel, within the oracle\'s own error', wrongSpot.length === 0 && spotRuns > 1500,
    wrongSpot.length ? `${wrongSpot.length} runs off: ${wrongSpot.slice(0, 3).join(' ;; ')}` : `${spotRuns} simulations, ${spotPixels} pixels worked out the slow way`);
  ok('among them pixels settled without a sum (a purity of exactly 1), so the shortcut is exercised', flatPixels > 5000, `${flatPixels} pixels`);
  ok('fieldVerdicts is that simulation\'s verdict bytes', wrongVerdict.length === 0, wrongVerdict.slice(0, 2).join(' ;; '));
  ok('asked about some pixels only, it gives those the same verdict and never a pure one to the others', wrongNeed.length === 0, wrongNeed.slice(0, 2).join(' ;; '));
  ok('pureVerdictCount is the simulation\'s pure crop count, pixels half off the trial included in the reasoning', wrongCount.length === 0, wrongCount.slice(0, 2).join(' ;; '));

  // The fine cover map is no longer worked out a cell at a time along the pixel rows.
  {
    let bad = null, cells = 0;
    for (const [name, make, origin] of layouts) {
      if (name.startsWith('imported')) continue;
      const r = 2, nx = 13, ny = 9, box = boxOf(nx, ny, r), layout = make(r, box);
      const g = strideFor(r, minFeatureM(layout)), fine = r / g, rows = ny * g, cols = nx * g;
      const map = buildCropMap(box.utmBounds[0], box.utmBounds[1], rows, cols, fine, origin[0], origin[1], layout);
      const t = (layout.rotationDeg * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
      for (let rr = 0; rr < rows && !bad; rr++) for (let c = 0; c < cols; c++) {
        const dx = box.utmBounds[0] + (c + 0.5) * fine - origin[0], dy = box.utmBounds[1] + (rr + 0.5) * fine - origin[1];
        cells++;
        if (map[rr * cols + c] !== patternCultureUV(dx * cos + dy * sin, -dx * sin + dy * cos, layout)) { bad = `${name} at row ${rr}, column ${c}`; break; }
      }
    }
    ok('buildCropMap is patternCultureUV at every fine cell, along the pixel rows and turned', bad === null, bad ?? `${cells} cells`);
  }
  // Outside the plain case the driver still answers, through aggregate.
  {
    const box = boxOf(6, 5, 4), layout = { pattern: 'row', width: 3, spacing: 0, rotationDeg: 0 };
    const odd = { sigmaX: NaN, sigmaY: 0.5, mixThreshold: 0.9 };
    ok('a blur that is not a number goes through aggregate, as before', differs(simulateField(box, [E0, N0], layout, odd), simulateFieldReference(box, [E0, N0], layout, odd)) === null);
    const none = { res: 4, utmBounds: [E0, N0, E0, N0] };
    ok('and so does an extent with no pixel in it', differs(simulateField(none, [E0, N0], layout, sensors[0]), simulateFieldReference(none, [E0, N0], layout, sensors[0])) === null);
  }
}

console.log('\nH32. the pixels that hold within the CE90, without simulating the ones that cannot matter');
{
  const { simulateFieldReference } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const { heldMask, holdTracker, ce90For } = await import(path.join(BUILD, 'src/pixel-grid/resolving.mjs'));
  const { pixelVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/pixel-verdicts.mjs'));
  const { ladderStep, ladderSearch } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  // heldMask against robustMask on verdicts made up to hit every case.
  {
    let seed = 99, diff = 0, asked = 0, skipped = 0;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let trialNo = 0; trialNo < 40; trialNo++) {
      const n = 60;
      const pick = () => { const u = rnd(); return u < 0.15 ? MIXED : u < 0.2 ? BARE.id : u < 0.25 ? OFF_TRIAL.id : Math.floor(rnd() * 3); };
      const nominal = Uint8Array.from({ length: n }, pick);
      const shifted = Array.from({ length: 8 }, () => Uint8Array.from(nominal, v => (rnd() < 0.12 ? pick() : v)));
      const mask = heldMask(nominal, 8, (q, need) => {
        asked++;
        // What a placement returns for a pixel it was not asked about must not be read.
        return Uint8Array.from(shifted[q], (v, k) => (need[k] ? v : 77));
      });
      const want = robustMask(nominal, shifted);
      if (mask.some((v, k) => v !== want[k])) diff++;
      const none = heldMask(Uint8Array.from({ length: n }, () => MIXED), 8, () => { skipped++; return new Uint8Array(n); });
      if (none.some(v => v)) diff++;
    }
    ok('heldMask is robustMask, reading only the pixels it asked about', diff === 0 && asked > 0, `${asked} placements asked`);
    ok('and with no pure pixel left no placement is simulated at all', skipped === 0);
    const hold = holdTracker(Uint8Array.of(0, 1, MIXED, 2));
    hold.take(Uint8Array.of(0, 5, 0, 2));
    ok('holdTracker counts what is left and marks it', hold.left() === 2 && Array.from(hold.alive).join() === '1,0,0,1');
  }
  // The export's PURE_CE90 column against eight whole simulations, the image
  // landing along the plots' own sides and diagonals (landings, pixel-verdicts.ts).
  {
    const E0 = 619280, N0 = 5600840;
    const grid = { res: 2, utmBounds: [E0, N0, E0 + 80, N0 + 64] };
    const design = { nSpecies: 3, nBlocks: 2, plotLength: 14, plotWidth: 8, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 3 };
    const sensor = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 };
    let wrong = 0, held = 0;
    for (const deg of [0, 9]) {
      const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: deg, block: buildBlockPlan(design, blockPlacement(grid.utmBounds, [E0, N0], deg, 2, true)) };
      const v = pixelVerdicts(grid, [E0, N0], layout, sensor, 1.43);
      const nominal = simulateField(grid, [E0, N0], layout, sensor).mixed;
      const want = robustMask(nominal, ce90Shifts(1.43, deg).map(([dx, dy]) => simulateField(grid, [E0 - dx, N0 - dy], layout, sensor).mixed));
      if (v.robust.some((x, k) => x !== want[k]) || v.pure.some((x, k) => x !== (nominal[k] <= MAX_COVER ? 1 : 0))) wrong++;
      held += v.robust.reduce((a, x) => a + x, 0);
    }
    ok('pixelVerdicts marks the pixels eight whole simulations would', wrong === 0, `${wrong} of 2 layouts differ`);
    ok('and some of them hold, so the comparison is not of two empty sets', held >= 10, `${held} hold`);
  }
  // A rung is computed from plain data, so that a worker can be handed it.
  {
    const E0 = 619280, N0 = 5600840, epsg = 32631;
    const toLL = proj4(`+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`, 'EPSG:4326');
    const [w, so] = toLL.forward([E0, N0]), [e, n] = toLL.forward([E0 + 90, N0 + 70]);
    const aoi = [w, so, e, n];
    const design = { nSpecies: 3, nBlocks: 2, plotLength: 14, plotWidth: 8, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 3 };
    const origin = aoiUtmOrigin(aoi, epsg);
    const env = utmEnvelope(aoi, epsg);
    const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 9, block: buildBlockPlan(design, blockPlacement(env, origin, 9, 2, true)) };
    const ctx = { aoi, fieldRing: null, epsg, layout, threshold: 90, blockDesign: design, importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: true, geoManual: 0 };
    const rung = { id: 'pleiades', name: 'Pléiades MS', res: 2, sigmaX: 0.62, sigmaY: 0.62 };
    const here = ladderStep(ctx, 9, rung, true);
    const there = ladderStep(structuredClone(ctx), 9, rung, true);
    const flat = q => JSON.stringify(q, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v));
    ok('a rung computed from a copy of its context, as a worker gets it, is the same rung', flat(here) === flat(there), `${here.pureCount} pure of ${here.trialCount}`);
    ok('it carries the figures a row prints: the share, the pixels that hold, the CE90 of its own size',
      here.resolvingPct > 0 && here.geoRobust <= here.resolvingPct && here.geoRobustPure <= here.pureCount && here.ce90M === Math.round(ce90For(true, 0, 2) * 100) / 100,
      `${here.resolvingPct?.toFixed(1)} %, ${here.geoRobust?.toFixed(1)} % within ${here.ce90M} m`);
    // The same count by eight whole simulations of the rung's own box.
    const typed = ladderStep({ ...ctx, geoAuto: false, geoManual: 0 }, 9, rung, true);
    ok('with no geolocation error the rung has no CE90 figures and the same pure pixels', typed.geoRobust === undefined && typed.ce90M === undefined && typed.pureCount === here.pureCount);
    ok('with no trial there is no search to run', ladderSearch(ctx, rung) === null);
    ok('ce90For is the note\'s default while nothing is typed, else the figure typed at every size',
      Math.abs(ce90For(true, 3, 10) - (CE90_TO_SIGMA * 10) / 3) < 1e-12 && ce90For(false, 3, 10) === 3 && ce90For(false, 3, 0.5) === 3);
  }
}

console.log('\nH33. a block trial built from what is asked of it');
{
  // "Suggest a design": species, repetitions, pixels wanted in every micro-plot
  // and a satellite in, the smallest block trial that gives them out. The plot
  // search runs on a factorised count (one axis at a time), because every shape
  // has to be tried; what it settles on is counted by the engine. Both halves
  // are pinned: the factorised count IS the engine's, and the trial it returns
  // really gives every plot what was asked, with nothing smaller that would.
  const { suggestBlockDesign, plotPixels, plotCount, alleyInStep, axisShares } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { stakeMesh, fineCellsPerPixel } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const ce90Of = res => Math.round(((CE90_TO_SIGMA * res) / 3) * 100) / 100;
  const miniOf = (pu, pv, res, pa = 0.5, ba = 1.5) => ({ nSpecies: 2, nBlocks: 1, blocksPerRow: 1, seed: 1, plotAlley: pa, blockAlley: ba,
    plotLength: Math.round((pu * res - ba) * 100) / 100, plotWidth: Math.round((pv * res - pa) * 100) / 100 });
  const gOf = (d, res) => fineCellsPerPixel(res, { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: { design: d } });

  // The factorised count against the engine: every pitch, four sensors, two meshes, with and without a CE90.
  {
    let n = 0; const differ = [];
    for (const [res, sx, sy] of [[10, 0.59, 0.59], [2, 1.37, 1.37], [1.5, 0.6, 0.9], [0.5, 0, 0]]) {
      for (const ce of [0, ce90Of(res)]) for (let pu = 3; pu <= 9; pu += 2) for (let pv = 2; pv <= 8; pv += 3) for (const steps of [4, 5, 6]) {
        const d = miniOf(pu, pv, res);
        if (!(d.plotLength > 0.2) || !(d.plotWidth > 0.2)) continue;
        const sensor = { sigmaX: sx, sigmaY: sy, mixThreshold: 0.9 };
        const fast = plotCount(d.plotLength, d.plotWidth, res, gOf(d, res), sensor, ce, steps), eng = plotPixels(d, res, sensor, ce, steps);
        n++;
        if (fast.pure !== eng.pure || fast.held !== eng.held) differ.push(`${res} m, ${pu}x${pv} px, CE90 ${ce}, mesh ${steps}: ${fast.pure}/${fast.held} against ${eng.pure}/${eng.held}`);
      }
    }
    ok('the factorised count of a plot is the engine\'s count, pure and within the CE90', differ.length === 0 && n >= 150, differ.length ? differ.slice(0, 2).join(' ;; ') : `${n} plots`);
  }
  // One axis, by hand: a plot of exactly three pixels on the lattice, no blur.
  {
    const a = axisShares(0, 30, 10, 4, 0, -1, 4);
    ok('one axis with no blur is the plot\'s own share of each pixel', Array.from(a).join() === '0,1,1,1,0,0');
    const half = axisShares(5, 30, 10, 4, 0, -1, 4);
    ok('and a plot started mid-pixel holds half of the two pixels it cuts', Array.from(half).join() === '0,0.5,1,1,0.5,0');
    const blurred = axisShares(0, 30, 10, 4, 0.6, -1, 4);
    ok('a blur takes from the edge pixels and gives to the ones outside, symmetrically', blurred[2] > blurred[1] && Math.abs(blurred[1] - blurred[3]) < 1e-12 && blurred[0] > 0 && Math.abs(blurred[0] - blurred[4]) < 1e-12);
  }
  ok('the block alley of stacked rows is the plot alley plus whole pixels, never under what was asked',
    alleyInStep(0.5, 1.5, 2) === 2.5 && alleyInStep(0.5, 1.5, 0.5) === 1.5 && alleyInStep(0.5, 1.5, 10) === 10.5
    && alleyInStep(1, 1, 3) === 1 && alleyInStep(2, 1, 3) === 2 && alleyInStep(0, 0, 3) === 0);

  // What it builds.
  const sats = { pleiades: [2, 1.37], s2: [10, 0.59], spot: [1.5, 0.6], planet: [3, 1.37] };
  const ask = (sat, nSpecies, nBlocks, pixels, withCe90, extra = {}) => {
    const [res, sig] = sats[sat];
    return { nSpecies, nBlocks, pixels, res, sigmaX: sig, sigmaY: sig, threshold: 0.9, ce90M: withCe90 ? ce90Of(res) : 0, plotAlley: 0.5, blockAlley: 1.5, field: { u: 254, v: 244 }, ...extra };
  };
  const cases = [ask('pleiades', 4, 4, 16, true), ask('pleiades', 4, 4, 16, false), ask('s2', 4, 4, 4, true), ask('spot', 3, 6, 9, false), ask('planet', 6, 3, 9, true), ask('s2', 2, 1, 1, false)];
  {
    const wrong = [], loose = [], ragged = [];
    for (const q of cases) {
      const s = suggestBlockDesign(q);
      const tag = `${q.res} m, ${q.nSpecies} x ${q.nBlocks}, ${q.pixels} px${q.ce90M ? ', CE90' : ''}`;
      if (!s) { wrong.push(`${tag}: nothing`); continue; }
      const sensor = { sigmaX: q.sigmaX, sigmaY: q.sigmaY, mixThreshold: q.threshold }, d = s.design;
      // Every plot of the WHOLE trial, by the engine.
      const whole = plotPixels(d, q.res, sensor, q.ce90M);
      const got = whole.held ?? whole.pure;
      if (got < q.pixels || whole.pure !== s.pure || whole.held !== s.held) wrong.push(`${tag}: the whole trial keeps ${whole.pure}/${whole.held}, said ${s.pure}/${s.held}`);
      // A plot and its alley are whole pixels, both ways, and the design is what was asked for.
      const pu = (d.plotLength + d.blockAlley) / q.res, pv = (d.plotWidth + d.plotAlley) / q.res;
      if (Math.abs(pu - Math.round(pu)) > 1e-9 || Math.abs(pv - Math.round(pv)) > 1e-9 || Math.round(pu) !== s.pitchPx[0] || Math.round(pv) !== s.pitchPx[1]
        || d.nSpecies !== q.nSpecies || d.nBlocks !== q.nBlocks || d.plotAlley !== 0.5) ragged.push(tag);
      // Nothing smaller: no pitch of less area, within the same shapes, keeps as many.
      const [bu, bv] = s.pitchPx;
      for (let u = 1; u <= bu * 4 && !loose.includes(tag); u++) for (let v = Math.max(1, Math.ceil(u / 4)); v <= u * 4 && u * v < bu * bv; v++) {
        const m = miniOf(u, v, q.res, d.plotAlley, d.blockAlley);
        if (!(m.plotLength > 0.2) || !(m.plotWidth > 0.2)) continue;
        const c = plotCount(m.plotLength, m.plotWidth, q.res, gOf(m, q.res), sensor, q.ce90M, 6);
        if ((c.held ?? c.pure) >= q.pixels) { loose.push(`${tag}: ${u} x ${v} px would do, it gave ${bu} x ${bv}`); break; }
      }
    }
    ok('every plot of the trial it builds keeps the pixels asked for, by the engine on the whole trial', wrong.length === 0, wrong.length ? wrong.join(' ;; ') : `${cases.length} requests`);
    ok('a plot and its alley are a whole number of pixels both ways, and the species, the blocks and the plot alley are as asked', ragged.length === 0, ragged.join(' ;; '));
    ok('and no smaller plot would do', loose.length === 0, loose.join(' ;; '));
  }
  // With a geolocation error the count is the pixels that hold, and it costs ground.
  {
    const held = suggestBlockDesign(ask('pleiades', 4, 4, 16, true)), plain = suggestBlockDesign(ask('pleiades', 4, 4, 16, false));
    ok('with a CE90 the pixels asked for are the ones that hold within it, and the plots are larger for it',
      held.held >= 16 && held.pure > held.held && plain.held === null && plain.pure >= 16
      && held.design.plotLength * held.design.plotWidth > plain.design.plotLength * plain.design.plotWidth,
      `${held.design.plotLength} x ${held.design.plotWidth} m against ${plain.design.plotLength} x ${plain.design.plotWidth} m`);
  }
  // Alleys are asked for or not at all: with none the plots touch, and the trial takes less ground.
  {
    const bare = suggestBlockDesign({ ...ask('spot', 4, 4, 16, true), plotAlley: 0, blockAlley: 0 }), strips = suggestBlockDesign(ask('spot', 4, 4, 16, true));
    const d = bare.design, sensor = { sigmaX: 0.6, sigmaY: 0.6, mixThreshold: 0.9 };
    ok('with no alley asked for the plots touch: a plot is its whole pitch, and there is no bare ground in the trial',
      d.plotAlley === 0 && d.blockAlley === 0 && d.plotLength === bare.pitchPx[0] * 1.5 && d.plotWidth === bare.pitchPx[1] * 1.5
      && bare.footprint[0] === d.blocksPerRow * d.plotLength, `plots ${d.plotLength} x ${d.plotWidth} m, trial ${bare.footprint.join(' x ')} m`);
    ok('every plot still keeps what was asked, by the engine on the whole trial', (plotPixels(d, 1.5, sensor, ce90Of(1.5)).held ?? 0) >= 16);
    ok('and it takes no more ground than the same trial with alleys',
      bare.footprint[0] * bare.footprint[1] <= strips.footprint[0] * strips.footprint[1],
      `${Math.round(bare.footprint[0] * bare.footprint[1])} m2 against ${Math.round(strips.footprint[0] * strips.footprint[1])} m2 with 0.5 and 1.5 m alleys`);
  }
  // The arrangement: one that fits the field, and compact.
  {
    const open = suggestBlockDesign(ask('pleiades', 4, 4, 16, true, { field: null }));
    ok('with no field to fit it is compact, not a ribbon', open.fits === null && Math.max(...open.footprint) / Math.min(...open.footprint) < 2.5, `${open.footprint.join(' x ')} m`);
    const narrow = suggestBlockDesign(ask('pleiades', 4, 4, 16, true, { field: { u: 40, v: 2000 } }));
    ok('a narrow field gets the blocks stacked so that the trial fits it', narrow.fits === true && narrow.footprint[0] <= 40 && narrow.design.blocksPerRow < open.design.blocksPerRow,
      `${narrow.design.blocksPerRow} per row, ${narrow.footprint.join(' x ')} m`);
    ok('stacked rows keep every plot in step: the block alley is the plot alley plus whole pixels',
      narrow.alleyWidened && Math.abs(((narrow.design.blockAlley - narrow.design.plotAlley) / 2) % 1) < 1e-9
      && (plotPixels(narrow.design, 2, { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }, ce90Of(2)).held ?? 0) >= 16, `block alley ${narrow.design.blockAlley} m`);
    const small = suggestBlockDesign(ask('s2', 4, 4, 4, true, { field: { u: 60, v: 60 } }));
    ok('a field too small for any arrangement is told so, and the trial is still the smallest', small.fits === false && small.held >= 4);
  }
  ok('what no plot within the design\'s limits can give is answered with nothing, not with a guess',
    suggestBlockDesign({ ...ask('s2', 4, 4, 400, true), res: 60, ce90M: ce90Of(60) }) === null && suggestBlockDesign({ ...ask('s2', 4, 4, 4, false), res: 0 }) === null);
  // The staking mesh the suggestion counts on is the one stakeBlockPlan uses.
  {
    const design = { nSpecies: 3, nBlocks: 2, plotLength: 14, plotWidth: 8, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 3 };
    const sensor = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 };
    let same = 0, n = 0;
    for (const [w, h, res] of [[80, 64, 2], [300, 240, 2], [1200, 900, 3]]) {
      const extent = [0, 0, w, h], mesh = stakeMesh(extent, res);
      const place = blockPlacement(extent, [0, 0], 0, res, true);
      const own = stakeBlockPlan(design, place, [0, 0], 0, res, sensor, extent), told = stakeBlockPlan(design, place, [0, 0], 0, res, sensor, extent, mesh.steps);
      n++;
      if (own.offset.join() === told.offset.join() && mesh.steps >= 4 && mesh.steps <= 6) same++;
    }
    ok('stakeMesh gives the phases stakeBlockPlan tries on a field, small or large', same === n, `${same} of ${n}`);
  }
}

console.log('\nH34. a block trial sits inside its field, furthest from its edges');
{
  // A trial went on the middle of the field's BOX. On a traced parcel that is
  // an arbitrary point, and on an oblique one the trial hung out of a field
  // with room to spare. The seat (trial-seat.ts) is where its rectangle lies
  // furthest from the field's edges; a field that is a box keeps its middle.
  const { seatRect, fieldSeat, seatedPlacement } = await import(path.join(BUILD, 'src/pixel-grid/trial-seat.mjs'));
  const { ladderStep } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const { suggestBlockDesign } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { stakeMesh } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));

  const inRing = (ring, x, y) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const toRing = (ring, x, y) => {
    let d = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j], [bx, by] = ring[i], ex = bx - ax, ey = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
      d = Math.min(d, Math.hypot(ax + t * ex - x, ay + t * ey - y));
    }
    return d;
  };
  // A rectangle's margin by brute force: the points of its outline, each at its
  // own distance from the field's edge, counted negative outside. Nothing of
  // the search's own geometry is reused.
  const margin = (ring, c, w, h, deg = 0, per = 400) => {
    const t = (deg * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
    let m = Infinity;
    for (let k = 0; k < per; k++) for (const [lx, ly] of [[-w / 2 + (w * k) / per, -h / 2], [w / 2, -h / 2 + (h * k) / per], [w / 2 - (w * k) / per, h / 2], [-w / 2, h / 2 - (h * k) / per]]) {
      const x = c[0] + lx * cos - ly * sin, y = c[1] + lx * sin + ly * cos;
      const d = toRing(ring, x, y);
      m = Math.min(m, inRing(ring, x, y) ? d : -d);
    }
    return m;
  };

  const box = [[0, 0], [600, 0], [600, 300], [0, 300]];
  const inBox = seatRect(box, 280, 280);
  ok('in a field that is a box the seat is its middle, and the margin the room left on the short side',
    Math.abs(inBox.x - 300) < 1e-6 && Math.abs(inBox.y - 150) < 1e-6 && Math.abs(inBox.clearance - 10) < 1e-6,
    `${inBox.x.toFixed(3)}, ${inBox.y.toFixed(3)}, margin ${inBox.clearance.toFixed(3)} m`);
  const long = seatRect(box, 700, 100);
  ok('a rectangle too long for it sits in the middle, hanging out by the same length at both ends',
    Math.abs(long.x - 300) < 1e-6 && Math.abs(long.y - 150) < 1e-6 && Math.abs(long.clearance + 50) < 1e-6, `margin ${long.clearance.toFixed(3)} m`);

  // An oblique field that widens to one end: the middle of its box is inside
  // it, and a trial put there hangs out.
  const kite = [[0, 0], [1500, 900], [1500, 1500], [1100, 1500]];
  const seat = seatRect(kite, 280, 280);
  const mid = margin(kite, [750, 750], 280, 280), got = margin(kite, [seat.x, seat.y], 280, 280);
  ok('on an oblique field the middle of the box leaves the trial hanging out, and the seat has it wholly inside',
    inRing(kite, 750, 750) && mid < -20 && got > 100, `${mid.toFixed(1)} m at the middle of the box, ${got.toFixed(1)} m at the seat`);
  ok('the margin it reports is the rectangle\'s true distance to the field\'s edge', Math.abs(got - seat.clearance) < 0.5, `${seat.clearance.toFixed(2)} against ${got.toFixed(2)} m`);
  ok('and no place does better',
    (() => {
      let best = -Infinity;
      for (let x = 0; x <= 1500; x += 15) for (let y = 0; y <= 1500; y += 15) best = Math.max(best, margin(kite, [x, y], 280, 280, 0, 40));
      return best <= seat.clearance + 4 && best > seat.clearance - 15;
    })());
  ok('the same field and trial turned together give the same seat, turned',
    (() => {
      for (const deg of [30, -17, 90]) {
        const t = (deg * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
        const turned = seatRect(kite.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]), 280, 280, deg);
        if (Math.abs(turned.clearance - seat.clearance) > 1e-6) return false;
        if (Math.hypot(turned.x - (seat.x * cos - seat.y * sin), turned.y - (seat.x * sin + seat.y * cos)) > 1e-6) return false;
      }
      return true;
    })());
  ok('a trial turned in a field that is not has its own seat, inside too',
    (() => {
      const s30 = seatRect(kite, 280, 280, 30), m30 = margin(kite, [s30.x, s30.y], 280, 280, 30);
      return m30 > 100 && Math.abs(m30 - s30.clearance) < 0.5;
    })());
  // A field with a re-entrant corner: the trial fits one arm only.
  const ell = [[0, 0], [1000, 0], [1000, 300], [300, 300], [300, 1000], [0, 1000]];
  const arm = seatRect(ell, 500, 250);
  ok('in an L-shaped field the trial goes in the arm that holds it, though the middle of the box is outside the field',
    !inRing(ell, 500, 500) && Math.abs(arm.clearance - 25) < 1e-3 && Math.abs(margin(ell, [arm.x, arm.y], 500, 250) - 25) < 0.5 && arm.y < 300,
    `${arm.x.toFixed(1)}, ${arm.y.toFixed(1)}, margin ${arm.clearance.toFixed(4)} m`);
  const big = seatRect(kite, 900, 900);
  ok('where it fits nowhere the seat is where the least of it hangs out, and says so',
    big.clearance < 0 && inRing(kite, big.x, big.y) && margin(kite, [big.x, big.y], 900, 900, 0, 60) >= margin(kite, [750, 750], 900, 900, 0, 60) - 1,
    `${big.clearance.toFixed(1)} m`);
  ok('a ring closed on its first point is the same field, and a ring that encloses nothing has no seat',
    JSON.stringify(seatRect([...kite, kite[0]], 280, 280)) === JSON.stringify(seat) && seatRect([[0, 0], [10, 10]], 5, 5) === null && seatRect([[0, 0], [10, 10], [20, 20]], 5, 5) === null);

  // On the page: the field in longitude and latitude, the trial in the grid's metres.
  const E0 = 619280, N0 = 5600840, epsg = 32631;
  const toLL = proj4('+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs', 'EPSG:4326');
  const lngLat = ring => ring.map(([x, y]) => toLL.forward([E0 + x, N0 + y]));
  const aoiOf = ring => [Math.min(...ring.map(q => q[0])), Math.min(...ring.map(q => q[1])), Math.max(...ring.map(q => q[0])), Math.max(...ring.map(q => q[1]))];
  const boxOf = a => [[a[0], a[1]], [a[2], a[1]], [a[2], a[3]], [a[0], a[3]]];
  const field = lngLat(kite), aoi = aoiOf(field);
  ok('a field that is its own box has no seat to look for: the trial keeps the middle of the box',
    fieldSeat(boxOf(aoi), aoi, epsg, 280, 280, 0) === null && fieldSeat(null, aoi, epsg, 280, 280, 0) === null);
  const onPage = fieldSeat(field, aoi, epsg, 280, 280, 0);
  ok('a traced field has one, the same as its outline gives in metres',
    Math.hypot(onPage.centre[0] - (E0 + seat.x), onPage.centre[1] - (N0 + seat.y)) < 0.05 && Math.abs(onPage.clearance - seat.clearance) < 0.05
    && fieldSeat(field, aoi, epsg, 280, 280, 0) === onPage && fieldSeat(field, aoi, epsg, 300, 280, 0) !== onPage);

  // The plan the map draws and the table measures.
  {
    const design = { nSpecies: 4, nBlocks: 4, plotLength: 70, plotWidth: 70, plotAlley: 0, blockAlley: 0, blocksPerRow: 4, seed: 1 };
    const sensor = { sigmaX: 0.59, sigmaY: 0.59, mixThreshold: 0.9 }, r = 10;
    const origin = aoiUtmOrigin(aoi, epsg), env = utmEnvelope(aoi, epsg);
    const ext = [Math.floor(env[0] / r) * r, Math.floor(env[1] / r) * r, Math.ceil(env[2] / r) * r, Math.ceil(env[3] / r) * r];
    const utmRing = kite.map(([x, y]) => [E0 + x, N0 + y]);
    const cornersIn = plan => [[0, 0], [plan.totalU, 0], [plan.totalU, plan.totalV], [0, plan.totalV]]
      .filter(([du, dv]) => inRing(utmRing, origin[0] + plan.u0 + du, origin[1] + plan.v0 + dv)).length;
    const old = stakeBlockPlan(design, blockPlacement(ext, origin, 0, r, true), origin, 0, r, sensor, ext).plan;
    const now = stakeBlockPlan(design, seatedPlacement(design, field, aoi, epsg, ext, origin, 0, r, true), origin, 0, r, sensor, ext).plan;
    ok('the staked trial has its four corners in the field, where the middle of the box left one out', cornersIn(old) < 4 && cornersIn(now) === 4,
      `${cornersIn(old)} of 4 before, ${cornersIn(now)} of 4 now`);
    ok('on a field that is a box the placement is the one it was, to the last bit',
      JSON.stringify(seatedPlacement(design, boxOf(aoi), aoi, epsg, ext, origin, 0, r, true)) === JSON.stringify(blockPlacement(ext, origin, 0, r, true))
      && JSON.stringify(seatedPlacement(design, null, aoi, epsg, ext, origin, 0, r, true)) === JSON.stringify(blockPlacement(ext, origin, 0, r, true)));
    // The table: every plot keeps on the oblique field what it keeps in the
    // open, on a box of the same extent. The field's edge used to cut it.
    const ctx = ring => ({ aoi, fieldRing: ring, epsg, threshold: 90, blockDesign: design, importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined,
      geoAuto: true, geoManual: 0, layout: { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0 } });
    const rung = { id: 's2', name: 'Sentinel-2', res: r, sigmaX: 0.59, sigmaY: 0.59 };
    const open = ladderStep(ctx(boxOf(aoi)), 0, rung, true), oblique = ladderStep(ctx(field), 0, rung, true);
    ok('the satellites table counts in every plot of the oblique field what it counts in the open',
      open.plots.min > 0 && oblique.plots.min === open.plots.min && oblique.plotsRobust.min === open.plotsRobust.min && oblique.pureCount === open.pureCount,
      `min ${oblique.plots.min} pure, ${oblique.plotsRobust.min} within the CE90`);
  }
  // A large field, a small trial seated far from the middle of the box: its
  // phases are scored around the trial, not around the middle of the field.
  {
    const far = kite.map(([x, y]) => [2 * x, 2 * y]), fieldFar = lngLat(far), aoiFar = aoiOf(fieldFar);
    const design = { nSpecies: 3, nBlocks: 2, plotLength: 14, plotWidth: 8, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 3 };
    const sensor = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9 }, r = 2;
    const origin = aoiUtmOrigin(aoiFar, epsg), env = utmEnvelope(aoiFar, epsg);
    const ext = [Math.floor(env[0] / r) * r, Math.floor(env[1] / r) * r, Math.ceil(env[2] / r) * r, Math.ceil(env[3] / r) * r];
    const place = seatedPlacement(design, fieldFar, aoiFar, epsg, ext, origin, 0, r, true);
    const seated = stakeBlockPlan(design, place, origin, 0, r, sensor, ext);
    const central = stakeBlockPlan(design, blockPlacement(ext, origin, 0, r, true), origin, 0, r, sensor, ext);
    const { window: _w, ...blind } = place;
    const unseen = stakeBlockPlan(design, blind, origin, 0, r, sensor, ext);
    const away = Math.hypot(place.window[0] - (ext[0] + ext[2]) / 2, place.window[1] - (ext[1] + ext[3]) / 2);
    ok('a trial seated far from the middle of a large field is staked on the phase it would get in the middle',
      away > 500 && stakeMesh(ext, r).nx * r < away && seated.offset.join() === central.offset.join() && seated.offset.join() !== '0,0',
      `${Math.round(away)} m away, offset ${seated.offset.join(', ')}`);
    ok('which it was not while the phases were scored on the middle of the field',
      unseen.offset.join() === '0,0');
  }
  // The suggestion asks the outline, not the box.
  {
    const base = { nSpecies: 4, nBlocks: 4, pixels: 4, res: 10, sigmaX: 0.59, sigmaY: 0.59, threshold: 0.9, ce90M: 0, plotAlley: 0, blockAlley: 0, field: { u: 5000, v: 5000 } };
    const plain = suggestBlockDesign(base);
    const narrow = suggestBlockDesign({ ...base, fitsField: u => u <= plain.footprint[0] / 2 + 1 });
    const none = suggestBlockDesign({ ...base, fitsField: () => false });
    ok('an arrangement fits when the field\'s outline holds it, whatever the size of its box',
      plain.fits === true && narrow.fits === true && narrow.footprint[0] < plain.footprint[0] && none.fits === false,
      `${plain.footprint.join(' x ')} m, ${narrow.footprint.join(' x ')} m when the outline is narrower`);
    // A sliver across a box that would hold the trial four times over.
    const sliver = lngLat([[0, 0], [1500, 1400], [1500, 1500], [0, 100]]), aoiS = aoiOf(sliver);
    const fits = (u, v) => fieldSeat(sliver, aoiS, epsg, u, v, 0).clearance > 0;
    const inSliver = suggestBlockDesign({ ...base, pixels: 16, field: { u: 1500, v: 1500 }, fitsField: fits });
    ok('a sliver of a field across a large box holds no arrangement, and the suggestion says so', inSliver.fits === false, `${inSliver.footprint.join(' x ')} m`);
  }
}

console.log('\nH35. a block trial built at an angle to the pixel rows');
{
  // "add a rotation possibility in the design trial". Turned, every plot lies
  // its own way across the pixels: no plot stands for the others, so the whole
  // trial is counted where it will lie, by the table's own per-plot count, for
  // every size tried. Pinned here: that count IS the table's, and the trial
  // built keeps what was asked by the table itself.
  const { blockPlotCounts, ladderStep } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const { suggestBlockDesign } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { fieldSeat } = await import(path.join(BUILD, 'src/pixel-grid/trial-seat.mjs'));
  const fieldSeatOf = (f, u, v, deg) => fieldSeat(f.ring, f.aoi, 32631, u, v, deg).clearance;
  const E0 = 619280, N0 = 5600840, epsg = 32631;
  const toLL = proj4('+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs', 'EPSG:4326');
  const lngLat = ring => ring.map(([x, y]) => toLL.forward([E0 + x, N0 + y]));
  const aoiOf = ring => [Math.min(...ring.map(q => q[0])), Math.min(...ring.map(q => q[1])), Math.max(...ring.map(q => q[0])), Math.max(...ring.map(q => q[1]))];
  const square = lngLat([[0, 0], [1500, 0], [1500, 1500], [0, 1500]]), kite = lngLat([[0, 0], [1500, 900], [1500, 1500], [1100, 1500]]);
  const fields = [{ name: 'box', aoi: aoiOf(square), ring: null }, { name: 'oblique', aoi: aoiOf(kite), ring: kite }];
  const s2 = { id: 's2', name: 'Sentinel-2', res: 10, sigmaX: 0.59, sigmaY: 0.59 }, pl = { id: 'pleiades', name: 'Pléiades MS', res: 2, sigmaX: 1.37, sigmaY: 1.37 };
  const ctxOf = (f, design, deg, hold = true) => ({ aoi: f.aoi, fieldRing: f.ring, epsg, threshold: 90, blockDesign: design, importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined,
    geoAuto: hold, geoManual: 0, layout: { pattern: 'block', width: 2, spacing: 0, rotationDeg: deg } });

  // The lean count against the table's row.
  {
    const designs = [
      { nSpecies: 4, nBlocks: 4, plotLength: 70, plotWidth: 70, plotAlley: 0, blockAlley: 0, blocksPerRow: 4, seed: 1 },
      { nSpecies: 3, nBlocks: 5, plotLength: 85, plotWidth: 60, plotAlley: 2.5, blockAlley: 5, blocksPerRow: 2, seed: 7 },
      // Larger than the kite holds anywhere: the field's edge cuts it, and both must cut alike.
      { nSpecies: 6, nBlocks: 4, plotLength: 160, plotWidth: 110, plotAlley: 0, blockAlley: 0, blocksPerRow: 4, seed: 2 },
    ];
    let n = 0, cut = 0; const differ = [], inTheOpen = new Map();
    for (const f of fields) for (const d of designs) for (const deg of [0, 10, 30, -60, 90]) for (const hold of [true, false]) {
      const row = ladderStep(ctxOf(f, d, deg, hold), deg, s2, true), got = blockPlotCounts(ctxOf(f, d, deg, hold), deg, s2);
      n++;
      if (!row.plots || !got) { differ.push(`${f.name} ${d.nSpecies}x${d.nBlocks} ${deg} ${hold}: not counted`); continue; }
      // The box comes first: the oblique field cuts a trial when a plot keeps less there than in the open.
      const key = `${designs.indexOf(d)}|${deg}|${hold}`;
      if (f.name === 'box') inTheOpen.set(key, row.plots.min); else if (row.plots.min < inTheOpen.get(key)) cut++;
      if (got.pure !== row.plots.min || got.held !== (row.plotsRobust?.min ?? null)) differ.push(`${f.name} ${d.nSpecies}x${d.nBlocks} ${deg} ${hold}`);
    }
    ok('the count a turned trial is sized on is the satellites table\'s own, pure and within the CE90', differ.length === 0 && n === 60, `${n} rows${differ.length ? ', differ: ' + differ.slice(0, 3).join('; ') : ''}`);
    ok('trials cut by the field\'s edge included', cut > 0, `${cut} rows where a plot keeps less than in the open`);
    const fine = { id: 'fine', name: 'fine', res: 0.5, sigmaX: 0.6, sigmaY: 0.6 };
    ok('a trial the table does not count plot by plot has no count here either',
      blockPlotCounts(ctxOf(fields[0], designs[0], 30), 30, fine) === null && ladderStep(ctxOf(fields[0], designs[0], 30), 30, fine, true).plots === undefined);
  }

  // The trial built, turned.
  const request = (sat, hold, extra) => ({ nSpecies: 4, nBlocks: 4, pixels: 16, res: sat.res, sigmaX: sat.sigmaX, sigmaY: sat.sigmaY, threshold: 0.9,
    ce90M: hold ? Math.round(((CE90_TO_SIGMA * sat.res) / 3) * 100) / 100 : 0, plotAlley: 0, blockAlley: 0, ...extra });
  {
    const f = fields[0];
    let n = 0, short = 0, offStep = 0, calls = 0; const sizes = [];
    for (const [sat, hold] of [[s2, true], [s2, false], [pl, true]]) for (const deg of [10, 30, 45, -60]) {
      const countAt = d => { calls++; return blockPlotCounts(ctxOf(f, d, deg, hold), deg, sat); };
      const out = suggestBlockDesign(request(sat, hold, { field: { u: 1500, v: 1500 }, rotationDeg: deg, countAt }));
      const row = ladderStep(ctxOf(f, out.design, deg, hold), deg, sat, true);
      n++;
      if ((hold ? row.plotsRobust.min : row.plots.min) < 16 || out.angle !== deg || (out.held ?? out.pure) !== (hold ? row.plotsRobust.min : row.plots.min)) short++;
      if (out.pitchPx.some(p => Math.abs(p * 2 - Math.round(p * 2)) > 1e-9)) offStep++;
      // No more ground than the first square that does, from the size the pixel rows need upwards.
      const along = suggestBlockDesign(request(sat, hold, { field: { u: 1500, v: 1500 } }));
      let p = Math.floor(Math.sqrt(along.pitchPx[0] * along.pitchPx[1]) * 2) / 2;
      const sq = q => ({ ...out.design, plotLength: q * sat.res, plotWidth: q * sat.res });
      const enough = q => { const c = blockPlotCounts(ctxOf(f, sq(q), deg, hold), deg, sat); return (c.held ?? c.pure) >= 16; };
      while (!enough(p)) p += 0.5;
      if (out.pitchPx[0] * out.pitchPx[1] > p * p + 1e-9) short++;
      sizes.push(`${out.design.plotLength} x ${out.design.plotWidth}`);
    }
    ok('a trial built at an angle keeps the pixels asked for in every plot, by the satellites table', short === 0 && n === 12, `${n} builds, e.g. ${sizes[1]} m at 30 deg`);
    ok('its plots are sized by half pixels', offStep === 0);
    ok('and each build counts the whole trial a few times, not hundreds', calls / n < 30, `${(calls / n).toFixed(1)} counts a build`);
  }
  {
    const base = request(s2, true, { field: { u: 1500, v: 1500 } });
    const plain = suggestBlockDesign(base);
    const never = () => { throw new Error('counted'); };
    ok('along the pixel rows nothing changes and the whole trial is never counted',
      JSON.stringify(suggestBlockDesign({ ...base, rotationDeg: 0, countAt: never })) === JSON.stringify(plain) && plain.angle === 0);
    ok('a turned trial with nothing to count it on is answered with nothing', suggestBlockDesign({ ...base, rotationDeg: 20 }) === null);
    // A field given by its extent is a box: a turned trial fits it when its own box does.
    const f = fields[0], countAt = deg => d => blockPlotCounts(ctxOf(f, d, deg), deg, s2);
    const tight = suggestBlockDesign({ ...base, field: { u: 300, v: 300 } });
    const turned = suggestBlockDesign({ ...base, field: { u: 300, v: 300 }, rotationDeg: 45, countAt: countAt(45) });
    const t = Math.PI / 4, own = turned.footprint[0] * Math.cos(t) + turned.footprint[1] * Math.sin(t);
    ok('a box that holds the trial along the rows does not hold it turned, and the suggestion says so',
      tight.fits === true && turned.fits === false && own > 300, `its own box is ${own.toFixed(0)} m wide`);
    // An oblique field: the arrangement and the fit follow the outline at that angle.
    const kiteField = fields[1];
    const onKite = suggestBlockDesign({ ...base, rotationDeg: 31, countAt: d => blockPlotCounts(ctxOf(kiteField, d, 31), 31, s2),
      fitsField: (u, v) => fieldSeatOf(kiteField, u, v, 31) > 0 });
    const row = ladderStep(ctxOf(kiteField, onKite.design, 31), 31, s2, true);
    ok('on an oblique field a trial turned along it fits, and the table counts what was asked in every plot',
      onKite.fits === true && row.plotsRobust.min >= 16 && row.plotsRobust.min === onKite.held, `min ${row.plotsRobust.min} within the CE90`);
  }
  // "it looks like it could fit more repetitions by rotating the trial no ?" (2026-12-07). WorldView-2
  // pansharpened, 3 species, 10 pixels a plot within its CE90 (3.5 m): turned, the trial is larger
  // than the 20,000 pixels the table counts plot by plot from 6 repetitions, and the page never tried
  // it along the field. The build counts it up to SUGGEST_MAX_CELLS.
  {
    const { SUGGEST_MAX_CELLS } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
    const { trialFitsField, fieldAngle } = await import(path.join(BUILD, 'src/pixel-grid/trial-seat.mjs'));
    const t13 = (13 * Math.PI) / 180, cs = Math.cos(t13), sn = Math.sin(t13);
    const ring = lngLat([[0, 0], [160, 0], [160, 56], [0, 56]].map(([u, v]) => [u * cs - v * sn, u * sn + v * cs])), aoi = aoiOf(ring);
    const wv = { id: 'wv-ps', name: 'WV-2 pan', res: 0.4, sigmaX: 1.1 / 2.3548 / 0.4, sigmaY: 1.1 / 2.3548 / 0.4 };
    const ctx = (d, deg) => ({ aoi, fieldRing: ring, epsg, threshold: 90, blockDesign: d, importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined,
      geoAuto: false, geoManual: 0, geoProvider: true, placeFor: 'held', pageGeo: { auto: false, manualM: 0, provider: true }, layout: { pattern: 'block', width: 2, spacing: 0, rotationDeg: deg } });
    const { utmEnvelope } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
    const [e0, n0, e1, n1] = utmEnvelope(aoi, epsg), box = { u: e1 - e0, v: n1 - n0 };
    let calls = 0;
    const want = (n, deg, fitOnly) => suggestBlockDesign({ nSpecies: 3, nBlocks: n, pixels: 10, res: 0.4, sigmaX: wv.sigmaX, sigmaY: wv.sigmaY, threshold: 0.9, placeHeldM: 3.5, ce90M: 3.5,
      plotAlley: 0, blockAlley: 0, field: box, fitsField: (u, v) => trialFitsField(ring, aoi, epsg, u, v, deg, 0.4), seed: 1, rotationDeg: deg, fitOnly,
      countAt: deg % 90 ? d => { calls++; return blockPlotCounts(ctx(d, deg), deg, wv, { maxCells: SUGGEST_MAX_CELLS }); } : undefined });
    const fd = fieldAngle(ring, aoi, epsg);
    const along0 = want(14, 0), turned = want(14, fd, true), plain = want(14, fd, false);
    const check = turned && blockPlotCounts(ctx(turned.design, fd), fd, wv, { maxCells: Infinity });
    ok('a trial that fits a field only turned along it is counted at 0.4 m, and keeps the pixels asked for in every plot',
      fd === 13 && along0.fits === false && turned?.fits === true && blockPlotCounts(ctx(turned.design, fd), fd, wv) === null && check.held >= 10 && check.held === turned.held,
      `14 repetitions: ${along0.footprint.join(' x ')} m at 0°, ${turned?.footprint.join(' x ')} m turned ${fd}°, weakest plot ${check?.held} pixels within the CE90`);
    ok('the try along the field answers what it answers without it when the trial fits', JSON.stringify(turned) === JSON.stringify(plain));
    calls = 0;
    const none = want(20, fd, true), noneCalls = calls;
    calls = 0;
    const tooMany = suggestBlockDesign({ nSpecies: 8, nBlocks: 20, pixels: 10, res: 0.4, sigmaX: wv.sigmaX, sigmaY: wv.sigmaY, threshold: 0.9, placeHeldM: 3.5, ce90M: 3.5,
      plotAlley: 0, blockAlley: 0, field: box, fitsField: (u, v) => trialFitsField(ring, aoi, epsg, u, v, fd, 0.4), seed: 1, rotationDeg: fd, fitOnly: true,
      countAt: d => { calls++; return blockPlotCounts(ctx(d, fd), fd, wv, { maxCells: SUGGEST_MAX_CELLS }); } });
    ok('a try along the field that the field cannot hold counts nothing and answers nothing',
      tooMany === null && calls === 0, `8 species x 20 repetitions: ${calls} counts; 3 x 20 at ${fd}°: ${none ? `${none.footprint.join(' x ')} m` : 'none'} in ${noneCalls} counts`);
  }
}

console.log('\nH36. strips built from the pixels wanted in them');
{
  // "also do the suggest design for alternating row or column". A strip runs
  // the length of the field, so its pixels are its pixels across times its
  // length. First the pixels ACROSS, which is where the engine comes in: the
  // count is the engine's on the strips as the page slides them, and for a
  // count across the strips found are the thinnest. Then the pixels in the
  // whole strip, which is what is asked: the thinnest strips, widened only on
  // a field too short for them.
  const { suggestStrips, thinnestStripsAcross, stripPixels, stripLengths } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { fieldVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const base = [619283.7, 5600846.2];
  const ce90Of = res => Math.round(((CE90_TO_SIGMA * res) / 3) * 100) / 100;
  const s2 = { res: 10, sigmaX: 0.59, sigmaY: 0.59 }, pl = { res: 2, sigmaX: 1.37, sigmaY: 1.37 };
  const sensorOf = sat => ({ sigmaX: sat.sigmaX, sigmaY: sat.sigmaY, mixThreshold: 0.9 });

  // The count against whole simulations read the plain way: along the pixel
  // rows a strip's pure pixels are pixel rows, the same in every column, so one
  // column of the field is read from end to end and the runs of one crop are
  // the strips. Nothing of the slab is reused.
  const byRuns = (pattern, width, spacing, sat, ce90M) => {
    const sensor = sensorOf(sat), res = sat.res, n = 60;
    const [du, dv] = bestPhaseOffset(pattern, res, width, spacing, 0.9, base[0], base[1], sensor);
    const origin = [base[0] + du, base[1] + dv];
    const e0 = Math.floor(base[0] / res) * res - 30 * res, n0 = Math.floor(base[1] / res) * res - 30 * res;
    const grid = { res, utmBounds: [e0, n0, e0 + n * res, n0 + n * res] }, layout = { pattern, width, spacing, rotationDeg: 0 };
    const nominal = simulateField(grid, origin, layout, sensor).mixed;
    const held = ce90M > 0 ? robustMask(nominal, ce90Shifts(ce90M).map(([dx, dy]) => simulateField(grid, [origin[0] - dx, origin[1] - dy], layout, sensor).mixed)) : null;
    // The middle line across the strips: a column of pixels for rows, a row of pixels for columns.
    const line = Array.from({ length: n }, (_, j) => (pattern === 'row' ? j * n + 30 : 30 * n + j));
    const runs = keep => {
      const out = []; let cur = -1, len = 0, first = true;
      for (let j = 8; j < n - 8; j++) {
        const v = nominal[line[j]], sp = v <= 1 && keep(line[j]) ? v : -1;
        // A strip's pixels are one run of its crop: the gap between two strips ends it.
        if (v <= 1 && v === cur) { if (sp >= 0) len++; continue; }
        if (v <= 1) { if (cur >= 0 && !first) out.push(len); if (cur >= 0) first = false; cur = v; len = sp >= 0 ? 1 : 0; }
      }
      return out;
    };
    const pure = runs(() => true), kept = held ? runs(k => held[k]) : null;
    // Strips too narrow to keep one pure pixel leave no run to read: none across.
    const fewest = list => (list.length ? Math.min(...list) : 0);
    return { pure: fewest(pure), held: kept ? fewest(kept) : null, strips: pure.length };
  };
  {
    let n = 0; const differ = [];
    for (const sat of [s2, pl]) for (const pattern of ['row', 'col']) for (const [w, sp] of [[4, 0], [5, 0], [6, 0], [7, 1], [9, 0]]) for (const ce of [0, ce90Of(sat.res)]) {
      const width = w * sat.res - sp * (sat.res / 2), spacing = sp * (sat.res / 2);
      const got = stripPixels(pattern, width, spacing, 0, sat.res, sensorOf(sat), ce, base), want = byRuns(pattern, width, spacing, sat, ce);
      n++;
      if ((want.pure > 0 && want.strips < 2) || got.pure !== want.pure || got.held !== want.held) differ.push(`${pattern} ${width}+${spacing} m at ${sat.res} m, ce ${ce}: ${got.pure}/${got.held} against ${want.pure}/${want.held}`);
    }
    ok('the pixels across a strip are the pixel rows a whole simulation leaves pure in it, and the ones that hold', differ.length === 0 && n === 40, `${n} strips${differ.length ? ', ' + differ.slice(0, 2).join('; ') : ''}`);
    ok('strips with pure pixels and strips with none are both among them',
      stripPixels('row', 60, 0, 0, 10, sensorOf(s2), 0, base).pure >= 3 && stripPixels('row', 8, 0, 0, 2, sensorOf(pl), 0, base).pure === 0);
  }
  const ask = (sat, pixels, hold, extra) => ({ pattern: 'row', pixels, res: sat.res, sigmaX: sat.sigmaX, sigmaY: sat.sigmaY, threshold: 0.9, ce90M: hold ? ce90Of(sat.res) : 0, spacing: 0, base, ...extra });
  {
    let n = 0, wrong = 0, evenOnes = 0; const said = [], between = [];
    for (const sat of [s2, pl]) for (const pattern of ['row', 'col']) for (const pixels of [1, 3, 6]) for (const hold of [true, false]) for (const spacing of [0, 1.5]) {
      const out = thinnestStripsAcross(ask(sat, pixels, hold, { pattern, spacing }));
      const got = out.held ?? out.pure;
      const narrower = stripPixels(pattern, Math.round(((out.pitchPx - 0.25) * sat.res - spacing) * 100) / 100, spacing, 0, sat.res, sensorOf(sat), hold ? ce90Of(sat.res) : 0, base);
      n++;
      if (got < pixels || Math.abs(out.pitchPx * 4 - Math.round(out.pitchPx * 4)) > 1e-9 || !Number.isInteger(got) || !out.whole || out.angle !== 0) wrong++;
      if (out.even !== Number.isInteger(out.pitchPx)) wrong++;
      if (Math.abs(out.width + spacing - out.pitchPx * sat.res) > 1e-9 || out.spacing !== spacing) wrong++;
      if (narrower && (narrower.held ?? narrower.pure) >= pixels) wrong++;
      if (out.even) evenOnes++; else between.push(`${pattern} ${pixels} px ${hold ? 'held' : 'pure'} alley ${spacing} at ${sat.res} m: ${out.pitchPx} px`);
      if (pixels === 3 && hold && spacing === 0 && pattern === 'row') said.push(`${out.width} m at ${sat.res} m`);
    }
    ok('strips built along the pixel rows keep the pixels asked for across, a strip and its alley whole pixels or quarters of one, and a quarter pixel narrower would not do',
      wrong === 0 && n === 48, `${n} requests; 3 px across within the CE90: ${said.join(', ')}`);
    ok('a whole number of pixels is the answer most often, not always', evenOnes > 0.5 * n && evenOnes < n, `${evenOnes} of ${n}; between: ${between.join('; ')}`);
  }
  // "always put the thinnest rows or columns possible that achieve the wanted
  // number of pixels". Read the plain way again: one long column of a whole
  // simulation, strip by strip, where the page slides the strips to, for every
  // width a quarter pixel apart under the one built. None may keep the pixels
  // asked for in every strip.
  //
  // WHERE THE PAGE SLIDES THEM is the position with the most PURE pixels
  // (bestPhaseOffset), with or without a geolocation error. Under the repo
  // engine that was also where the most pixels held, at every width tried
  // here, and the check read "at any position on the lattice". Under the
  // note's spot the two can part: 30 m strips at 10 m keep two pure pixel rows
  // where the page puts them, 10 m from each edge, and neither holds within
  // the CE90; with one row down the middle of each strip instead, that row
  // holds. The second check pins it, so that nobody reads "thinnest" as more
  // than it is: thinnest for the page's own placement.
  {
    const everyStrip = (sat, wPx, phase, ce) => {
      const res = sat.res, nx = 12, ny = 200, sensor = sensorOf(sat), layout = { pattern: 'row', width: wPx * res, spacing: 0, rotationDeg: 0 };
      const grid = { res, utmBounds: [0, 0, nx * res, ny * res] }, origin = [0, phase * res];
      const nominal = fieldVerdicts(grid, origin, layout, sensor);
      const held = ce > 0 ? robustMask(nominal, ce90Shifts(ce).map(([dx, dy]) => fieldVerdicts(grid, [origin[0] - dx, origin[1] - dy], layout, sensor))) : null;
      const counts = new Map();
      for (let j = 0; j < ny; j++) {
        const i = Math.floor(((j + 0.5) * res - origin[1]) / (wPx * res));
        if (i * wPx * res + origin[1] < 12 * res || (i + 1) * wPx * res + origin[1] > (ny - 12) * res) continue;
        const k = j * nx + 6, c = counts.get(i) ?? 0;
        counts.set(i, c + (nominal[k] <= 1 && (!held || held[k]) ? 1 : 0));
      }
      return Math.min(...counts.values());
    };
    let n = 0; const thinner = [], built = [];
    for (const [sat, pixels, hold] of [[s2, 1, false], [s2, 1, true], [s2, 3, true], [s2, 2, false], [pl, 2, true], [pl, 1, false]]) {
      const ce = hold ? ce90Of(sat.res) : 0;
      const out = thinnestStripsAcross(ask(sat, pixels, hold, { base: [0, 0] }));
      n++; built.push(`${out.width} m`);
      for (let w = Math.max(1, out.pitchPx - 1.5); w < out.pitchPx - 1e-9; w += 0.25) {
        const [, dv] = bestPhaseOffset('row', sat.res, w * sat.res, 0, 0.9, 0, 0, sensorOf(sat));
        if (everyStrip(sat, w, dv / sat.res, ce) >= pixels) thinner.push(`${w} px at ${sat.res} m for ${pixels}`);
      }
    }
    ok('no thinner strips, where the page slides them, keep the pixels asked for in every strip', thinner.length === 0 && n === 6,
      thinner.length ? thinner.join('; ') : `built ${built.join(', ')}`);
    {
      const ce = ce90Of(10), [, dv] = bestPhaseOffset('row', 10, 30, 0, 0.9, 0, 0, sensorOf(s2));
      let elsewhere = 0;
      for (let k = 0; k < 24; k++) elsewhere = Math.max(elsewhere, everyStrip(s2, 3, (k / 24) * 3, ce));
      ok('the slide is for pure pixels, not for the ones that hold: 30 m strips at 10 m hold none where it puts them, and one a position further',
        everyStrip(s2, 3, dv / 10, 0) === 2 && everyStrip(s2, 3, dv / 10, ce) === 0 && elsewhere === 1, `${everyStrip(s2, 3, dv / 10, 0)} pure, ${everyStrip(s2, 3, dv / 10, ce)} held, ${elsewhere} held at the best position for it`);
    }
    const one = thinnestStripsAcross(ask(pl, 1, false, { base: [0, 0] }));
    ok('where a whole pixel more steps over the count asked for, the strips between are built: 9.5 m keeps one pure pixel at 2 m under a blur of 1.37 pixels, 8 m none, 10 m two',
      one.pitchPx === 4.75 && one.width === 9.5 && one.pure === 1 && !one.even
      && stripPixels('row', 8, 0, 0, 2, sensorOf(pl), 0, [0, 0]).pure === 0 && stripPixels('row', 10, 0, 0, 2, sensorOf(pl), 0, [0, 0]).pure === 2);
  }
  {
    const rows = thinnestStripsAcross(ask(s2, 3, true)), cols = thinnestStripsAcross(ask(s2, 3, true, { pattern: 'col' }));
    ok('rows and columns come out alike under a round blur', rows.width === cols.width && rows.held === cols.held);
    // A blur wider up and down than left to right: rows are blurred across, columns along.
    const tall = { res: 10, sigmaX: 0.3, sigmaY: 1.5 };
    const r2 = thinnestStripsAcross(ask(tall, 3, false)), c2 = thinnestStripsAcross(ask(tall, 3, false, { pattern: 'col' }));
    ok('and a blur wider one way asks for wider strips across it only', r2.width > c2.width, `rows ${r2.width} m, columns ${c2.width} m`);
    const held = thinnestStripsAcross(ask(s2, 3, true)), plain = thinnestStripsAcross(ask(s2, 3, false));
    ok('holding within the CE90 asks for wider strips than pure pixels do', held.width > plain.width && plain.held === null, `${held.width} against ${plain.width} m`);
  }
  {
    let n = 0, wrong = 0; const said = [];
    for (const sat of [s2, pl]) for (const pattern of ['row', 'col']) for (const deg of [20, -35, 60]) for (const hold of [true, false]) {
      const out = thinnestStripsAcross(ask(sat, 3, hold, { pattern, rotationDeg: deg }));
      const got = out.held ?? out.pure;
      const narrower = stripPixels(pattern, Math.round((out.pitchPx - 0.25) * sat.res * 100) / 100, 0, deg, sat.res, sensorOf(sat), hold ? ce90Of(sat.res) : 0, base);
      n++;
      if (got < 3 || out.whole || out.even || out.angle !== deg || Math.abs(out.pitchPx * 4 - Math.round(out.pitchPx * 4)) > 1e-9) wrong++;
      if (narrower && (narrower.held ?? narrower.pure) >= 3) wrong++;
      if (pattern === 'row' && hold && deg === 20) said.push(`${out.width} m at ${sat.res} m`);
    }
    ok('turned strips are sized by quarter pixels on the mean pixels across, and a quarter pixel narrower would not do', wrong === 0 && n === 24, `${n} requests; at 20 deg: ${said.join(', ')}`);
  }
  {
    // Counted from the field's corner, wherever that falls on the lattice.
    let short = 0;
    for (const corner of [[619280, 5600840], [619283.7, 5600846.2], [619288.1, 5600841.9], [0, 0]]) {
      const out = thinnestStripsAcross(ask(s2, 3, true, { base: corner }));
      const again = stripPixels('row', out.width, 0, 0, 10, sensorOf(s2), ce90Of(10), corner);
      if (again.held < 3 || again.held !== out.held) short++;
    }
    ok('the strips keep their pixels from any field corner', short === 0);
    ok('what no strip within the design\'s limits can give is answered with nothing',
      thinnestStripsAcross(ask(s2, 400, true)) === null && thinnestStripsAcross({ ...ask(s2, 3, true), res: 0 }) === null);
  }

  // The pixels in the WHOLE strip: what the panel asks for.
  {
    const ringOf = (w, h) => [[base[0], base[1]], [base[0] + w, base[1]], [base[0] + w, base[1] + h], [base[0], base[1] + h]];
    const one = thinnestStripsAcross(ask(s2, 1, true));
    const long = ringOf(1000, 600);
    const three = suggestStrips(ask(s2, 3, true, { ring: long })), ten = suggestStrips(ask(s2, 10, true, { ring: long })), sixty = suggestStrips(ask(s2, 60, true, { ring: long }));
    // "this would also fit for 10 px, so why is the 10 px much wider"
    ok('on a long field 3, 10 and 60 pixels a strip are the same strips, the thinnest that keep a pixel across',
      three.width === one.width && ten.width === one.width && sixty.width === one.width && ten.held === one.held,
      `${ten.width} m, against ${thinnestStripsAcross(ask(s2, 10, true)).width} m for 10 pixels across`);
    // A strip ends where the field does, and its two ends lose what its two
    // sides lose across: the width, less the pixels kept (30 m here).
    // ...plus a pixel, the field's edge falling anywhere on the lattice (40 m here).
    const lost = s => s.width - s.held * 10 + 10;
    const ends = lost(one);
    ok('and each says the length of strip that holds its count, its two ends included', ends > 10
      && three.lengthM === 30 + ends && ten.lengthM === 100 + ends && sixty.lengthM === 600 + ends
      && ten.onField.enough === ten.onField.strips && ten.onField.strips >= 14, `${ten.onField.strips} strips of 1000 m, ${ends} m lost at the ends`);
    // The ends are counted: a 100 m strip is good for 6 pixels along here, not for 10.
    {
      const hundred = ringOf(100, 600), along = Math.floor((100 - ends) / 10);
      const fits = suggestStrips(ask(s2, along, true, { ring: hundred })), over = suggestStrips(ask(s2, along + 1, true, { ring: hundred }));
      ok('a strip is not counted up to the field\'s edge: its ends are lost like its sides',
        along < 10 && fits.width === one.width && over.width > one.width, `${along} px along 100 m; one more needs ${over.width} m strips`);
    }
    // A field whose strips are 80 m long: eight pixels along.
    const short = ringOf(80, 600);
    const s10 = suggestStrips(ask(s2, 10, true, { ring: short })), s30 = suggestStrips(ask(s2, 30, true, { ring: short }));
    // The fewest pixels across that hold a count on strips of a given length, worked out apart:
    // each width's own clean pixels along (its ends lost), against the pixels along it needs.
    const acrossFor = (pixels, len) => {
      for (let k = 1; k <= pixels; k++) {
        const fit = thinnestStripsAcross(ask(s2, k, true));
        if (!fit) return null;
        if (Math.floor((len - lost(fit)) / 10 + 1e-9) >= Math.ceil(pixels / fit.held)) return fit;
      }
      return null;
    };
    const want10 = acrossFor(10, 80), want30 = acrossFor(30, 80);
    ok('on a short field the strips are widened until they hold the count, and no further',
      !!want10 && !!want30 && want10.held > one.held && want30.held > want10.held
      && s10.width === want10.width && s10.held === want10.held && s10.lengthM === Math.ceil(10 / s10.held) * 10 + lost(s10)
      && s30.width === want30.width && s30.held === want30.held && s30.lengthM === Math.ceil(30 / s30.held) * 10 + lost(s30)
      && s10.lengthM <= 80 && s30.lengthM <= 80
      && s10.onField.share >= 0.9 && s30.onField.share >= 0.9, `10 px: ${s10.width} m (${s10.held} across), 30 px: ${s30.width} m (${s30.held} across), against ${one.width} m on a long field`);
    // A field with no room for a strip's two ends: no width helps, so the thinnest strips, which say so.
    {
      const stub = suggestStrips(ask(s2, 5, true, { ring: ringOf(30, 600) }));
      ok('a field 30 m long gets the thinnest strips and is told none of them is long enough, not strips twice as wide',
        stub.width === one.width && stub.onField.enough === 0 && stub.onField.share === 0, `${stub.width} m strips, ${stub.onField.enough} of ${stub.onField.strips} long enough`);
    }
    const open = suggestStrips(ask(s2, 10, true));
    ok('with no field the thinnest strips are the answer, with the length they need', open.width === one.width && open.lengthM === 100 + ends && open.onField === null);
    const tiny = suggestStrips(ask(s2, 500, true, { ring: ringOf(30, 600) }));
    ok('a field too short at any width gets the thinnest strips, with how few of its strips are long enough, and never a strip a kilometre wide',
      tiny.width === one.width && tiny.onField.share < 0.9 && tiny.onField.enough === 0 && tiny.lengthM === 5000 + ends, `${tiny.width} m, ${tiny.onField.enough} of ${tiny.onField.strips} strips`);
    // Many pixels on a field of middling length: found in a few steps, and the thinnest that does.
    const mid = ringOf(300, 900);
    const m100 = suggestStrips(ask(s2, 100, true, { ring: mid })), under = thinnestStripsAcross(ask(s2, m100.held - 1, true));
    ok('a count that needs several pixels across is met by the thinnest strips that hold it on the field',
      m100.held * 30 >= 100 && under.held * 30 < 100 && m100.onField.share >= 0.9, `${m100.width} m keep ${m100.held} across over 30 pixels`);

    // The count a strip is promised, read off a whole simulation of the field:
    // every strip that lies whole in it holds the pixels asked for.
    const inField = (ring, fit, sat, hold) => {
      const res = sat.res, sensor = sensorOf(sat), P = fit.width + fit.spacing;
      const [, dv] = bestPhaseOffset('row', res, fit.width, fit.spacing, 0.9, base[0], base[1], sensor);
      const origin = [base[0], base[1] + dv];
      const w = ring[1][0] - ring[0][0], h = ring[2][1] - ring[0][1];
      const e0 = Math.floor(base[0] / res) * res, n0 = Math.floor(base[1] / res) * res, nx = Math.ceil((base[0] + w - e0) / res), ny = Math.ceil((base[1] + h - n0) / res);
      const grid = { res, utmBounds: [e0, n0, e0 + nx * res, n0 + ny * res] }, layout = { pattern: 'row', width: fit.width, spacing: fit.spacing, rotationDeg: 0 };
      const nominal = fieldVerdicts(grid, origin, layout, sensor);
      const held = hold ? robustMask(nominal, ce90Shifts(ce90Of(res)).map(([dx, dy]) => fieldVerdicts(grid, [origin[0] - dx, origin[1] - dy], layout, sensor))) : null;
      const counts = new Map();
      for (let k = 0; k < nominal.length; k++) {
        const E = e0 + ((k % nx) + 0.5) * res, N = n0 + (Math.floor(k / nx) + 0.5) * res;
        if (E < base[0] || E > base[0] + w || N < base[1] || N > base[1] + h) continue;
        const i = Math.floor((N - origin[1]) / P);
        // Strips whole in the field, across.
        if (i * P + origin[1] < base[1] || i * P + fit.width + origin[1] > base[1] + h) continue;
        counts.set(i, (counts.get(i) ?? 0) + (nominal[k] <= 1 && (!held || held[k]) ? 1 : 0));
      }
      return { fewest: Math.min(...counts.values()), strips: counts.size };
    };
    const onLong = inField(long, ten, s2, true), onShort = inField(short, s10, s2, true), onShort30 = inField(short, s30, s2, true);
    ok('by a whole simulation of the field every whole strip holds the pixels asked for',
      onLong.fewest >= 10 && onLong.strips >= 12 && onShort.fewest >= 10 && onShort30.fewest >= 30,
      `fewest ${onLong.fewest} on the long field, ${onShort.fewest} and ${onShort30.fewest} on the short one`);
    ok('and a strip is promised no more than a pixel or two a row under what it holds', onLong.fewest >= ten.held * 98 && onShort.fewest <= s10.held * 9,
      `${onLong.fewest} against ${ten.held} across over 100 pixels`);

    // An oblique field ends on short strips: they do not set the width.
    const kite = [[0, 0], [1500, 900], [1500, 1500], [1100, 1500]].map(([x, y]) => [base[0] + x, base[1] + y]);
    const onKite = suggestStrips(ask(s2, 10, true, { ring: kite }));
    ok('an oblique field\'s short end strips do not widen the others', onKite.width === one.width && onKite.onField.enough < onKite.onField.strips && onKite.onField.share >= 0.9,
      `${onKite.onField.enough} of ${onKite.onField.strips} strips are long enough, ${(100 * onKite.onField.share).toFixed(0)} % of the field`);
    // The lengths themselves: a field's strips, laid end to end and given their pitch, are the field.
    let worst = 0;
    for (const deg of [0, 30, -50]) for (const pattern of ['row', 'col']) {
      const lens = stripLengths(kite, pattern, 20, 5, deg, [base[0] + 3, base[1] + 7]);
      const area = 0.5 * Math.abs(kite.reduce((a, q, i) => { const r = kite[(i + 1) % kite.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0));
      worst = Math.max(worst, Math.abs(lens.reduce((a, b) => a + b, 0) * 25 - area) / area);
    }
    ok('strip lengths: the strips of a field, each times its pitch, add up to the field', worst < 0.03, `within ${(100 * worst).toFixed(1)} %`);
    ok('and in a box along the rows every strip is as long as the box', stripLengths(long, 'row', 40, 0, 0, base).every(len => Math.abs(len - 1000) < 1e-6)
      && stripLengths(long, 'col', 40, 0, 0, base).every(len => Math.abs(len - 600) < 1e-6));
  }
}

console.log('\nH37. a checkerboard built from the pixels wanted in a cell');
{
  // "the suggest design should be available for every configuration". A cell of
  // a checkerboard is a plot: asked for by the pure pixels it keeps, answered
  // with its side. Pinned: the count is a whole simulation's, read cell by cell,
  // and the cells built are the smallest the page's own sliding gives.
  const { suggestChecker, checkerPixels } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { fieldVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const base = [619283.7, 5600846.2];
  const ce90Of = res => Math.round(((CE90_TO_SIGMA * res) / 3) * 100) / 100;
  const s2 = { res: 10, sigmaX: 0.59, sigmaY: 0.59 }, pl = { res: 2, sigmaX: 1.06, sigmaY: 1.06 };
  const sensorOf = sat => ({ sigmaX: sat.sigmaX, sigmaY: sat.sigmaY, mixThreshold: 0.9 });
  // A whole simulation at the phase the page slides to, read cell by cell.
  const byCells = (width, spacing, sat, ce90M) => {
    const res = sat.res, sensor = sensorOf(sat), P = width + spacing, n = Math.ceil((8 * P) / res) + 16;
    const [du, dv] = bestPhaseOffset('checker', res, width, spacing, 0.9, base[0], base[1], sensor);
    const origin = [base[0] + du, base[1] + dv];
    const e0 = Math.floor(base[0] / res) * res - 8 * res, n0 = Math.floor(base[1] / res) * res - 8 * res;
    const grid = { res, utmBounds: [e0, n0, e0 + n * res, n0 + n * res] }, layout = { pattern: 'checker', width, spacing, rotationDeg: 0 };
    const nominal = fieldVerdicts(grid, origin, layout, sensor);
    const held = ce90M > 0 ? robustMask(nominal, ce90Shifts(ce90M).map(([dx, dy]) => fieldVerdicts(grid, [origin[0] - dx, origin[1] - dy], layout, sensor))) : null;
    const pure = new Map(), kept = new Map();
    for (let k = 0; k < nominal.length; k++) {
      const u = e0 + ((k % n) + 0.5) * res - origin[0], v = n0 + (Math.floor(k / n) + 0.5) * res - origin[1];
      const i = Math.floor(u / P), j = Math.floor(v / P);
      // Cells well inside the simulated square, so that none is cut by its edge.
      if (i < 1 || i > 6 || j < 1 || j > 6) continue;
      const key = i * 100 + j, mine = nominal[k] === (((i + j) % 2) + 2) % 2 && u - i * P < width && v - j * P < width;
      pure.set(key, (pure.get(key) ?? 0) + (mine ? 1 : 0));
      kept.set(key, (kept.get(key) ?? 0) + (mine && held && held[k] ? 1 : 0));
    }
    return { pure: Math.min(...pure.values()), held: held ? Math.min(...kept.values()) : null };
  };
  {
    let n = 0; const differ = [];
    for (const sat of [s2, pl]) for (const [w, sp] of [[4, 0], [5, 0], [7, 0], [6, 1], [5.5, 0]]) for (const ce of [0, ce90Of(sat.res)]) {
      const width = w * sat.res - sp * (sat.res / 2), spacing = sp * (sat.res / 2);
      const got = checkerPixels(width, spacing, 0, sat.res, sensorOf(sat), ce, base), want = byCells(width, spacing, sat, ce);
      n++;
      if (got.pure !== want.pure || got.held !== want.held) differ.push(`${width}+${spacing} m at ${sat.res} m, ce ${ce}: ${got.pure}/${got.held} against ${want.pure}/${want.held}`);
    }
    ok('the pixels of a cell are the ones a whole simulation leaves pure in the cell that keeps the fewest, and the ones that hold', differ.length === 0 && n === 20,
      `${n} checkerboards${differ.length ? ', ' + differ.slice(0, 2).join('; ') : ''}`);
  }
  const ask = (sat, pixels, hold, extra) => ({ pixels, res: sat.res, sigmaX: sat.sigmaX, sigmaY: sat.sigmaY, threshold: 0.9, ce90M: hold ? ce90Of(sat.res) : 0, spacing: 0, base, ...extra });
  {
    let n = 0, wrong = 0; const said = [];
    for (const sat of [s2, pl]) for (const pixels of [1, 4, 16]) for (const hold of [true, false]) for (const spacing of [0, 1.5]) for (const deg of [0, 25]) {
      const out = suggestChecker(ask(sat, pixels, hold, { spacing, rotationDeg: deg }));
      const got = out.held ?? out.pure;
      const smaller = checkerPixels(Math.round(((out.pitchPx - 0.25) * sat.res - spacing) * 100) / 100, spacing, deg, sat.res, sensorOf(sat), hold ? ce90Of(sat.res) : 0, base);
      n++;
      if (got < pixels || out.angle !== deg || out.whole !== (deg === 0) || out.even !== (deg === 0 && Number.isInteger(out.pitchPx))) wrong++;
      if (Math.abs(out.pitchPx * 4 - Math.round(out.pitchPx * 4)) > 1e-9 || Math.abs(out.width + spacing - out.pitchPx * sat.res) > 1e-9 || out.spacing !== spacing) wrong++;
      if (deg === 0 && !Number.isInteger(got)) wrong++;
      if (smaller && (smaller.held ?? smaller.pure) >= pixels) wrong++;
      if (pixels === 16 && hold && spacing === 0) said.push(`${out.width} m at ${sat.res} m${deg ? ' turned' : ''}`);
    }
    ok('the cells built keep the pixels asked for, a cell and its alley whole pixels or quarters of one, and a quarter pixel smaller would not do',
      wrong === 0 && n === 48, `${n} requests; 16 px within the CE90: ${said.join(', ')}`);
  }
  ok('holding within the CE90 asks for larger cells than pure pixels do, and more pixels for larger cells',
    suggestChecker(ask(s2, 16, true)).width > suggestChecker(ask(s2, 16, false)).width && suggestChecker(ask(s2, 16, true)).width > suggestChecker(ask(s2, 4, true)).width);
  ok('what no cell within the design\'s limits can give is answered with nothing',
    suggestChecker(ask(s2, 100000, true)) === null && suggestChecker({ ...ask(s2, 4, true), res: 0 }) === null);
}

console.log('\nH38. the largest plots a field holds');
{
  // "add an option to have the max amount of pure pixels given the parcel": the
  // most pixels a plot can keep is what the largest plots that fit keep.
  const { largestPlots } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { trialFitsField } = await import(path.join(BUILD, 'src/pixel-grid/trial-seat.mjs'));
  const design = { nSpecies: 4, nBlocks: 4, plotLength: 70, plotWidth: 70, plotAlley: 0, blockAlley: 0, blocksPerRow: 4, seed: 1 };
  const inBox = (w, h) => (u, v) => u <= w + 1e-9 && v <= h + 1e-9;
  const sq = largestPlots(design, inBox(300, 300));
  ok('in a square field the plots grow until the trial is the field', sq.perRow === 4 && Math.abs(sq.scale * 70 - 75) < 0.01 && Math.abs(sq.footprint[0] - 300) < 0.05 && Math.abs(sq.footprint[1] - 300) < 0.05,
    `plots ${(sq.scale * 70).toFixed(2)} m`);
  const narrow = largestPlots(design, inBox(150, 1000));
  ok('in a narrow field the blocks are arranged the way that lets the plots grow the most', narrow.perRow === 2 && Math.abs(narrow.scale * 70 - 75) < 0.01,
    `${narrow.perRow} per row, plots ${(narrow.scale * 70).toFixed(2)} m, against ${(largestPlots({ ...design, nBlocks: 1 }, inBox(150, 1000)).scale * 70).toFixed(0)} m for one block`);
  // Two species, two blocks in a 400 x 800 m field: stacked or side by side, the plots reach 200 m either way.
  const two = { ...design, nSpecies: 2, nBlocks: 2 };
  ok('the design\'s own arrangement is kept when another does no better, and left when another does',
    largestPlots({ ...two, blocksPerRow: 1 }, inBox(400, 800)).perRow === 1 && largestPlots({ ...two, blocksPerRow: 2 }, inBox(400, 800)).perRow === 2
    && Math.abs(largestPlots({ ...two, blocksPerRow: 1 }, inBox(400, 800)).scale * 70 - 200) < 0.01
    && largestPlots({ ...design, blocksPerRow: 2 }, inBox(300, 300)).perRow === 4);
  ok('alleys are kept as they are and only the plots grow',
    (() => { const d = { ...design, plotAlley: 2, blockAlley: 6 }, g = largestPlots(d, inBox(300, 300)); return Math.abs(4 * (g.scale * 70) + 3 * 6 - 300) < 0.05 || Math.abs(4 * (g.scale * 70) + 3 * 2 - 300) < 0.05; })());
  ok('a plot that is not square keeps its shape',
    (() => { const g = largestPlots({ ...design, plotLength: 80, plotWidth: 40 }, inBox(400, 400)); return g.scale * 80 <= 100 + 0.01 && g.scale * 40 * 4 <= 400 + 0.01 && g.scale > 1; })());
  ok('a field no size of the trial fits has no largest plots', largestPlots(design, inBox(1, 1)) === null && largestPlots(design, () => false) === null);
  // The fit itself, on the page's field.
  const E0 = 619280, N0 = 5600840, epsg = 32631;
  const toLL = proj4('+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs', 'EPSG:4326');
  const ring = [[0, 0], [1500, 900], [1500, 1500], [1100, 1500]].map(([x, y]) => toLL.forward([E0 + x, N0 + y]));
  const aoi = [Math.min(...ring.map(q => q[0])), Math.min(...ring.map(q => q[1])), Math.max(...ring.map(q => q[0])), Math.max(...ring.map(q => q[1]))];
  const fits = margin => (u, v) => trialFitsField(ring, aoi, epsg, u, v, 0, margin);
  const onKite = largestPlots(design, fits(10)), tight = largestPlots(design, fits(0));
  ok('on a traced field the largest trial lies inside the outline, and a margin asked for makes it smaller',
    onKite.scale > 1 && tight.scale > onKite.scale && fits(10)(onKite.footprint[0], onKite.footprint[1]) && !fits(10)(onKite.footprint[0] * 1.02, onKite.footprint[1] * 1.02),
    `plots ${(onKite.scale * 70).toFixed(1)} m a pixel clear of the edge, ${(tight.scale * 70).toFixed(1)} m touching it`);
  const box = [[aoi[0], aoi[1]], [aoi[2], aoi[1]], [aoi[2], aoi[3]], [aoi[0], aoi[3]]];
  ok('a field that is a box holds a turned trial when it holds the trial\'s own box',
    trialFitsField(box, aoi, epsg, 1000, 1000, 0) && !trialFitsField(box, aoi, epsg, 1200, 1200, 45) && trialFitsField(box, aoi, epsg, 1200, 1200, 0, 100) && !trialFitsField(box, aoi, epsg, 1200, 1200, 0, 200));
}

console.log('\nH39. what an outside review of the code found (2026-11-22)');
{
  const { fieldVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const { fieldSeat, trialFitsField } = await import(path.join(BUILD, 'src/pixel-grid/trial-seat.mjs'));
  const { suggestBlockDesign } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { ladderStep } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const { latticePhase, geolocRes } = await import(path.join(BUILD, 'src/pixel-grid/sensors.mjs'));
  const { landings, pixelVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/pixel-verdicts.mjs'));
  const { ce90For } = await import(path.join(BUILD, 'src/pixel-grid/resolving.mjs'));
  const S2 = { sigmaX: 0.59, sigmaY: 0.59, mixThreshold: 0.9, offX: 0, offY: 0 };
  const near = (a, b, tol) => Math.abs(a - b) <= tol;

  // (1) THE SLIDE. The density of pure pixels at a phase, on a field large
  // enough to be its own yardstick and counted away from its edge, against the
  // phase the search picks. Every phase is tried by brute force, a 24th of a
  // pixel apart both ways.
  {
    const dens = (pattern, res, width, spacing, sensor, ox, oy, n, pad = 10) => {
      const N = n + 2 * pad;
      const v = fieldVerdicts({ res, utmBounds: [-pad * res, -pad * res, (n + pad) * res, (n + pad) * res] }, [ox, oy], { pattern, width, spacing, rotationDeg: 0 }, sensor);
      let pure = 0;
      for (let r = pad; r < pad + n; r++) for (let c = pad; c < pad + n; c++) if (v[r * N + c] <= MAX_COVER) pure++;
      return pure;
    };
    const cases = [
      ['a checkerboard of 70 m cells under the Sentinel-2 blur', 'checker', 10, 70, 0, S2, [[5, 5], [1.3, 8.2], [6.6, 2.1]], 84],
      ['a checkerboard with an alley', 'checker', 10, 30, 10, S2, [[5, 5], [7.7, 0.4]], 84],
      ['rows whose period is 48 pixels', 'row', 1, 48, 0, { ...S2, sigmaX: 0.3, sigmaY: 0.3 }, [[0, 0.5], [0, 0.31]], 96],
      ['rows of 12 pixels under the PlanetScope blur', 'row', 3, 36, 0, { ...S2, sigmaX: 1.37, sigmaY: 1.37 }, [[0, 0.4], [0, 1.9]], 96],
      ['columns with an alley', 'col', 10, 30, 5, S2, [[3.3, 0]], 84],
    ];
    for (const [name, pattern, res, width, spacing, sensor, origins, n] of cases) {
      let worst = Infinity, top = 0;
      for (const [ox, oy] of origins) {
        const [du, dv] = bestPhaseOffset(pattern, res, width, spacing, sensor.mixThreshold, ox, oy, sensor);
        const got = dens(pattern, res, width, spacing, sensor, ox + du, oy + dv, n);
        let best = 0;
        const us = pattern === 'row' ? [0] : Array.from({ length: 24 }, (_, i) => (i * res) / 24);
        const vs = pattern === 'col' ? [0] : Array.from({ length: 24 }, (_, i) => (i * res) / 24);
        for (const a of us) for (const b of vs) best = Math.max(best, dens(pattern, res, width, spacing, sensor, a, b, n));
        worst = Math.min(worst, got - best); top = best;
        ok(`${name}, from (${ox}, ${oy}): the shift is under one pixel`, du >= 0 && dv >= 0 && du < res && dv < res, `${du.toFixed(3)}, ${dv.toFixed(3)}`);
      }
      ok(`${name}: the slide reaches the best phase there is`, worst >= 0, `${top} pure pixels at the best phase, ${worst} from it at worst`);
    }
  }

  // (2) WHERE THE IMAGE CAN LAND. The push a border fears most is the one
  // square to it: with the eight directions on the plots' own axes it is the
  // full CE90 at any angle; on the grid's axes it was 0.924 of it at 22.5 degrees.
  {
    const reach = (shifts, deg) => Math.min(...[0, 90, 180, 270].map(q => {
      const t = ((deg + q) * Math.PI) / 180;
      return Math.max(...shifts.map(([x, y]) => x * Math.cos(t) + y * Math.sin(t)));
    }));
    ok('a plot turned 22.5 degrees is pushed the whole CE90 towards each border', near(reach(ce90Shifts(10, 22.5), 22.5), 10, 1e-9)
      && near(reach(ce90Shifts(10), 22.5), 10 * Math.cos(Math.PI / 8), 1e-9), `${reach(ce90Shifts(10, 22.5), 22.5).toFixed(3)} m, against ${reach(ce90Shifts(10), 22.5).toFixed(3)} m on the grid's axes`);
    ok('along the pixel rows the eight are what they were, to the bit', ce90Shifts(3.5, 0).every(([x, y], i) => x === ce90Shifts(3.5)[i][0] && y === ce90Shifts(3.5)[i][1]) && ce90Shifts(3.5, 0)[0][0] === 3.5);
    ok('and none without an error', ce90Shifts(0, 30).length === 0);
    // Strips of one crop share a cover id: a rim point can land in the NEXT
    // strip of that crop, with the other crop's strip in between.
    const sharp = { sigmaX: 0.2, sigmaY: 0.2, mixThreshold: 0.9 };
    const rows = { pattern: 'row', width: 3, spacing: 0, rotationDeg: 0 };
    const grid = { res: 0.5, utmBounds: [0, 0, 30, 30] };
    const far = pixelVerdicts(grid, [0, 0], rows, sharp, 18), near1 = pixelVerdicts(grid, [0, 0], rows, sharp, 0.5);
    ok('rows 3 m wide hold nothing against an 18 m CE90, in the export as in the table', landings(rows, 18).hopeless && far.robust.every(v => v === 0) && far.pure.some(v => v === 1));
    ok('and still hold their middle against half a metre', !landings(rows, 0.5).hopeless && near1.robust.some(v => v === 1) && near1.robust.every((v, k) => !v || near1.pure[k]));
    const block = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 30, block: { design: { plotLength: 12, plotWidth: 8 } } };
    ok('a block trial goes by its plot\'s short side, and its landings by its angle',
      landings(block, 4).hopeless && !landings(block, 3.9).hopeless && near(landings(block, 2).lands[0][0], 2 * Math.cos(Math.PI / 6), 1e-12));
  }

  // (3) A FIELD THAT IS HALF ITS BOX.
  {
    const epsg = 32631, aoi = [4.700, 50.600, 4.704, 50.602];
    const tri = [[4.700, 50.600], [4.704, 50.600], [4.704, 50.602], [4.700, 50.600]];
    const box = [[4.700, 50.600], [4.704, 50.600], [4.704, 50.602], [4.700, 50.602], [4.700, 50.600]];
    ok('a right-angled triangle on three corners of its box is not the box', fieldSeat(tri, aoi, epsg, 100, 60, 0) !== null && fieldSeat(box, aoi, epsg, 100, 60, 0) === null);
    ok('and does not hold a trial that only the box holds', !trialFitsField(tri, aoi, epsg, 250, 190, 0) && trialFitsField(box, aoi, epsg, 250, 190, 0) && trialFitsField(tri, aoi, epsg, 100, 60, 0));
  }

  // (4) EACH SATELLITE ON ITS OWN LATTICE.
  {
    ok('native Landsat sits half a pixel off, the others on whole pixels', latticePhase('ls-30', 30, 32631).join() === '15,15'
      && latticePhase('hls-30', 30, 32631).join() === '0,0' && latticePhase('s2-10', 10, 32631).join() === '0,0' && latticePhase('s2-60', 60, 32631).join() === '0,0');
    ok('south of the equator the same lattices read 10, 25 and 40 m in a southern frame', latticePhase('hls-30', 30, 32731).join() === '0,10'
      && latticePhase('ls-30', 30, 32731).join() === '15,25' && latticePhase('s2-60', 60, 32731).join() === '0,40' && latticePhase('s2-20', 20, 32731).join() === '0,0');
    ok('a tasked sensor has no lattice of its own', latticePhase('planet', 3, 32631).join() === '0,0' && latticePhase('custom', 5, 32731).join() === '0,0' && latticePhase('nothing', 5, 32631).join() === '0,0');
    const epsg = 32631, toLL = proj4(`+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`, 'EPSG:4326');
    const E0 = 619200, N0 = 5600400;
    const [w, so] = toLL.forward([E0, N0]), [e, n] = toLL.forward([E0 + 240, N0 + 480]);
    const aoi = [w, so, e, n], env = utmEnvelope(aoi, epsg);
    // Strips of four Landsat pixels: two across stay clear of both edges under this blur.
    const ctx = { aoi, fieldRing: null, epsg, layout: { pattern: 'row', width: 120, spacing: 0, rotationDeg: 0 }, threshold: 90,
      blockDesign: { nSpecies: 2, nBlocks: 1, plotLength: 10, plotWidth: 10, plotAlley: 0, blockAlley: 0, blocksPerRow: 1, seed: 1 },
      importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: false, geoManual: 0 };
    const cells = p => (Math.ceil((env[2] - p) / 30) - Math.floor((env[0] - p) / 30)) * (Math.ceil((env[3] - p) / 30) - Math.floor((env[1] - p) / 30));
    const hls = ladderStep(ctx, 0, { id: 'hls-30', name: 'Landsat HLS', res: 30, sigmaX: 0.55, sigmaY: 0.55 }, true);
    const ls = ladderStep(ctx, 0, { id: 'ls-30', name: 'Landsat C2', res: 30, sigmaX: 0.55, sigmaY: 0.55 }, true);
    ok('the Landsat C2 row is counted on Landsat\'s pixels, half a pixel from the HLS row\'s', hls.mixed.length === cells(0) && ls.mixed.length === cells(15) && cells(0) !== cells(15),
      `${hls.mixed.length} pixels over the field on the HLS lattice, ${ls.mixed.length} on Landsat's`);
    ok('and each row finds pure pixels in the strips on its own lattice', ls.pureCount > 0 && hls.pureCount > 0, `${hls.pureCount} on HLS, ${ls.pureCount} on Landsat C2`);
  }

  // (5) SENTINEL-2 LANDS IN ONE PLACE, WHICHEVER BAND IS READ.
  {
    ok('its 20 m and 60 m bands take a third of the 10 m pixel', geolocRes('s2-20', 20) === 10 && geolocRes('s2-60', 60) === 10 && geolocRes('s2-10', 10) === 10
      && geolocRes('hls-30', 30) === 30 && geolocRes('planet', 3) === 3 && geolocRes('custom', 7) === 7);
    const epsg = 32631, toLL = proj4(`+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`, 'EPSG:4326');
    const [w, so] = toLL.forward([619200, 5600400]), [e, n] = toLL.forward([619200 + 600, 5600400 + 600]);
    const ctx = { aoi: [w, so, e, n], fieldRing: null, epsg, layout: { pattern: 'row', width: 200, spacing: 0, rotationDeg: 0 }, threshold: 90,
      blockDesign: { nSpecies: 2, nBlocks: 1, plotLength: 10, plotWidth: 10, plotAlley: 0, blockAlley: 0, blocksPerRow: 1, seed: 1 },
      importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: true, geoManual: 0 };
    const twenty = ladderStep(ctx, 0, { id: 's2-20', name: 'Sentinel-2', res: 20, sigmaX: 0.62, sigmaY: 0.62 }, true);
    const ten = ladderStep(ctx, 0, { id: 's2-10', name: 'Sentinel-2', res: 10, sigmaX: 0.59, sigmaY: 0.59 }, true);
    ok('so the 20 m row holds against the 10 m row\'s CE90, 7.15 m, not 14.31 m', twenty.ce90M === ten.ce90M && ten.ce90M === Math.round(ce90For(true, 0, 10) * 100) / 100 && twenty.ce90M === 7.15, `${twenty.ce90M} m`);
  }

  // (6) A QUARTER TURN LIES ALONG THE PIXELS.
  {
    const ask = { nSpecies: 4, nBlocks: 4, pixels: 4, res: 10, sigmaX: 0.59, sigmaY: 0.59, threshold: 0.9, ce90M: 0, plotAlley: 0, blockAlley: 0 };
    const flat = suggestBlockDesign(ask), quarter = suggestBlockDesign({ ...ask, rotationDeg: 90 }), back = suggestBlockDesign({ ...ask, rotationDeg: -90 });
    ok('a trial at 90 degrees is sized by the search along the rows, with no counter from the page', !!flat && !!quarter && !!back
      && quarter.angle === 90 && back.angle === -90 && quarter.design.plotLength === flat.design.plotLength && quarter.design.plotWidth === flat.design.plotWidth && quarter.pure === flat.pure,
      quarter ? `plots ${quarter.design.plotLength} × ${quarter.design.plotWidth} m at 90 degrees` : 'nothing');
    ok('and a trial at 30 degrees still needs the page\'s counter', suggestBlockDesign({ ...ask, rotationDeg: 30 }) === null);
    // A blur that is not round is read the other way round by a plot turned a quarter.
    const oval = { ...ask, sigmaX: 0.4, sigmaY: 1.2 };
    const a = suggestBlockDesign(oval), b = suggestBlockDesign({ ...oval, rotationDeg: 90 });
    ok('the blur\'s two axes swap with the plot', !!a && !!b && b.design.plotLength === a.design.plotWidth && b.design.plotWidth === a.design.plotLength,
      a && b ? `${a.design.plotLength} × ${a.design.plotWidth} m, then ${b.design.plotLength} × ${b.design.plotWidth} m` : 'nothing');
  }
}

console.log('\nH40. the second look at those fixes (2026-11-22): what they left or broke');
{
  const { fieldVerdicts, latticeOffset } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const { ladderStep, blockPlotCounts } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const { sourceCe90 } = await import(path.join(BUILD, 'src/pixel-grid/sensors.mjs'));
  const { importedLandings } = await import(path.join(BUILD, 'src/pixel-grid/imported-rotate.mjs'));
  const { landings } = await import(path.join(BUILD, 'src/pixel-grid/pixel-verdicts.mjs'));
  const near = (a, b, tol) => Math.abs(a - b) <= tol;

  // (1) A checkerboard started where NEITHER axis alone can show a pure pixel.
  {
    const dens = (res, width, sensor, ox, oy, n = 84, pad = 10) => {
      const N = n + 2 * pad;
      const v = fieldVerdicts({ res, utmBounds: [-pad * res, -pad * res, (n + pad) * res, (n + pad) * res] }, [ox, oy], { pattern: 'checker', width, spacing: 0, rotationDeg: 0 }, sensor);
      let pure = 0;
      for (let r = pad; r < pad + n; r++) for (let c = pad; c < pad + n; c++) if (v[r * N + c] <= MAX_COVER) pure++;
      return pure;
    };
    for (const [name, width, sensor] of [
      ['cells of 3 pixels under the Sentinel-2 blur at 95 %', 30, { sigmaX: 0.59, sigmaY: 0.59, mixThreshold: 0.95, offX: 0, offY: 0 }],
      ['cells of one pixel under a sharp sensor', 10, { sigmaX: 0, sigmaY: 0, mixThreshold: 0.9, offX: 0, offY: 0 }],
    ]) {
      const [du, dv] = bestPhaseOffset('checker', 10, width, 0, sensor.mixThreshold, 5, 5, sensor);
      const got = dens(10, width, sensor, 5 + du, 5 + dv);
      let best = 0;
      for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) best = Math.max(best, dens(10, width, sensor, (i * 10) / 24, (j * 10) / 24));
      ok(`${name}, half a pixel off both ways: the search gets out and reaches the best phase`, best > 0 && got === best && dens(10, width, sensor, 5, 5) === 0,
        `${got} pure pixels, ${best} at the best phase, 0 where it started`);
    }
  }

  // (2) The lattice a box is laid on, read off the box.
  {
    ok('whole multiples read exactly zero, whatever the pixel', [1.6, 0.4, 3, 10, 30, 0.3].every(res => [0, 1, 7, 387000, 3500000].every(k => latticeOffset(Math.floor((k * 1.0001) / res) * res, res) === 0)));
    ok('half a pixel reads half a pixel, and so do the southern offsets', latticeOffset(619215, 30) === 15 && latticeOffset(-45, 30) === 15 && latticeOffset(5600440, 60) === 40 && near(latticeOffset(619200.8, 1.6), 0.8, 1e-6));
    ok('no edge, no pixel: zero', latticeOffset(-Infinity, 10) === 0 && latticeOffset(NaN, 10) === 0 && latticeOffset(12, 0) === 0);
    // A trial is staked the same way against its lattice wherever that lattice lies.
    const design = { nSpecies: 3, nBlocks: 2, plotLength: 60, plotWidth: 45, plotAlley: 0, blockAlley: 0, blocksPerRow: 2, seed: 3 };
    const sensor = { sigmaX: 0.55, sigmaY: 0.55, mixThreshold: 0.9 };
    const stake = off => {
      const extent = [619200 + off, 5600400 + off, 619200 + off + 600, 5600400 + off + 480], origin = [619207.3 + off, 5600411.9 + off];
      const got = stakeBlockPlan(design, blockPlacement(extent, origin, 0, 30, true), origin, 0, 30, sensor, extent);
      return { got, box: trialExtent(got.plan, origin, 0, 30, sensor, extent) };
    };
    const on = stake(0), off = stake(15);
    ok('a block trial is staked on the lattice of the extent it is given', on.got.staked && off.got.staked
      && near(off.got.plan.u0, on.got.plan.u0, 1e-6) && near(off.got.plan.v0, on.got.plan.v0, 1e-6) && off.got.offset.join() === on.got.offset.join(),
      `shift ${off.got.offset.map(v => v.toFixed(1)).join(', ')} m on both`);
    ok('and its extent is cut on that lattice too', off.box.every((v, k) => near(v, on.box[k] + 15, 1e-6)) && latticeOffset(off.box[0], 30) === 15 && latticeOffset(on.box[0], 30) === 0);
  }

  // (3) A TURNED block trial is not staked: on Landsat's own pixels it reads its own count.
  {
    const epsg = 32631, toLL = proj4(`+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`, 'EPSG:4326');
    const [w, so] = toLL.forward([619200, 5600400]), [e, n] = toLL.forward([619200 + 900, 5600400 + 900]);
    const aoi = [w, so, e, n];
    const design = { nSpecies: 2, nBlocks: 2, plotLength: 240, plotWidth: 180, plotAlley: 0, blockAlley: 0, blocksPerRow: 2, seed: 1 };
    const layout = { pattern: 'block', width: 2, spacing: 0, rotationDeg: 20, block: buildBlockPlan(design, blockPlacement(utmEnvelope(aoi, epsg), aoiUtmOrigin(aoi, epsg), 20, 30, true)) };
    const ctx = { aoi, fieldRing: null, epsg, layout, threshold: 90, blockDesign: design, importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: false, geoManual: 0 };
    const hls = ladderStep(ctx, 20, { id: 'hls-30', name: 'Landsat HLS', res: 30, sigmaX: 0.55, sigmaY: 0.55 }, true);
    const ls = ladderStep(ctx, 20, { id: 'ls-30', name: 'Landsat C2', res: 30, sigmaX: 0.55, sigmaY: 0.55 }, true);
    const same = hls.mixed.length === ls.mixed.length && hls.mixed.every((v, k) => v === ls.mixed[k]);
    ok('a block trial at 20 degrees is not read the same by Landsat C2 and by HLS', hls.pureCount > 0 && ls.pureCount > 0 && !same,
      `${hls.pureCount} pure of ${hls.trialCount} on HLS, ${ls.pureCount} of ${ls.trialCount} on Landsat C2`);
    const perPlot = blockPlotCounts(ctx, 20, { id: 'ls-30', name: 'Landsat C2', res: 30, sigmaX: 0.55, sigmaY: 0.55 });
    ok('and the per-plot count is the row\'s own, on the same pixels', perPlot !== null && perPlot.pure === (ls.plots?.min ?? 0), `min ${perPlot?.pure}`);
  }

  // (4) "As delivered" is read per satellite.
  {
    const dflt = { auto: true, manualM: 3 }, typed = { auto: false, manualM: 3 }, asDelivered = { auto: true, manualM: 3, provider: true };
    ok('by default each satellite takes a third of the pixel its geolocation goes by', near(sourceCe90('s2-10', 10, dflt), 7.153, 1e-3)
      && sourceCe90('s2-20', 20, dflt) === sourceCe90('s2-10', 10, dflt) && near(sourceCe90('planet', 3, dflt), 2.146, 1e-3));
    ok('a figure typed is every satellite\'s', ['s2-10', 's2-60', 'planet', 'pleiades', 'custom'].every(id => sourceCe90(id, 5, typed) === 3));
    // The note's published accuracies since 2026-12-01: Pleiades 6.5 m, PlanetScope 13.76 m, Sentinel-2 a CE95 of 12.5 m (10.96 m as a CE90).
    ok('as delivered, each takes its own provider\'s figure', sourceCe90('pleiades', 2, asDelivered) === 6.5 && sourceCe90('wv', 1.6, asDelivered) === 3.5
      && sourceCe90('spot', 1.5, asDelivered) === 15 && sourceCe90('planet', 3, asDelivered) === 13.76 && sourceCe90('s2-20', 20, asDelivered) === 10.96
      && sourceCe90('skysat', 0.5, asDelivered) === 15.2 && sourceCe90('ls-30', 30, asDelivered) === 18.2);
    // It kept the note's third of a pixel, which the page no longer offers: no figure is held against it until one is typed.
    ok('and a sensor of one\'s own, with no provider to state one, has none', sourceCe90('custom', 5, asDelivered) === 0 && sourceCe90('custom', 5, typed) === 3);
    const epsg = 32631, toLL = proj4(`+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs`, 'EPSG:4326');
    const [w, so] = toLL.forward([619200, 5600400]), [e, n] = toLL.forward([619200 + 300, 5600400 + 300]);
    const ctx = { aoi: [w, so, e, n], fieldRing: null, epsg, layout: { pattern: 'row', width: 60, spacing: 0, rotationDeg: 0 }, threshold: 90,
      blockDesign: { nSpecies: 2, nBlocks: 1, plotLength: 10, plotWidth: 10, plotAlley: 0, blockAlley: 0, blocksPerRow: 1, seed: 1 },
      importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: true, geoManual: 0, geoProvider: true };
    const planet = ladderStep(ctx, 0, { id: 'planet', name: 'PlanetScope', res: 3, sigmaX: 1.37, sigmaY: 1.37 }, true);
    const pleiades = ladderStep(ctx, 0, { id: 'pleiades', name: 'Pléiades MS', res: 2, sigmaX: 1.06, sigmaY: 1.06 }, true);
    ok('so each row of the table is held against its own', planet.ce90M === 13.76 && pleiades.ce90M === 6.5, `${planet.ce90M} m and ${pleiades.ce90M} m`);
  }

  // (5) One rule for an imported trial's landings, in the search and in the table.
  {
    ok('a plot id each: the plots\' own eight; species ids: a second ring at half the radius', importedLandings(4, 10, true).length === 8 && importedLandings(4, 10, false).length === 16
      && near(Math.hypot(...importedLandings(4, 10, false)[8]), 2, 1e-12) && importedLandings(0, 10, false).length === 0);
    const double = { pattern: 'strip-row-2', width: 6, spacing: 0, rotationDeg: 0 }, apart = { pattern: 'strip-row-2', width: 6, spacing: 1, rotationDeg: 0 };
    ok('two strips of one crop with no alley between are one strip twice as wide', !landings(double, 5).hopeless && landings(double, 6).hopeless && landings(apart, 3).hopeless && !landings(apart, 2.9).hopeless);
  }
}

console.log('\nH41. the note\'s model in the engine: a spot on the ground and no box for the pixel');
{
  /**
   * The PHENET note's H1: a pixel reads the ground through a Gaussian spot
   * centred on its centre, whose measured width already contains the detector.
   * The repo engine averaged each pixel over its square first and then read a
   * Gaussian at whole pixels, which is a second, different blur: on a pixel
   * next to a border it read 83.5 % where the note's law gives 80 %.
   * simulateField now follows the note for every blur at least as wide as a
   * pixel's own footprint. Everything here is checked against closed forms
   * worked out in this file (normCdfOf), not against the engine's own figures.
   */
  const { noteFigures, hardCeilingGsd, placementCount, purePixelCount, centredContamination, squarePurity, FWHM_PER_SIGMA } = await import(path.join(BUILD, 'src/pixel-grid/note-model.mjs'));
  const { fieldVerdicts, pureVerdictCount, stakeMesh, keepsCount, SPOT_STAKE_N, stakesBySpot } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const { suggestBlockDesign, plotPixels, stripPixels, thinnestStripsAcross } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { ladderStep } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const K = 2.3548, sigS2 = 14 / K;                      // Sentinel-2's measured spot, metres
  const S2 = { sigmaX: sigS2 / 10, sigmaY: sigS2 / 10, mixThreshold: 0.9 };
  const F = (lo, hi, c, s) => normCdfOf((hi - c) / s) - normCdfOf((lo - c) / s);
  const box = (res, n, e0 = 0, n0 = 0) => ({ res, utmBounds: [e0, n0, e0 + n * res, n0 + n * res] });
  /** One square plot of side L, turned by `deg` about its own centre, which sits at `at`. */
  const onePlot = (L, deg = 0) => {
    const d = { nSpecies: 1, nBlocks: 1, plotLength: L, plotWidth: L, plotAlley: 0, blockAlley: 0, blocksPerRow: 1, seed: 1 };
    return { pattern: 'block', width: 2, spacing: 0, rotationDeg: deg, block: { ...buildBlockPlan(d, { centerU: 0, centerV: 0 }), u0: -L / 2, v0: -L / 2 } };
  };

  // (1) The law itself, on the pixel in the middle of a square plot and on its neighbour.
  {
    const off = [];
    for (const L of [20, 30, 40, 60]) {
      const sim = simulateField(box(10, 9), [45, 45], onePlot(L), S2);
      const centre = (2 * normCdfOf(L / 2 / sigS2) - 1) ** 2;
      const beside = F(-L / 2, L / 2, 10, sigS2) * F(-L / 2, L / 2, 0, sigS2);
      const got = [sim.proportionBySpecies[(4 * 9 + 4) * sim.nSpecies], sim.proportionBySpecies[(4 * 9 + 5) * sim.nSpecies]];
      if (!near(got[0], centre, 1e-6) || !near(got[1], beside, 1e-6)) off.push(`${L} m: ${got.map(v => v.toFixed(6)).join(', ')} against ${centre.toFixed(6)}, ${beside.toFixed(6)}`);
    }
    ok('a pixel\'s share of a square plot is the note\'s F(x) F(y), on the centred pixel and on the one beside it', off.length === 0, off.join(' ;; ') || '20, 30, 40 and 60 m plots under the Sentinel-2 spot');
    const twenty = simulateField(box(10, 9), [45, 45], onePlot(20), S2).purity[4 * 9 + 4];
    ok('the centred pixel of a 20 m plot keeps 82.3 % under Sentinel-2\'s 14 m spot: not pure at 90 %, whatever is done about its position', near(twenty, 0.8234, 2e-4), twenty.toFixed(4));
  }
  // (2) No box for the pixel: the pixel beside a border between two crops.
  {
    const cols = { pattern: 'col', width: 40, spacing: 0, rotationDeg: 0 };
    const spot = simulateField(box(10, 8), [0, 0], cols, S2), repo = simulateFieldReference(box(10, 8), [0, 0], cols, S2);
    // Column 3 is centred 5 m inside the first strip, whose other border is 35 m behind it.
    const law = F(0, 40, 35, sigS2) / (F(0, 40, 35, sigS2) + F(40, 80, 35, sigS2) + F(-40, 0, 35, sigS2) + F(80, 120, 35, sigS2) + F(-80, -40, 35, sigS2));
    ok('half a pixel from a border the note\'s spot leaves 80 % on the pixel\'s own crop', near(spot.proportionA[3], law, 1e-6) && near(law, 0.80, 0.005), `${spot.proportionA[3].toFixed(4)} against ${law.toFixed(4)}`);
    ok('where the repo engine, which averages the pixel over its square first, read 83.5 %', near(repo.proportionA[3], 0.835, 0.003) && repo.proportionA[3] - spot.proportionA[3] > 0.03, repo.proportionA[3].toFixed(4));
    const mid = simulateField(box(10, 8, 5, 0), [0, 0], cols, S2);
    ok('and a pixel centred on the border reads the two crops half and half', near(mid.proportionA[3], 0.5, 1e-6), mid.proportionA[3].toFixed(6));
  }
  // (3) Strips at an angle, with alleys, against the bands summed here; and the oracle's own error on them.
  {
    const lay = { pattern: 'row', width: 25, spacing: 4, rotationDeg: 27 }, org = [3.3, 7.1], grid = box(10, 12);
    const t = (27 * Math.PI) / 180, P = 29;
    const law = (E, N) => {
      const v = -(E - org[0]) * Math.sin(t) + (N - org[1]) * Math.cos(t);
      let s0 = 0, s1 = 0;
      for (let i = Math.floor((v - 60) / P); i <= Math.floor((v + 60) / P); i++) { const w = F(i * P, i * P + 25, v, sigS2); if (((i % 2) + 2) % 2 === 0) s0 += w; else s1 += w; }
      return [s0, s1, 1 - s0 - s1];
    };
    const sim = simulateField(grid, org, lay, S2);
    let worst = 0, worstOracle = 0;
    for (let k = 0; k < 144; k++) {
      const want = law(5 + (k % 12) * 10, 5 + Math.floor(k / 12) * 10);
      worst = Math.max(worst, Math.abs(sim.proportionA[k] - want[0]), Math.abs(sim.proportionBare[k] - want[2]));
    }
    for (const o of spotOracle(grid, org, lay, S2, Array.from({ length: 144 }, (_, k) => k))) {
      const want = law(5 + (o.k % 12) * 10, 5 + Math.floor(o.k / 12) * 10);
      worstOracle = Math.max(worstOracle, Math.abs((o.shares.get(0) ?? 0) - want[0]), Math.abs((o.shares.get(BARE.id) ?? 0) - want[2]));
    }
    ok('strips at 27 degrees with alleys: every pixel\'s shares are the bands of the spot, summed', worst < 1e-6, `worst ${worst.toExponential(1)} over 144 pixels`);
    ok('the slow oracle used across this suite lands within half a point of the same closed form, well inside the room it is given', worstOracle < 0.005 && SPOT_TOL >= 2 * worstOracle, `worst ${(100 * worstOracle).toFixed(2)} points`);
  }
  // (4) A plot turned on the lattice: the pixels pure for it are the ones the law says, counted here from the plot's own frame.
  {
    const off = [];
    for (const [L, res, sig] of [[30, 2, 5 / K], [15, 0.5, 3 / K], [40, 3, 9.7 / K]]) for (const deg of [0, 15, 30, 45]) for (const [ox, oy] of [[0, 0], [0.31, 0.77]]) {
      const n = Math.ceil((1.5 * L) / res) + 6, e0 = -(n / 2) * res + ox * res, n0 = -(n / 2) * res + oy * res;
      const sensor = { sigmaX: sig / res, sigmaY: sig / res, mixThreshold: 0.9 };
      const got = simulateField(box(res, n, e0, n0), [0, 0], onePlot(L, deg), sensor).pureCrop;
      const t = (deg * Math.PI) / 180;
      let want = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const E = e0 + (i + 0.5) * res, N = n0 + (j + 0.5) * res, u = E * Math.cos(t) + N * Math.sin(t), v = -E * Math.sin(t) + N * Math.cos(t);
        if (F(-L / 2, L / 2, u, sig) * F(-L / 2, L / 2, v, sig) >= 0.9) want++;
      }
      if (got !== want) off.push(`${L} m at ${res} m, ${deg} deg, offset ${ox}: ${got} against ${want}`);
      // The note's own count of one placement is the same count (its grid is turned the other way).
      const frac = v => ((v % 1) + 1) % 1;
      if (deg === 0 && got !== purePixelCount(res, frac(ox + 0.5 - n / 2), frac(oy + 0.5 - n / 2), 0, L, sig, 0.9)) off.push(`${L} m at ${res} m: the note's count differs`);
    }
    ok('a plot at any angle on the lattice keeps the pixels the law gives it, and along the rows that is the note\'s own count of one placement', off.length === 0, off.slice(0, 3).join(' ;; ') || '24 placements');
  }
  // (5) The note's tables, row by row: note-model.ts is the note's page worked again.
  {
    // The newer version's figures (2026-11-24): WorldView-2 and PlanetScope moved with their blur.
    const rows = { 'WorldView-2 pansharpened': [0.4, 1.1, [2.75, 2.5, 2.25, 9, 1180.4, 1]], 'WorldView-2': [1.6, 2.0, [8.25, 6.5, 5, 9.75, 59.8, 1]],
      'Pleiades pansharpened': [0.5, 3, [5.75, 5.5, 5.25, 10.75, 538.2, 1]], 'Pleiades': [2, 5, [12.75, 11, 9.75, 12.75, 19.7, 1]],
      'PlanetScope': [3, 11.66, [24.25, 22.25, 20.75, 21.75, 0, 0]], 'Sentinel-2': [10, 14, [51.75, 42, 33, 25.25, 0, 0]] };
    const off = [];
    for (const [name, [gsd, fwhm, want]] of Object.entries(rows)) {
      const f = noteFigures({ gsd, sigmaPsf: fwhm / FWHM_PER_SIGMA, sigmaGeo: gsd / 3, threshold: 0.9, geoPerPixel: true }, 15);
      if (f.central !== want[0] || f.centralRegistered !== want[1] || f.anyPixel !== want[2] || f.common2m !== want[3]) off.push(`${name}: ${[f.central, f.centralRegistered, f.anyPixel, f.common2m].join(' / ')}`);
      // Random placements, seeded: the note prints about 1180, 59, 540, 20, 0 and 0 pure pixels on a 15 m plot.
      if (!near(f.draws.mean, want[4], Math.max(0.5, 0.01 * want[4])) || f.draws.atLeastOne !== want[5]) off.push(`${name}: ${f.draws.mean.toFixed(1)} pure pixels on average, ${f.draws.atLeastOne}`);
    }
    ok('the minimum plot of each of the note\'s six sensors: central pixel, registered within half a pixel, any pixel, and on a common 2 m grid', off.length === 0, off.join(' ;; ') || '2.75 to 51.75 m, as the note prints them');
    // Its newer version also prints the central pixel and any pixel with its MEASURED geolocation error, in metres.
    // Its version of 2026-12-07: WorldView-2 1.63 m, Pleiades 2.78 m, PlanetScope 3.81 m, Sentinel-2 2.91 m (were 1.16, 1.54, 4.3 and 1.53).
    const measured = { 'WorldView-2': [1.6, 2.0, 1.63, 10.5, 8], 'Pleiades': [2, 5, 2.78, 16.75, 14.25], 'PlanetScope': [3, 11.66, 3.81, 28.25, 25.25], 'Sentinel-2': [10, 14, 2.91, 51.25, 32.25] };
    const offM = Object.entries(measured).filter(([, [gsd, fwhm, sg, c, a]]) => {
      const f = noteFigures({ gsd, sigmaPsf: fwhm / FWHM_PER_SIGMA, sigmaGeo: sg, threshold: 0.9 });
      return f.central !== c || f.anyPixel !== a;
    }).map(([n]) => n);
    ok('and with its measured geolocation errors (1.63, 2.78, 3.81 and 2.91 m) the minimum plots it prints: 10.5, 16.75, 28.25 and 51.25 m, any pixel 8, 14.25, 25.25 and 32.25 m',
      offM.length === 0, offM.join(', '));
    // And from the published accuracies, taken from the page's OWN list (2026-12-01): the designer's CE90 as delivered gives the
    // minimum plots the note prints in that setting, 10.5 / 8, 17.25 / 15, 34.75 / 32.25 and 54.5 / 36.25 m.
    const published = { wv: [10.5, 8], pleiades: [17.25, 15], planet: [34.75, 32.25], 's2-10': [54.5, 36.25] };
    const offP = Object.entries(published).filter(([id, [c, a]]) => {
      const q = SOURCES.find(x => x.id === id), f = noteFigures({ gsd: q.res, sigmaPsf: q.psf * q.res, sigmaGeo: q.geo.ce90M / CE90_TO_SIGMA, threshold: 0.9 });
      return f.central !== c || f.anyPixel !== a;
    }).map(([id]) => id);
    ok('and the CE90 each satellite is delivered with gives the minimum plots the note prints from the published accuracies', offP.length === 0, offP.join(', '));
    const c = r => Math.hypot(r / FWHM_PER_SIGMA, 1 / 3);
    ok('its 204 placements, 108 of them within half a pixel, and its hard ceiling for a 15 m plot: 7.1 m, 6.2 m at 5 %, 5.6 m for a spot 1.4 pixels wide',
      placementCount() === 204 && placementCount(0.5) === 108 && near(hardCeilingGsd(15, c(1), 0.9), 7.13, 0.01) && near(hardCeilingGsd(15, c(1), 0.95), 6.21, 0.01) && near(hardCeilingGsd(15, c(1.4), 0.9), 5.65, 0.01));
    ok('and a peaked 5 m sensor leaves 1.1 % of contamination on the pixel centred in a 15 m plot', near(centredContamination(15, 5 * c(1)), 0.011, 0.0005) && near(squarePurity(0, 0, 15, 5 * c(1)), 1 - centredContamination(15, 5 * c(1)), 1e-15));
  }
  // (6) Staking under a spot: the count moves too finely for six positions a side.
  const AOI41 = [1.960737705230713, 48.2027531931173, 1.9634413719177248, 48.20795866241308];
  const base41 = aoiUtmOrigin(AOI41, 32631);
  const [q0, r0, q1, r1] = utmEnvelope(AOI41, 32631);
  const D41 = { nSpecies: 5, nBlocks: 4, plotLength: 40, plotWidth: 40, plotAlley: 5, blockAlley: 5, blocksPerRow: 4, seed: 3 };
  const SEN41 = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.95, offX: 0, offY: 0 };
  const extentAt = res => [Math.floor(q0 / res) * res, Math.floor(r0 / res) * res, Math.ceil(q1 / res) * res, Math.ceil(r1 / res) * res];
  const countAt = (res, plan, sensor = SEN41) => pureVerdictCount(fieldVerdicts({ res, utmBounds: extentAt(res) }, base41, { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0, block: plan }, sensor));
  {
    const res = 6, w = extentAt(res), place = blockPlacement(w, base41, 0, res, true), snapped = buildBlockPlan(D41, place);
    const meshOf = n => { const out = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push(countAt(res, { ...snapped, u0: snapped.u0 + (i * res) / n, v0: snapped.v0 + (j * res) / n })); return out; };
    const six = meshOf(6), fine = meshOf(SPOT_STAKE_N);
    const staked = stakeBlockPlan(D41, place, base41, 0, res, SEN41, w);
    ok('this window is the whole extent, so the counts below are the ones the staking scores', stakeMesh(w, res).nx * stakeMesh(w, res).ny === Math.round((w[2] - w[0]) / res) * Math.round((w[3] - w[1]) / res) && stakesBySpot(SEN41) && SPOT_STAKE_N === 24);
    ok('40 m plots 45 m apart at 6 m: six positions a side find 414 pure pixels, and half a metre further there are 480', Math.max(...six) === 414 && Math.max(...fine) === 480, `${Math.max(...six)} and ${Math.max(...fine)}`);
    ok('the staking finds them: its count is the best of the fine mesh, by the engine', staked.staked && countAt(res, staked.plan) === Math.max(...fine), `${countAt(res, staked.plan)} at ${staked.offset.map(v => v.toFixed(2)).join(', ')} m`);
    // The other end of the same search: a lattice that falls anywhere.
    const tasked = { ...SEN41, anyPosition: true };
    const worst = stakeBlockPlan(D41, place, base41, 0, res, tasked, w);
    ok('for a tasked sensor the same search returns the position that keeps the FEWEST', worst.staked && countAt(res, worst.plan) === Math.min(...fine) && Math.min(...fine) < Math.max(...fine),
      `${countAt(res, worst.plan)} against ${Math.max(...fine)} at the best`);
    ok('and the engine itself reads nothing of that: a position given is simulated the same for both', countAt(res, staked.plan, tasked) === countAt(res, staked.plan) && keepsCount(tasked, 1, 2) && !keepsCount(tasked, 2, 1) && keepsCount(SEN41, 2, 1));
  }
  // (7) Every other search that slides a trial along the lattice, for a tasked sensor.
  {
    const res = 2, sensor = { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }, tasked = { ...sensor, anyPosition: true };
    // Strips: counted over whole periods of the pattern, at 48 positions within a pixel.
    const W = 11, lay = { pattern: 'row', width: W, spacing: 0, rotationDeg: 0 };
    const rows = dv => { const v = fieldVerdicts({ res, utmBounds: [0, 0, 8, 22 * res] }, [0, dv], lay, sensor); let c = 0; for (let r = 0; r < 22; r++) if (v[r * 4] <= 1) c++; return c; };
    const all = Array.from({ length: 48 }, (_, k) => rows((k / 48) * res));
    const [, best] = bestPhaseOffset('row', res, W, 0, 0.9, 0, 0, sensor), [, worst] = bestPhaseOffset('row', res, W, 0, 0.9, 0, 0, tasked);
    ok('strips are slid to the position with the most pure pixels on a fixed grid, and counted at the one with the fewest on a tasked one',
      rows(best) === Math.max(...all) && rows(worst) === Math.min(...all) && Math.min(...all) < Math.max(...all), `${rows(best)} and ${rows(worst)} pure rows in 22`);
    const s = stripPixels('row', W, 0, 0, res, sensor, 0, [0, 0]), sT = stripPixels('row', W, 0, 0, res, tasked, 0, [0, 0]);
    ok('so the same strips keep fewer pixels across for a tasked sensor, and the thinnest that keep a count are wider', sT.pure < s.pure
      && thinnestStripsAcross({ pattern: 'row', pixels: 2, res, sigmaX: 1.37, sigmaY: 1.37, threshold: 0.9, anyPosition: true, ce90M: 0, spacing: 0, base: [0, 0] }).width
       > thinnestStripsAcross({ pattern: 'row', pixels: 2, res, sigmaX: 1.37, sigmaY: 1.37, threshold: 0.9, ce90M: 0, spacing: 0, base: [0, 0] }).width, `${s.pure} and ${sT.pure} across 11 m strips`);
    // A block trial sized for it: larger plots, and the pixels asked for at the worst position.
    const ask = { nSpecies: 4, nBlocks: 3, pixels: 9, res, sigmaX: 1.37, sigmaY: 1.37, threshold: 0.9, ce90M: 0, plotAlley: 0.5, blockAlley: 1.5, field: { u: 400, v: 400 } };
    const fixed = suggestBlockDesign(ask), anywhere = suggestBlockDesign({ ...ask, anyPosition: true });
    const kept = plotPixels(anywhere.design, res, tasked, 0), keptBest = plotPixels(anywhere.design, res, sensor, 0);
    ok('a trial suggested for a tasked sensor has larger plots, and every plot keeps the pixels asked for at the worst position',
      anywhere.design.plotLength * anywhere.design.plotWidth > fixed.design.plotLength * fixed.design.plotWidth && kept.pure >= 9 && anywhere.pure === kept.pure && keptBest.pure >= kept.pure,
      `${fixed.design.plotLength} x ${fixed.design.plotWidth} m against ${anywhere.design.plotLength} x ${anywhere.design.plotWidth} m, ${kept.pure} pure at the worst position and ${keptBest.pure} at the best`);
    // An imported trial: its shift on the lattice, and the angle searched for it.
    const cx = 619730.3, cy = 5601220.7, plots = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
      const u = cx + (i - 2) * 16.1, v = cy + (j - 1.5) * 14.2;
      plots.push({ rings: [[[u, v], [u + 15.5, v], [u + 15.5, v + 14.2], [u, v + 14.2], [u, v]]], species: (i + 2 * j) % 3 });
    }
    const pts = plots.flatMap(q => q.rings.flat());
    const plan = { epsg: 32631, plots, coverSpecies: Uint8Array.from(plots, q => q.species), plotIds: true, nSpecies: 3, footprint: convexHull(pts),
      bbox: [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))], minFeature: 0.6, sig: 'h41' };
    const ext = importedTrialExtent(plan, res, sensor, [-Infinity, -Infinity, Infinity, Infinity]);
    const up = stakeOnGrid(plan, res, sensor, ext), down = stakeOnGrid(plan, res, tasked, ext);
    const at = q => purePixels(q.plan, res, sensor, importedTrialExtent(q.plan, res, sensor, [-Infinity, -Infinity, Infinity, Infinity]));
    ok('an imported trial along the rows is staked on its best shift for a fixed grid, and counted at its worst for a tasked one', up.staked && down.staked && at(down) < at(up) && at(down) <= at({ plan }) && at(up) >= at({ plan }),
      `${at(up)} and ${at(down)} pure pixels, ${at({ plan })} as the file has it`);
    // As the file has it: one position on the lattice among all of them. The table counts it at the worst.
    {
      const { worstShift } = await import(path.join(BUILD, 'src/pixel-grid/imported-rotate.mjs'));
      const ws = worstShift(plan, res, tasked, 0), moved = { plan: shiftImportedPlan(plan, ws[0], ws[1]) };
      // Every shift of a mesh of eight a side, by the engine: none keeps clearly fewer than the one the stand-in chose.
      let least = Infinity;
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) least = Math.min(least, at({ plan: shiftImportedPlan(plan, (i * res) / 8, (j * res) / 8) }));
      ok('the trial as its file has it is counted at the shift that keeps the fewest, within a few pixels of the engine\'s own worst',
        ws[0] >= 0 && ws[0] < res && ws[1] >= 0 && ws[1] < res && at(moved) <= at({ plan }) && at(moved) <= least + 0.03 * least && at(moved) < at(up),
        `${at(moved)} at ${ws.map(v => v.toFixed(2)).join(', ')} m, ${least} the fewest of 64 shifts, ${at({ plan })} as the file has it`);
      ok('and with no budget for a mesh it stays where it is', String(worstShift(plan, 0.001, tasked, 0)) === '0,0');
    }
    const bestOf = bestPlacement(plan, res, sensor, 0), anyOf = bestPlacement(plan, res, tasked, 0);
    ok('and its placement search then ranks the angles by what each keeps at its worst position', bestOf.searched && anyOf.searched && anyOf.pure < bestOf.pure && anyOf.pure > 0,
      `${bestOf.pure} pure pixels at ${bestOf.angle.toFixed(1)} degrees on a fixed grid, ${anyOf.pure} at ${anyOf.angle.toFixed(1)} degrees wherever the grid falls`);
    // The same plan, simulated again after something else: the same bytes.
    const big = { res, utmBounds: ext }, layI = { pattern: 'imported', width: 1, spacing: 0, rotationDeg: 0, imported: plan };
    const first = simulateField(big, [0, 0], layI, sensor);
    pixelSources(big, [0, 0], layI, sensor, 3, 3); fieldVerdicts({ res, utmBounds: [ext[0], ext[1], ext[0] + 4 * res, ext[1] + 4 * res] }, [0, 0], layI, sensor);
    const again = simulateField(big, [0, 0], layI, sensor);
    ok('an imported trial simulated twice gives the same pixels twice: no mark left by one run is met by the next',
      first.mixed.every((v, k) => v === again.mixed[k]) && first.purity.every((v, k) => v === again.purity[k]) && first.pureCrop > 0, `${first.pureCrop} pure pixels both times`);
  }
  // (8) The satellites table: a tasked row is the trial at the worst position, a fixed one at the best.
  {
    const toLL = proj4('+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs', 'EPSG:4326');
    const [w, so] = toLL.forward([619200, 5600400]), [e, n] = toLL.forward([619200 + 300, 5600400 + 300]);
    const ctx = { aoi: [w, so, e, n], fieldRing: null, epsg: 32631, layout: { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0 }, threshold: 90,
      blockDesign: { nSpecies: 4, nBlocks: 3, plotLength: 23, plotWidth: 17, plotAlley: 2, blockAlley: 3, blocksPerRow: 3, seed: 2 },
      importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: false, geoManual: 0 };
    const rung = { id: 'planet', name: 'PlanetScope', res: 3, sigmaX: 9.7 / K / 3, sigmaY: 9.7 / K / 3 };
    const fixed = ladderStep(ctx, 0, { ...rung, anyPosition: false }, true), tasked = ladderStep(ctx, 0, { ...rung, anyPosition: true }, true);
    ok('one satellite, one trial: the row counted where the grid falls worst keeps fewer pure pixels than the row staked on a grid it could know',
      tasked.pureCount < fixed.pureCount && tasked.pureCount >= 0 && ladderRungs({ id: 's2-10', res: 10, sigmaX: 0.59, sigmaY: 0.59 }).find(g => g.id === 'planet').anyPosition === true, `${fixed.pureCount} and ${tasked.pureCount}`);
  }
}

console.log('\nH42. what the second look against the note found, and the choice of what a trial is placed for (2026-11-22)');
{
  const { fieldVerdicts, pureVerdictCount, stakesBySpot, spotSigma, SPOT_STAKE_N, HELD_FIRST, placedFor, purePairs, heldPairs, axisSharesOf } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const { plotPixels, plotCount, stripPixels, thinnestStripsAcross, suggestBlockDesign } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { ladderStep } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const { noteFigures } = await import(path.join(BUILD, 'src/pixel-grid/note-model.mjs'));
  const { imageCases } = await import(path.join(BUILD, 'src/pixel-grid/plot-size.mjs'));
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const sq = (e0, n0, w, h, cw = false) => { const r = [[e0, n0], [e0 + w, n0], [e0 + w, n0 + h], [e0, n0 + h], [e0, n0]]; return cw ? r.slice().reverse() : r; };
  const planOf = (plots, sig, plotIds = true) => {
    const all = plots.flatMap(q => q.rings.flat());
    return { epsg: 32631, plots, coverSpecies: Uint8Array.from(plots, q => q.species), plotIds, nSpecies: 4, footprint: convexHull(all),
      bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))], minFeature: 1, sig };
  };
  const layI = plan => ({ pattern: 'imported', width: 1, spacing: 0, rotationDeg: 0, imported: plan });
  const PL = { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 };

  // (1) Imported shapes the spot read wrongly: every pixel of a grid over each, against the slow oracle,
  // which asks the page's own point rule (even-odd rings, the later plot wins).
  {
    const cases = [
      ['a plot of two parts wound opposite ways', planOf([{ rings: [sq(100, 100, 12, 30), sq(114, 100, 12, 30, true)], species: 0 }], 'h42a')],
      ['a hole wound the same way as its outline', planOf([{ rings: [sq(100, 100, 40, 40), sq(112, 112, 16, 16)], species: 0 }], 'h42b')],
      ['a hole wound the other way', planOf([{ rings: [sq(100, 100, 40, 40), sq(112, 112, 16, 16, true)], species: 0 }], 'h42c')],
      ['two plots drawn one on the other', planOf([{ rings: [sq(100, 100, 30, 30)], species: 0 }, { rings: [sq(100, 100, 30, 30)], species: 1 }], 'h42d')],
      ['two plots overlapping by 6 m', planOf([{ rings: [sq(100, 100, 30, 30)], species: 0 }, { rings: [sq(124, 100, 30, 30)], species: 1 }], 'h42e')],
      ['a plot drawn inside a larger one, after it', planOf([{ rings: [sq(100, 100, 44, 40)], species: 0 }, { rings: [sq(110, 108, 20, 22)], species: 1 }], 'h42f')],
      ['three plots sharing one corner of ground', planOf([{ rings: [sq(100, 100, 30, 30)], species: 0 }, { rings: [sq(118, 100, 30, 30)], species: 1 }, { rings: [sq(109, 118, 30, 30)], species: 2 }], 'h42g')],
      ['a turned plot over an upright one', planOf([{ rings: [sq(100, 100, 36, 30)], species: 0 }, { rings: [[[120, 96], [150, 110], [140, 136], [112, 122], [120, 96]]], species: 1 }], 'h42h')],
    ];
    for (const [name, plan] of cases) {
      const [b0, b1] = plan.bbox, grid = { res: 2, utmBounds: [b0 - 6, b1 - 6, b0 - 6 + 34 * 2, b1 - 6 + 28 * 2] };
      const sim = simulateField(grid, [0, 0], layI(plan), PL);
      const off = spotDisagreements(sim, grid, [0, 0], layI(plan), PL, Array.from({ length: 34 * 28 }, (_, k) => k).filter(k => k % 3 === 0));
      ok(`${name}: every pixel reads what lies under its spot`, off.length === 0, off.length ? `${off.length} pixels off: ${off[0]}` : `${sim.pureCrop} pure pixels`);
    }
    // The cases by hand: the middle of the two plots drawn one on the other is the later plot's alone.
    const twice = simulateField({ res: 2, utmBounds: [114, 114, 116, 116] }, [0, 0], layI(cases[3][1]), PL);
    ok('where two plots share ground the later one of the file has it, as everywhere else on the page', twice.dominant[0] === 1 && near(twice.purity[0], 1, 1e-6), `cover ${twice.dominant[0]}, ${twice.purity[0].toFixed(4)}`);
    // Two shapes that overlap and neither convex: no clip settles them, and the pixel is read point by point.
    const L1 = [[100, 100], [140, 100], [140, 112], [112, 112], [112, 140], [100, 140], [100, 100]], L2 = [[106, 106], [146, 106], [146, 118], [118, 118], [118, 146], [106, 146], [106, 106]];
    const rough = planOf([{ rings: [L1], species: 0 }, { rings: [L2], species: 1 }], 'h42r'), gridR = { res: 2, utmBounds: [94, 94, 94 + 30 * 2, 94 + 30 * 2] };
    const simR = simulateField(gridR, [0, 0], layI(rough), PL);
    let worst = 0;
    for (const o of spotOracle(gridR, [0, 0], layI(rough), PL, Array.from({ length: 900 }, (_, k) => k).filter(k => k % 4 === 0))) worst = Math.max(worst, Math.abs(simR.purity[o.k] - o.purity));
    ok('two L-shaped plots that overlap, which no clip settles, are read point by point to within three hundredths', worst < 0.03, `worst ${(100 * worst).toFixed(1)} points`);
    // A strip of 600 plots 12 km long: past 512 cells of the old index a pixel found no plot.
    const long = planOf(Array.from({ length: 600 }, (_, i) => ({ rings: [sq(100 + i * 20, 100, 19, 5)], species: i % 4 })), 'h42l', false);
    const farE = 100 + 595 * 20 + 9.5, nearE = 100 + 50 * 20 + 9.5;
    const at = E => simulateField({ res: 2, utmBounds: [E - 1, 101.5, E + 1, 103.5] }, [0, 0], layI(long), PL);
    ok('a trial 12 km long reads its last plots as it reads its first', at(farE).dominant[0] === 595 % 4 && at(nearE).dominant[0] === 50 % 4 && near(at(farE).purity[0], at(nearE).purity[0], 1e-6),
      `species ${at(farE).dominant[0]} at 11.9 km, ${at(farE).purity[0].toFixed(4)} against ${at(nearE).purity[0].toFixed(4)} at 1 km`);
  }

  // (2) One model for every blur: no switch at the footprint, and a wider blur never reads sharper.
  {
    const cols = { pattern: 'col', width: 40, spacing: 0, rotationDeg: 0 }, box = { res: 10, utmBounds: [0, 0, 80, 20] };
    const own = s => simulateField(box, [0, 0], cols, { sigmaX: s, sigmaY: s, mixThreshold: 0.9 }).proportionA[3];   // half a pixel inside the first strip
    const sigmas = [0.05, 0.2, 0.288, 0.289, 0.3, 0.45, 0.6, 1, 1.4], got = sigmas.map(own);
    // The pixel's centre is 35 m into strips 40 m wide, crop 0 on the even ones: its share of that crop, the strips either side included.
    const law = s => {
      const w = Math.max(s, 1 / Math.sqrt(12)) * 10, F = (lo, hi) => normCdfOf((hi - 35) / w) - normCdfOf((lo - 35) / w);
      let s0 = 0, s1 = 0;
      for (let i = -6; i <= 6; i++) { if (((i % 2) + 2) % 2 === 0) s0 += F(40 * i, 40 * i + 40); else s1 += F(40 * i, 40 * i + 40); }
      return s0 / (s0 + s1);
    };
    ok('half a pixel from a border, every blur reads the note\'s law at its own width, or at the footprint\'s when it is narrower',
      sigmas.every((s, i) => near(got[i], law(s), 2e-6)) && near(spotSigma(0.1), 1 / Math.sqrt(12), 1e-15) && spotSigma(0.7) === 0.7, got.map(v => v.toFixed(4)).join(' '));
    ok('so nothing jumps at the footprint (0.288 and 0.289 px read alike) and a wider blur never reads sharper',
      near(got[2], got[3], 1e-3) && got[0] === got[1] && got.every((v, i) => i === 0 || v <= got[i - 1] + 1e-9));
    ok('and no blur at all is still the pixel as a plain square: all of it on its own strip', own(0) === 1 && !followsSpot({ sigmaX: 0, sigmaY: 0 }));
    // A blur wide one way and narrow the other is a spot both ways, not the square pixel.
    const tall = simulateField(box, [0, 0], cols, { sigmaX: 0.2, sigmaY: 2, mixThreshold: 0.9 }), across = simulateField(box, [0, 0], cols, { sigmaX: 2, sigmaY: 0.2, mixThreshold: 0.9 });
    ok('a blur narrow along one axis only is still a spot along the other', near(tall.proportionA[3], law(0.2), 2e-6) && near(across.proportionA[3], law(2), 2e-6), `${tall.proportionA[3].toFixed(4)} and ${across.proportionA[3].toFixed(4)}`);
  }

  // (3) The staking search at a quarter turn, a half turn, and with a last row of blocks that is not full.
  {
    const D = { nSpecies: 3, nBlocks: 5, plotLength: 23, plotWidth: 17, plotAlley: 2, blockAlley: 3, blocksPerRow: 2, seed: 4 };
    const sensor = { sigmaX: 0.62, sigmaY: 0.62, mixThreshold: 0.9, offX: 0, offY: 0 }, res = 4, w = [0, 0, 60 * res, 60 * res], origin = [120, 120];
    const off = [];
    for (const rot of [0, 90, 180, 270]) {
      const place = blockPlacement(w, origin, rot, res, true), snapped = buildBlockPlan(D, place);
      const count = (plan, sen = sensor) => pureVerdictCount(fieldVerdicts({ res, utmBounds: w }, origin, { pattern: 'block', width: 2, spacing: 0, rotationDeg: rot, block: plan }, sen));
      let best = -1, worst = Infinity;
      for (let i = 0; i < SPOT_STAKE_N; i++) for (let j = 0; j < SPOT_STAKE_N; j++) { const c = count({ ...snapped, u0: snapped.u0 + (i * res) / SPOT_STAKE_N, v0: snapped.v0 + (j * res) / SPOT_STAKE_N }); best = Math.max(best, c); worst = Math.min(worst, c); }
      const up = count(stakeBlockPlan(D, place, origin, rot, res, sensor, w).plan), down = count(stakeBlockPlan(D, place, origin, rot, res, { ...sensor, anyPosition: true }, w).plan);
      if (up !== best || down !== worst || !(worst < best)) off.push(`${rot} deg: ${up}/${best} and ${down}/${worst}`);
    }
    ok('a trial of five blocks, two to a row, is staked on the best of the fine mesh at 0, 90, 180 and 270 degrees, and on the worst for a tasked sensor', off.length === 0, off.join(' ;; ') || 'four turns');
    ok('at a threshold of 1 the per-axis count is not used: the engine\'s own rule for "pure" is another there', !stakesBySpot({ ...sensor, mixThreshold: 1 }) && stakesBySpot({ ...sensor, mixThreshold: 0.99 }) && !stakesBySpot({ ...sensor, mixThreshold: 0.5 }) && !stakesBySpot({ ...sensor, offX: 0.1 }));
    // At an angle: nothing to choose on a fixed grid, and still a worst position on one that falls anywhere.
    const place10 = blockPlacement(w, origin, 10, res, true);
    const fixed = stakeBlockPlan(D, place10, origin, 10, res, sensor, w), anywhere = stakeBlockPlan(D, place10, origin, 10, res, { ...sensor, anyPosition: true }, w);
    const count10 = plan => pureVerdictCount(fieldVerdicts({ res, utmBounds: w }, origin, { pattern: 'block', width: 2, spacing: 0, rotationDeg: 10, block: plan }, sensor));
    ok('a trial at 10 degrees is left where it is on a fixed grid, and counted at the worst of a mesh of positions on a tasked one',
      fixed.staked === false && anywhere.staked === true && count10(anywhere.plan) <= count10(fixed.plan), `${count10(fixed.plan)} as it stands, ${count10(anywhere.plan)} at the worst position`);
  }

  // (4) WHAT a trial is placed for: the most pure pixels, or the most that hold within the CE90. The reader's choice.
  {
    const S2 = { sigmaX: 14 / 2.3548 / 10, sigmaY: 14 / 2.3548 / 10, mixThreshold: 0.9 }, ce = Math.round(((CE90_TO_SIGMA * 10) / 3) * 100) / 100;
    const forHeld = { ...S2, placeHeldM: ce };
    // 30 m strips at 10 m, one long column read strip by strip at the position each choice slides them to.
    const rowsAt = (dv, held) => {
      const grid = { res: 10, utmBounds: [0, 0, 40, 600] }, lay = { pattern: 'row', width: 30, spacing: 0, rotationDeg: 0 };
      const nominal = fieldVerdicts(grid, [0, dv], lay, S2);
      const mask = held ? robustMask(nominal, ce90Shifts(ce).map(([dx, dy]) => fieldVerdicts(grid, [-dx, dv - dy], lay, S2))) : null;
      let n = 0;
      for (let j = 6; j < 54; j++) if (nominal[j * 4 + 2] <= 1 && (!mask || mask[j * 4 + 2])) n++;
      return n;
    };
    const [, forPure] = bestPhaseOffset('row', 10, 30, 0, 0.9, 0, 0, S2), [, forHold] = bestPhaseOffset('row', 10, 30, 0, 0.9, 0, 0, forHeld);
    ok('placed for pure pixels, 30 m strips at 10 m keep two pixel rows in three and none holds; placed for the ones that hold, one row in three and it holds',
      rowsAt(forPure, false) === 32 && rowsAt(forPure, true) === 0 && rowsAt(forHold, false) === 16 && rowsAt(forHold, true) === 16,
      `pure/held ${rowsAt(forPure, false)}/${rowsAt(forPure, true)} and ${rowsAt(forHold, false)}/${rowsAt(forHold, true)} of 48 rows`);
    const askStrip = extra => ({ pattern: 'row', pixels: 1, res: 10, sigmaX: S2.sigmaX, sigmaY: S2.sigmaY, threshold: 0.9, ce90M: ce, spacing: 0, base: [0, 0], ...extra });
    const thinPure = thinnestStripsAcross(askStrip({})), thinHeld = thinnestStripsAcross(askStrip({ placeHeldM: ce }));
    ok('so strips that must hold one pixel across come out thinner when they are placed for it', thinHeld.width < thinPure.width && thinHeld.held >= 1 && thinPure.held >= 1, `${thinHeld.width} m against ${thinPure.width} m`);
    ok('past half a strip nothing holds, and the slide goes back to the pure pixels', placedFor({ ...S2, placeHeldM: 16 }, 30) === 0 && placedFor(forHeld, 30) === ce && placedFor(S2, 30) === 0
      && String(bestPhaseOffset('row', 10, 30, 0, 0.9, 0, 0, { ...S2, placeHeldM: 16 })) === String(bestPhaseOffset('row', 10, 30, 0, 0.9, 0, 0, S2)));
    // The per-axis count of pixels that hold against the engine, the plot staked for them.
    const miniOf = (pu, pv, res) => ({ nSpecies: 2, nBlocks: 1, blocksPerRow: 1, seed: 1, plotAlley: 0.5, blockAlley: 1.5, plotLength: Math.round((pu * res - 1.5) * 100) / 100, plotWidth: Math.round((pv * res - 0.5) * 100) / 100 });
    let n = 0, moved = 0; const differ = [];
    for (const [res, sx, sy] of [[10, 0.59, 0.59], [2, 1.37, 1.37], [1.5, 0.6, 0.9], [0.5, 0, 0]]) {
      const c = Math.round(((CE90_TO_SIGMA * res) / 3) * 100) / 100;
      for (let pu = 3; pu <= 9; pu += 2) for (let pv = 3; pv <= 9; pv += 3) for (const ceAsked of [0, c]) {
        const d = miniOf(pu, pv, res), sensor = { sigmaX: sx, sigmaY: sy, mixThreshold: 0.9, placeHeldM: c }, plain = { sigmaX: sx, sigmaY: sy, mixThreshold: 0.9 };
        const fast = plotCount(d.plotLength, d.plotWidth, res, 4, sensor, ceAsked, 6), eng = plotPixels(d, res, sensor, ceAsked, 6);
        n++;
        if (fast.pure !== eng.pure || fast.held !== eng.held) differ.push(`${res} m, ${pu}x${pv} px, CE90 ${ceAsked}: ${fast.pure}/${fast.held} against ${eng.pure}/${eng.held}`);
        const other = plotCount(d.plotLength, d.plotWidth, res, 4, plain, c, 6), held = plotCount(d.plotLength, d.plotWidth, res, 4, sensor, c, 6);
        if (held.held < other.held) differ.push(`${res} m, ${pu}x${pv} px: placed for held pixels holds ${held.held}, for pure ones ${other.held}`);
        if (held.held > other.held) moved++;
      }
    }
    ok('a plot staked for the pixels that hold keeps what the engine counts on it, and never holds fewer than one staked for pure pixels', differ.length === 0 && n >= 60, differ.slice(0, 2).join(' ;; ') || `${n} plots`);
    ok('and for some plots it holds more: the two choices are not one', moved > 0, `${moved} plots hold more`);
    // The pairing itself, on shares written by hand: one side holds its pixel, the other only when the image lands inwards.
    const A = axisSharesOf([0.99, 0.95, 0.5], 0.9, { plus: [0.99, 0.80, 0.4], minus: [0.99, 0.99, 0.6], diagPlus: [0.99, 0.93, 0.4], diagMinus: [0.99, 0.97, 0.6] });
    const B = axisSharesOf([0.99], 0.9, { plus: [0.99], minus: [0.99], diagPlus: [0.99], diagMinus: [0.99] });
    ok('a pixel is pure by its two shares, and holds only if the smaller of its shares either way along each side and each diagonal still makes the product', purePairs(A, B, 0.9) === 2 && heldPairs(A, B, 0.9) === 1 && HELD_FIRST > 1e6);
    // The satellites table: the same strips, one context placed for each.
    const toLL = proj4('+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs', 'EPSG:4326');
    const [w, so] = toLL.forward([619200, 5600400]), [e, nn] = toLL.forward([619200 + 300, 5600400 + 300]);
    const ctx = placeFor => ({ aoi: [w, so, e, nn], fieldRing: null, epsg: 32631, layout: { pattern: 'row', width: 30, spacing: 0, rotationDeg: 0 }, threshold: 90,
      blockDesign: { nSpecies: 2, nBlocks: 1, plotLength: 10, plotWidth: 10, plotAlley: 0, blockAlley: 0, blocksPerRow: 1, seed: 1 },
      importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: true, geoManual: 0, placeFor });
    const rung = { id: 's2-10', name: 'Sentinel-2', res: 10, sigmaX: S2.sigmaX, sigmaY: S2.sigmaY, anyPosition: false };
    const rowPure = ladderStep(ctx('pure'), 0, rung, true), rowHeld = ladderStep(ctx('held'), 0, rung, true), rowDefault = ladderStep(ctx(undefined), 0, rung, true);
    ok('the table\'s row follows the choice: more pure pixels placed for them, more that hold placed for those, and the latter with nothing said',
      rowPure.pureCount > rowHeld.pureCount && (rowHeld.geoRobust ?? 0) > (rowPure.geoRobust ?? 0) && rowDefault.pureCount === rowHeld.pureCount && rowDefault.geoRobust === rowHeld.geoRobust,
      `pure pixels ${rowPure.pureCount} and ${rowHeld.pureCount}, holding ${(rowPure.geoRobust ?? 0).toFixed(0)} % and ${(rowHeld.geoRobust ?? 0).toFixed(0)} %`);
    // An imported trial along the rows, staked on the same mesh for each.
    const plots = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) plots.push({ rings: [sq(619700.3 + i * 16.1, 5601200.7 + j * 14.2, 15.5, 14.2)], species: (i + 2 * j) % 3 });
    const plan = planOf(plots, 'h42s'), sensor = { sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }, ext = importedTrialExtent(plan, 2, sensor, [-Infinity, -Infinity, Infinity, Infinity]);
    const sp = stakeOnGrid(plan, 2, sensor, ext, 1e9), sh = stakeOnGrid(plan, 2, { ...sensor, placeHeldM: 1.43 }, ext, 1e9);
    ok('an imported trial staked for the pixels that hold holds at least as many, and keeps no more pure ones, than staked for pure pixels',
      heldPixels(sh.plan, 2, sensor, 1.43) >= heldPixels(sp.plan, 2, sensor, 1.43) && purePixels(sh.plan, 2, sensor, ext) <= purePixels(sp.plan, 2, sensor, ext),
      `held ${heldPixels(sp.plan, 2, sensor, 1.43)} and ${heldPixels(sh.plan, 2, sensor, 1.43)}, pure ${purePixels(sp.plan, 2, sensor, ext)} and ${purePixels(sh.plan, 2, sensor, ext)}`);
  }

  // (5) Loose ends of the same review.
  {
    // The note's tables from the page's own sensor list, not from figures typed again here.
    const want = { 'wv-ps': 2.75, wv: 8.25, 'pleiades-ps': 5.75, pleiades: 12.75, planet: 24.25, 's2-10': 51.75 };
    const got = Object.keys(want).map(id => { const q = SOURCES.find(x => x.id === id); return noteFigures({ gsd: q.res, sigmaPsf: q.psf * q.res, sigmaGeo: q.res / 3, threshold: 0.9 }).central; });
    ok('each measured sensor of the page\'s own list gives the note\'s minimum plot for its central pixel', String(got) === String(Object.values(want)), got.join(', '));
    const wv = SOURCES.find(x => x.id === 'wv-ps'), base = { gsd: wv.res, sigmaPsf: wv.psf * wv.res, threshold: 0.9 };
    // The note's convention (its newer version): an error in metres stays in metres on the 2 m grid, a share of a pixel stays a share.
    const ce = 3.5 / CE90_TO_SIGMA, in2m = noteFigures({ ...base, sigmaGeo: ce }).common2m, scaled = noteFigures({ ...base, sigmaGeo: ce, geoPerPixel: true }).common2m;
    ok('on a common 2 m grid an error in metres stays in metres, and only a share of a pixel is scaled: 9 m for WorldView-2 pansharpened at a third of a pixel',
      noteFigures({ ...base, sigmaGeo: wv.res / 3, geoPerPixel: true }).common2m === 9 && noteFigures({ ...base, sigmaGeo: 0 }).common2m < 9
      && in2m < 15 && scaled > 30 && in2m === noteFigures({ gsd: 2, sigmaPsf: base.sigmaPsf, sigmaGeo: ce, threshold: 0.9 }).central,
      `${in2m} m with its 3.5 m CE90 in metres, against ${scaled} m scaled with the pixel`);
    // The geolocation sigma is the note's third of a pixel exactly, not what a CE90 rounded to the centimetre gives back.
    const cases = imageCases(1.1 / 2.3548, 0.29, 0.4 / 3);
    ok('the plot-size card takes the geolocation sigma itself, not a CE90 rounded for display', near(cases[1].sigma, Math.hypot(1.1 / 2.3548, 0.4 / 3), 1e-12) && cases[2].shift === 0.29
      && near(imageCases(1, 2.146)[1].sigma, Math.hypot(1, 1), 1e-9));
  }
}

console.log('\nH43. the shortcuts taken for speed give the figures the long way gives (2026-11-22)');
{
  const { fieldShares, fieldVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/simulate.mjs'));
  const { shiftCounts, importedLandings: landsOf, trialAngle: angleOf } = await import(path.join(BUILD, 'src/pixel-grid/imported-rotate.mjs'));
  const { normCdf } = await import(path.join(BUILD, 'src/pixel-grid/plot-size.mjs'));
  let seed = 3; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const trial = (cols, rows, w, h, deg, gap, ox, oy, tag) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t), at = (u, v) => [ox + u * c - v * sn, oy + u * sn + v * c], plots = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const u = (i - cols / 2) * (w + gap), v = (j - rows / 2) * (h + gap), ring = [at(u, v), at(u + w, v), at(u + w, v + h), at(u, v + h), at(u, v)];
      plots.push({ rings: [(i + j) % 3 === 0 ? ring.slice().reverse() : ring], species: (i + j) % 3 });
    }
    const all = plots.flatMap(q => q.rings.flat());
    return { epsg: 32631, plots, coverSpecies: Uint8Array.from(plots, q => q.species), plotIds: true, nSpecies: 3, footprint: convexHull(all),
      bbox: [Math.min(...all.map(q => q[0])), Math.min(...all.map(q => q[1])), Math.max(...all.map(q => q[0])), Math.max(...all.map(q => q[1]))], minFeature: 1, sig: `h43-${tag}` };
  };
  // (1) The placement search's quick count: rectangles in their own frame against the general test, edge by edge.
  {
    let scans = 0, shifts = 0, differ = 0, pure = 0;
    for (let it = 0; it < 120; it++) {
      const r = [0.5, 1, 2, 3, 10][it % 5], w = (3 + rnd() * 12) * r * (it % 7 === 0 ? 0.3 : 1), h = (3 + rnd() * 12) * r;
      const plan = trial(1 + (it % 4), 1 + (it % 3), w, h, it % 4 === 0 ? [0, 90, 45, 180][(it / 4) % 4] : rnd() * 360, it % 2 ? 0 : rnd() * 2, 619000.37 + rnd() * 50, 5600000.11 + rnd() * 50, `q${it}`);
      const sx = [0.59, 1.06, 1.37, 2.55, 0.3][it % 5], sensor = { sigmaX: sx, sigmaY: it % 6 === 0 ? sx * 1.4 : sx, mixThreshold: [0.9, 0.8, 0.95, 0.99, 1.01][it % 5] };
      const turn = it % 3 === 0 ? 0 : rnd() * 90 - 45, n = 1 + (it % 11);
      const lands = it % 2 ? landsOf((0.2 + rnd()) * r, angleOf(plan) + turn, it % 4 !== 1) : [];
      const fast = shiftCounts(plan, turn, r, n, sensor, lands, false), plain = shiftCounts(plan, turn, r, n, sensor, lands, true);
      scans++; shifts += fast.length;
      if (fast.some((v, k) => v !== plain[k])) differ++;
      for (const v of fast) pure += v;
    }
    ok('the quick count of a rectangle\'s pure pixel centres, in its own frame, is the general test\'s, shift for shift', differ === 0 && pure > 1000, `${scans} scans, ${shifts} shifts, ${pure} centres counted`);
  }
  // (2) A row of the table simulates only the pixels it keeps: those are the whole simulation's, to the bit.
  {
    const plan = trial(5, 4, 14.2, 15.5, 31, 0.6, 619100.3, 5600100.7, 'm'), lay = { pattern: 'imported', width: 1, spacing: 0, rotationDeg: 0, imported: plan };
    const D = { nSpecies: 3, nBlocks: 4, plotLength: 12, plotWidth: 6, plotAlley: 1, blockAlley: 2, blocksPerRow: 2, seed: 3 };
    const grids = [[{ res: 1, utmBounds: [619040, 5600040, 619160, 5600160] }, [0, 0], lay], [{ res: 2, utmBounds: [0, 0, 120, 100] }, [3.3, 1.1], { pattern: 'row', width: 7, spacing: 1, rotationDeg: 17 }],
      [{ res: 1, utmBounds: [0, 0, 90, 90] }, [5, 5], { pattern: 'block', width: 2, spacing: 0, rotationDeg: 12, block: buildBlockPlan(D, blockPlacement([0, 0, 90, 90], [5, 5], 12, 1, true)) }],
      [{ res: 1, utmBounds: [0, 0, 60, 60] }, [1.3, 0.7], { pattern: 'checker', width: 9, spacing: 0, rotationDeg: 0 }]];
    const off = [];
    for (const [grid, org, layout] of grids) for (const sensor of [{ sigmaX: 1.37, sigmaY: 1.37, mixThreshold: 0.9 }, { sigmaX: 0, sigmaY: 0, mixThreshold: 0.8 }, { sigmaX: 0.6, sigmaY: 1.1, mixThreshold: 0.85 }]) {
      const whole = simulateField(grid, org, layout, sensor), need = Uint8Array.from(whole.mixed, (_, k) => ((k * 7) % 3 === 0 ? 1 : 0)), part = fieldShares(grid, org, layout, sensor, need);
      const nSp = whole.nSpecies;
      for (let k = 0; k < need.length; k++) {
        const same = need[k]
          ? part.mixed[k] === whole.mixed[k] && Object.is(part.proportionA[k], whole.proportionA[k]) && Object.is(part.proportionBare[k], whole.proportionBare[k])
            && (!whole.proportionOffTrial || Object.is(part.proportionOffTrial[k], whole.proportionOffTrial[k]))
            && (!whole.proportionBySpecies || Array.from({ length: nSp }, (_, s) => Object.is(part.proportionBySpecies[k * nSp + s], whole.proportionBySpecies[k * nSp + s])).every(Boolean))
          : part.mixed[k] === MIXED;
        if (!same) { off.push(`${layout.pattern} sigma ${sensor.sigmaX} at ${k}`); break; }
      }
      if (fieldShares(grid, org, layout, sensor).mixed.some((v, k) => v !== whole.mixed[k])) off.push(`${layout.pattern}: with no mask`);
    }
    ok('the pixels a mask asks for are the whole simulation\'s pixels to the last bit, and the others read mixed', off.length === 0, off.slice(0, 2).join(' ;; ') || '12 simulations');
    // A landing is the pixels moved over the same plan: the same verdicts as the plan moved the other way.
    const grid = { res: 2, utmBounds: [619040, 5600040, 619160, 5600160] }, sensor = { sigmaX: 1.06, sigmaY: 1.06, mixThreshold: 0.9 };
    let differ = 0, n = 0;
    for (const [dx, dy] of ce90Shifts(1.43, 31)) {
      const moved = shiftedVerdictOf(grid, lay, sensor, [dx, dy]), other = fieldVerdicts(grid, [0, 0], { ...lay, imported: shiftImportedPlan(plan, -dx, -dy) }, sensor);
      for (let k = 0; k < other.length; k++) { n++; if (moved[k] !== other[k]) differ++; }
    }
    ok('a landing simulated by moving the pixels reads what moving the trial the other way read', differ === 0, `${n} verdicts`);
  }
  // (3) Which pixels belong to a convex outline: the few products against sub-pixels counted one by one.
  {
    const rings = [[[10.3, 10.1], [90.2, 20.4], [80.7, 95.9], [15.6, 70.2]], [[619000.3, 5600000.7], [619140.9, 5600060.2], [619100.1, 5600170.4], [618960.6, 5600111.3]], [[50, 5], [95, 50], [50, 95], [5, 50]]];
    let checked = 0, wrong = 0, clear = 0;
    for (const ring of rings) {
      const test = fieldOverlapTest(ring), big = ring[0][0] > 1000;
      for (let it = 0; it < 4000; it++) {
        const size = [0.5, 1, 2, 10][it % 4], e0 = Math.round(((big ? 618950 : -5) + rnd() * (big ? 200 : 110)) / size) * size, n0 = Math.round(((big ? 5599990 : -5) + rnd() * (big ? 190 : 110)) / size) * size;
        let inside = 0;
        for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) if (pointInPoly(e0 + ((i + 0.5) / 12) * size, n0 + ((j + 0.5) / 12) * size, ring)) inside++;
        if (inside > 0 && inside < 3) continue;                     // a sliver: the sub-pixels cannot say
        checked++;
        if (inside === 0 || inside === 144) clear++;
        if (test(e0, n0, size) !== (inside > 0) && !(inside === 0 && test(e0, n0, size))) wrong++;
      }
    }
    ok('a pixel belongs to a convex outline when some of its ground is inside it, the pixels wholly in or out settled without a clip', wrong === 0 && clear > 0.8 * checked, `${checked} pixels, ${clear} of them clear of every side`);
  }
  // (4) The normal law's shortcuts, and the contrast score against a design whose answer is known.
  {
    ok('past 8.3 sigmas the normal law is 1 to the last bit, and it never passes 1 on the way', normCdf(8.3) === 1 && normCdf(40) === 1 && normCdf(8.2) < 1 && normCdf(8.2) > 1 - 1e-15 && normCdf(-8.5) > 0 && normCdf(-8.5) < 1e-17);
    // n pixels of each variety, every one perfectly pure: n contrast-effective pixels per variety, by definition.
    const off = [];
    for (const [S, n] of [[2, 7], [3, 40], [12, 25], [54, 11]]) {
      const count = S * n, species = new Float32Array(count * S), bare = new Float32Array(count), offT = new Float32Array(count);
      for (let k = 0; k < count; k++) species[k * S + (k % S)] = 1;
      const c = contrastInfo({ species, bare, offTrial: offT, nSpecies: S, count });
      if (c.dead || Math.abs(c.nEff - n) > 1e-9 * n || c.total !== count) off.push(`${S} varieties: ${c.nEff} for ${n}`);
      // Half of every pixel bare soil: common to every plot, swept out, and each pixel worth a quarter of a pure one.
      for (let k = 0; k < count; k++) { species[k * S + (k % S)] = 0.5; bare[k] = 0.5; }
      const half = contrastInfo({ species, bare, offTrial: offT, nSpecies: S, count });
      if (half.dead || Math.abs(half.nEff - n / 4) > 1e-9 * n) off.push(`${S} varieties under half soil: ${half.nEff} for ${n / 4}`);
    }
    ok('the contrast score of n pure pixels a variety is n, and a quarter of it under half bare soil, for 2 to 54 varieties', off.length === 0, off.join(' ;; '));
    // Two varieties that never appear apart cannot be told apart, whatever the shortcut.
    const S = 4, count = 80, species = new Float32Array(count * S), bare = new Float32Array(count);
    for (let k = 0; k < count; k++) { if (k % 2) { species[k * S] = 0.5; species[k * S + 1] = 0.5; } else species[k * S + 2 + ((k / 2) % 2)] = 1; }
    ok('and two varieties always mixed half and half are still reported as one that cannot be told apart', contrastInfo({ species, bare, offTrial: null, nSpecies: S, count }).dead === true);
  }
}

// The search for an imported trial's best placement tried a few angles on a coarse
// mesh and let the engine look at the best of them. On a fixed grid it could rank
// the plain answer, the trial turned onto the pixel rows and staked, too low to be
// looked at, and its staking stepped over a position a few centimetres wide.
// Found through the documentation's own example (an outside review, 2026-11-22).
console.log('\nH44. the best placement of an imported trial is not missed on a fixed grid');
{
  const { pixelVerdicts } = await import(path.join(BUILD, 'src/pixel-grid/pixel-verdicts.mjs'));
  const epsg = 32631, toUtm = proj4('EPSG:4326', '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');
  const s2 = SOURCES.find(q => q.id === 's2-10'), planet = SOURCES.find(q => q.id === 'planet'), CE = 7.15, ALL = [-Infinity, -Infinity, Infinity, Infinity];
  /** 24 plots of a x b metres, six varieties in four repetitions, drawn at 17 degrees: no whole number of pixels from any lattice. */
  const trial = (a, b) => {
    const t = (17 * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t), names = ['A', 'B', 'C', 'D', 'E', 'F'], order = [[0, 1, 2, 3, 4, 5], [3, 5, 0, 2, 1, 4], [4, 2, 5, 1, 3, 0], [1, 4, 3, 0, 5, 2]], plots = [];
    for (let k = 0; k < 4; k++) for (let j = 0; j < 6; j++) {
      plots.push({ rings: [[[k * a, j * b], [k * a + a, j * b], [k * a + a, j * b + b], [k * a, j * b + b]].map(([u, v]) => toUtm.inverse([619303.7 + u * cos - v * sin, 5600864.3 + u * sin + v * cos]))], props: { Plot: String(k * 6 + j + 1), Variety: names[order[k][j]] } });
    }
    const design = { fileName: 'h44.geojson', columns: ['Plot', 'Variety'], varietyColumn: 'Variety', nameColumn: 'Plot', warnings: [], plots };
    return resolveImportedPlan(design, readerVarietiesOf(design), epsg);
  };
  const fixed = { sigmaX: s2.psf, sigmaY: s2.psf, mixThreshold: 0.9, anyPosition: false };
  const flatOf = plan => rotateImportedPlan(plan, -trialAngle(plan));
  const heldAt = plan => heldPixels(plan, 10, fixed, CE);
  /** The plots that keep a pixel that holds. */
  const plotsKept = plan => {
    const v = pixelVerdicts({ res: 10, utmBounds: importedTrialExtent(plan, 10, fixed, ALL) }, [0, 0], { pattern: 'imported', width: 2, spacing: 0, rotationDeg: 0, imported: plan }, fixed, CE);
    const seen = new Set(); v.robust.forEach((x, k) => { if (x) seen.add(v.cover[k]); });
    return seen.size;
  };
  // 40 x 30 m: every plot holds a Sentinel-2 pixel at one position, a few centimetres wide.
  {
    const plan = trial(40, 30), best = bestPlacement(plan, 10, fixed, CE);
    ok('plots of 40 x 30 m each hold a Sentinel-2 pixel at the best placement, where the search found a pixel in half of them',
      best.pure === 24 && plotsKept(best.plan) === 24 && best.angle < 1e-6, `${best.pure} held, ${plotsKept(best.plan)} of 24 plots, at ${best.angle.toFixed(2)} degrees`);
    const flat = flatOf(plan), mesh = stakeOnGrid(flat, 10, { ...fixed, placeHeldM: CE }, importedTrialExtent(flat, 10, fixed, ALL));
    ok('the staking finds it too: the trial\'s edge on a pixel edge one way, through the middle of a pixel the other',
      mesh.staked && heldAt(mesh.plan) === 24 && mesh.shift.every(v => v >= 0 && v < 10), `shift ${mesh.shift.map(v => v.toFixed(2)).join(', ')}`);
    // The same sum by hand: the middle pixel of the 30 m side, pushed 7.15 m, times the centred pixel of the 40 m side.
    const sig = s2.psf * 10, F = (L, x) => normCdfOf((L / 2 - x) / sig) + normCdfOf((L / 2 + x) / sig) - 1;
    ok('and it holds by the note\'s own product, with little to spare', F(30, CE) * F(40, 0) >= 0.9 && F(30, CE) * F(40, 0) < 0.91 && F(30, CE + 0.5) * F(40, 0) < 0.9, `${(100 * F(30, CE) * F(40, 0)).toFixed(2)} %`);
  }
  // 45 x 35 m: the angle the stand-in liked best held fewer than the trial turned onto the rows.
  {
    const plan = trial(45, 35), best = bestPlacement(plan, 10, fixed, CE);
    const flat = flatOf(plan), staked = stakeOnGrid(flat, 10, { ...fixed, placeHeldM: CE }, importedTrialExtent(flat, 10, fixed, ALL));
    ok('the best placement is never below the trial turned onto the pixel rows and staked', best.pure >= heldAt(staked.plan) && best.pure >= 36 && best.pure > heldAt(plan),
      `${best.pure} held by the best, ${heldAt(staked.plan)} turned and staked, ${heldAt(plan)} as drawn`);
    // The table's search is handed a sensor that says nothing of what a trial is placed for: it must not stake for pure pixels and score on the ones that hold.
    const said = bestPlacement(plan, 10, { ...fixed, placeHeldM: CE }, CE, 1_200_001);
    ok('whether or not the sensor it is handed says what the trial is placed for', said.pure === best.pure, `${said.pure} against ${best.pure}`);
    const pure = bestPlacement(plan, 10, fixed, 0);
    ok('and with no geolocation error it is the pure pixels that are staked for and scored', pure.pure >= purePixels(plan, 10, fixed, importedTrialExtent(plan, 10, fixed, ALL)) && pure.pure > best.pure, `${pure.pure} pure`);
  }
  // A lattice that falls anywhere is counted at its worst: no position is looked for with more care than the mesh's.
  {
    const tasked = { sigmaX: planet.psf, sigmaY: planet.psf, mixThreshold: 0.9, anyPosition: true }, plan = trial(45, 35), flat = flatOf(plan);
    const st = stakeOnGrid(flat, 3, tasked, importedTrialExtent(flat, 3, tasked, ALL));
    const onMesh = v => [2, 3, 4, 5, 6, 7, 8, 9, 10].some(n => Math.abs((v * n) / 3 - Math.round((v * n) / 3)) < 1e-9);
    ok('on a tasked satellite the staking keeps to its mesh', st.staked && st.shift.every(onMesh), `shift ${st.shift.map(v => v.toFixed(3)).join(', ')}`);
  }
}

console.log('\nH45. what the second outside review found (2026-11-25): the card counts the map\'s trial, and the searches it drives');
{
  const { pureScales, seatedTrial, purestOfPlots, imageCases } = await import(path.join(BUILD, 'src/pixel-grid/plot-size.mjs'));
  const { blockPlotCounts, ladderStep } = await import(path.join(BUILD, 'src/pixel-grid/ladder-step.mjs'));
  const { suggestBlockDesign } = await import(path.join(BUILD, 'src/pixel-grid/suggest-design.mjs'));
  const { trialFitsField, fieldAngle } = await import(path.join(BUILD, 'src/pixel-grid/trial-seat.mjs'));
  const { latticePhase } = await import(path.join(BUILD, 'src/pixel-grid/sensors.mjs'));
  const s2 = SOURCES.find(q => q.id === 's2-10'), sig = s2.psf * 10, CE = 6.9;
  const toLL = proj4('+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs', 'EPSG:4326');
  const E0 = 619203.7, N0 = 5600764.3, [w, so] = toLL.forward([E0, N0]), [e, n] = toLL.forward([E0 + 340, N0 + 340]);
  const rung = ladderRungs({ id: 's2-10', res: 10, sigmaX: s2.psf, sigmaY: s2.psf }).find(q => q.id === 's2-10');

  // 1. The held sizes: the bilinear table read 0.1 to 0.2 m over across the ridge where the worst landing turns.
  {
    const F = (L, x) => normCdfOf((L / 2 - x) / sig) + normCdfOf((L / 2 + x) / sig) - 1;
    /** The side at which pixels at (x, y) from the centre stay 90 % pure wherever the image lands within the CE90, by halving, 1440 landings. */
    const exactSide = (x, y) => {
      const worst = L => { let m = 1; for (let k = 0; k < 1440; k++) { const t = (k * Math.PI) / 720; m = Math.min(m, F(L, x + CE * Math.cos(t)) * F(L, y + CE * Math.sin(t))); } return m; };
      let lo = 2 * Math.max(x, y), hi = lo + 80;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (worst(mid) >= 0.9) hi = mid; else lo = mid; }
      return hi * 1.006;
    };
    const v = { gsd: 10, sigma: sig, shift: CE, threshold: 0.9, angleDeg: 0 };
    // A plot of 1 m scaled: the factor is the side in metres.
    const [s1, s4, s9] = pureScales({ a: 1, b: 1 }, v, [1, 4, 9], 'best');
    const x1 = exactSide(0, 0), x4 = exactSide(5, 5), x9 = exactSide(10, 10);
    ok('the sizes for pixels that hold in 9 images in 10 are solved, not read off the table', Math.abs(s1 - x1) < 0.03 && Math.abs(s4 - x4) < 0.03 && Math.abs(s9 - x9) < 0.03,
      `${s1.toFixed(2)} / ${s4.toFixed(2)} / ${s9.toFixed(2)} m against ${x1.toFixed(2)} / ${x4.toFixed(2)} / ${x9.toFixed(2)}`);
  }

  // 2. The card's Now is the engine's own count, at the place the map has the trial, in every reading.
  for (const placeFor of ['held', 'pure']) {
    const got = [];
    let same = true, edgeOk = true, purest = true;
    for (const L of [64.9, 40, 45, 20]) {
      const d = { nSpecies: 4, nBlocks: 4, plotLength: L, plotWidth: L, plotAlley: 0, blockAlley: 0, blocksPerRow: 4, seed: 1 };
      const ctx = { aoi: [w, so, e, n], fieldRing: null, epsg: 32631, blockDesign: d, threshold: 90, layout: { pattern: 'block', width: 2, spacing: 0, rotationDeg: 0 },
        importedAngle: 0, importedFileAngle: 0, importedBasePlan: undefined, geoAuto: false, geoManual: 0, geoProvider: true, placeFor };
      const row = ladderStep(ctx, 0, rung, true), c = blockPlotCounts(ctx, 0, rung, { mean: true, centres: true });
      got.push(`${L} m ${c.pure}/${c.mean}/${c.held}`);
      same &&= c.pure === row.plots.min && c.held === row.plotsRobust.min && c.centres.length === 16;
      const [pE, pN] = latticePhase('s2-10', 10, 32631);
      edgeOk &&= c.edge[0] === pE && c.edge[1] === pN;
      // The purest pixel of the weakest plot, at those centres, is pure exactly when the weakest plot keeps one.
      const keeps = purestOfPlots(c.centres, { a: L, b: L }, { gsd: 10, sigma: sig, shift: 0, threshold: 0.9, angleDeg: 0 }, c.edge);
      purest &&= (keeps >= 0.9) === (c.pure > 0);
    }
    ok(`placed for ${placeFor === 'held' ? 'pixels that hold' : 'pure pixels'}, the card's Now is the table's count, plot by plot`, same && edgeOk && purest, got.join(', '));
  }

  // 3. The known-grid search keeps to a budget: 80 plots of 200.5 m used to run for minutes.
  {
    const centres = [];
    for (let k = 0; k < 10; k++) for (let q = 0; q < 8; q++) centres.push([k * 200.5 + 100.25, q * 200.5 + 100.25]);
    const t0 = performance.now(), r = seatedTrial(centres, { a: 200.5, b: 200.5 }, { gsd: 10, sigma: sig, shift: CE, threshold: 0.9, angleDeg: 0 });
    const ms = performance.now() - t0;
    ok('the known-grid search of a large trial ends in reasonable time', ms < 8000 && r.count > 100, `${r.count} px in ${ms.toFixed(0)} ms`);
  }

  // 4. A block trial turned a quarter: its plots run north, and the field is read that way too.
  {
    const pl = SOURCES.find(q => q.id === 'pleiades');
    const ask = { nSpecies: 4, nBlocks: 1, pixels: 16, res: 2, sigmaX: pl.psf, sigmaY: pl.psf, threshold: 0.9, anyPosition: true, placeHeldM: 0, ce90M: 0,
      plotAlley: 0, blockAlley: 0, seed: 1 };
    // 10 m north to south: plots no longer than that, turned a quarter, are wider than a quarter of 10 m allows them along the rows.
    const at90 = suggestBlockDesign({ ...ask, field: { u: 250, v: 10 }, rotationDeg: 90 }), at0 = suggestBlockDesign({ ...ask, field: { u: 10, v: 250 }, rotationDeg: 0 });
    ok('turned a quarter in a field 250 m east to west and 10 m north to south, the trial is the one along the rows of the field turned the same way',
      !!at90 && at90.fits === true && !!at0 && at0.fits === true && at90.design.plotLength === at0.design.plotLength && at90.design.plotWidth === at0.design.plotWidth,
      `90: plots ${at90 && `${at90.design.plotLength} x ${at90.design.plotWidth}`}, 0 on the field turned: ${at0 && `${at0.design.plotLength} x ${at0.design.plotWidth}`}`);
  }

  // 6. The other side of "vs aligned": the pixel axis nearest the trial's angle, not always 0.
  {
    const { nearestGridAngle } = await import(path.join(BUILD, 'src/pixel-grid/imported-rotate.mjs'));
    const cases = [[-78.6, -90], [-46, -90], [-44, 0], [0, 0], [20, 0], [44, 0], [46, 90], [78.6, 90], [90, 90], [-90, -90]];
    const off = cases.filter(([a, g]) => nearestGridAngle(a) !== g || Object.is(nearestGridAngle(a), -0));
    ok('vs aligned compares with the pixel axis nearest the trial\'s angle', off.length === 0, off.length ? off.map(([a]) => `${a} -> ${nearestGridAngle(a)}`).join(', ') : '-78.6 -> -90, 46 -> 90, 44 -> 0');
  }
  // 5. A traced outline with no room in it holds no trial, whatever its box; a field along the rows has 0 and 90 for directions.
  {
    const aoi = [w, so, e, n];
    const flat = [[w, so], [(w + e) / 2, (so + n) / 2], [e, n], [w, so]];
    ok('a traced outline of no area holds no trial, though its box would', !trialFitsField(flat, aoi, 32631, 20, 20, 0, 10) && trialFitsField(null, aoi, 32631, 20, 20, 0, 10));
    const fromUtm = pts => pts.map(q => toLL.forward(q));
    const t = (30 * Math.PI) / 180, rect = [[0, 0], [200, 0], [200, 80], [0, 80]].map(([u, v]) => [E0 + 100 + u * Math.cos(t) - v * Math.sin(t), N0 + 50 + u * Math.sin(t) + v * Math.cos(t)]);
    // A notch cut in its long side: the smallest rectangle still lies along the hull, at 30 degrees.
    const notched = [rect[0], [rect[0][0] + 100 * Math.cos(t) - 0 * Math.sin(t), rect[0][1] + 100 * Math.sin(t)], [E0 + 100 + 110 * Math.cos(t) - 40 * Math.sin(t), N0 + 50 + 110 * Math.sin(t) + 40 * Math.cos(t)], [rect[0][0] + 120 * Math.cos(t), rect[0][1] + 120 * Math.sin(t)], rect[1], rect[2], rect[3]];
    const ring = fromUtm(rect), nring = fromUtm(notched);
    const box = r => [Math.min(...r.map(q => q[0])), Math.min(...r.map(q => q[1])), Math.max(...r.map(q => q[0])), Math.max(...r.map(q => q[1]))];
    const a1 = fieldAngle(ring, box(ring), 32631), a2 = fieldAngle(nring, box(nring), 32631), a0 = fieldAngle(null, aoi, 32631);
    ok('a field turned 30 degrees reads 30 degrees, notched or not, and a box reads 0', Math.abs(a1 - 30) < 0.6 && Math.abs(a2 - 30) < 0.6 && a0 === 0, `${a1}, ${a2}, ${a0}`);
  }
}

console.log('\n' + (bad ? `${bad} FAILURE(S)` : 'ALL PIXEL-GRID CHECKS PASSED'));
process.exit(bad ? 1 : 0);

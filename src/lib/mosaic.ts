import { GeoTIFFData, RenderingOptions, getCachedTiff, evictTiff } from './geotiff-utils';
import { renderRasterToCanvas } from './raster-render';
import { getAssetKey } from './sentinel';
import { Bbox, projectBboxToCrs, unprojectBboxToWgs84, unprojectToWgs84 } from './geo';
import { CancelCheck, throwIfCancelled } from './cancel';

/**
 * Multi-tile scene mosaic.
 *
 * A Sentinel-2 overpass is distributed as ~110 km MGRS tiles; a selection
 * that straddles a tile boundary needs pixels from several tiles of the same
 * acquisition. This module builds one regular grid covering the whole
 * selection bbox (in the overpass's UTM CRS) and pastes the windowed reads
 * of every tile into it. Zero is the Sentinel-2 nodata value, so a target
 * cell keeps the first non-zero value it receives and tile overlaps /
 * swath-edge nodata compose naturally.
 */

export interface MosaicTile {
  /** Signed asset URLs, keyed by band name (B02, B03, B04, B08, ...). */
  bandUrls: Record<string, string>;
}

/**
 * Cap on the mosaic grid edge. 2048 cells keep a scene's four bands around
 * 67 MB; selections up to ~20 km stay at the native 10 m, larger ones are
 * resampled to the coarser resolution that fits the cap.
 */
const MAX_DIM = 2048;

/** Canvases below this edge get supersampled so Leaflet doesn't blur them. */
const MIN_CANVAS_SIZE = 512;

export interface MosaicOptions {
  /**
   * Skip the preview canvas (analysis-only grids): a 1×1 placeholder is
   * returned as `image` and no supersampling happens.
   */
  skipCanvas?: boolean;
}

export async function fetchSceneMosaic(
  tiles: MosaicTile[],
  wgs84Bbox: Bbox,
  crs: string,
  options: RenderingOptions,
  isCancelled?: CancelCheck,
  mosaicOptions: MosaicOptions = {}
): Promise<GeoTIFFData> {
  if (tiles.length === 0) throw new Error('No tiles to mosaic.');

  // Target grid over the selection, snapped to the 10 m Sentinel-2 grid.
  const [pMinX, pMinY, pMaxX, pMaxY] = projectBboxToCrs(wgs84Bbox, crs);
  const gridMinX = Math.floor(pMinX / 10) * 10;
  const gridMinY = Math.floor(pMinY / 10) * 10;
  const gridMaxX = Math.ceil(pMaxX / 10) * 10;
  const gridMaxY = Math.ceil(pMaxY / 10) * 10;
  const extentX = gridMaxX - gridMinX;
  const extentY = gridMaxY - gridMinY;

  const res = Math.max(10, 10 * Math.ceil(Math.max(extentX, extentY) / (MAX_DIM * 10)));
  const gridW = Math.max(1, Math.round(extentX / res));
  const gridH = Math.max(1, Math.round(extentY / res));

  const bandNames = Object.keys(tiles[0].bandUrls);
  const bands: Record<string, Float32Array> = {};
  for (const name of bandNames) bands[name] = new Float32Array(gridW * gridH);

  // All tile×band reads are independent (each tile pastes into a disjoint —
  // or identically-valued — region), so run them in parallel up to the
  // browser's per-host connection limit.
  const reads: { target: Float32Array; url: string }[] = [];
  for (const tile of tiles) {
    for (const [name, url] of Object.entries(tile.bandUrls)) {
      if (bands[name] && url) reads.push({ target: bands[name], url });
    }
  }
  const PARALLEL = 6;
  for (let i = 0; i < reads.length; i += PARALLEL) {
    throwIfCancelled(isCancelled);
    await Promise.all(
      reads
        .slice(i, i + PARALLEL)
        .map(r => pasteTileBand(r.target, gridW, gridH, [gridMinX, gridMinY, gridMaxX, gridMaxY], res, r.url))
    );
  }

  // Render the preview canvas; supersample small grids with nearest-neighbour
  // so individual pixels stay sharp on the map.
  let canvas: HTMLCanvasElement;
  if (mosaicOptions.skipCanvas) {
    canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
  } else {
    canvas = renderRasterToCanvas((bandNum: number) => bands[getAssetKey(bandNum)] || new Float32Array(gridW * gridH), options, gridW, gridH);
  }
  if (!mosaicOptions.skipCanvas && (gridW < MIN_CANVAS_SIZE || gridH < MIN_CANVAS_SIZE)) {
    const scale = Math.ceil(Math.max(MIN_CANVAS_SIZE / gridW, MIN_CANVAS_SIZE / gridH));
    const big = document.createElement('canvas');
    big.width = gridW * scale;
    big.height = gridH * scale;
    const ctx = big.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvas, 0, 0, big.width, big.height);
    canvas = big;
  }

  const gridBbox: Bbox = [gridMinX, gridMinY, gridMaxX, gridMaxY];
  const wgs84Bounds = unprojectBboxToWgs84(gridBbox, crs);

  return {
    image: canvas,
    bounds: [
      [wgs84Bounds[1], wgs84Bounds[0]],
      [wgs84Bounds[3], wgs84Bounds[2]],
    ],
    metadata: {
      width: gridW,
      height: gridH,
      bands: bandNames.length,
      crs,
      descriptions: bandNames,
      resolution: [res, res],
      imageBbox: wgs84Bounds,
      originalBbox: gridBbox,
      originalWidth: gridW,
      originalHeight: gridH,
      windowWidth: gridW,
      windowHeight: gridH,
      windowOffsetX: 0,
      windowOffsetY: 0,
    },
    rawBuffer: new ArrayBuffer(0),
    bandData: bands,
  };
}

/** The three lat/lng corners of a grid, for a rotated image overlay. */
export interface GridCorners {
  topLeft: [number, number]; // [lat, lng]
  topRight: [number, number];
  bottomLeft: [number, number];
}

export interface AnalysisPreview {
  url: string;
  /** True (unprojected) corners; placing the image rotated at these makes it
   *  line up with the pixel dots. Null when the grid lacks geo metadata. */
  corners: GridCorners | null;
}

/**
 * Render an analysis grid (fetched with skipCanvas) to a uniform data URL plus
 * its true lat/lng corners. The raster is a regular grid in the overpass's UTM
 * CRS, rotated a degree or two from lat/lng; the caller places this image as a
 * *rotated* overlay at the corners, so its (uniform) pixels land under the
 * dots. Rendering stays a plain integer-scaled raster — uniform pixels, no
 * resampling — and only the placement rotates.
 */
export function renderAnalysisGridPreview(grid: GeoTIFFData, options: RenderingOptions): AnalysisPreview {
  const { width, height, crs, originalBbox } = grid.metadata;
  const bands = grid.bandData || {};
  const src = renderRasterToCanvas(
    (bandNum: number) => bands[getAssetKey(bandNum)] || new Float32Array(width * height),
    options,
    width,
    height
  );

  // Integer supersample so the 10 m pixels stay crisp and uniform.
  const scale = Math.max(1, Math.ceil(Math.max(256 / width, 256 / height)));
  let canvas = src;
  if (scale > 1) {
    const big = document.createElement('canvas');
    big.width = width * scale;
    big.height = height * scale;
    const bctx = big.getContext('2d')!;
    bctx.imageSmoothingEnabled = false;
    bctx.drawImage(src, 0, 0, big.width, big.height);
    canvas = big;
  }
  const url = canvas.toDataURL();

  let corners: GridCorners | null = null;
  if (crs && originalBbox) {
    const [gMinX, gMinY, gMaxX, gMaxY] = originalBbox;
    const tl = unprojectToWgs84(crs, gMinX, gMaxY);
    const tr = unprojectToWgs84(crs, gMaxX, gMaxY);
    const bl = unprojectToWgs84(crs, gMinX, gMinY);
    corners = {
      topLeft: [tl[1], tl[0]],
      topRight: [tr[1], tr[0]],
      bottomLeft: [bl[1], bl[0]],
    };
  }
  return { url, corners };
}

/**
 * Per-COG read lock. geotiff.js keeps an internal block cache on each GeoTIFF
 * object; firing several `readRasters` at the same cached instance
 * concurrently (the analysis grids reuse a scene's COGs across every cluster
 * window) races that cache and throws "Cannot read properties of undefined".
 * Serialising the reads of one URL — different URLs still run in parallel —
 * avoids the race without re-downloading headers.
 */
const readLocks = new Map<string, Promise<unknown>>();
function withReadLock<T>(url: string, fn: () => Promise<T>): Promise<T> {
  // Keyed like the GeoTIFF cache (geotiff-utils): without the signature, which
  // can change between two reads of the same file.
  const key = url.split('?')[0];
  const prev = readLocks.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  readLocks.set(key, tail);
  // The last read of a file takes its lock away with it.
  void tail.then(() => {
    if (readLocks.get(key) === tail) readLocks.delete(key);
  });
  return run;
}

/** Read the part of one tile band that overlaps the grid and paste it in. */
async function pasteTileBand(
  target: Float32Array,
  gridW: number,
  gridH: number,
  gridBbox: Bbox,
  res: number,
  url: string
): Promise<void> {
  const [gridMinX, gridMinY, gridMaxX, gridMaxY] = gridBbox;

  let attempts = 0;
  while (attempts < 3) {
    try {
      const tiff = await getCachedTiff(url);
      const image = await tiff.getImage();
      const tBbox = image.getBoundingBox();
      const tW = image.getWidth();
      const tH = image.getHeight();
      const tResX = (tBbox[2] - tBbox[0]) / tW;
      const tResY = (tBbox[3] - tBbox[1]) / tH;

      // Intersection of the tile extent with the target grid, in CRS metres.
      const isectMinX = Math.max(gridMinX, tBbox[0]);
      const isectMinY = Math.max(gridMinY, tBbox[1]);
      const isectMaxX = Math.min(gridMaxX, tBbox[2]);
      const isectMaxY = Math.min(gridMaxY, tBbox[3]);
      if (isectMinX >= isectMaxX || isectMinY >= isectMaxY) return;

      // Destination cells covered by the intersection.
      const dx0 = Math.max(0, Math.round((isectMinX - gridMinX) / res));
      const dy0 = Math.max(0, Math.round((gridMaxY - isectMaxY) / res));
      const dx1 = Math.min(gridW, Math.round((isectMaxX - gridMinX) / res));
      const dy1 = Math.min(gridH, Math.round((gridMaxY - isectMinY) / res));
      const outW = dx1 - dx0;
      const outH = dy1 - dy0;
      if (outW <= 0 || outH <= 0) return;

      // Source window in full-resolution tile pixels. Reading through the
      // GeoTIFF object (not the image) lets geotiff.js pick the COG overview
      // matching outW×outH instead of decoding the full 10 m data.
      const sLeft = Math.max(0, Math.floor((isectMinX - tBbox[0]) / tResX));
      const sTop = Math.max(0, Math.floor((tBbox[3] - isectMaxY) / tResY));
      const sRight = Math.min(tW, Math.ceil((isectMaxX - tBbox[0]) / tResX));
      const sBottom = Math.min(tH, Math.ceil((tBbox[3] - isectMinY) / tResY));
      if (sRight - sLeft <= 0 || sBottom - sTop <= 0) return;

      const raster = await withReadLock(url, () =>
        tiff.readRasters({
          window: [sLeft, sTop, sRight, sBottom],
          width: outW,
          height: outH,
          resampleMethod: 'nearest',
        })
      );
      const data = raster[0] as ArrayLike<number>;

      for (let y = 0; y < outH; y++) {
        const dstRow = (dy0 + y) * gridW + dx0;
        const srcRow = y * outW;
        for (let x = 0; x < outW; x++) {
          const v = data[srcRow + x] as number;
          if (v !== 0) target[dstRow + x] = v;
        }
      }
      return;
    } catch (e) {
      attempts++;
      evictTiff(url); // the cached COG may be in a bad state — refetch it
      if (attempts >= 3) {
        // Don't fail the whole scene over one band read: leave these cells as
        // nodata. Pixels that end up without a value on this date are filled
        // by interpolation in the PCA, so a flaky tile costs detail, not a date.
        console.warn(`Mosaic tile band read failed, left as nodata: ${e instanceof Error ? e.message : e}`);
        return;
      }
      await new Promise(r => setTimeout(r, 800 * attempts));
    }
  }
}

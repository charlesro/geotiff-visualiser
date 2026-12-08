import { useEffect, useMemo, useState } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { PixelExtraction } from '../lib/pixels';
import { ZONE_CLASSES } from '../lib/legend';
import { unprojectToWgs84 } from '../lib/geo';

/**
 * The extracted pixels on the map, as what they are: 10 m squares on the
 * Sentinel-2 grid, coloured by class.
 *
 * One image per block of 128 x 128 lattice cells, drawn once and placed at the
 * block's true corners (the UTM grid is turned a degree or two from the map's),
 * so the squares sit exactly on the imagery's pixels. A hundred thousand pixels
 * are a few images, not a hundred thousand map markers.
 */

const BLOCK = 128;
/** Image pixels per lattice cell when zoomed in: 3 of colour, 1 of gap, so the grid shows. */
const FINE = 4;
/**
 * Below this many screen pixels per cell the squares are drawn without gaps:
 * the images are scaled with nearest-neighbour sampling, and shrunken 1-pixel
 * gaps alias into hatching over the fields.
 */
const GRID_MIN_CELL_PX = 6;

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const ZONE_RGB = ZONE_CLASSES.map(z => rgb(z.color));

interface Block {
  key: string;
  url: string;
  corners: { topLeft: [number, number]; topRight: [number, number]; bottomLeft: [number, number] };
}

/** One image per block, `scale` image pixels per cell (a gap of one when scale > 1). */
async function drawBlocks(x: PixelExtraction, alpha: number, scale: number): Promise<Block[]> {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < x.n; i++) {
    const k = `${Math.floor(x.ix[i] / BLOCK)}_${Math.floor(x.iy[i] / BLOCK)}`;
    const g = groups.get(k);
    if (g) g.push(i);
    else groups.set(k, [i]);
  }
  const size = BLOCK * scale;
  const fill = scale > 1 ? scale - 1 : 1;
  const a = Math.round(alpha * 255);
  const out: Block[] = [];
  for (const [key, rows] of groups) {
    const [bx, by] = key.split('_').map(Number);
    const i0 = bx * BLOCK;
    const jTop = (by + 1) * BLOCK - 1; // lattice row at the top of the image
    const img = new ImageData(size, size);
    const d = img.data;
    for (const i of rows) {
      const c = ZONE_RGB[x.zone[i]];
      const col = (x.ix[i] - i0) * scale;
      const row = (jTop - x.iy[i]) * scale;
      for (let yy = 0; yy < fill; yy++) {
        let o = ((row + yy) * size + col) * 4;
        for (let xx = 0; xx < fill; xx++, o += 4) {
          d[o] = c[0];
          d[o + 1] = c[1];
          d[o + 2] = c[2];
          d[o + 3] = a;
        }
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    canvas.getContext('2d')!.putImageData(img, 0, 0);
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res));
    if (!blob) continue;
    const x0 = i0 * x.res, x1 = (i0 + BLOCK) * x.res;
    const y1 = (jTop + 1) * x.res, y0 = y1 - BLOCK * x.res;
    const tl = unprojectToWgs84(x.crs, x0, y1);
    const tr = unprojectToWgs84(x.crs, x1, y1);
    const bl = unprojectToWgs84(x.crs, x0, y0);
    out.push({
      key,
      url: URL.createObjectURL(blob),
      corners: { topLeft: [tl[1], tl[0]], topRight: [tr[1], tr[0]], bottomLeft: [bl[1], bl[0]] },
    });
  }
  return out;
}

/** An image placed at three true corners with a CSS affine transform. */
export function RotatedImageOverlay({
  url,
  corners,
  opacity,
  pane = 'overlayPane',
}: {
  url: string;
  corners: Block['corners'];
  opacity: number;
  pane?: string;
}) {
  const map = useMap();
  useEffect(() => {
    const img = L.DomUtil.create('img', 'leaflet-image-layer leaflet-zoom-animated pixel-perfect') as HTMLImageElement;
    img.src = url;
    img.style.transformOrigin = '0 0';
    img.style.position = 'absolute';
    img.style.opacity = String(opacity);
    img.style.pointerEvents = 'none';
    (map.getPane(pane) ?? map.getPanes().overlayPane).appendChild(img);
    const tl = L.latLng(corners.topLeft);
    const tr = L.latLng(corners.topRight);
    const bl = L.latLng(corners.bottomLeft);
    const reset = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) return;
      const ptl = map.latLngToLayerPoint(tl);
      const ptr = map.latLngToLayerPoint(tr);
      const pbl = map.latLngToLayerPoint(bl);
      img.style.transform = `translate(${ptl.x}px, ${ptl.y}px) matrix(${(ptr.x - ptl.x) / w}, ${(ptr.y - ptl.y) / w}, ${
        (pbl.x - ptl.x) / h
      }, ${(pbl.y - ptl.y) / h}, 0, 0)`;
    };
    img.onload = reset;
    if (img.complete) reset();
    map.on('move zoom viewreset zoomend moveend', reset);
    return () => {
      map.off('move zoom viewreset zoomend moveend', reset);
      img.remove();
    };
  }, [map, url, opacity, pane, corners.topLeft[0], corners.topLeft[1], corners.topRight[0], corners.topRight[1], corners.bottomLeft[0], corners.bottomLeft[1]]);
  return null;
}

export default function PixelLayer({ extraction, opacity = 0.9 }: { extraction: PixelExtraction; opacity?: number }) {
  const [blocks, setBlocks] = useState<{ fine: Block[]; solid: Block[] }>({ fine: [], solid: [] });
  useEffect(() => {
    let live = true;
    let made: Block[] = [];
    Promise.all([drawBlocks(extraction, 1, FINE), drawBlocks(extraction, 1, 1)]).then(([fine, solid]) => {
      made = [...fine, ...solid];
      if (live) setBlocks({ fine, solid });
      else made.forEach(k => URL.revokeObjectURL(k.url));
    });
    return () => {
      live = false;
      made.forEach(k => URL.revokeObjectURL(k.url));
      setBlocks({ fine: [], solid: [] });
    };
  }, [extraction]);
  const pane = useMemo(() => 'pixel-squares', []);
  const map = useMap();

  // Screen pixels per 10 m cell at the current zoom.
  const cellPx = () => {
    const c = map.getCenter();
    const a = map.latLngToContainerPoint(c);
    const b = map.latLngToContainerPoint([c.lat + extraction.res / 111_320, c.lng]);
    return Math.abs(b.y - a.y);
  };
  const [grid, setGrid] = useState(() => cellPx() >= GRID_MIN_CELL_PX);
  useEffect(() => {
    const onZoom = () => setGrid(cellPx() >= GRID_MIN_CELL_PX);
    onZoom();
    map.on('zoomend', onZoom);
    return () => {
      map.off('zoomend', onZoom);
    };
  }, [map, extraction.res]);
  const shown = grid ? blocks.fine : blocks.solid;

  if (!map.getPane(pane)) {
    const p = map.createPane(pane);
    p.style.zIndex = '450';
    p.style.pointerEvents = 'none';
  }
  return (
    <>
      {shown.map(b => (
        <RotatedImageOverlay key={b.url} url={b.url} corners={b.corners} opacity={opacity} pane={pane} />
      ))}
    </>
  );
}

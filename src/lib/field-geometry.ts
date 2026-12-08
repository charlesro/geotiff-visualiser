/**
 * Field-to-field distances, for grouping neighbouring fields in the PCA's field
 * list. Local equirectangular metres: exact enough at field scale, and much
 * cheaper than geodesic formulas.
 */

/** Two fields this close (m) are neighbours: the realistic width of a track between them. */
export const NEIGHBOUR_GAP_M = 12;

/** Outer rings and holes of a (Multi)Polygon feature, as [lng, lat] rings. */
const ringsOf = (f: any): number[][][] => {
  const g = f?.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  return [];
};

/** Distance (m) from a point to the closest segment of the rings. */
function distToRingsM(lng: number, lat: number, rings: number[][][]): number {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_540;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = (ring[i][0] - lng) * kx;
      const ay = (ring[i][1] - lat) * ky;
      const dx = (ring[i + 1][0] - lng) * kx - ax;
      const dy = (ring[i + 1][1] - lat) * ky - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const px = ax + t * dx;
      const py = ay + t * dy;
      const d2 = px * px + py * py;
      if (d2 < best) best = d2;
    }
  }
  return Math.sqrt(best);
}

/**
 * Smallest boundary-to-boundary distance (m) between two fields, taken as the
 * smallest vertex-to-segment distance both ways: exact when touching fields
 * share vertices (the usual case), within a vertex spacing otherwise.
 */
export function fieldGapMeters(a: any, b: any): number {
  const ra = ringsOf(a);
  const rb = ringsOf(b);
  if (ra.length === 0 || rb.length === 0) return Infinity;
  let best = Infinity;
  for (const [from, to] of [[ra, rb], [rb, ra]] as const) {
    for (const ring of from) {
      for (const [lng, lat] of ring) {
        const d = distToRingsM(lng, lat, to);
        if (d < best) best = d;
        if (best === 0) return 0;
      }
    }
  }
  return best;
}

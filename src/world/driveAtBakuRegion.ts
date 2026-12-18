/**
 * Where the city is drawn from DriveAtBaku's map instead of OpenStreetMap: the
 * Government House district (see CREDITS.md). `npm run data:dab` cuts their
 * map to this outline and writes public/data/dab/; the app hides its own
 * buildings, roads and ground inside it and shows theirs.
 *
 * Kept free of imports so the data script can use it too. To grow the
 * district, extend the outline (any simple polygon) and rerun the script.
 */

/**
 * Their map's frame to ours. Their vertices (glTF Y-up, before the GLB's node
 * matrix, meters) map to world x/z by a rotation about +Y, a scale and a shift:
 *   [x, z] = scale * R(rotation) * [x', z'] + [tx, tz],   R = [[cos, -sin], [sin, cos]]
 * Fitted by matching their road surfaces and wall bases to OSM roads and
 * building outlines (correlation of rasters, then ICP on facades and the two
 * round pavilions on Azadliq Square). Their map is flat around the square
 * (roads at y0 above the sea); heights are laid onto our terrain at load:
 * y = terrain(x, z) + (y' - y0).
 */
export const DAB_TRANSFORM = {
  rotation: -0.76, // degrees
  scale: 1,
  tx: 644.3,
  tz: -213.2,
  /** Their road surface level near Government House (meters). */
  y0: 0.6,
} as const;

/**
 * The district: Government House, Azadliq Square, Neftchilar Avenue in front
 * of it up to the Boulevard's edge, and the blocks around. World x/z in meters
 * (X east, Z south), counterclockwise in x/z (positive shoelace area), open.
 */
export const DAB_REGION: readonly number[] = [
  1075, -1003, 1405, -1142, 1604, -975, 1604, -840, 1566, -795.2, 1078, -588.2,
];

/** Meters inside the outline over which their ground eases down to ours, so the edges meet flush. */
export const DAB_EDGE_FADE = 4;

/** Whether a point lies inside the district (even-odd rule). */
export function insideDabRegion(x: number, z: number, ring: readonly number[] = DAB_REGION): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** Distance from a point to the outline's nearest edge, meters. */
export function dabEdgeDistance(x: number, z: number, ring: readonly number[] = DAB_REGION): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j];
    const az = ring[j + 1];
    const dx = ring[i] - ax;
    const dz = ring[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** A half-plane a * x + b * z + c >= 0. */
export type HalfPlane = readonly [number, number, number];

/** Ear clipping of a simple ring (x/z, either winding) into triangles [ax, az, bx, bz, cx, cz]. */
function triangulate(ring: readonly number[]): number[][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
  let area = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) area += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  if (area < 0) pts.reverse();
  const idx = pts.map((_, i) => i);
  const tris: number[][] = [];
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    for (let k = 0; k < idx.length; k++) {
      const a = pts[idx[(k + idx.length - 1) % idx.length]];
      const b = pts[idx[k]];
      const c = pts[idx[(k + 1) % idx.length]];
      if (cross(a, b, c) <= 0) continue; // a reflex corner
      const blocked = idx.some((j) => {
        const p = pts[j];
        if (p === a || p === b || p === c) return false;
        return cross(a, b, p) > 0 && cross(b, c, p) > 0 && cross(c, a, p) > 0;
      });
      if (blocked) continue;
      tris.push([...a, ...b, ...c]);
      idx.splice(k, 1);
      break;
    }
  }
  tris.push(idx.flatMap((i) => pts[i]));
  return tris;
}

/**
 * The outline as convex pieces (its triangles), each given by the half-planes
 * that bound it, plus the bounding box. Shapes are cut to the district piece by piece.
 */
export function dabRegionParts(ring: readonly number[] = DAB_REGION): {
  planes: HalfPlane[][];
  box: { x0: number; z0: number; x1: number; z1: number };
} {
  const planes = triangulate(ring).map((t) => {
    const out: HalfPlane[] = [];
    for (let k = 0; k < 3; k++) {
      const ax = t[k * 2];
      const az = t[k * 2 + 1];
      const bx = t[((k + 1) % 3) * 2];
      const bz = t[((k + 1) % 3) * 2 + 1];
      // The edge's line, signed so the triangle's third corner is inside.
      let a = az - bz;
      let b = bx - ax;
      let c = -(a * ax + b * az);
      if (a * t[((k + 2) % 3) * 2] + b * t[((k + 2) % 3) * 2 + 1] + c < 0) [a, b, c] = [-a, -b, -c];
      out.push([a, b, c]);
    }
    return out;
  });
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    z0 = Math.min(z0, ring[i + 1]);
    z1 = Math.max(z1, ring[i + 1]);
  }
  return { planes, box: { x0, z0, x1, z1 } };
}

/** Clips a convex polygon (flat x, z) to a half-plane (Sutherland-Hodgman). */
function clipFlat(poly: number[], h: HalfPlane, keepInside: boolean): number[] {
  const out: number[] = [];
  const n = poly.length / 2;
  const s = keepInside ? 1 : -1;
  for (let k = 0; k < n; k++) {
    const px = poly[k * 2];
    const pz = poly[k * 2 + 1];
    const q = (k + 1) % n;
    const qx = poly[q * 2];
    const qz = poly[q * 2 + 1];
    const dp = s * (h[0] * px + h[1] * pz + h[2]);
    const dq = s * (h[0] * qx + h[1] * qz + h[2]);
    if (dp >= 0) out.push(px, pz);
    if (dp >= 0 !== dq >= 0) {
      const t = dp / (dp - dq);
      out.push(px + (qx - px) * t, pz + (qz - pz) * t);
    }
  }
  return out;
}

/**
 * The parts of a convex polygon (flat x, z) outside the district, as convex
 * polygons: the polygon minus each convex piece of the outline in turn.
 */
export function outsideDabRegion(poly: number[], parts: ReturnType<typeof dabRegionParts>): number[][] {
  let pieces = [poly];
  for (const planes of parts.planes) {
    const next: number[][] = [];
    for (const piece of pieces) {
      // Outside this piece of the outline: outside its first edge, or inside the first and outside the second, ...
      let rest = piece;
      for (const h of planes) {
        const out = clipFlat(rest, h, false);
        if (out.length >= 6) next.push(out);
        rest = clipFlat(rest, h, true);
        if (rest.length < 6) break;
      }
    }
    pieces = next;
  }
  return pieces;
}

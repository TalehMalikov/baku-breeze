import { ShapeUtils, Vector2 } from 'three';

/**
 * Where the city is drawn from DriveAtBaku's map: polygons with holes (world
 * x/z in meters), cut into triangles and indexed on a grid, so the app can ask
 * quickly whether a point lies inside and cut flat shapes to it, however long
 * the outline gets. Imports nothing from the app, so the data script uses it too.
 */
export interface DabArea {
  /** Outer ring first, then holes; flat [x0, z0, x1, z1, ...], open. */
  readonly polygons: readonly (readonly number[])[][];
  readonly box: { x0: number; z0: number; x1: number; z1: number };
  /** Whether a point lies inside. */
  inside(x: number, z: number): boolean;
  /** The parts of a convex polygon (flat x, z) inside, as convex polygons of the same winding. */
  inner(poly: readonly number[]): number[][];
  /** The parts of a convex polygon (flat x, z) outside, as convex polygons of the same winding. */
  outside(poly: readonly number[]): number[][];
}

const CELL = 32; // meters per index cell

/** Clips a convex polygon (flat x, z) to the half-plane a * x + b * z + c >= 0 (or < 0). */
function clipFlat(poly: readonly number[], a: number, b: number, c: number, keepInside: boolean): number[] {
  const out: number[] = [];
  const n = poly.length / 2;
  const s = keepInside ? 1 : -1;
  for (let k = 0; k < n; k++) {
    const px = poly[k * 2];
    const pz = poly[k * 2 + 1];
    const q = k + 1 === n ? 0 : k + 1;
    const qx = poly[q * 2];
    const qz = poly[q * 2 + 1];
    const dp = s * (a * px + b * pz + c);
    const dq = s * (a * qx + b * qz + c);
    if (dp >= 0) out.push(px, pz);
    if (dp >= 0 !== dq >= 0) {
      const t = dp / (dp - dq);
      out.push(px + (qx - px) * t, pz + (qz - pz) * t);
    }
  }
  return out;
}

/** Builds the area from polygons given in `scale` units (e.g. 0.1 for decimeters). */
export function makeDabArea(polygons: readonly (readonly (readonly number[])[])[], scale = 1): DabArea {
  const polys = polygons.map((p) => p.map((r) => r.map((v) => v * scale)));
  // Triangles as three inward half-planes each: [a, b, c] x 3.
  const planes: number[] = [];
  const boxes: number[] = [];
  for (const rings of polys) {
    const toV = (r: readonly number[]) => {
      const out: Vector2[] = [];
      for (let i = 0; i < r.length; i += 2) out.push(new Vector2(r[i], r[i + 1]));
      return out;
    };
    const contour = toV(rings[0]);
    const holes = rings.slice(1).map(toV);
    const all = [contour, ...holes].flat();
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, holes)) {
      const t = [all[i], all[j], all[k]];
      const area = (t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[1].y - t[0].y) * (t[2].x - t[0].x);
      if (Math.abs(area) < 1e-6) continue;
      for (let e = 0; e < 3; e++) {
        const p = t[e];
        const q = t[(e + 1) % 3];
        const o = t[(e + 2) % 3];
        let a = p.y - q.y;
        let b = q.x - p.x;
        let c = -(a * p.x + b * p.y);
        if (a * o.x + b * o.y + c < 0) [a, b, c] = [-a, -b, -c];
        planes.push(a, b, c);
      }
      boxes.push(Math.min(t[0].x, t[1].x, t[2].x), Math.min(t[0].y, t[1].y, t[2].y), Math.max(t[0].x, t[1].x, t[2].x), Math.max(t[0].y, t[1].y, t[2].y));
    }
  }
  const count = boxes.length / 4;
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let t = 0; t < count; t++) {
    x0 = Math.min(x0, boxes[t * 4]);
    z0 = Math.min(z0, boxes[t * 4 + 1]);
    x1 = Math.max(x1, boxes[t * 4 + 2]);
    z1 = Math.max(z1, boxes[t * 4 + 3]);
  }
  if (!count) [x0, z0, x1, z1] = [0, 0, 0, 0];
  const gx0 = Math.floor(x0 / CELL);
  const gz0 = Math.floor(z0 / CELL);
  const gw = Math.floor(x1 / CELL) - gx0 + 1;
  const gh = Math.floor(z1 / CELL) - gz0 + 1;
  const cells: number[][] = Array.from({ length: gw * gh }, () => []);
  for (let t = 0; t < count; t++) {
    for (let j = Math.floor(boxes[t * 4 + 1] / CELL) - gz0; j <= Math.floor(boxes[t * 4 + 3] / CELL) - gz0; j++) {
      for (let i = Math.floor(boxes[t * 4] / CELL) - gx0; i <= Math.floor(boxes[t * 4 + 2] / CELL) - gx0; i++) cells[j * gw + i].push(t);
    }
  }
  const P = Float64Array.from(planes);
  const B = Float64Array.from(boxes);
  const inTri = (t: number, x: number, z: number) => {
    const o = t * 9;
    return P[o] * x + P[o + 1] * z + P[o + 2] >= 0 && P[o + 3] * x + P[o + 4] * z + P[o + 5] >= 0 && P[o + 6] * x + P[o + 7] * z + P[o + 8] >= 0;
  };
  /** Triangles whose boxes overlap the polygon's box. */
  const near = (poly: readonly number[]): number[] => {
    let [px0, pz0, px1, pz1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < poly.length; k += 2) {
      px0 = Math.min(px0, poly[k]);
      px1 = Math.max(px1, poly[k]);
      pz0 = Math.min(pz0, poly[k + 1]);
      pz1 = Math.max(pz1, poly[k + 1]);
    }
    if (px1 < x0 || px0 > x1 || pz1 < z0 || pz0 > z1) return [];
    const out = new Set<number>();
    const i0 = Math.max(0, Math.floor(px0 / CELL) - gx0);
    const i1 = Math.min(gw - 1, Math.floor(px1 / CELL) - gx0);
    const j0 = Math.max(0, Math.floor(pz0 / CELL) - gz0);
    const j1 = Math.min(gh - 1, Math.floor(pz1 / CELL) - gz0);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const t of cells[j * gw + i]) {
          if (B[t * 4] <= px1 && B[t * 4 + 2] >= px0 && B[t * 4 + 1] <= pz1 && B[t * 4 + 3] >= pz0) out.add(t);
        }
      }
    }
    return [...out];
  };
  return {
    polygons: polys,
    box: { x0, z0, x1, z1 },
    inside(x, z) {
      if (x < x0 || x > x1 || z < z0 || z > z1) return false;
      for (const t of cells[(Math.floor(z / CELL) - gz0) * gw + Math.floor(x / CELL) - gx0]) if (inTri(t, x, z)) return true;
      return false;
    },
    inner(poly) {
      const out: number[][] = [];
      for (const t of near(poly)) {
        let piece: readonly number[] = poly;
        for (let e = 0; e < 3 && piece.length >= 6; e++) piece = clipFlat(piece, P[t * 9 + e * 3], P[t * 9 + e * 3 + 1], P[t * 9 + e * 3 + 2], true);
        if (piece.length >= 6) out.push(piece as number[]);
      }
      return out;
    },
    outside(poly) {
      // The polygon minus each nearby triangle in turn: outside its first edge,
      // or inside the first and outside the second, and so on.
      let pieces: number[][] = [poly.slice()];
      for (const t of near(poly)) {
        const next: number[][] = [];
        for (const piece of pieces) {
          // Pieces wholly beyond one of the triangle's edges stay whole (cutting them along the
          // edges' lines anyway multiplies pieces for nothing).
          let apart = false;
          for (let e = 0; e < 3 && !apart; e++) {
            const [a, b, c] = [P[t * 9 + e * 3], P[t * 9 + e * 3 + 1], P[t * 9 + e * 3 + 2]];
            apart = true;
            for (let k = 0; k < piece.length; k += 2) {
              if (a * piece[k] + b * piece[k + 1] + c > 1e-9) {
                apart = false;
                break;
              }
            }
          }
          if (apart) {
            next.push(piece);
            continue;
          }
          let rest: number[] = piece;
          for (let e = 0; e < 3; e++) {
            const [a, b, c] = [P[t * 9 + e * 3], P[t * 9 + e * 3 + 1], P[t * 9 + e * 3 + 2]];
            const out = clipFlat(rest, a, b, c, false);
            if (out.length >= 6) next.push(out);
            rest = clipFlat(rest, a, b, c, true);
            if (rest.length < 6) break;
          }
        }
        pieces = next;
        if (!pieces.length) break;
      }
      return pieces;
    },
  };
}

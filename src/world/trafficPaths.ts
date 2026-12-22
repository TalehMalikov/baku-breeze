import type { Lane } from './network';

/**
 * The exact line a car's axles follow: along its lane at its offset, round the
 * bends of the road's line smoothly, and across a junction on a curve from its
 * lane into the next. The same function places a car and looks ahead for it, so
 * what a car sees is where it will really go.
 */

/** Meters either side of a bend in the road's line over which the lanes turn. */
const BEND = 5;

export interface PathPoint {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

/** Point `side` meters right of the lane's line, `s` along it (straight on beyond either end). */
export function lanePoint(lane: Lane, s: number, side: number, hint: number, out: PathPoint): number {
  const { pts, cum } = lane;
  const last = cum.length - 2;
  let i = Math.min(Math.max(hint, 0), last);
  while (i < last && cum[i + 1] < s) i++;
  while (i > 0 && cum[i] > s) i--;
  const len = cum[i + 1] - cum[i] || 1;
  let dx = (pts[i * 2 + 2] - pts[i * 2]) / len;
  let dz = (pts[i * 2 + 3] - pts[i * 2 + 1]) / len;
  const t = s - cum[i];
  const cx = pts[i * 2] + dx * t;
  const cz = pts[i * 2 + 1] + dz * t;
  // Near a bend, turning from one stretch's direction to the other's.
  const second = t > len / 2;
  const j = second ? i + 1 : i - 1;
  if (j >= 0 && j <= last) {
    const l2 = cum[j + 1] - cum[j] || 1;
    const w = Math.min(BEND, len / 2, l2 / 2);
    const d = second ? len - t : t;
    if (d < w) {
      const k = 0.5 * (1 - d / w);
      dx += ((pts[j * 2 + 2] - pts[j * 2]) / l2 - dx) * k;
      dz += ((pts[j * 2 + 3] - pts[j * 2 + 1]) / l2 - dz) * k;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
    }
  }
  out.x = cx - dz * side;
  out.z = cz + dx * side;
  out.dx = dx;
  out.dz = dz;
  return i;
}

/** How a lane runs on into the next: meters before and past their junction the curve between them takes. */
export function turnReach(a: Lane, b: Lane, cos: number, maxSide: number): number {
  const angle = Math.acos(Math.min(Math.max(cos, -1), 1));
  const want = angle > 2.8 ? 2.5 : Math.min(maxSide * Math.tan(angle / 2) + 3 + 2 * Math.min(angle, 1.2), 14);
  return Math.min(want, a.length * 0.48, b.length * 0.48);
}

const P: PathPoint = { x: 0, z: 0, dx: 0, dz: 0 };
const Q: PathPoint = { x: 0, z: 0, dx: 0, dz: 0 };

/** The point a share `u` along the curve from lane a (`r` before its end, `sideA` right of it) to lane b (`r` past its start). */
export function turnPoint(a: Lane, b: Lane, r: number, sideA: number, sideB: number, u: number, out: PathPoint): void {
  lanePoint(a, a.length - r, sideA, a.cum.length, P);
  lanePoint(b, r, sideB, 0, Q);
  const chord = Math.hypot(Q.x - P.x, Q.z - P.z);
  // Handles that follow a circle's arc round a right angle or a U-turn, and keep an even pace straight on.
  const c = 1 - (P.dx * Q.dx + P.dz * Q.dz);
  const h = chord * (1 / 3 - 0.053 * c + 0.11 * c * c);
  const v = 1 - u;
  const x1 = P.x + P.dx * h;
  const z1 = P.z + P.dz * h;
  const x2 = Q.x - Q.dx * h;
  const z2 = Q.z - Q.dz * h;
  const b0 = v * v * v;
  const b1 = 3 * v * v * u;
  const b2 = 3 * v * u * u;
  const b3 = u * u * u;
  out.x = b0 * P.x + b1 * x1 + b2 * x2 + b3 * Q.x;
  out.z = b0 * P.z + b1 * z1 + b2 * z2 + b3 * Q.z;
  const dx = v * v * (x1 - P.x) + 2 * v * u * (x2 - x1) + u * u * (Q.x - x2);
  const dz = v * v * (z1 - P.z) + 2 * v * u * (z2 - z1) + u * u * (Q.z - z2);
  const l = Math.hypot(dx, dz) || 1;
  out.dx = dx / l;
  out.dz = dz / l;
}
